/**
 * Autenticação das rotas do torcedor (`config.fan`, #937): token `gft_` em `Authorization: Bearer`. Verificar
 * não consulta o banco. A exclusão do Perfil grava uma marca no Valkey que derruba os tokens dele na hora,
 * antes do prazo; com o Valkey fora, as rotas que leem o Perfil no banco continuam recusando o Perfil excluído.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TenantContext } from '../auth/authenticator.js';
import { publishableKeyFrom, requestOrigin } from '../auth/publishable.js';
import type { Redis } from 'ioredis';
import { readRuntimeOverrides, type Database } from '@galaxie/db';
import { resolveSetting, settingDef } from '@galaxie/runtime-config';
import { problems, ProblemError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';
import { AGE_ADULT, isAgeCapability, type AgeGateReason } from '@galaxie/engage';
import { AgeGateProfileGone, type FanAgeGate } from './age-gate.js';
import type { FanTenantAccess } from './fan-tenant.js';
import { FAN_TOKEN_PREFIX, FAN_TOKEN_TTL_S, type FanTokenSigner } from './fan-token.js';

/** Perfis excluídos: os tokens já emitidos para eles param de valer. */
export interface FanRevocations {
  revoke(tenantId: string, profileId: string, ttlSeconds: number): Promise<void>;
  isRevoked(tenantId: string, profileId: string): Promise<boolean>;
}

export class RedisFanRevocations implements FanRevocations {
  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
  ) {}
  private key(tenantId: string, profileId: string) {
    return `${this.prefix}fan:revoked:${tenantId}:${profileId}`;
  }
  async revoke(tenantId: string, profileId: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(this.key(tenantId, profileId), '1', 'EX', ttlSeconds);
  }
  async isRevoked(tenantId: string, profileId: string): Promise<boolean> {
    return (await this.redis.exists(this.key(tenantId, profileId))) === 1;
  }
}

export class MemoryFanRevocations implements FanRevocations {
  private readonly until = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) {}
  async revoke(tenantId: string, profileId: string, ttlSeconds: number): Promise<void> {
    if (this.until.size > 100_000) this.until.clear();
    this.until.set(`${tenantId}:${profileId}`, this.now() + ttlSeconds * 1000);
  }
  async isRevoked(tenantId: string, profileId: string): Promise<boolean> {
    const t = this.until.get(`${tenantId}:${profileId}`);
    return t !== undefined && t > this.now();
  }
}

/** FAN_TOKEN_TTL_SECONDS (painel > env > 900), relido no máximo a cada minuto. */
export class FanTokenTtl {
  private value = FAN_TOKEN_TTL_S;
  private readAt = 0;
  constructor(
    private readonly db: Database | undefined,
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly now: () => number = Date.now,
  ) {}

  async seconds(): Promise<number> {
    if (this.now() - this.readAt < 60_000) return this.value;
    this.readAt = this.now();
    try {
      const def = settingDef('FAN_TOKEN_TTL_SECONDS')!;
      const overrides = this.db ? await readRuntimeOverrides(this.db) : new Map<string, string>();
      const raw = resolveSetting(def, { overrides, env: (k) => this.env[k] }).value;
      const n = Number(raw);
      if (Number.isInteger(n) && n >= (def.min ?? 60) && n <= (def.max ?? 3600)) this.value = n;
    } catch {
      // painel indisponível: segue com o último valor lido
    }
    return this.value;
  }
}

/** Teto da exclusão: a marca dura o maior prazo que um token pode ter. */
export const FAN_REVOCATION_TTL_S = 3600;

const FAN_RATE_LIMIT_PER_MINUTE = 120;

function bearer(request: FastifyRequest): string | undefined {
  const h = request.headers.authorization;
  if (typeof h !== 'string') return undefined;
  const [scheme, token] = h.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token?.startsWith(FAN_TOKEN_PREFIX) ? token : undefined;
}

/** Confere a chave publicável que acompanha o token no navegador (widget, embed). */
export interface FanPublishableCheck {
  authenticate(rawKey: string, origin: string | undefined, attempt?: { ip?: string }): Promise<TenantContext>;
}

export interface FanAuthDeps {
  signer: FanTokenSigner | null;
  /**
   * No navegador o token vai junto da chave publicável do site (`x-galaxie-publishable-key`): a chave confere a
   * origem e o cliente dela tem de ser o do token. Sem chave (servidor ou app), vale só o token.
   */
  publishable?: FanPublishableCheck | undefined;
  revocations: FanRevocations;
  limiter: RateLimiter;
  windowMs: number;
  /** Portão de idade (#1106); sem banco, as rotas que conferem idade respondem 503. */
  gate: FanAgeGate | null;
  /** Estado do cliente do token (#2014): suspenso, cancelado ou trial vencido recusa já no token. Sem banco, não confere. */
  tenant?: Pick<FanTenantAccess, 'stateProblem'> | null;
}

/** Texto da recusa do portão, para o detail do 403. */
const AGE_DENIAL_DETAIL: Record<Exclude<AgeGateReason, 'ok'>, string> = {
  no_policy: `The fan's country has no rules sheet: only adults (${AGE_ADULT}+) can read, and nothing else.`,
  under_min_age: "The Profile is below the country's minimum age for social features.",
  adult_only: `This feature is only for people aged ${AGE_ADULT} or over.`,
  frozen: 'The age band went down and the Profile counts as a minor until the age is verified.',
  guardian_consent: "Parental consent is required for this age in the fan's country.",
  guardian_link: "The fan's account must be linked to the parent's or guardian's account.",
  age_assurance: 'The age assurance level is below what the country requires for this feature.',
  not_in_country: "The country's rules sheet does not allow this feature.",
  daily_limit: 'The daily usage limit the parent or guardian chose is used up: read-only until tomorrow.',
};

/**
 * Hook das rotas com `config.fan`: token válido, Perfil não excluído, limite por Perfil e o portão de idade da
 * capacidade em `config.age` (#1106). Rota do torcedor sem `config.age` derruba o boot: nenhum módulo decide idade
 * sozinho, nem esquece de perguntar.
 */
export function registerFanAuth(app: FastifyInstance, deps: FanAuthDeps): void {
  app.decorateRequest('fan', null);
  app.addHook('onRoute', (route) => {
    const config = route.config as { fan?: boolean; age?: unknown } | undefined;
    if (!config?.fan) return;
    if (config.age !== 'exempt' && !isAgeCapability(config.age))
      throw new Error(
        `Rota do torcedor ${route.method} ${route.url} sem config.age: declare a capacidade que o portão de idade confere (#1106).`,
      );
  });
  app.addHook('onRequest', async (request, reply) => {
    if (!request.routeOptions.config?.fan) return;
    reply.header('cache-control', 'no-store');
    // No navegador, a chave e a origem vêm antes do token: com a origem conferida, até o 401 de token vencido
    // leva CORS, e o widget consegue ler a recusa e pedir outro token ao site.
    const pk = publishableKeyFrom(request);
    let siteTenant: string | undefined;
    if (pk) {
      if (!deps.publishable) throw problems.degraded('Authentication unavailable: database not configured.');
      const origin = requestOrigin(request);
      const site = await deps.publishable.authenticate(pk, origin, { ip: request.ip });
      if (origin) request.publishableOrigin = origin;
      // chave presa a um widget de dados ou a uma Screen (#2539) não leva sessão de torcedor (escrita, chat): só a do site
      if (site.widgetId || site.screenId)
        throw problems.publishableKeyNotAllowed(
          'A key bound to a widget or a Screen cannot carry a fan token. Use a site publishable key without a widget.',
        );
      siteTenant = site.tenantId;
    }
    const token = bearer(request);
    if (!token) throw problems.invalidFanToken();
    if (!deps.signer) throw problems.degraded('Fan tokens not configured (FAN_TOKEN_SECRET).');
    const claims = deps.signer.verify(token);
    if (!claims) throw problems.invalidFanToken();
    // token de outro cliente na página deste: recusado
    if (siteTenant && siteTenant !== claims.tenantId)
      throw problems.invalidFanToken("Another client's token.");
    // o token vale ~15 min: o estado do cliente é conferido a cada uso (guardado por 30 s), não só na emissão (#2014)
    if (deps.tenant) {
      let stateProblem: ProblemError | null = null;
      try {
        stateProblem = await deps.tenant.stateProblem(claims.tenantId);
      } catch (err) {
        request.log.warn({ err }, 'estado do cliente do torcedor indisponível');
      }
      if (stateProblem) throw stateProblem;
    }
    try {
      if (await deps.revocations.isRevoked(claims.tenantId, claims.profileId))
        throw problems.invalidFanToken('Profile deleted.');
    } catch (err) {
      if (err instanceof ProblemError) throw err;
      request.log.warn({ err }, 'marca de exclusão do torcedor indisponível');
    }
    try {
      const bucket = request.routeOptions.config.fanBucket;
      const r = await deps.limiter.hit(
        bucket
          ? `fan:${bucket.name}:${claims.tenantId}:${claims.profileId}`
          : `fan:${claims.tenantId}:${claims.profileId}`,
        bucket?.perMinute ?? FAN_RATE_LIMIT_PER_MINUTE,
        deps.windowMs,
      );
      if (!r.allowed) throw problems.rateLimited(Math.ceil(r.resetMs / 1000));
    } catch (err) {
      if (err instanceof ProblemError) throw err;
      request.log.warn({ err }, 'rate limit do torcedor indisponível');
    }
    const capability = request.routeOptions.config.age;
    if (capability && capability !== 'exempt') {
      // menor de 13 no token fica fora de tudo social, sem consultar o banco
      if (claims.ageBand === 'under13') {
        deps.gate?.denied({ reason: 'under_min_age', capability, country: claims.country });
        throw problems.fanAgeRestricted(AGE_DENIAL_DETAIL.under_min_age, { reason: 'under_min_age' });
      }
      if (!deps.gate) throw problems.degraded('Database not configured.');
      let r;
      try {
        r = await deps.gate.check(claims, capability);
      } catch (err) {
        if (err instanceof AgeGateProfileGone) throw problems.invalidFanToken('Profile deleted.');
        throw err;
      }
      if (!r.allowed && r.reason !== 'ok')
        throw problems.fanAgeRestricted(AGE_DENIAL_DETAIL[r.reason], {
          reason: r.reason,
          ...(r.next ? { next: r.next } : {}),
        });
    }
    request.fan = claims;
  });
}
