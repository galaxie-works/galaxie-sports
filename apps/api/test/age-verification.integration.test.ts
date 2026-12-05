import { createHmac, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GUARDIAN_LINK_TTL_MS,
  GUARDIAN_STALE_PURGE_MS,
  GUARDIAN_TEXT_VERSION,
  canonicalJson,
} from '@galaxie/engage';
import {
  closeDb,
  createDb,
  freezeAgeByDecision,
  requestAgeProof,
  runMigrations,
  type Database,
} from '@galaxie/db';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { MemoryModuleUsageMeter } from '../src/engage/module-usage.js';
import type { GuardianMail } from '../src/guardian/mailer.js';
import { buildServer } from '../src/server.js';
import { DiditClient } from '../src/age-verification/didit.js';
import { meterPending, sweepAgeVerifications } from '../src/age-verification/service.js';
import { diditClientOf } from '../src/age-verification/routes.js';
import { expireGuardianRequests, purgeStaleGuardianRequests } from '../src/guardian/service.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const keyPrefix = `gs-test-${randomBytes(4).toString('hex')}:`;
const ADMIN_KEY = generateAdminKey();
// segredo fictício montado na hora (o gitleaks lê literal com cara de chave como segredo)
const SECRET = ['segredo', 'webhook', 'teste'].join('-');
const WORKFLOW = 'wf-idade';
const DOC_WORKFLOW = 'wf-idade-documento';
const GUARDIAN_PAGE = 'https://plataforma.test/guardian';
const outbox: GuardianMail[] = [];

let pg: postgres.Sql;
let sql: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
const meter = new MemoryModuleUsageMeter();

/** O Didit de mentira: sessões criadas, a decisão que cada uma devolve e os apagamentos. */
const didit = {
  seq: 0,
  sessions: new Map<
    string,
    {
      vendorData: string;
      callback?: string;
      workflowId?: string;
      biometric?: boolean;
      decision: Record<string, unknown>;
    }
  >(),
  deleted: [] as string[],
  decisionCalls: 0,
};
const fakeFetch = async (url: string, init: RequestInit): Promise<Response> => {
  const u = new URL(url);
  if (init.method === 'POST' && u.pathname === '/v3/session/') {
    const body = JSON.parse(String(init.body));
    const id = `00000000-0000-4000-8000-${String(++didit.seq).padStart(12, '0')}`;
    didit.sessions.set(id, {
      vendorData: body.vendor_data,
      callback: body.callback,
      workflowId: body.workflow_id,
      biometric: 'biometric_consent' in body,
      decision: { status: 'Not Started' },
    });
    return Response.json(
      { session_id: id, url: `https://verify.didit.test/s/${id}`, expires_at: '2099-01-01T00:00:00Z' },
      { status: 201 },
    );
  }
  const m = /^\/v3\/session\/([\w-]+)\/(decision|delete)\/$/.exec(u.pathname);
  const s = m ? didit.sessions.get(m[1]!) : undefined;
  if (!m || !s) return new Response(null, { status: 404 });
  if (m[2] === 'decision') {
    didit.decisionCalls += 1;
    return Response.json({ session_id: m[1], workflow_id: s.workflowId ?? WORKFLOW, ...s.decision });
  }
  didit.deleted.push(m[1]!);
  return Response.json({ session_id: m[1], face_retention_outcome: 'deleted' });
};

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  sql = postgres(testUrl, { max: 2, onnotice: () => {} });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  app = buildServer({
    db,
    redis,
    keyPrefix,
    usagePersist: false,
    moduleUsage: meter,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
    ageVerification: {
      apiKey: 'chave-didit',
      workflowId: WORKFLOW,
      documentWorkflowId: DOC_WORKFLOW,
      webhookSecrets: [SECRET],
      baseUrl: 'https://didit.test',
      fetch: fakeFetch,
    },
    guardian: {
      contactKey: ['chave', 'contato', 'responsavel', 'teste', 'longa'].join('-'),
      mailer: { send: async (mail: GuardianMail) => void outbox.push(mail) },
      pageUrl: GUARDIAN_PAGE,
    },
  });
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
  if (redis) {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${keyPrefix}*`, 'COUNT', 500);
      if (keys.length) await redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
    redis.disconnect();
  }
  await sql?.end();
  if (db) await closeDb(db);
  await pg.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await pg.end();
});

async function tenantKey(
  slug: string,
  modules: string[],
  privacyUrl: string | null = 'https://clube.exemplo/privacidade',
): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules },
  });
  expect(res.statusCode).toBe(201);
  // a verificação e o fluxo do responsável só ligam com a política de privacidade do cliente (#1113)
  if (privacyUrl)
    await sql`update api.tenant set privacy_url = ${privacyUrl} where id = ${res.json().tenant.id}`;
  return { id: res.json().tenant.id, key: res.json().key.key };
}

let fanSeq = 0;
async function fanToken(key: string, extra: Record<string, unknown> = {}) {
  fanSeq += 1;
  const body = {
    externalAccountId: `acc_${fanSeq}`,
    externalProfileId: `prof_${fanSeq}`,
    nickname: `Torcedor_${fanSeq}`,
    ageBand: '18plus',
    country: 'BR',
    locale: 'pt-BR',
    ...extra,
  };
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: body,
  });
  expect(res.statusCode).toBe(201);
  return { token: res.json().data.token as string, profileId: res.json().data.profile_id as string, body };
}

const consent = { givenAt: new Date(Date.now() - 60_000).toISOString(), textVersion: 'v1' };
const start = (token: string, payload: object = { returnUrl: 'https://cliente.test/volta', consent }) =>
  app.inject({
    method: 'POST',
    url: '/v1/fans/me/age-verification',
    headers: { authorization: `Bearer ${token}` },
    payload,
  });
const latest = (token: string) =>
  app.inject({
    method: 'GET',
    url: '/v1/fans/me/age-verification',
    headers: { authorization: `Bearer ${token}` },
  });

let eventSeq = 0;
function webhook(sessionId: string, opts: { eventId?: string; secret?: string; vendorData?: string } = {}) {
  const s = didit.sessions.get(sessionId);
  const payload = {
    event_id: opts.eventId ?? `evt-${++eventSeq}`,
    webhook_type: 'status.updated',
    session_id: sessionId,
    status: String(s?.decision.status ?? 'Approved'),
    vendor_data: opts.vendorData ?? s?.vendorData ?? null,
    timestamp: Math.floor(Date.now() / 1000),
  };
  const sig = createHmac('sha256', opts.secret ?? SECRET)
    .update(canonicalJson(payload))
    .digest('hex');
  return app.inject({
    method: 'POST',
    url: '/webhooks/didit/age-verification',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': String(Math.floor(Date.now() / 1000)),
      'x-signature-v2': sig,
    },
    payload: JSON.stringify(payload),
  });
}

const sessionOf = async (verificationId: string) =>
  (
    (await sql`select provider_session_id from fan.age_verification where id = ${verificationId}`) as unknown as [
      { provider_session_id: string },
    ]
  )[0].provider_session_id;
const profileRow = async (profileId: string) =>
  (
    (await sql`select age_assurance, age_assurance_provider from fan.profile where id = ${profileId}`) as unknown as [
      { age_assurance: string; age_assurance_provider: string | null },
    ]
  )[0];
const waitPurge = async (sessionId: string) => {
  for (let i = 0; i < 50 && !didit.deleted.includes(sessionId); i++)
    await new Promise((r) => setTimeout(r, 20));
};

describe('verificação de idade da Galaxie (#1109)', () => {
  it('abre a sessão, aplica a aprovação pelo rosto, mede, apaga no provedor e mantém no próximo token', async () => {
    const t = await tenantKey('idade-a', ['core_data', 'live_chat', 'age_verification']);
    const fan = await fanToken(t.key);
    const res = await start(fan.token);
    expect(res.statusCode).toBe(201);
    const started = res.json().data;
    expect(started).toMatchObject({
      status: 'pending',
      method: null,
      url: expect.stringMatching(/^https:\/\//),
    });
    const sessionId = await sessionOf(started.verification_id);
    // a referência que foi ao provedor é o id da verificação, nunca o do torcedor
    expect(didit.sessions.get(sessionId)!.vendorData).toBe(started.verification_id);

    didit.sessions.get(sessionId)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 29.5 }],
      face_matches: null,
    };
    const hook = await webhook(sessionId, { eventId: 'evt-aprovada' });
    expect(hook.statusCode).toBe(200);
    expect(hook.json()).toMatchObject({ outcome: 'applied' });
    expect(await profileRow(fan.profileId)).toEqual({
      age_assurance: 'estimated',
      age_assurance_provider: 'galaxie:didit',
    });
    expect((await latest(fan.token)).json().data).toMatchObject({ status: 'approved', method: 'estimated' });
    const usage = await meter.read(new Date().toISOString().slice(0, 7));
    expect(usage.find((u) => u.tenantId === t.id && u.metric === 'age_checks_estimate')?.value).toBe(1);
    await waitPurge(sessionId);
    expect(didit.deleted).toContain(sessionId);

    // o mesmo evento de novo: nada muda e não mede duas vezes
    const calls = didit.decisionCalls;
    expect((await webhook(sessionId, { eventId: 'evt-aprovada' })).json()).toMatchObject({
      outcome: 'duplicate',
    });
    expect(didit.decisionCalls).toBe(calls);
    // evento novo de sessão já decidida: não reabre
    expect((await webhook(sessionId)).json()).toMatchObject({ outcome: 'final' });

    // o cliente pede outro token só com `self`: a comprovação da Galaxie fica
    await app.inject({
      method: 'POST',
      url: '/v1/fans/tokens',
      headers: { 'x-galaxie-key': t.key },
      payload: fan.body,
    });
    expect(await profileRow(fan.profileId)).toMatchObject({ age_assurance: 'estimated' });
    // a faixa desce: a comprovação de adulto não fica
    await app.inject({
      method: 'POST',
      url: '/v1/fans/tokens',
      headers: { 'x-galaxie-key': t.key },
      payload: { ...fan.body, ageBand: '16_17' },
    });
    expect(await profileRow(fan.profileId)).toMatchObject({ age_assurance: 'self' });
  });

  it('responde ao pedido da equipe (#1376): o mesmo nível fecha o pedido e a faixa presa solta', async () => {
    const t = await tenantKey('idade-pedido', ['core_data', 'live_chat', 'age_verification']);
    const approve = async (token: string) => {
      const res = await start(token);
      expect(res.statusCode).toBe(201);
      const s = await sessionOf(res.json().data.verification_id);
      didit.sessions.get(s)!.decision = {
        status: 'Approved',
        liveness_checks: [{ status: 'Approved', age_estimation: 29.5 }],
        face_matches: null,
      };
      expect((await webhook(s)).statusCode).toBe(200);
    };
    const row = async (profileId: string) =>
      (
        (await sql`select age_band, age_frozen_at, age_proof_requested_at, age_assurance_provider
          from fan.profile where id = ${profileId}`) as unknown as [Record<string, unknown>]
      )[0];
    // já tinha a estimativa do cliente, de antes do pedido: a da Galaxie, do mesmo nível, responde ao pedido
    const a = await fanToken(t.key, { ageAssurance: { method: 'estimated', at: '2026-11-01' } });
    expect(
      await requestAgeProof(db, {
        tenantId: t.id,
        profileId: a.profileId,
        now: new Date(Date.now() - 60_000),
      }),
    ).toBe(true);
    await approve(a.token);
    expect(await row(a.profileId)).toMatchObject({
      age_band: '18plus',
      age_proof_requested_at: null,
      age_assurance_provider: 'galaxie:didit',
    });
    // a faixa presa por decisão da equipe: verificar é o caminho de soltar
    // (o token emitido depois do congelamento diz 13–17, e mesmo assim pode iniciar)
    const b = await fanToken(t.key);
    expect(await freezeAgeByDecision(db, { tenantId: t.id, profileId: b.profileId, now: new Date() })).toBe(
      true,
    );
    const refreshed = await app.inject({
      method: 'POST',
      url: '/v1/fans/tokens',
      headers: { 'x-galaxie-key': t.key },
      payload: b.body,
    });
    expect(refreshed.statusCode).toBe(201);
    await approve(refreshed.json().data.token as string);
    expect(await row(b.profileId)).toMatchObject({ age_band: '18plus', age_frozen_at: null });
    // a sessão aberta antes do congelamento, com o webhook depois, não solta: é comprovação de antes
    const d = await fanToken(t.key);
    const early = await start(d.token);
    expect(early.statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 20));
    expect(await freezeAgeByDecision(db, { tenantId: t.id, profileId: d.profileId, now: new Date() })).toBe(
      true,
    );
    const sd = await sessionOf(early.json().data.verification_id);
    didit.sessions.get(sd)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 29.5 }],
      face_matches: null,
    };
    expect((await webhook(sd)).statusCode).toBe(200);
    expect(await row(d.profileId)).toMatchObject({ age_band: '13_17' });
    // já tinha documento: a estimativa nova responde ao pedido, e o documento fica
    const c = await fanToken(t.key, { ageAssurance: { method: 'verified', at: '2026-11-01' } });
    expect(
      await requestAgeProof(db, {
        tenantId: t.id,
        profileId: c.profileId,
        now: new Date(Date.now() - 60_000),
      }),
    ).toBe(true);
    await approve(c.token);
    expect(await row(c.profileId)).toMatchObject({ age_band: '18plus', age_proof_requested_at: null });
    expect(await profileRow(c.profileId)).toMatchObject({ age_assurance: 'verified' });
  });

  it('documento aprovado mede como documento; aprovação manual de quem tem 15 estimados não comprova', async () => {
    const t = await tenantKey('idade-b', ['core_data', 'live_chat', 'age_verification']);
    const a = await fanToken(t.key);
    const sa = await sessionOf((await start(a.token)).json().data.verification_id);
    didit.sessions.get(sa)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 18.4 }],
      id_verifications: [{ status: 'Approved', date_of_birth: '2000-01-01' }],
      face_matches: [{ status: 'Approved' }],
    };
    expect((await webhook(sa)).statusCode).toBe(200);
    expect(await profileRow(a.profileId)).toMatchObject({ age_assurance: 'verified' });

    const b = await fanToken(t.key);
    const sb = await sessionOf((await start(b.token)).json().data.verification_id);
    didit.sessions.get(sb)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 15.1 }],
    };
    expect((await webhook(sb)).statusCode).toBe(200);
    expect(await profileRow(b.profileId)).toMatchObject({ age_assurance: 'self' });
    expect((await latest(b.token)).json().data).toMatchObject({ status: 'review', method: null });

    const usage = await meter.read(new Date().toISOString().slice(0, 7));
    expect(usage.find((u) => u.tenantId === t.id && u.metric === 'age_checks_document')?.value).toBe(1);
    expect(usage.find((u) => u.tenantId === t.id && u.metric === 'age_checks_estimate')?.value).toBe(1);
  });

  it('só documento (#1842): sem consentimento do rosto, workflow próprio, vale como documento', async () => {
    const t = await tenantKey('idade-doc', ['core_data', 'live_chat', 'age_verification'], null);
    const fan = await fanToken(t.key);
    // sem a política de privacidade do cliente (#1113): nenhum caminho, e o início não abre nem cobra
    expect((await latest(fan.token)).json()).toEqual({
      methods: [],
      available_in_country: true,
      // aviso v2 (#1855): quem oferece; sem a política gravada, null
      client: { name: 'idade-doc', privacy_url: null },
      data: null,
    });
    const before = didit.sessions.size;
    const blocked = await start(fan.token, { returnUrl: 'https://cliente.test/volta', method: 'document' });
    expect(blocked.statusCode).toBe(503);
    expect(didit.sessions.size).toBe(before);
    await sql`update api.tenant set privacy_url = 'https://idade-doc.test/privacidade' where id = ${t.id}`;
    expect((await latest(fan.token)).json()).toMatchObject({
      methods: ['face', 'document'],
      client: { name: 'idade-doc', privacy_url: 'https://idade-doc.test/privacidade' },
    });
    // o caminho do rosto continua pedindo o consentimento biométrico
    expect(
      (await start(fan.token, { returnUrl: 'https://cliente.test/volta', method: 'face' })).statusCode,
    ).toBe(400);
    const res = await start(fan.token, { returnUrl: 'https://cliente.test/volta', method: 'document' });
    expect(res.statusCode).toBe(201);
    const sid = await sessionOf(res.json().data.verification_id);
    const session = didit.sessions.get(sid)!;
    // nada de biometria: outro workflow e sem consentimento do rosto
    expect(session.workflowId).toBe(DOC_WORKFLOW);
    expect(session.biometric).toBe(false);
    const [row] = await sql`select workflow from fan.age_verification where provider_session_id = ${sid}`;
    expect(row!.workflow).toBe('document');
    session.decision = {
      status: 'Approved',
      id_verifications: [{ status: 'Approved', date_of_birth: '1990-05-01' }],
    };
    expect((await webhook(sid)).json()).toMatchObject({ outcome: 'applied' });
    expect(await profileRow(fan.profileId)).toMatchObject({ age_assurance: 'verified' });
    expect((await latest(fan.token)).json().data).toMatchObject({ status: 'approved', method: 'verified' });
    // o caminho do rosto manda o consentimento e usa o workflow adaptativo
    const other = await fanToken(t.key);
    const face = await sessionOf((await start(other.token)).json().data.verification_id);
    expect(didit.sessions.get(face)).toMatchObject({ workflowId: WORKFLOW, biometric: true });
    // decisão de outro workflow que o da sessão não comprova
    didit.sessions.get(face)!.workflowId = DOC_WORKFLOW;
    didit.sessions.get(face)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 40 }],
    };
    expect((await webhook(face)).statusCode).toBe(200);
    expect(await profileRow(other.profileId)).toMatchObject({ age_assurance: 'self' });
  });

  it('documento com o mesmo id do workflow do rosto não abre (#1842): seria selfie sem consentimento', () => {
    expect(
      diditClientOf({ apiKey: 'k', workflowId: 'wf', documentWorkflowId: 'wf', webhookSecrets: ['s'] })
        ?.hasDocumentWorkflow,
    ).toBe(false);
    expect(
      diditClientOf({ apiKey: 'k', workflowId: 'wf', documentWorkflowId: 'wf-doc', webhookSecrets: ['s'] })
        ?.hasDocumentWorkflow,
    ).toBe(true);
  });

  it('EUA e Canadá (#1857): nada abre nem cobra; religar é mudar a ficha, sem deploy', async () => {
    const t = await tenantKey('idade-llc', ['core_data', 'live_chat', 'age_verification']);
    const before = didit.sessions.size;
    for (const country of ['US', 'CA']) {
      const fan = await fanToken(t.key, { country, locale: 'en' });
      // o widget não oferece: nenhum caminho
      expect((await latest(fan.token)).json()).toEqual({
        methods: [],
        available_in_country: false,
        client: { name: 'idade-llc', privacy_url: 'https://clube.exemplo/privacidade' },
        data: null,
      });
      for (const payload of [
        { returnUrl: 'https://cliente.test/volta', consent },
        { returnUrl: 'https://cliente.test/volta', method: 'document' },
      ]) {
        const res = await start(fan.token, payload);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({
          code: 'FAN_AGE_RESTRICTED',
          age_gate: { reason: 'not_in_country' },
        });
      }
    }
    // nenhuma sessão no provedor, nada medido
    expect(didit.sessions.size).toBe(before);
    expect(
      (await sql`select count(*)::int as n from fan.age_verification where tenant_id = ${t.id}`)[0]!.n,
    ).toBe(0);
    // a Galaxie religa na ficha dos EUA: vale na hora
    await sql`update engage.country_policy set policy = policy || '{"galaxieAgeVerification": true}'::jsonb where country = 'US'`;
    try {
      const fan = await fanToken(t.key, { country: 'US', locale: 'en' });
      expect((await latest(fan.token)).json().methods).toEqual(['face', 'document']);
      expect((await start(fan.token)).statusCode).toBe(201);
    } finally {
      await sql`update engage.country_policy set policy = policy - 'galaxieAgeVerification' where country = 'US'`;
    }
  });

  it('webhook sem assinatura válida, de sessão que não é nossa ou com a referência trocada não muda nada', async () => {
    const t = await tenantKey('idade-c', ['core_data', 'live_chat', 'age_verification']);
    const fan = await fanToken(t.key);
    const sid = await sessionOf((await start(fan.token)).json().data.verification_id);
    didit.sessions.get(sid)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 40 }],
    };
    expect((await webhook(sid, { secret: 'outro' })).statusCode).toBe(401);
    expect((await webhook(sid, { vendorData: 'outra-ref' })).json()).toMatchObject({ outcome: 'unknown' });
    didit.sessions.set('99999999-0000-4000-8000-000000000000', { vendorData: 'x', decision: {} });
    expect((await webhook('99999999-0000-4000-8000-000000000000')).json()).toMatchObject({
      outcome: 'unknown',
    });
    expect(await profileRow(fan.profileId)).toMatchObject({ age_assurance: 'self' });
  });

  it('sem o módulo 403, menor não faz, consentimento no corpo é obrigatório e o dia tem limite', async () => {
    const without = await tenantKey('idade-d', ['core_data', 'live_chat']);
    expect((await start((await fanToken(without.key)).token)).statusCode).toBe(403);
    const t = await tenantKey('idade-e', ['core_data', 'live_chat', 'age_verification']);
    expect((await start((await fanToken(t.key, { ageBand: 'under13' })).token)).statusCode).toBe(403);
    // 13 a 17: a verificação comprova 18+ e não muda a faixa; o menor não passa o rosto à toa
    for (const ageBand of ['13', '14_15', '16_17'])
      expect((await start((await fanToken(t.key, { ageBand })).token)).statusCode).toBe(403);
    const fan = await fanToken(t.key);
    expect((await start(fan.token, { returnUrl: 'https://cliente.test/volta' })).statusCode).toBe(400);
    expect((await start(fan.token, { returnUrl: 'http://cliente.test', consent })).statusCode).toBe(400);
    // em paralelo: o limite vale sob a trava, nem uma a mais
    const codes = (await Promise.all(Array.from({ length: 7 }, () => start(fan.token)))).map(
      (r) => r.statusCode,
    );
    expect(codes.filter((c) => c === 201)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
    expect((await latest(fan.token)).json().data).toMatchObject({ status: 'pending' });
  });

  it('só origem e caminho do returnUrl vão ao provedor', async () => {
    const t = await tenantKey('idade-g', ['core_data', 'live_chat', 'age_verification']);
    const fan = await fanToken(t.key);
    const res = await start(fan.token, {
      returnUrl: 'https://cliente.test/volta?email=a%40b.test&token=x#perfil',
      consent,
    });
    expect(res.statusCode).toBe(201);
    const sid = await sessionOf(res.json().data.verification_id);
    expect(didit.sessions.get(sid)?.callback).toBe('https://cliente.test/volta');
  });

  it('a varredura expira a pendente vencida e apaga no provedor o que ficou decidido sem apagar', async () => {
    const t = await tenantKey('idade-h', ['core_data', 'live_chat', 'age_verification']);
    const fan = await fanToken(t.key);
    const a = await start(fan.token);
    const b = await start(fan.token);
    const sidA = await sessionOf(a.json().data.verification_id);
    const sidB = await sessionOf(b.json().data.verification_id);
    await sql`update fan.age_verification set expires_at = now() - interval '1 hour' where provider_session_id = ${sidA}`;
    // decidida e não apagada (o apagamento logo depois do webhook falhou)
    await sql`update fan.age_verification set status = 'declined', decided_at = now() where provider_session_id = ${sidB}`;
    const client = new DiditClient(
      { apiKey: 'chave-didit', workflowId: WORKFLOW, baseUrl: 'https://didit.test' },
      fakeFetch,
    );
    const r = await sweepAgeVerifications(db, client, new Date());
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect(didit.deleted).toEqual(expect.arrayContaining([sidA, sidB]));
    const rows = (await sql`select provider_session_id, status, purged_at from fan.age_verification
      where provider_session_id in (${sidA}, ${sidB})`) as unknown as Array<{
      provider_session_id: string;
      status: string;
      purged_at: Date | null;
    }>;
    expect(rows.every((x) => x.purged_at !== null)).toBe(true);
    expect(rows.find((x) => x.provider_session_id === sidA)?.status).toBe('expired');
  });

  it('soma que falhou no medidor fica pendente e a varredura soma depois, uma vez só', async () => {
    const t = await tenantKey('idade-i', ['core_data', 'live_chat', 'age_verification']);
    const fan = await fanToken(t.key);
    const res = await start(fan.token);
    const sid = await sessionOf(res.json().data.verification_id);
    await sql`update fan.age_verification set status = 'declined', path = 'document', decided_at = now()
      where provider_session_id = ${sid}`;
    const broken = {
      add: async () => {
        throw new Error('valkey fora');
      },
    } as unknown as MemoryModuleUsageMeter;
    expect(await meterPending(db, broken, new Date())).toMatchObject({ metered: 0 });
    const [row] =
      (await sql`select metered_at from fan.age_verification where provider_session_id = ${sid}`) as unknown as [
        { metered_at: Date | null },
      ];
    expect(row.metered_at).toBeNull();
    const month = new Date().toISOString().slice(0, 7);
    const doc = async () =>
      (await meter.read(month)).find((u) => u.tenantId === t.id && u.metric === 'age_checks_document')?.value;
    expect((await meterPending(db, meter, new Date())).metered).toBeGreaterThanOrEqual(1);
    expect(await doc()).toBe(1);
    await meterPending(db, meter, new Date());
    expect(await doc()).toBe(1);
  });

  it('o cliente não manda comprovação com o prefixo da Galaxie', async () => {
    const t = await tenantKey('idade-f', ['core_data', 'live_chat']);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/fans/tokens',
      headers: { 'x-galaxie-key': t.key },
      payload: {
        externalAccountId: 'acc_x',
        externalProfileId: 'prof_x',
        nickname: 'Torcedor_x',
        ageBand: '18plus',
        country: 'BR',
        locale: 'pt-BR',
        ageAssurance: { method: 'verified', at: '2026-11-01', provider: 'galaxie:didit' },
      },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('estimativa de idade do responsável no Brasil (#1108)', () => {
  const ask = (token: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/fans/me/guardian-consent',
      headers: { authorization: `Bearer ${token}` },
      payload: { guardianEmail: 'mae@exemplo.com.br' },
    });
  const pagePost = (action: string, payload: object) =>
    app.inject({ method: 'POST', url: `/v1/guardian-consent/${action}`, payload });
  const secretOf = (mail: GuardianMail | undefined) => /#([A-Za-z0-9_-]{43})/.exec(mail?.text ?? '')![1]!;
  const grant = (token: string) =>
    pagePost('decide', {
      token,
      decision: 'grant',
      features: ['read'],
      declaration: { legalGuardian: true, adult: true },
      textVersion: GUARDIAN_TEXT_VERSION,
    });
  const verify = (token: string) =>
    pagePost('verify', { token, consent: { givenAt: new Date().toISOString(), textVersion: 'v1' } });
  const teen = async (key: string) => {
    const fan = await fanToken(key, { ageBand: '14_15' });
    expect((await ask(fan.token)).statusCode).toBe(201);
    return { ...fan, secret: secretOf(outbox.at(-1)) };
  };

  it('aprovada: o mesmo link autoriza, a prova diz a estimativa, cobra o cliente e o Perfil não muda', async () => {
    const t = await tenantKey('guardiao-br', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
      method: 'estimated',
      verification: 'required',
    });
    expect((await grant(fan.secret)).statusCode).toBe(409);

    const res = await verify(fan.secret);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.url).toMatch(/^https:\/\//);
    const [row] = await sql`select id, provider_session_id from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId}`;
    const session = didit.sessions.get(row!.provider_session_id)!;
    // o provedor recebe só a página, nunca o segredo do link
    // a volta do provedor abre a página no idioma do pedido (#1983)
    expect(session.callback).toBe(`${GUARDIAN_PAGE}?lang=pt`);
    expect(session.vendorData).toBe(row!.id);

    session.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 41 }],
      face_matches: null,
    };
    const before = await profileRow(fan.profileId);
    expect((await webhook(row!.provider_session_id)).json()).toMatchObject({ outcome: 'applied' });
    expect(await profileRow(fan.profileId)).toEqual(before);
    expect((await pagePost('view', { token: fan.secret })).json().data.verification).toBe('done');
    // já aprovada: não abre outra (nem cobra de novo)
    expect((await verify(fan.secret)).statusCode).toBe(409);

    expect((await grant(fan.secret)).json().data.decision).toBe('granted');
    const [consent] = await sql`select method, method_provider from fan.guardian_consent
      where profile_id = ${fan.profileId}`;
    expect(consent).toEqual({ method: 'estimated', method_provider: 'galaxie:didit' });
    // a auditoria diz o mesmo que a prova
    const [granted] = await sql`select rules from engage.moderation_audit
      where subject_profile_id = ${fan.profileId} and action = 'guardian.granted'`;
    expect(granted!.rules).toMatchObject({ method: 'estimated', provider: 'galaxie:didit' });
    const usage = await meter.read(new Date().toISOString().slice(0, 7));
    expect(usage.find((u) => u.tenantId === t.id && u.metric === 'age_checks_estimate')?.value).toBe(1);
    // a estimativa do responsável não aparece como verificação do torcedor
    expect((await latest(fan.token)).json().data).toBeNull();
    await waitPurge(row!.provider_session_id);
    expect(didit.deleted).toContain(row!.provider_session_id);
  });

  it('só documento (#1842): o responsável que recusa o rosto também confirma a idade', async () => {
    const t = await tenantKey('guardiao-br-doc', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    expect((await pagePost('view', { token: fan.secret })).json().data.verification_methods).toEqual([
      'face',
      'document',
    ]);
    // o rosto sem consentimento não abre
    expect((await pagePost('verify', { token: fan.secret, method: 'face' })).statusCode).toBe(400);
    const res = await pagePost('verify', { token: fan.secret, method: 'document' });
    expect(res.statusCode).toBe(201);
    const [row] = await sql`select provider_session_id, workflow from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId}`;
    expect(row!.workflow).toBe('document');
    const session = didit.sessions.get(row!.provider_session_id)!;
    expect(session).toMatchObject({ workflowId: DOC_WORKFLOW, biometric: false });
    session.decision = {
      status: 'Approved',
      id_verifications: [{ status: 'Approved', date_of_birth: '1980-02-02' }],
    };
    expect((await webhook(row!.provider_session_id)).json()).toMatchObject({ outcome: 'applied' });
    const view = (await pagePost('view', { token: fan.secret })).json().data;
    expect(view).toMatchObject({ verification: 'done', verification_methods: [] });
    expect((await grant(fan.secret)).json().data.decision).toBe('granted');
    // o pedido guarda que a idade veio do documento (a prova ainda diz o método da ficha; fica com o advogado, #1113)
    const [request] =
      await sql`select verified_method from fan.guardian_request where profile_id = ${fan.profileId}`;
    expect(request!.verified_method).toBe('verified');
  });

  it('recusada não libera; até 3 estimativas por pedido', async () => {
    const t = await tenantKey('guardiao-br-recusa', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    expect((await verify(fan.secret)).statusCode).toBe(201);
    const [row] = await sql`select provider_session_id from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId}`;
    didit.sessions.get(row!.provider_session_id)!.decision = {
      status: 'Declined',
      liveness_checks: [{ status: 'Approved', age_estimation: 15 }],
      face_matches: null,
    };
    await webhook(row!.provider_session_id);
    // #1751: a página sabe que a última foi recusada e quantas tentativas sobram
    expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
      verification: 'required',
      estimation: { last: 'declined', attempts_left: 2 },
    });
    expect((await grant(fan.secret)).statusCode).toBe(409);
    expect((await verify(fan.secret)).statusCode).toBe(201);
    expect((await verify(fan.secret)).statusCode).toBe(201);
    // sem tentativa sobrando, mas a última ainda sem decisão: a página continua esperando
    expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
      verification: 'required',
      estimation: { last: 'pending', attempts_left: 0 },
    });
    // o limite por pedido não zera: 409, sem Retry-After de um dia
    const over = await verify(fan.secret);
    expect(over.statusCode).toBe(409);
    expect(over.headers['retry-after']).toBeUndefined();
    const [last] = await sql`select provider_session_id from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId}
      order by created_at desc, id desc limit 1`;
    didit.sessions.get(last!.provider_session_id)!.decision = {
      status: 'Declined',
      liveness_checks: [{ status: 'Approved', age_estimation: 15 }],
      face_matches: null,
    };
    await webhook(last!.provider_session_id);
    // a segunda ainda está sem decisão: vale mais que a recusa da terceira (o webhook ainda pode aprovar)
    expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
      verification: 'required',
      estimation: { last: 'pending', attempts_left: 0 },
    });
    const [second] = await sql`select provider_session_id from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId} and status = 'pending'`;
    didit.sessions.get(second!.provider_session_id)!.decision = {
      status: 'Declined',
      liveness_checks: [{ status: 'Approved', age_estimation: 15 }],
      face_matches: null,
    };
    await webhook(second!.provider_session_id);
    // todas recusadas e sem tentativa: só resta não autorizar
    expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
      verification: 'unavailable',
      estimation: { last: 'declined', attempts_left: 0 },
    });
  });

  it('aprovada depois da recusa do responsável, ou com menos de 18 estimados, não marca o pedido', async () => {
    const t = await tenantKey('guardiao-br-tarde', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    expect((await verify(fan.secret)).statusCode).toBe(201);
    const [row] = await sql`select provider_session_id from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId}`;
    // menos de 18 estimados não confirma a idade, mesmo aprovada
    const session = didit.sessions.get(row!.provider_session_id)!;
    session.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 16 }],
      face_matches: null,
    };
    await webhook(row!.provider_session_id);
    expect((await pagePost('view', { token: fan.secret })).json().data.verification).toBe('required');

    // o responsável nega; a aprovação que chega depois não reabre nada
    expect((await verify(fan.secret)).statusCode).toBe(201);
    const [second] = await sql`select provider_session_id from fan.age_verification
      where guardian_request_id is not null and profile_id = ${fan.profileId} and status = 'pending'`;
    expect(
      (await pagePost('decide', { token: fan.secret, decision: 'deny', textVersion: GUARDIAN_TEXT_VERSION }))
        .statusCode,
    ).toBe(200);
    didit.sessions.get(second!.provider_session_id)!.decision = {
      status: 'Approved',
      liveness_checks: [{ status: 'Approved', age_estimation: 44 }],
      face_matches: null,
    };
    await webhook(second!.provider_session_id);
    const [req] =
      await sql`select status, verified_at from fan.guardian_request where profile_id = ${fan.profileId}`;
    expect(req).toEqual({ status: 'denied', verified_at: null });
    expect((await verify(fan.secret)).statusCode).not.toBe(201);
  });

  it('país sem a verificação da Galaxie (#1857): a página diz indisponível e nada abre', async () => {
    const t = await tenantKey('guardiao-br-off', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    const before = didit.sessions.size;
    await sql`update engage.country_policy set policy = policy || '{"galaxieAgeVerification": false}'::jsonb where country = 'BR'`;
    try {
      expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
        verification: 'unavailable',
        verification_methods: [],
        privacy_url: 'https://clube.exemplo/privacidade',
      });
      const res = await verify(fan.secret);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ age_gate: { reason: 'not_in_country' } });
      expect(didit.sessions.size).toBe(before);
    } finally {
      await sql`update engage.country_policy set policy = policy - 'galaxieAgeVerification' where country = 'BR'`;
    }
    // religada (ficha sem o campo, Ltda): volta a pedir a estimativa
    expect((await pagePost('view', { token: fan.secret })).json().data.verification).toBe('required');
  });

  it('cliente tirou a política de privacidade com o link aberto: negar vale, estimar e autorizar não (#1113)', async () => {
    const t = await tenantKey('guardiao-br-sem-politica', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    await sql`update api.tenant set privacy_url = null where id = ${t.id}`;
    const before = didit.sessions.size;
    expect((await pagePost('view', { token: fan.secret })).json().data).toMatchObject({
      verification: 'unavailable',
      verification_methods: [],
      privacy_url: null,
    });
    expect((await verify(fan.secret)).statusCode).toBe(503);
    expect((await grant(fan.secret)).statusCode).toBe(503);
    expect(didit.sessions.size).toBe(before);
    const denied = await pagePost('decide', {
      token: fan.secret,
      decision: 'deny',
      textVersion: GUARDIAN_TEXT_VERSION,
    });
    expect(denied.json().data.decision).toBe('denied');
  });

  it('expurgo de 30 dias espera a estimativa ser apagada na Didit e medida (#1113)', async () => {
    const t = await tenantKey('guardiao-br-expurgo', ['core_data', 'live_chat', 'age_verification']);
    const fan = await teen(t.key);
    expect((await verify(fan.secret)).statusCode).toBe(201);
    const vencido = new Date(Date.now() + GUARDIAN_LINK_TTL_MS + 1_000);
    await expireGuardianRequests(db, vencido);
    const depois = new Date(vencido.getTime() + GUARDIAN_STALE_PURGE_MS + 60_000);
    const requests = async () =>
      (await sql`select count(*)::int as n from fan.guardian_request where profile_id = ${fan.profileId}`)[0]!
        .n;
    // a sessão no provedor ainda não foi apagada: o pedido (e a estimativa) ficam
    await purgeStaleGuardianRequests(db, depois);
    expect(await requests()).toBe(1);
    await sql`update fan.age_verification set purged_at = now() where profile_id = ${fan.profileId}`;
    await purgeStaleGuardianRequests(db, depois);
    expect(await requests()).toBe(0);
  });

  it('cliente sem o módulo: só negar', async () => {
    const t = await tenantKey('guardiao-br-sem', ['core_data', 'live_chat']);
    const fan = await teen(t.key);
    expect((await pagePost('view', { token: fan.secret })).json().data.verification).toBe('unavailable');
    expect((await verify(fan.secret)).statusCode).toBe(403);
    expect((await grant(fan.secret)).statusCode).toBe(409);
  });
});
