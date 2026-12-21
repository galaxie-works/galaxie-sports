import type { FastifyContextConfig, FastifyRequest } from 'fastify';
import {
  hashPublishableKey,
  isAppAllowed,
  isOriginAllowed,
  isPublishableKey,
  listActivePublishableOrigins,
  touchPublishableKey,
  verifyPublishableKey,
  WIDGET_KIND_MODULES,
  type AccessErrorReason,
  type ApiModule,
  type Database,
  type VerifiedPublishableKey,
} from '@galaxie/db';
import { problems } from '../errors.js';
import {
  localeOf,
  tenantStateProblem,
  withoutClosedModules,
  type AuthAttempt,
  type TenantContext,
} from './authenticator.js';
import { ipBucket, type AuthThrottle } from './throttle.js';

/** Header da chave publicável (a que vai no código do navegador). */
export const PUBLISHABLE_KEY_HEADER = 'x-galaxie-publishable-key';
/** Header com o id do pacote do app (#703): a chave de app confere este id, não a origem. */
export const APP_ID_HEADER = 'x-galaxie-app-id';

/** Fonte das chaves publicáveis (Postgres em produção; memória nos testes unitários). */
export interface PublishableStore {
  verify(key: string): Promise<VerifiedPublishableKey | null>;
  touch(keyId: string, at: Date): Promise<void>;
  /** Origens de todas as chaves ativas (preflight CORS, que chega sem chave). */
  activeOrigins(): Promise<string[]>;
  /** Origens das chaves ativas de um tenant (CORS do SSE aberto com o token curto, #1700). */
  tenantOrigins?(tenantId: string): Promise<string[]>;
}

/** Módulos que a própria chave permite: os do widget preso ou a união dos da Screen presa; null = sem restrição. */
function allowedByKey(key: VerifiedPublishableKey): ApiModule[] | null {
  if (key.widgetKind) return [...WIDGET_KIND_MODULES[key.widgetKind]];
  if (key.screenKinds) return [...new Set(key.screenKinds.flatMap((k) => WIDGET_KIND_MODULES[k]))];
  return null;
}

export class PgPublishableStore implements PublishableStore {
  constructor(private readonly db: Database) {}
  verify(key: string) {
    return verifyPublishableKey(this.db, key);
  }
  touch(keyId: string, at: Date) {
    return touchPublishableKey(this.db, keyId, at);
  }
  activeOrigins() {
    return listActivePublishableOrigins(this.db);
  }
  tenantOrigins(tenantId: string) {
    return listActivePublishableOrigins(this.db, tenantId);
  }
}

export interface PublishableAuthenticatorOptions {
  /** Cache da verificação (positiva e negativa) e da lista de origens (ms). Padrão 60 s. */
  cacheTtlMs?: number;
  /** Intervalo mínimo entre atualizações de last_used_at (ms). Padrão 5 min. */
  touchIntervalMs?: number;
  /** Limite por IP das verificações fora do cache (cada uma é uma consulta ao banco). */
  throttle?: AuthThrottle;
  /** Origem recusada de uma chave válida (#1007: diagnóstico no painel). Não pode lançar. */
  onDenied?: (denied: {
    tenantId: string;
    reason: AccessErrorReason;
    keyPrefix: string;
    detail: string;
  }) => void;
  now?: () => Date;
}

/**
 * Valida a chave publicável e a origem da página. A verificação é um sha256 + uma busca por índice;
 * o resultado (inclusive "não existe") fica em cache por `cacheTtlMs`, então revogar vale em até 60 s.
 */
export class PublishableAuthenticator {
  private readonly cache = new Map<string, { value: VerifiedPublishableKey | null; expiresAt: number }>();
  private readonly lastTouch = new Map<string, number>();
  private origins: { list: string[]; expiresAt: number } | undefined;
  private readonly originsByTenant = new Map<string, { list: string[]; expiresAt: number }>();
  private readonly cacheTtlMs: number;
  private readonly touchIntervalMs: number;
  private readonly throttle: AuthThrottle | undefined;
  private readonly now: () => Date;

  constructor(
    private readonly store: PublishableStore,
    private readonly options: PublishableAuthenticatorOptions = {},
  ) {
    this.cacheTtlMs = options.cacheTtlMs ?? 60_000;
    this.touchIntervalMs = options.touchIntervalMs ?? 5 * 60_000;
    this.throttle = options.throttle;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Contexto do tenant para uma chave publicável usada a partir de `origin`. Chave inválida ou
   * revogada → 401 `INVALID_KEY`; origem fora da lista (ou ausente) → 403 `ORIGIN_NOT_ALLOWED`.
   *
   * Chave de app (#703): vale o `appId` (header `x-galaxie-app-id`), que precisa estar na lista da chave. Pedido com
   * origem de página é recusado: a chave de app não serve a sites. As duas recusas usam o mesmo 403 da origem.
   */
  async authenticate(
    rawKey: string,
    origin: string | undefined,
    attempt: AuthAttempt = {},
    appId?: string | undefined,
  ): Promise<TenantContext> {
    if (!isPublishableKey(rawKey)) throw problems.invalidKey('Invalid publishable key format.');
    const now = this.now();
    const hash = hashPublishableKey(rawKey);
    let entry = this.cache.get(hash);
    if (!entry || entry.expiresAt <= now.getTime()) {
      // fora do cache: uma consulta ao banco por chave (chaves aleatórias não autenticadas) — limite por IP
      // (IPv6 por /64, como na chave secreta: um /64 inteiro gira endereços)
      if (attempt.ip) await this.throttle?.check(`ip:${ipBucket(attempt.ip)}`);
      entry = { value: await this.store.verify(rawKey), expiresAt: now.getTime() + this.cacheTtlMs };
      if (this.cache.size > 10_000) this.cache.clear();
      if (this.cacheTtlMs > 0) this.cache.set(hash, entry);
    }
    const key = entry.value;
    if (!key) throw problems.invalidKey('Invalid or revoked publishable key.');
    // estado do tenant (F3): a chave publicável é pública, então a recusa já diz o motivo (o widget mostra o aviso)
    const stateProblem = tenantStateProblem(key.tenant, now);
    if (stateProblem) {
      try {
        this.options.onDenied?.({
          tenantId: key.tenant.id,
          reason: 'tenant_inactive',
          keyPrefix: key.prefix ?? '',
          detail: stateProblem.code,
        });
      } catch {
        // diagnóstico nunca derruba a autenticação
      }
      throw stateProblem;
    }
    const appKey = (key.allowedApps?.length ?? 0) > 0;
    if (appKey) {
      const fromPage = !!origin;
      if (fromPage || !isAppAllowed(appId, key.allowedApps ?? [])) {
        try {
          this.options.onDenied?.({
            tenantId: key.tenant.id,
            reason: 'origin_not_allowed',
            keyPrefix: key.prefix ?? '',
            detail: fromPage ? `app key used from ${originDetail(origin)}` : `app ${appDetail(appId)}`,
          });
        } catch {
          // diagnóstico nunca derruba a autenticação
        }
        throw problems.appNotAllowed(fromPage ? origin : undefined, appId);
      }
    } else if (!isOriginAllowed(origin, key.allowedOrigins)) {
      try {
        this.options.onDenied?.({
          tenantId: key.tenant.id,
          reason: 'origin_not_allowed',
          keyPrefix: key.prefix ?? '',
          detail: originDetail(origin),
        });
      } catch {
        // diagnóstico nunca derruba a autenticação
      }
      throw problems.originNotAllowed(origin);
    }

    // chave presa a um widget: só os módulos que aquele tipo de widget consome; presa a uma Screen (#2539): a união
    // dos módulos dos widgets da versão publicada
    const keyAllows = allowedByKey(key);
    const modules = withoutClosedModules(
      keyAllows ? key.tenant.modules.filter((m) => keyAllows.includes(m)) : key.tenant.modules,
      key.tenant.slug,
      'publishable',
    );
    this.touch(key.keyId, now);
    return {
      tenantId: key.tenant.id,
      slug: key.tenant.slug,
      plan: key.tenant.plan,
      keyId: key.keyId,
      // só para o diagnóstico (#1007): o token do SSE e as rotas de torcedor exigem keyKind 'secret'
      ...(key.prefix ? { keyPrefix: key.prefix } : {}),
      keyKind: 'publishable',
      ...(appKey ? { appKey: true } : {}),
      env: key.env,
      widgetId: key.widgetId,
      ...(key.screenId ? { screenId: key.screenId, screenWidgetIds: key.screenWidgetIds ?? [] } : {}),
      modules,
      keyAllows,
      markets: key.tenant.markets,
      sports: key.tenant.sports,
      rateLimitPerMinute: key.tenant.rateLimitPerMinute,
      dailyRequestQuota: key.tenant.dailyRequestQuota,
      ...localeOf(key.defaultLocale, key.tenant.defaultLocale),
    };
  }

  /** A origem está na lista de alguma chave ativa? Responde ao preflight CORS. */
  async isRegisteredOrigin(origin: string): Promise<boolean> {
    const now = this.now().getTime();
    if (!this.origins || this.origins.expiresAt <= now)
      this.origins = { list: await this.store.activeOrigins(), expiresAt: now + this.cacheTtlMs };
    return isOriginAllowed(origin, this.origins.list);
  }

  /**
   * A origem está na lista de alguma chave publicável ativa DESTE tenant? O SSE aberto com o token curto
   * (`/v1/stream?token=`) não leva chave publicável: o token prova o tenant, e a página do cliente recebe CORS
   * quando a origem dela é uma das que o próprio tenant autorizou nas chaves publicáveis (#1700).
   */
  async isTenantOrigin(tenantId: string, origin: string): Promise<boolean> {
    if (!this.store.tenantOrigins) return false;
    const now = this.now().getTime();
    let entry = this.originsByTenant.get(tenantId);
    if (!entry || entry.expiresAt <= now) {
      entry = { list: await this.store.tenantOrigins(tenantId), expiresAt: now + this.cacheTtlMs };
      if (this.originsByTenant.size > 10_000) this.originsByTenant.clear();
      this.originsByTenant.set(tenantId, entry);
    }
    return isOriginAllowed(origin, entry.list);
  }

  private touch(keyId: string, now: Date): void {
    const last = this.lastTouch.get(keyId) ?? 0;
    if (now.getTime() - last < this.touchIntervalMs) return;
    if (this.lastTouch.size > 10_000) this.lastTouch.clear();
    this.lastTouch.set(keyId, now.getTime());
    this.store.touch(keyId, now).catch(() => {});
  }
}

/** Id de app recusado para o diagnóstico: só o formato de pacote, curto; o resto vira marcador (o header vem de fora). */
export function appDetail(appId: string | undefined): string {
  if (!appId?.trim()) return '(no app id)';
  const id = appId.trim();
  return /^[A-Za-z0-9._-]{1,155}$/.test(id) ? id : '(invalid app id)';
}

/** Origem recusada no formato de origem (esquema, host, porta), ou um marcador: o header vem de fora. */
export function originDetail(origin: string | undefined): string {
  if (!origin) return '(no origin)';
  try {
    const o = new URL(origin).origin;
    return o && o !== 'null' ? o : '(invalid origin)';
  } catch {
    return '(invalid origin)';
  }
}

/** Valor do header `x-galaxie-publishable-key` (nunca por query: a URL vai para logs e Referer). */
export function publishableKeyFrom(request: FastifyRequest): string | undefined {
  const header = request.headers[PUBLISHABLE_KEY_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  return value?.trim() || undefined;
}

/** Origem da página que fez a requisição: `Origin` ou, na falta dele, a origem do `Referer`. */
export function requestOrigin(request: FastifyRequest): string | undefined {
  const origin = request.headers.origin;
  if (typeof origin === 'string' && origin) return origin;
  const referer = request.headers.referer;
  if (typeof referer !== 'string' || !referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

/**
 * A chave publicável só alcança leitura da API canônica: GET/HEAD em rota `/v1/*` que exige módulo.
 * Fora disso (escrita, `/v1/account`, o `/v1/stream` de dados, espelho, rotas internas e administrativas) não vale. O SSE
 * do chat (`/v1/chat/rooms/{jogo}/stream`) é leitura e aceita a publicável, com teto por chave e IP.
 * O OpenAPI declara `galaxiePublishableKey` nas mesmas operações (security.test.ts confere).
 */
export function isPublishableRoute(
  method: string,
  url: string,
  config: FastifyContextConfig | undefined,
): boolean {
  const readOnly = method === 'GET' || method === 'HEAD';
  return Boolean(
    readOnly && config?.module && url.startsWith('/v1/') && !config.allowQueryKey && !config.admin,
  );
}

/** Rota fora do alcance da chave publicável → 403 `PUBLISHABLE_KEY_NOT_ALLOWED`. */
export function assertPublishableRoute(request: FastifyRequest): void {
  if (!isPublishableRoute(request.method, request.routeOptions.url ?? '', request.routeOptions.config))
    throw problems.publishableKeyNotAllowed();
}
