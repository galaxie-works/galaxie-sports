/**
 * Rotas da verificação de idade feita pela Galaxie (#1109, módulo `age_verification`):
 *
 * - `POST /v1/fans/me/age-verification`: o torcedor (token `gft_`) abre a verificação e recebe a URL da tela do
 *   provedor;
 * - `GET /v1/fans/me/age-verification`: a última verificação do Perfil;
 * - `POST /webhooks/didit/age-verification`: o Didit avisa que a sessão mudou. Fora de `/internal` de propósito (é
 *   o provedor que chama) e autenticado pela assinatura dele, não por chave nossa. O corpo chega cru.
 *
 * Sem a chave, o segredo ou o workflow do provedor, as rotas respondem 503 e nada é aberto.
 */
import type { FastifyInstance } from 'fastify';
import {
  AgeVerificationStartBody,
  type AgeVerificationLatest,
  type AgeVerificationStart,
} from '@galaxie/contracts';
import { tenant as tenantTable, type Database } from '@galaxie/db';
import { and, eq, sql } from 'drizzle-orm';
import { problems } from '../errors.js';
import type { ModuleUsageMeter } from '../engage/module-usage.js';
import { readFan } from '../engage/fans.js';
import { policyForFan } from '../engage/moderation-routes.js';
import { parseInput } from '../util.js';
import { DiditClient, DiditError, verifyDiditWebhook, type DiditFetch } from './didit.js';
import {
  applyDiditEvent,
  latestAgeVerification,
  purgeAgeVerification,
  startAgeVerification,
  meterPending,
  sweepAgeVerifications,
} from './service.js';

export const DIDIT_WEBHOOK_PATH = '/webhooks/didit/age-verification';
const BODY_LIMIT = 512 * 1024;

export interface AgeVerificationConfig {
  apiKey?: string | undefined;
  workflowId?: string | undefined;
  /** Workflow só de documento, sem biometria facial (#1842). Opcional: sem ele, só o caminho do rosto. */
  documentWorkflowId?: string | undefined;
  /** Segredos do destino do webhook; vários separados por vírgula na troca (o primeiro é o atual). */
  webhookSecrets?: readonly string[] | undefined;
  baseUrl?: string | undefined;
  fetch?: DiditFetch | undefined;
}

export interface AgeVerificationDeps {
  db: Database | undefined;
  config: AgeVerificationConfig;
  meter?: (() => ModuleUsageMeter | undefined) | undefined;
  now?: (() => Date) | undefined;
}

/** Lê a configuração do ambiente (o painel de chaves grava as mesmas variáveis; valem ao reiniciar a API). */
export function ageVerificationConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AgeVerificationConfig {
  return {
    apiKey: env.DIDIT_API_KEY?.trim() || undefined,
    workflowId: env.DIDIT_WORKFLOW_ID?.trim() || undefined,
    documentWorkflowId: env.DIDIT_DOCUMENT_WORKFLOW_ID?.trim() || undefined,
    webhookSecrets: (env.DIDIT_WEBHOOK_SECRET ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** Sem a chave, o workflow ou o segredo do webhook, nada abre: sessão sem webhook seria paga e nunca aplicada. */
export function diditClientOf(config: AgeVerificationConfig): DiditClient | null {
  if (!config.apiKey || !config.workflowId || !config.webhookSecrets?.length) return null;
  return new DiditClient(
    {
      apiKey: config.apiKey,
      workflowId: config.workflowId,
      // o mesmo id do rosto no caminho do documento abriria selfie sem consentimento: ignora (#1842)
      ...(config.documentWorkflowId && config.documentWorkflowId !== config.workflowId
        ? { documentWorkflowId: config.documentWorkflowId }
        : {}),
      ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
    },
    config.fetch ?? fetch,
  );
}

/**
 * A ficha do país do Perfil deixa abrir a verificação da Galaxie (#1857)? Desligada nos EUA e no Canadá até o aval
 * jurídico: lá o cliente comprova a idade e manda o resultado no token. Sem ficha que sirva, também não abre.
 */
export async function galaxieVerificationAllowed(
  db: Database,
  tenantId: string,
  country: string,
): Promise<boolean> {
  const policy = await policyForFan(db, tenantId, country);
  return policy?.galaxieAgeVerification === true;
}

/** 403 da verificação desligada no país (#1857): o cliente usa a própria e manda o resultado no token. */
export const verificationNotInCountry = () =>
  problems.fanAgeRestricted(
    "Age verification by Galaxie is not available in the fan's country: send your own result in the token (ageAssurance).",
    { reason: 'not_in_country' },
  );

/**
 * Sem a política de privacidade do cliente, a verificação e o fluxo do responsável não ligam (Wagner, 05/12/2026, #1113):
 * o aviso ficaria sem quem é o controlador e sem os direitos (LGPD art. 9º, GDPR art. 13). 503 como o provedor sem
 * configuração: o widget esconde a oferta e o painel (Integração → Chaves) mostra o que falta.
 */
export const privacyPolicyMissing = () =>
  problems.degraded(
    'Set the privacy policy URL (Integration → Keys) to enable age verification and guardian consent.',
  );

/** Nome do cliente e política de privacidade dele, para o aviso da verificação (#1855). */
export async function tenantNotice(
  db: Database,
  tenantId: string,
): Promise<{ name: string; privacy_url: string | null }> {
  const [row] = await db
    .select({ name: tenantTable.name, privacyUrl: tenantTable.privacyUrl })
    .from(tenantTable)
    .where(eq(tenantTable.id, tenantId))
    .limit(1);
  return { name: row?.name ?? '', privacy_url: row?.privacyUrl ?? null };
}

export async function tenantHasAgeVerification(db: Database, tenantId: string): Promise<boolean> {
  const [row] = await db
    .select({
      ok: sql<boolean>`'age_verification' = any(${tenantTable.modules}) and ${tenantTable.status} = 'active'`,
    })
    .from(tenantTable)
    .where(and(eq(tenantTable.id, tenantId)))
    .limit(1);
  return row?.ok === true;
}

/** Rotas do torcedor (no escopo das rotas /v1). */
export async function ageVerificationFanRoutes(
  app: FastifyInstance,
  deps: AgeVerificationDeps,
): Promise<void> {
  const client = diditClientOf(deps.config);
  const now = () => deps.now?.() ?? new Date();
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };

  // fora do portão de idade (#1106), como o GET /v1/fans/me: é a saída do `needs_verification`; a faixa é conferida aqui
  app.post(
    '/v1/fans/me/age-verification',
    { config: { fan: true, age: 'exempt' } },
    async (request, reply) => {
      const fan = request.fan!;
      const database = db();
      if (!(await tenantHasAgeVerification(database, fan.tenantId)))
        throw problems.moduleNotInPlan('age_verification');
      // só o Perfil declarado adulto: a verificação comprova 18+ e não muda a faixa, então o menor passaria o rosto pelo
      // provedor sem ganhar nada (revisão jurídica do #1109). Menor de 13 tem o caminho do responsável (#1108). Vale a
      // faixa gravada, não a do token (o cliente pode ter descido o Perfil depois de emitir). A faixa presa de quem o
      // cliente declara adulto (decisão da equipe, #1376) é a exceção: o token dela diz 13–17, e verificar é o caminho
      // de soltar
      const profile = await readFan(database, fan.tenantId, fan.profileId);
      if (!profile) throw problems.invalidFanToken('Profile deleted.');
      const frozenAdult = profile.ageFrozenAt !== null && profile.ageBandDetail === '18plus';
      if ((fan.ageBand !== '18plus' || profile.ageBand !== '18plus') && !frozenAdult)
        throw problems.fanAgeRestricted('Age verification only applies to Profiles declared as adults.');
      const body = parseInput(AgeVerificationStartBody, request.body);
      // antes do provedor: nada é aberto nem cobrado no país sem a verificação da Galaxie (#1857)
      if (!(await galaxieVerificationAllowed(database, fan.tenantId, fan.country)))
        throw verificationNotInCountry();
      if (!client) throw problems.degraded('Age verification not configured.');
      if (!(await tenantNotice(database, fan.tenantId)).privacy_url) throw privacyPolicyMissing();
      const workflow = body.method === 'document' ? 'document' : 'adaptive';
      if (workflow === 'document' && !client.hasDocumentWorkflow)
        throw problems.degraded('Document-only age verification not configured.');
      // só origem e caminho vão ao provedor: query e fragmento podem levar dado do torcedor
      const back = new URL(body.returnUrl);
      back.search = '';
      back.hash = '';
      const at = now();
      let started;
      try {
        started = await startAgeVerification(database, client, {
          tenantId: fan.tenantId,
          profileId: fan.profileId,
          language: profile.locale.slice(0, 2).toLowerCase(),
          returnUrl: back.toString(),
          workflow,
          // o caminho do documento não coleta biometria: o consentimento do rosto não vai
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
            'verificação de idade: provedor recusou',
          );
          throw problems.degraded('Age verification provider unavailable. Try again shortly.');
        }
        throw err;
      }
      if (!started) throw problems.rateLimited(3_600);
      reply.header('cache-control', 'no-store');
      const res: AgeVerificationStart = {
        data: {
          verification_id: started.id,
          status: 'pending',
          method: null,
          decided_at: null,
          created_at: started.createdAt.toISOString(),
          url: started.url,
          expires_at: started.expiresAt.toISOString(),
        },
      };
      return reply.code(201).send(res);
    },
  );

  app.get(
    '/v1/fans/me/age-verification',
    { config: { fan: true, age: 'exempt' } },
    async (request, reply) => {
      const fan = request.fan!;
      const database = db();
      if (!(await tenantHasAgeVerification(database, fan.tenantId)))
        throw problems.moduleNotInPlan('age_verification');
      const [row, allowed, notice] = await Promise.all([
        latestAgeVerification(database, fan.tenantId, fan.profileId),
        galaxieVerificationAllowed(database, fan.tenantId, fan.country),
        tenantNotice(database, fan.tenantId),
      ]);
      reply.header('cache-control', 'no-store');
      const res: AgeVerificationLatest = {
        // vazio no país sem a verificação da Galaxie (#1857): o widget mostra o caminho do cliente
        // e vazio sem a política de privacidade do cliente (#1113): sem oferta, o widget some
        methods:
          client && allowed && notice.privacy_url
            ? client.hasDocumentWorkflow
              ? ['face', 'document']
              : ['face']
            : [],
        available_in_country: allowed,
        client: notice,
        data: row
          ? {
              verification_id: row.id,
              status: row.status as AgeVerificationStart['data']['status'],
              method: row.method,
              decided_at: row.decidedAt?.toISOString() ?? null,
              created_at: row.createdAt.toISOString(),
            }
          : null,
      };
      return res;
    },
  );
}

/** Webhook do provedor (escopo próprio: o corpo chega cru, para conferir a assinatura dos bytes). */
export async function ageVerificationWebhookRoutes(
  app: FastifyInstance,
  deps: AgeVerificationDeps,
): Promise<void> {
  const client = diditClientOf(deps.config);
  const secrets = deps.config.webhookSecrets ?? [];
  if (client && deps.db) {
    const stop = startAgeVerificationSweep(deps.db, client, app.log, () => deps.meter?.());
    app.addHook('onClose', async () => stop());
  }
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer', bodyLimit: BODY_LIMIT },
    (_req, body, done) => done(null, body),
  );

  app.post(
    DIDIT_WEBHOOK_PATH,
    // assinatura do Didit no lugar da chave (auditoria de rotas em security.test.ts)
    { config: { public: true, signed: 'didit' }, bodyLimit: BODY_LIMIT },
    async (request, reply) => {
      if (!client || !secrets.length || !deps.db || !deps.config.workflowId)
        return reply.code(503).send({ error: 'age_verification_unavailable' });
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const now = deps.now?.() ?? new Date();
      const event = verifyDiditWebhook(request.headers, raw, secrets, now);
      if (!event) return reply.code(401).send({ error: 'invalid_signature' });
      // só eventos de sessão interessam (status.updated e data.updated)
      if (event.webhookType !== 'status.updated' && event.webhookType !== 'data.updated')
        return reply.code(200).send({ received: true, outcome: 'ignored' });
      let result;
      try {
        result = await applyDiditEvent(deps.db, client, event, {
          meter: deps.meter?.(),
          now,
        });
      } catch (err) {
        // decisão indisponível: 503 e o provedor tenta de novo
        request.log.warn({ err, session: event.sessionId }, 'verificação de idade: decisão indisponível');
        return reply.code(503).send({ error: 'decision_unavailable' });
      }
      request.log.info(
        { session: event.sessionId, event: event.eventId, outcome: result.outcome },
        'verificação de idade: evento do provedor',
      );
      if (result.outcome === 'applied' && result.meterFailed)
        request.log.error(
          { session: event.sessionId },
          'verificação de idade: medidor fora, a soma fica para a varredura',
        );
      if (result.outcome === 'applied' && result.purge) {
        // depois da resposta: o provedor espera no máximo 5 s pelo 2xx
        const db = deps.db;
        setImmediate(() => {
          purgeAgeVerification(db, client, event.sessionId, new Date())
            .then((ok) => {
              if (!ok)
                request.log.warn(
                  { session: event.sessionId },
                  'verificação de idade: apagamento ficou para a varredura',
                );
            })
            .catch((err: unknown) =>
              request.log.warn(
                { err, session: event.sessionId },
                'verificação de idade: apagamento ficou para a varredura',
              ),
            );
        });
      }
      return reply.code(200).send({ received: true, outcome: result.outcome });
    },
  );
}

/** Varredura de hora em hora (`sweepAgeVerifications`); a primeira sai poucos minutos depois de subir. */
export function startAgeVerificationSweep(
  db: Database,
  client: DiditClient,
  log: { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void },
  meter: () => ModuleUsageMeter | undefined = () => undefined,
  everyMs = 3_600_000,
): () => void {
  const run = () => {
    meterPending(db, meter(), new Date())
      .then((m) => {
        if (m.metered || m.failed) log.warn(m, 'verificação de idade: somas atrasadas no medidor');
      })
      .catch((err: unknown) => log.warn({ err }, 'verificação de idade: soma atrasada falhou'));
    sweepAgeVerifications(db, client, new Date())
      .then((r) => {
        if (r.expired || r.purged || r.pending) log.info(r, 'verificação de idade: varredura');
        if (r.pending) log.warn(r, 'verificação de idade: sessões ainda não apagadas no provedor');
      })
      .catch((err: unknown) => log.warn({ err }, 'verificação de idade: varredura falhou'));
  };
  const first = setTimeout(run, Math.floor(60_000 + Math.random() * 240_000));
  first.unref();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
