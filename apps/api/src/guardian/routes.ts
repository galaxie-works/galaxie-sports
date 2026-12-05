/**
 * Rotas do fluxo hospedado da autorização do responsável (#1108):
 *
 * - `POST /v1/fans/me/guardian-consent` (token `gft_`): o adolescente pede; o e-mail sai depois do commit;
 * - `GET /v1/fans/me/guardian-consent`: o último pedido do Perfil;
 * - `POST /v1/guardian-consent/view` e `/decide` (públicas): a página do responsável lê o pedido e decide. O segredo
 *   do link vai no corpo, nunca na URL (não cai em log de acesso nem em `Referer`). Limite por IP.
 * - `POST /v1/guardian-consent/revoke` (pública) e `DELETE /v1/fans/me/guardian-consent`: revogação (#1112), pelo
 *   mesmo link enquanto a autorização vale, ou pelo próprio adolescente. Só tira acesso e fica registrada como prova.
 *
 * Sem SMTP, sem `GUARDIAN_CONTACT_KEY` ou sem `GUARDIAN_PAGE_URL`, o pedido responde 503 e nada é aberto. O endereço
 * da página vem do `.env` (o compose monta a partir do `DEMO_DOMAIN`), nunca do código (#626).
 */
import type { FastifyInstance } from 'fastify';
import { guardianSummary } from './summary.js';
import type { FanAgeGate } from '../engage/age-gate.js';
import {
  FanProfileParams,
  GuardianConsentDecideBody,
  GuardianConsentRequestBody,
  GuardianConsentRevokeBody,
  GuardianConsentSettingsBody,
  GuardianConsentVerifyBody,
  GuardianConsentViewBody,
  type GuardianConsentDecision,
  type GuardianConsentProof,
  type GuardianConsentVerifyStart,
  type GuardianConsentLatest,
  type GuardianConsentRequestResponse,
  type GuardianConsentRevoked,
  type GuardianConsentSettings,
  type GuardianConsentView,
} from '@galaxie/contracts';
import { GUARDIAN_FEATURES, GUARDIAN_LINK_TTL_MS, normalizeGuardianEmail } from '@galaxie/engage';
import { isEngageModule, type Database } from '@galaxie/db';
import {
  diditClientOf,
  galaxieVerificationAllowed,
  privacyPolicyMissing,
  tenantHasAgeVerification,
  tenantNotice,
  verificationNotInCountry,
  type AgeVerificationConfig,
} from '../age-verification/routes.js';
import { DiditError } from '../age-verification/didit.js';
import { findFanByExternal } from '../engage/fans.js';
import {
  GUARDIAN_VERIFICATION_LIMIT,
  guardianVerificationAttempts,
  startGuardianVerification,
} from '../age-verification/service.js';
import { problems } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';
import { parseInput } from '../util.js';
import { SmtpGuardianMailer, smtpFromEnv, type GuardianMailer } from './mailer.js';
import {
  GuardianContactHasher,
  abandonGuardianRequest,
  decideGuardianRequest,
  expireGuardianRequests,
  purgeStaleGuardianRequests,
  guardianProof,
  guardianVerificationTarget,
  latestGuardianRequest,
  activeConsentByToken,
  changeGuardianSettings,
  openGuardianRequest,
  revokeGuardianConsent,
  viewGuardianRequest,
  type GuardianRequestState,
} from './service.js';
import { guardianEmail, guardianLocale, guardianPageLang } from './texts.js';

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
  /** Minutos de uso do dia, para o painel (#1111): o mesmo cálculo do portão. */
  dailyLimit?: FanAgeGate['dailyLimit'] | undefined;
  /** Provedor da estimativa de idade (o mesmo do módulo `age_verification`, #1109). */
  ageVerification?: AgeVerificationConfig | undefined;
  now?: (() => Date) | undefined;
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const item = <S extends GuardianRequestState['status']>(r: GuardianRequestState & { status: S }) => ({
  request_id: r.requestId,
  status: r.status,
  expires_at: r.expiresAt.toISOString(),
  decided_at: iso(r.decidedAt),
  created_at: r.createdAt.toISOString(),
});

export async function guardianRoutes(app: FastifyInstance, deps: GuardianDeps): Promise<void> {
  const now = () => deps.now?.() ?? new Date();
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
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
  const didit = deps.ageVerification ? diditClientOf(deps.ageVerification) : null;
  if (deps.db) {
    const database = deps.db;
    const timer = setInterval(() => {
      const at = new Date();
      expireGuardianRequests(database, at)
        .then(() => purgeStaleGuardianRequests(database, at))
        .catch((err: unknown) => app.log.warn({ err }, 'autorização do responsável: varredura falhou'));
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
      if (!email) throw problems.invalidParams([{ path: 'guardianEmail', message: 'invalid email' }]);
      if (!hasher || !deps.config.mailer || !pageUrl)
        throw problems.degraded('Guardian consent not configured (email).');
      const database = db();
      // sem a política de privacidade do cliente, o fluxo do responsável não liga (#1113)
      if (!(await tenantNotice(database, fan.tenantId)).privacy_url) throw privacyPolicyMissing();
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
            throw problems.invalidFanToken('Profile deleted.');
          case 'rate_limited':
            throw problems.rateLimited(opened.retryAfterSec);
          case 'minor_voice_required':
            throw problems.invalidParams(
              [{ path: 'minorVoice', message: 'the country policy requires hearing the minor' }],
              "Missing the minor's own view.",
            );
          case 'already_granted':
            throw problems.conflict('Guardian consent is already in place for this Profile.');
          case 'cooldown':
            throw problems.conflict(
              `The guardian refused; a new request is only allowed from ${opened.retryAt?.toISOString()}.`,
            );
          case 'not_minor':
          case 'under_min_age':
          case 'not_required':
            throw problems.fanAgeRestricted('This age band does not need guardian consent in this country.');
        }
      }
      const locale = guardianLocale(opened.locale);
      const mail = guardianEmail({
        locale,
        // o país do Perfil, como a ficha e o idioma do pedido
        country: opened.country,
        client: opened.client,
        // a página abre no idioma do pedido, não no do navegador (#1983); fr: fr-CA já no carregamento (#1113)
        url: `${pageUrl}?lang=${guardianPageLang(locale)}#${opened.token}`,
        days: Math.round(GUARDIAN_LINK_TTL_MS / 86_400_000),
      });
      try {
        await deps.config.mailer.send({ to: email, ...mail });
      } catch (err) {
        request.log.warn({ err }, 'autorização do responsável: e-mail não saiu');
        await abandonGuardianRequest(database, fan.tenantId, opened.requestId, at);
        throw problems.degraded('The email to the guardian was not sent. Try again shortly.');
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

  // fora do portão: revogar só tira acesso, e o adolescente pode fazê-lo a qualquer hora (#1112)
  app.delete(
    '/v1/fans/me/guardian-consent',
    { config: { fan: true, age: 'exempt' } },
    async (request, reply) => {
      const fan = request.fan!;
      const at = now();
      const revoked = await revokeGuardianConsent(db(), {
        tenantId: fan.tenantId,
        profileId: fan.profileId,
        by: 'fan',
        now: at,
      });
      if (!revoked) throw problems.notFound('Guardian consent');
      deps.invalidate?.(fan.tenantId, fan.profileId);
      request.log.info(
        { profile: fan.profileId, by: 'fan' },
        'autorização do responsável: fan.guardian.revoked',
      );
      reply.header('cache-control', 'no-store');
      const res: GuardianConsentRevoked = { data: { revoked: true, revoked_at: at.toISOString() } };
      return res;
    },
  );

  // a prova para o servidor do cliente (#1112): chave secreta, nunca o e-mail do responsável
  app.get(
    '/v1/fans/:externalAccountId/profiles/:externalProfileId/guardian-consent',
    { config: { authenticated: true } },
    async (request, reply) => {
      const t = request.tenant;
      if (!t || t.keyKind !== 'secret' || !t.keyPrefix)
        throw problems.invalidKey('Use the secret key in the x-galaxie-key header, on your server.');
      // como as outras rotas do torcedor: chave de um módulo sem engajamento não lê a prova
      if (!t.modules.some(isEngageModule)) throw problems.moduleNotInPlan('engagement');
      const params = parseInput(FanProfileParams, request.params);
      const database = db();
      const fan = await findFanByExternal(database, { tenantId: t.tenantId, ...params });
      if (!fan) throw problems.notFound('Profile');
      const proof = await guardianProof(database, t.tenantId, fan.profileId);
      reply.header('cache-control', 'no-store');
      const res: GuardianConsentProof = {
        data: {
          consents: proof.consents.map((c) => ({
            consent_id: c.id,
            request_id: c.requestId,
            country: c.country,
            locale: c.locale,
            text_version: c.textVersion,
            features: c.features as GuardianConsentProof['data']['consents'][number]['features'],
            method: c.method,
            method_provider: c.methodProvider,
            age_confirmed_at: c.verifiedAt?.toISOString() ?? null,
            minor_voice: c.minorVoice ? { wants: c.minorVoice.wants, note: c.minorVoice.note ?? null } : null,
            requested_at: c.requestedAt.toISOString(),
            granted_at: c.grantedAt.toISOString(),
            revoked: c.revokedAt && c.revokedBy ? { at: c.revokedAt.toISOString(), by: c.revokedBy } : null,
            active: c.active,
            settings: c.settings.map((x) => ({
              changed_at: x.changedAt.toISOString(),
              features: x.features as GuardianConsentProof['data']['consents'][number]['features'],
              daily_minutes: x.dailyMinutes,
            })),
          })),
          denials: proof.denials.map((d) => ({
            request_id: d.requestId,
            country: d.country,
            requested_at: d.requestedAt.toISOString(),
            decided_at: d.decidedAt?.toISOString() ?? null,
          })),
        },
      };
      return res;
    },
  );

  /** Resumo do painel (#1111), no formato do contrato. */
  const grantedSummary = async (database: Database, tenantId: string, profileId: string, country: string) => {
    const [s, daily] = await Promise.all([
      guardianSummary(database, tenantId, profileId, now()),
      deps.dailyLimit ? deps.dailyLimit({ tenantId, profileId, country }) : null,
    ]);
    return {
      summary: {
        points: s.points,
        achievements: s.achievements,
        predictions_7d: s.predictions7d,
        reports_received_30d: s.reportsReceived30d,
        reports_made_30d: s.reportsMade30d,
        active_sanctions: s.activeSanctions,
        used_minutes_today: daily?.used ?? null,
      },
    };
  };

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
      const database = db();
      const out = await viewGuardianRequest(database, body.token, now());
      // a autorização que acabou é 409, para a página avisar em vez de dizer "link inválido" (#1983)
      if (!out.ok)
        throw out.reason === 'consent_ended'
          ? problems.conflict('The consent is no longer in force.')
          : problems.notFound('Link');
      const estimating = out.page.method === 'estimated' && !out.page.granted && !out.page.verified;
      // #1751: a página espera a decisão (pending, review) e só mostra o botão com tentativa sobrando
      const attempts = estimating
        ? await guardianVerificationAttempts(database, out.page.tenantId, out.page.requestId)
        : null;
      const left = attempts ? Math.max(0, GUARDIAN_VERIFICATION_LIMIT - attempts.used) : 0;
      const deciding = attempts?.last === 'pending' || attempts?.last === 'review';
      const verification =
        out.page.method !== 'estimated' || out.page.granted
          ? ('not_needed' as const)
          : out.page.verified
            ? ('done' as const)
            : (left > 0 || deciding) &&
                didit &&
                pageUrl &&
                // sem a política de privacidade do cliente o fluxo não liga (#1113)
                out.page.privacyUrl &&
                (await tenantHasAgeVerification(database, out.page.tenantId)) &&
                // desligada no país do Perfil (#1857): a página diz que não dá para concluir por aqui
                (await galaxieVerificationAllowed(database, out.page.tenantId, out.page.country))
              ? ('required' as const)
              : ('unavailable' as const);
      reply.header('cache-control', 'no-store');
      const res: GuardianConsentView = {
        data: {
          client: out.page.client,
          privacy_url: out.page.privacyUrl,
          country: out.page.country,
          locale: out.page.locale,
          method: out.page.method,
          verification,
          verification_methods:
            verification === 'required' && didit
              ? didit.hasDocumentWorkflow
                ? ['face', 'document']
                : ['face']
              : [],
          features: [...GUARDIAN_FEATURES],
          text_version: out.page.textVersion,
          expires_at: out.page.expiresAt.toISOString(),
          status: out.page.granted ? 'granted' : 'pending',
          estimation: attempts ? { last: attempts.last, attempts_left: left } : null,
          granted: out.page.granted
            ? {
                ...(await grantedSummary(
                  database,
                  out.page.tenantId,
                  out.page.granted.profileId,
                  out.page.country,
                )),
                at: out.page.granted.at.toISOString(),
                features: out.page.granted.features,
                authorized_features: out.page.granted.authorized,
                daily_minutes: out.page.granted.dailyMinutes,
              }
            : null,
        },
      };
      return res;
    },
  );

  app.post('/v1/guardian-consent/verify', { config: { public: true } }, async (request, reply) => {
    await limitIp(request.ip);
    const body = parseInput(GuardianConsentVerifyBody, request.body);
    const database = db();
    const at = now();
    const target = await guardianVerificationTarget(database, body.token, at);
    if (!target.ok) {
      if (target.reason === 'invalid_link') throw problems.notFound('Link');
      throw problems.conflict('This request does not need the age estimate, or it was already approved.');
    }
    // cobrada do cliente como as outras verificações (decisão do Wagner, 02/12)
    if (!(await tenantHasAgeVerification(database, target.tenantId)))
      throw problems.moduleNotInPlan('age_verification');
    // antes do provedor: nada abre nem é cobrado no país sem a verificação da Galaxie (#1857)
    if (!(await galaxieVerificationAllowed(database, target.tenantId, target.country)))
      throw verificationNotInCountry();
    if (!didit || !pageUrl) throw problems.degraded('Age estimate not configured.');
    if (!(await tenantNotice(database, target.tenantId)).privacy_url) throw privacyPolicyMissing();
    const workflow = body.method === 'document' ? 'document' : 'adaptive';
    if (workflow === 'document' && !didit.hasDocumentWorkflow)
      throw problems.degraded('Document-only age check not configured.');
    let started;
    try {
      started = await startGuardianVerification(database, didit, {
        tenantId: target.tenantId,
        requestId: target.requestId,
        profileId: target.profileId,
        language: target.locale.slice(0, 2).toLowerCase(),
        // volta à página sem o segredo (o provedor não o recebe); a página guarda o segredo na aba até voltar,
        // no idioma do pedido (#1983)
        returnUrl: `${pageUrl}?lang=${guardianPageLang(guardianLocale(target.locale))}`,
        workflow,
        // o caminho do documento não coleta biometria (#1842)
        consent:
          workflow === 'adaptive' && body.consent
            ? { givenAt: new Date(body.consent.givenAt), textVersion: body.consent.textVersion }
            : undefined,
        now: at,
      });
    } catch (err) {
      if (err instanceof DiditError) {
        request.log.warn(
          { err: err.message, status: err.status },
          'responsável: provedor recusou a estimativa',
        );
        throw problems.degraded('Age estimate provider unavailable. Try again shortly.');
      }
      throw err;
    }
    if (started === 'closed')
      throw problems.conflict('This request does not need the age estimate, or it was already approved.');
    // o limite por pedido não zera: não há o que esperar (#1751)
    if (started === 'limit') throw problems.conflict('This request has no age estimate attempts left.');
    reply.header('cache-control', 'no-store');
    const res: GuardianConsentVerifyStart = {
      data: { url: started.url, expires_at: started.expiresAt.toISOString() },
    };
    return reply.code(201).send(res);
  });

  app.post('/v1/guardian-consent/settings', { config: { public: true } }, async (request, reply) => {
    await limitIp(request.ip);
    const body = parseInput(GuardianConsentSettingsBody, request.body);
    const database = db();
    const active = await activeConsentByToken(database, body.token);
    if (!active) throw problems.notFound('Link');
    const changed = await changeGuardianSettings(database, active, {
      features: body.features,
      dailyMinutes: body.dailyMinutes,
      now: now(),
    });
    if (changed === 'closed') throw problems.notFound('Link');
    if (changed === 'beyond')
      throw problems.invalidParams([
        {
          path: 'features',
          message: 'only features authorized in the accepted text; a new one needs a new consent',
        },
      ]);
    if (changed === 'changed') deps.invalidate?.(active.tenantId, active.profileId);
    const after = await activeConsentByToken(database, body.token);
    request.log.info({ profile: active.profileId }, 'autorização do responsável: fan.guardian.changed');
    reply.header('cache-control', 'no-store');
    const res: GuardianConsentSettings = {
      data: { features: after?.features ?? [], daily_minutes: after?.dailyMinutes ?? null },
    };
    return res;
  });

  app.post('/v1/guardian-consent/revoke', { config: { public: true } }, async (request, reply) => {
    await limitIp(request.ip);
    const body = parseInput(GuardianConsentRevokeBody, request.body);
    const database = db();
    const active = await activeConsentByToken(database, body.token);
    if (!active) throw problems.notFound('Link');
    const at = now();
    const revoked = await revokeGuardianConsent(database, {
      tenantId: active.tenantId,
      profileId: active.profileId,
      consentId: active.consentId,
      by: 'guardian',
      now: at,
    });
    if (!revoked) throw problems.notFound('Link');
    deps.invalidate?.(active.tenantId, active.profileId);
    request.log.info(
      { profile: active.profileId, by: 'guardian' },
      'autorização do responsável: fan.guardian.revoked',
    );
    reply.header('cache-control', 'no-store');
    const res: GuardianConsentRevoked = { data: { revoked: true, revoked_at: at.toISOString() } };
    return res;
  });

  app.post('/v1/guardian-consent/decide', { config: { public: true } }, async (request, reply) => {
    await limitIp(request.ip);
    const body = parseInput(GuardianConsentDecideBody, request.body);
    // link mandado antes de o cliente tirar a política de privacidade (#1113): negar continua valendo, autorizar não
    if (body.decision === 'grant') {
      const page = await viewGuardianRequest(db(), body.token, now());
      if (page.ok && !page.page.privacyUrl && !page.page.granted) throw privacyPolicyMissing();
    }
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
            { path: 'declaration', message: 'declare being the legal guardian and an adult' },
          ]);
        case 'features_required':
          throw problems.invalidParams([{ path: 'features', message: 'grant at least read' }]);
        case 'text_changed':
          throw problems.conflict('The text changed. Reload the page.');
        case 'verification_required':
          throw problems.conflict(
            'In this country the guardian confirms their age with the age estimate before giving consent.',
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
