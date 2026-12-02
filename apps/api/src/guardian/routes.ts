/**
 * Rotas do fluxo hospedado da autorização do responsável (#1108):
 *
 * - `POST /v1/fans/me/guardian-consent` (token `gft_`): o adolescente pede; o e-mail sai depois do commit;
 * - `GET /v1/fans/me/guardian-consent`: o último pedido do Perfil;
 * - `POST /v1/guardian-consent/view` e `/decide` (públicas): a página do responsável lê o pedido e decide. O segredo
 *   do link vai no corpo, nunca na URL (não cai em log de acesso nem em `Referer`). Limite por IP.
 *
 * Sem SMTP, sem `GUARDIAN_CONTACT_KEY` ou sem `GUARDIAN_PAGE_URL`, o pedido responde 503 e nada é aberto. O endereço
 * da página vem do `.env` (o compose monta a partir do `DEMO_DOMAIN`), nunca do código (#626).
 */
import type { FastifyInstance } from 'fastify';
import {
  GuardianConsentDecideBody,
  GuardianConsentRequestBody,
  GuardianConsentViewBody,
  type GuardianConsentDecision,
  type GuardianConsentLatest,
  type GuardianConsentRequestResponse,
  type GuardianConsentView,
} from '@galaxie/contracts';
import { GUARDIAN_FEATURES, GUARDIAN_LINK_TTL_MS, normalizeGuardianEmail } from '@galaxie/engage';
import type { Database } from '@galaxie/db';
import { problems } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';
import { parseInput } from '../util.js';
import { SmtpGuardianMailer, smtpFromEnv, type GuardianMailer } from './mailer.js';
import {
  GuardianContactHasher,
  abandonGuardianRequest,
  decideGuardianRequest,
  expireGuardianRequests,
  latestGuardianRequest,
  openGuardianRequest,
  viewGuardianRequest,
  type GuardianRequestState,
} from './service.js';
import { guardianEmail, guardianLocale } from './texts.js';

/**
 * Leituras e decisões da página por IP e minuto. A página da plataforma chama por um proxy (um IP só para todos os
 * responsáveis), que limita por pessoa; aqui é a trava geral. O segredo tem 256 bits: o limite é contra excesso, não
 * contra adivinhação.
 */
const PAGE_PER_MINUTE = 120;

export interface GuardianConfig {
  /** Chave do HMAC do e-mail do responsável (nunca troque: os hashes gravados deixam de bater). */
  contactKey?: string | undefined;
  mailer?: GuardianMailer | undefined;
  /** Página do responsável; o segredo vai no fragmento (`#<segredo>`). */
  pageUrl?: string | undefined;
}

export function guardianConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GuardianConfig {
  const smtp = smtpFromEnv(env);
  return {
    contactKey: env.GUARDIAN_CONTACT_KEY?.trim() || undefined,
    mailer: smtp ? new SmtpGuardianMailer(smtp) : undefined,
    pageUrl: env.GUARDIAN_PAGE_URL?.trim() || undefined,
  };
}

export interface GuardianDeps {
  db: Database | undefined;
  config: GuardianConfig;
  limiter: RateLimiter;
  /** Esquece o cache do portão de idade do Perfil (a autorização vale na hora). */
  invalidate?: ((tenantId: string, profileId: string) => void) | undefined;
  now?: (() => Date) | undefined;
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const item = (r: GuardianRequestState) => ({
  request_id: r.requestId,
  status: r.status,
  expires_at: r.expiresAt.toISOString(),
  decided_at: iso(r.decidedAt),
  created_at: r.createdAt.toISOString(),
});

export async function guardianRoutes(app: FastifyInstance, deps: GuardianDeps): Promise<void> {
  const now = () => deps.now?.() ?? new Date();
  const db = () => {
    if (!deps.db) throw problems.degraded('Banco de dados não configurado.');
    return deps.db;
  };
  let hasher: GuardianContactHasher | null = null;
  if (deps.config.contactKey) {
    try {
      hasher = new GuardianContactHasher(deps.config.contactKey);
    } catch (err) {
      app.log.error({ err }, 'autorização do responsável: GUARDIAN_CONTACT_KEY inválida');
    }
  }
  const pageUrl = deps.config.pageUrl?.replace(/\/+$/, '');
  if (deps.db) {
    const database = deps.db;
    const timer = setInterval(() => {
      expireGuardianRequests(database, new Date()).catch((err: unknown) =>
        app.log.warn({ err }, 'autorização do responsável: varredura falhou'),
      );
    }, 3_600_000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  // fora do portão (#1106): é a saída do `needs_guardian`; quem pode pedir é conferido aqui
  app.post(
    '/v1/fans/me/guardian-consent',
    { config: { fan: true, age: 'exempt' } },
    async (request, reply) => {
      const fan = request.fan!;
      const body = parseInput(GuardianConsentRequestBody, request.body);
      const email = normalizeGuardianEmail(body.guardianEmail);
      if (!email) throw problems.invalidParams([{ path: 'guardianEmail', message: 'e-mail inválido' }]);
      if (!hasher || !deps.config.mailer || !pageUrl)
        throw problems.degraded('Autorização do responsável não configurada (e-mail).');
      const database = db();
      const at = now();
      const opened = await openGuardianRequest(database, hasher, {
        tenantId: fan.tenantId,
        profileId: fan.profileId,
        email,
        minorVoice: body.minorVoice
          ? { wants: body.minorVoice.wants, note: body.minorVoice.note?.trim() || null }
          : null,
        now: at,
      });
      if (!opened.ok) {
        switch (opened.reason) {
          case 'no_profile':
            throw problems.invalidFanToken('Perfil excluído.');
          case 'rate_limited':
            throw problems.rateLimited(opened.retryAfterSec);
          case 'minor_voice_required':
            throw problems.invalidParams(
              [{ path: 'minorVoice', message: 'a ficha do país pede ouvir o adolescente' }],
              'Falta a manifestação do adolescente.',
            );
          case 'already_granted':
            throw problems.conflict('A autorização do responsável já vale para este Perfil.');
          case 'cooldown':
            throw problems.conflict(
              `O responsável negou; um novo pedido só a partir de ${opened.retryAt?.toISOString()}.`,
            );
          case 'not_minor':
          case 'under_min_age':
          case 'not_required':
            throw problems.fanAgeRestricted('Esta faixa não pede a autorização do responsável neste país.');
        }
      }
      const locale = guardianLocale(opened.locale);
      const mail = guardianEmail({
        locale,
        client: opened.client,
        url: `${pageUrl}#${opened.token}`,
        days: Math.round(GUARDIAN_LINK_TTL_MS / 86_400_000),
      });
      try {
        await deps.config.mailer.send({ to: email, ...mail });
      } catch (err) {
        request.log.warn({ err }, 'autorização do responsável: e-mail não saiu');
        await abandonGuardianRequest(database, fan.tenantId, opened.requestId, at);
        throw problems.degraded('O e-mail ao responsável não saiu. Tente de novo em instantes.');
      }
      request.log.info({ request: opened.requestId }, 'autorização do responsável: pedido aberto');
      reply.header('cache-control', 'no-store');
      const res: GuardianConsentRequestResponse = {
        data: item({
          requestId: opened.requestId,
          status: 'pending',
          expiresAt: opened.expiresAt,
          decidedAt: null,
          createdAt: at,
        }),
      };
      return reply.code(201).send(res);
    },
  );

  app.get(
    '/v1/fans/me/guardian-consent',
    { config: { fan: true, age: 'exempt' } },
    async (request, reply) => {
      const fan = request.fan!;
      const row = await latestGuardianRequest(db(), fan.tenantId, fan.profileId, now());
      reply.header('cache-control', 'no-store');
      const res: GuardianConsentLatest = { data: row ? item(row) : null };
      return res;
    },
  );

  const limitIp = async (ip: string) => {
    const r = await deps.limiter.hit(`guardian:${ip}`, PAGE_PER_MINUTE, 60_000);
    if (!r.allowed) throw problems.rateLimited(Math.ceil(r.resetMs / 1000));
  };

  app.post(
    '/v1/guardian-consent/view',
    // sem chave: o segredo do link é a autorização (auditoria de rotas em security.test.ts)
    { config: { public: true } },
    async (request, reply) => {
      await limitIp(request.ip);
      const body = parseInput(GuardianConsentViewBody, request.body);
      const out = await viewGuardianRequest(db(), body.token, now());
      if (!out.ok) throw problems.notFound('Link');
      reply.header('cache-control', 'no-store');
      const res: GuardianConsentView = {
        data: {
          client: out.page.client,
          country: out.page.country,
          locale: out.page.locale,
          method: out.page.method,
          features: [...GUARDIAN_FEATURES],
          text_version: out.page.textVersion,
          expires_at: out.page.expiresAt.toISOString(),
        },
      };
      return res;
    },
  );

  app.post('/v1/guardian-consent/decide', { config: { public: true } }, async (request, reply) => {
    await limitIp(request.ip);
    const body = parseInput(GuardianConsentDecideBody, request.body);
    const out = await decideGuardianRequest(db(), body.token, {
      decision: body.decision,
      features: body.features,
      declaration: body.declaration,
      textVersion: body.textVersion,
      now: now(),
    });
    if (!out.ok) {
      switch (out.reason) {
        case 'invalid_link':
          throw problems.notFound('Link');
        case 'declaration_required':
          throw problems.invalidParams([
            { path: 'declaration', message: 'declare ser o responsável legal e maior de idade' },
          ]);
        case 'features_required':
          throw problems.invalidParams([{ path: 'features', message: 'autorize ao menos ler (read)' }]);
        case 'text_changed':
          throw problems.conflict('O texto mudou. Recarregue a página.');
        case 'verification_required':
          throw problems.conflict(
            'Neste país o responsável confirma a idade pela estimativa facial antes de autorizar.',
          );
      }
    }
    deps.invalidate?.(out.tenantId, out.profileId);
    request.log.info(
      { profile: out.profileId, decision: out.decision },
      `autorização do responsável: ${out.decision === 'granted' ? 'fan.guardian.granted' : 'fan.guardian.denied'}`,
    );
    reply.header('cache-control', 'no-store');
    const res: GuardianConsentDecision = { data: { decision: out.decision } };
    return res;
  });
}
