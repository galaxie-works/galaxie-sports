import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GUARDIAN_LINK_TTL_MS, GUARDIAN_STALE_PURGE_MS, GUARDIAN_TEXT_VERSION } from '@galaxie/engage';
import { closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import type { GuardianMail } from '../src/guardian/mailer.js';
import {
  activeConsentByToken,
  changeGuardianSettings,
  expireGuardianRequests,
  purgeStaleGuardianRequests,
} from '../src/guardian/service.js';
import { localDayMinute } from '../src/engage/daily-usage.js';
import { buildServer } from '../src/server.js';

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
const CONTACT_KEY = ['chave', 'contato', 'responsavel', 'teste', 'longa'].join('-');
const PAGE = 'https://plataforma.test/guardian';

let pg: postgres.Sql;
let sql: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let clock = Date.now();

/** E-mails que "saíram"; `fail` faz o próximo envio falhar. */
const outbox: GuardianMail[] = [];
const mailer = {
  fail: false,
  async send(mail: GuardianMail) {
    if (this.fail) {
      this.fail = false;
      throw new Error('smtp fora');
    }
    outbox.push(mail);
  },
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
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
    guardian: { contactKey: CONTACT_KEY, mailer, pageUrl: PAGE },
    now: () => new Date(clock),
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
  modules: string[] = ['core_data', 'live_chat'],
  privacyUrl: string | null = 'https://clube.exemplo/privacidade',
): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: `Clube ${slug}`, plan: 'enterprise', modules },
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
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
      nickname: `Torcedor_${fanSeq}`,
      ageBand: '16_17',
      country: 'MX',
      locale: 'es-MX',
      ...extra,
    },
  });
  expect(res.statusCode).toBe(201);
  return { token: res.json().data.token as string, profileId: res.json().data.profile_id as string };
}

const ask = (token: string, payload: object = { guardianEmail: 'Mama@Ejemplo.com' }) =>
  app.inject({
    method: 'POST',
    url: '/v1/fans/me/guardian-consent',
    headers: { authorization: `Bearer ${token}` },
    payload,
  });
const latest = (token: string) =>
  app.inject({
    method: 'GET',
    url: '/v1/fans/me/guardian-consent',
    headers: { authorization: `Bearer ${token}` },
  });
const view = (token: string) =>
  app.inject({ method: 'POST', url: '/v1/guardian-consent/view', payload: { token } });
const decide = (payload: object) =>
  app.inject({ method: 'POST', url: '/v1/guardian-consent/decide', payload });
const revoke = (token: string) =>
  app.inject({ method: 'POST', url: '/v1/guardian-consent/revoke', payload: { token } });
const settings = (payload: object) =>
  app.inject({ method: 'POST', url: '/v1/guardian-consent/settings', payload });
const revokeMine = (token: string) =>
  app.inject({
    method: 'DELETE',
    url: '/v1/fans/me/guardian-consent',
    headers: { authorization: `Bearer ${token}` },
  });
const wallet = (token: string) =>
  app.inject({ method: 'GET', url: '/v1/fans/me/wallet', headers: { authorization: `Bearer ${token}` } });

const linkSecret = (mail: GuardianMail | undefined) => {
  const m = /#([A-Za-z0-9_-]{43})/.exec(mail?.text ?? '');
  expect(m).not.toBeNull();
  return m![1]!;
};
const grant = (secret: string, extra: object = {}) =>
  decide({
    token: secret,
    decision: 'grant',
    features: ['read', 'predict'],
    declaration: { legalGuardian: true, adult: true },
    textVersion: GUARDIAN_TEXT_VERSION,
    ...extra,
  });

describe('autorização do responsável pelo fluxo da Galaxie (#1108)', () => {
  it('pede, o responsável lê e autoriza; o portão libera e a prova fica gravada', async () => {
    const t = await tenantKey('guardiao-ok');
    const fan = await fanToken(t.key);
    // antes: o México pede a autorização abaixo de 18
    expect((await wallet(fan.token)).json().age_gate).toEqual({
      reason: 'guardian_consent',
      next: 'guardian_consent',
    });

    const res = await ask(fan.token);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe('pending');
    const mail = outbox.at(-1)!;
    expect(mail.to).toBe('mama@ejemplo.com');
    expect(mail.subject).toContain('Clube guardiao-ok');
    // o e-mail não leva o Apelido do adolescente
    expect(mail.text).not.toContain('Torcedor_');
    const secret = linkSecret(mail);
    // o link abre a página no idioma do pedido, não no do navegador (#1983)
    expect(mail.text).toContain(`${PAGE}?lang=es#${secret}`);

    // o e-mail nunca fica gravado em claro
    const [req] = await sql`select * from fan.guardian_request where profile_id = ${fan.profileId}`;
    expect(JSON.stringify(req)).not.toContain('ejemplo');
    expect(req!.contact_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(req!.token_hash).not.toBe(secret);

    const page = await view(secret);
    expect(page.statusCode).toBe(200);
    expect(page.json().data).toMatchObject({
      client: 'Clube guardiao-ok',
      country: 'MX',
      method: 'self_declared',
      text_version: GUARDIAN_TEXT_VERSION,
    });

    expect((await grant(secret)).json().data.decision).toBe('granted');
    expect((await latest(fan.token)).json().data.status).toBe('granted');
    // o portão relê o Perfil na hora (cache invalidado)
    expect((await wallet(fan.token)).statusCode).toBe(200);

    const [consent] = await sql`select * from fan.guardian_consent where profile_id = ${fan.profileId}`;
    expect(consent).toMatchObject({
      country: 'MX',
      text_version: GUARDIAN_TEXT_VERSION,
      features: ['read', 'predict'],
      method: 'self_declared',
      method_provider: null,
      contact_hash: req!.contact_hash,
    });
    const [profile] = await sql`select guardian_status, guardian_consent_id, guardian_features
      from fan.profile where id = ${fan.profileId}`;
    expect(profile).toEqual({
      guardian_status: 'granted',
      guardian_consent_id: `galaxie:${consent!.id}`,
      guardian_features: ['read', 'predict'],
    });

    // decidir é uma vez só; depois o link só mostra a autorização em vigor, para revogar (#1112)
    const manage = await view(secret);
    expect(manage.statusCode).toBe(200);
    expect(manage.json().data).toMatchObject({
      status: 'granted',
      verification: 'not_needed',
      granted: { features: ['read', 'predict'] },
    });
    expect((await grant(secret)).statusCode).toBe(404);
    // a prova é só inserção
    await expect(
      sql`update fan.guardian_consent set features = '{read}' where id = ${consent!.id}`,
    ).rejects.toThrow(/só inserção/);
    // apagar o pedido direto não leva a prova junto (só a exclusão do Perfil ou do cliente apaga)
    await expect(sql`delete from fan.guardian_request where id = ${req!.id}`).rejects.toThrow(/foreign key/);
    // o próximo token do cliente, sem o bloco `guardian`, não desfaz a autorização da Galaxie
    const again = await fanToken(t.key, {
      externalAccountId: `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
    });
    expect(again.profileId).toBe(fan.profileId);
    expect((await wallet(again.token)).statusCode).toBe(200);
    // já autorizado: não pede de novo
    expect((await ask(fan.token)).statusCode).toBe(409);
  });

  it('o revoked explícito do cliente desfaz a autorização da Galaxie', async () => {
    const t = await tenantKey('guardiao-revoga');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    expect((await grant(linkSecret(outbox.at(-1)))).statusCode).toBe(200);
    const revoked = await fanToken(t.key, {
      externalAccountId: `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
      guardian: { status: 'revoked' },
    });
    const [profile] = await sql`select guardian_status, guardian_consent_id, guardian_features
      from fan.profile where id = ${revoked.profileId}`;
    expect(profile).toEqual({
      guardian_status: 'revoked',
      guardian_consent_id: null,
      guardian_features: null,
    });
    expect((await wallet(revoked.token)).json().age_gate.reason).toBe('guardian_consent');
    // a revogação do cliente fica registrada como prova (#1112)
    const rows =
      await sql`select revoked_by from fan.guardian_revocation where profile_id = ${revoked.profileId}`;
    expect(rows.map((r) => r.revoked_by)).toEqual(['client']);
  });

  it('o responsável revoga pelo mesmo link; fica a prova e o portão fecha na hora (#1112)', async () => {
    const t = await tenantKey('guardiao-revoga-link');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    const secret = linkSecret(outbox.at(-1));
    // pedido aberto: revogar não vale
    expect((await revoke(secret)).statusCode).toBe(404);
    expect((await grant(secret)).statusCode).toBe(200);
    expect((await wallet(fan.token)).statusCode).toBe(200);

    const res = await revoke(secret);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.revoked).toBe(true);
    expect((await wallet(fan.token)).json().age_gate.reason).toBe('guardian_consent');
    const [profile] = await sql`select guardian_status, guardian_consent_id, guardian_features
      from fan.profile where id = ${fan.profileId}`;
    expect(profile).toEqual({
      guardian_status: 'revoked',
      guardian_consent_id: null,
      guardian_features: null,
    });
    const [consent] = await sql`select id from fan.guardian_consent where profile_id = ${fan.profileId}`;
    const [rev] = await sql`select * from fan.guardian_revocation where profile_id = ${fan.profileId}`;
    expect(rev).toMatchObject({ consent_id: consent!.id, revoked_by: 'guardian' });
    const [audit] = await sql`select actor from engage.moderation_audit
      where subject_profile_id = ${fan.profileId} and action = 'guardian.revoked'`;
    expect(audit).toMatchObject({ actor: 'galaxie:guardian-consent:guardian' });
    // a prova é só inserção
    await expect(
      sql`update fan.guardian_revocation set revoked_by = 'fan' where id = ${rev!.id}`,
    ).rejects.toThrow(/só inserção/);
    // revogada, o link deixa de valer e a página avisa que acabou (#1983); o adolescente pode pedir de novo
    expect((await view(secret)).statusCode).toBe(409);
    expect((await revoke(secret)).statusCode).toBe(404);
    expect((await ask(fan.token)).statusCode).toBe(201);

    // o servidor do cliente lê a prova: autorização, revogação e nada do e-mail
    const proofUrl = `/v1/fans/acc_${fanSeq}/profiles/prof_${fanSeq}/guardian-consent`;
    const proof = await app.inject({ method: 'GET', url: proofUrl, headers: { 'x-galaxie-key': t.key } });
    expect(proof.statusCode).toBe(200);
    expect(proof.json().data.consents).toHaveLength(1);
    expect(proof.json().data.consents[0]).toMatchObject({
      consent_id: consent!.id,
      country: 'MX',
      text_version: GUARDIAN_TEXT_VERSION,
      features: ['read', 'predict'],
      method: 'self_declared',
      age_confirmed_at: null,
      revoked: { by: 'guardian' },
      active: false,
    });
    expect(proof.json().data.denials).toEqual([]);
    expect(proof.body).not.toMatch(/ejemplo|contact|hash/i);
    // nunca pelo token do torcedor
    const asFan = await app.inject({
      method: 'GET',
      url: proofUrl,
      headers: { authorization: `Bearer ${fan.token}` },
    });
    expect(asFan.statusCode).toBe(401);
  });

  it('a prova diz qual autorização vale; a troca de país a derruba; chave sem engajamento ou de outro cliente não lê', async () => {
    const t = await tenantKey('guardiao-prova');
    const fan = await fanToken(t.key);
    const seq = fanSeq;
    await ask(fan.token);
    expect((await grant(linkSecret(outbox.at(-1)))).statusCode).toBe(200);
    const proofUrl = `/v1/fans/acc_${seq}/profiles/prof_${seq}/guardian-consent`;
    const read = (key: string) =>
      app.inject({ method: 'GET', url: proofUrl, headers: { 'x-galaxie-key': key } });
    expect((await read(t.key)).json().data.consents[0]).toMatchObject({ active: true, revoked: null });

    // o cliente troca o país: a autorização da Galaxie cai sem revogação, e a prova diz que não vale mais
    const moved = await app.inject({
      method: 'POST',
      url: '/v1/fans/tokens',
      headers: { 'x-galaxie-key': t.key },
      payload: {
        externalAccountId: `acc_${seq}`,
        externalProfileId: `prof_${seq}`,
        nickname: `Torcedor_${seq}`,
        ageBand: '16_17',
        country: 'AR',
        locale: 'es-AR',
      },
    });
    expect(moved.statusCode).toBe(201);
    expect((await read(t.key)).json().data.consents[0]).toMatchObject({ active: false, revoked: null });

    const other = await tenantKey('guardiao-prova-outro');
    expect((await read(other.key)).statusCode).toBe(404);
    const noEngage = await tenantKey('guardiao-prova-sem', ['core_data']);
    expect((await read(noEngage.key)).statusCode).toBe(403);
  });

  it('painel: o responsável ajusta recursos e limite diário pelo mesmo link (#1111)', async () => {
    const t = await tenantKey('guardiao-painel');
    const fan = await fanToken(t.key);
    const childSeq = fanSeq;
    await ask(fan.token);
    const secret = linkSecret(outbox.at(-1));
    // pedido aberto: ajustar não vale
    expect((await settings({ token: secret, features: ['read'], dailyMinutes: 60 })).statusCode).toBe(404);
    expect((await grant(secret)).statusCode).toBe(200);
    // nasce com 2 horas por dia (decisão do Wagner)
    expect((await view(secret)).json().data.granted).toMatchObject({
      features: ['read', 'predict'],
      daily_minutes: 120,
    });
    // resumo para o responsável: só números
    expect((await view(secret)).json().data.granted.summary).toEqual({
      points: 0,
      achievements: 0,
      predictions_7d: 0,
      reports_received_30d: 0,
      reports_made_30d: 0,
      active_sanctions: 0,
      // nasce com o limite de 2 horas: os minutos de hoje aparecem ao lado
      used_minutes_today: 0,
    });
    const startsAt = new Date(clock - 3_600_000);
    await sql`insert into fan.wallet (tenant_id, profile_id, program_country, points)
      values (${t.id}, ${fan.profileId}, 'MX', 40)`;
    await sql`insert into engage.moderation_sanction
      (tenant_id, profile_id, level, hidden, scope, reason, decided_by, decided_by_kind, starts_at, ends_at, purge_at)
      values
      (${t.id}, ${fan.profileId}, 'mute', false, 'tenant', 'ofensa', 'mod1', 'person', ${startsAt},
        ${new Date(clock + 86_400_000)}, ${new Date(clock + 90 * 86_400_000)}),
      (${t.id}, ${fan.profileId}, 'mute', true, 'tenant', 'flood', 'mod1', 'person', ${startsAt},
        ${new Date(clock + 86_400_000)}, ${new Date(clock + 90 * 86_400_000)}),
      (${t.id}, ${fan.profileId}, 'mute', false, 'tenant', 'antiga', 'mod1', 'person', ${new Date(clock - 3 * 86_400_000)},
        ${new Date(clock - 86_400_000)}, ${new Date(clock + 90 * 86_400_000)})`;
    // o silêncio oculto e a punição que já acabou não aparecem
    expect((await view(secret)).json().data.granted.summary).toMatchObject({
      points: 40,
      active_sanctions: 1,
    });
    // denúncias: recebidas e feitas, só a contagem (decisão do Wagner)
    const other = await fanToken(t.key);
    const report = (token: string, targetId: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/moderation/reports',
        headers: { authorization: `Bearer ${token}` },
        payload: { targetType: 'profile', targetId, module: 'profile', reason: 'spam' },
      });
    expect((await report(other.token, fan.profileId)).statusCode).toBe(201);
    expect((await report(fan.token, other.profileId)).statusCode).toBe(201);
    expect((await view(secret)).json().data.granted.summary).toMatchObject({
      reports_received_30d: 1,
      reports_made_30d: 1,
    });
    // punição estendida à Conta, dada em outro Perfil dela, também vale para o adolescente
    const sibling = await fanToken(t.key, { externalAccountId: `acc_${childSeq}` });
    const [owner] = await sql<{ account_id: string }[]>`select account_id from fan.profile
      where id = ${fan.profileId}`;
    const accountId = owner!.account_id;
    await sql`insert into engage.moderation_sanction
      (tenant_id, profile_id, account_id, level, hidden, scope, reason, decided_by, decided_by_kind, starts_at, purge_at)
      values (${t.id}, ${sibling.profileId}, ${accountId}, 'ban', false, 'tenant', 'abuso', 'mod1', 'person',
        ${startsAt}, ${new Date(clock + 90 * 86_400_000)})`;
    expect((await view(secret)).json().data.granted.summary.active_sanctions).toBe(2);

    // o link não tem prazo: recurso fora do que foi autorizado pede uma autorização nova
    const beyond = await settings({ token: secret, features: ['predict', 'ranking'], dailyMinutes: 60 });
    expect(beyond.statusCode).toBe(400);
    expect((await view(secret)).json().data.granted).toMatchObject({
      features: ['read', 'predict'],
      authorized_features: ['read', 'predict'],
      daily_minutes: 120,
    });

    const res = await settings({ token: secret, features: ['read'], dailyMinutes: 60 });
    expect(res.statusCode).toBe(200);
    // `read` fica sempre
    expect(res.json().data).toEqual({ features: ['read'], daily_minutes: 60 });
    // religar o que foi autorizado vale
    expect((await settings({ token: secret, features: ['predict'], dailyMinutes: 60 })).json().data).toEqual({
      features: ['read', 'predict'],
      daily_minutes: 60,
    });
    // o mesmo ajuste de novo não grava nada
    expect((await settings({ token: secret, features: ['predict'], dailyMinutes: 60 })).statusCode).toBe(200);
    const [profile] = await sql`select guardian_features, guardian_daily_minutes
      from fan.profile where id = ${fan.profileId}`;
    expect(profile).toEqual({ guardian_features: ['read', 'predict'], guardian_daily_minutes: 60 });
    // o histórico começa na autorização (limite padrão) e vai na prova
    const rows = await sql`select features, daily_minutes from fan.guardian_setting
      where profile_id = ${fan.profileId} order by changed_at`;
    expect(rows).toEqual([
      { features: ['read', 'predict'], daily_minutes: 120 },
      { features: ['read'], daily_minutes: 60 },
      { features: ['read', 'predict'], daily_minutes: 60 },
    ]);
    const seq = childSeq;
    const proof = await app.inject({
      method: 'GET',
      url: `/v1/fans/acc_${seq}/profiles/prof_${seq}/guardian-consent`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(proof.json().data.consents[0].settings).toEqual([
      expect.objectContaining({ features: ['read', 'predict'], daily_minutes: 120 }),
      expect.objectContaining({ features: ['read'], daily_minutes: 60 }),
      expect.objectContaining({ features: ['read', 'predict'], daily_minutes: 60 }),
    ]);
    await expect(sql`delete from fan.guardian_setting where profile_id = ${fan.profileId}`).rejects.toThrow(
      /só inserção/,
    );
    // um pedido com a hora tomada antes do último (pedidos ao mesmo tempo) entra depois dele na prova
    const active = await activeConsentByToken(db, secret);
    expect(
      await changeGuardianSettings(db, active!, { features: ['read'], dailyMinutes: 90, now: new Date(0) }),
    ).toBe('changed');
    const late = await app.inject({
      method: 'GET',
      url: `/v1/fans/acc_${seq}/profiles/prof_${seq}/guardian-consent`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(late.json().data.consents[0].settings.at(-1)).toEqual(
      expect.objectContaining({ features: ['read'], daily_minutes: 90 }),
    );
    // sem limite
    expect((await settings({ token: secret, features: ['read'], dailyMinutes: null })).json().data).toEqual({
      features: ['read'],
      daily_minutes: null,
    });
    // valor fora da lista não vale
    expect((await settings({ token: secret, features: ['read'], dailyMinutes: 45 })).statusCode).toBe(400);
    // revogada, o painel fecha
    expect((await revoke(secret)).statusCode).toBe(200);
    expect((await settings({ token: secret, features: ['read'], dailyMinutes: 60 })).statusCode).toBe(404);
    const [after] = await sql`select guardian_features, guardian_daily_minutes
      from fan.profile where id = ${fan.profileId}`;
    expect(after).toEqual({ guardian_features: null, guardian_daily_minutes: null });
  });

  it('limite diário: passou do limite, só lê até o dia seguinte (#1111)', async () => {
    const t = await tenantKey('guardiao-uso-dia');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    const secret = linkSecret(outbox.at(-1));
    expect((await grant(secret)).statusCode).toBe(200);
    expect(
      (await settings({ token: secret, features: ['read', 'predict'], dailyMinutes: 30 })).statusCode,
    ).toBe(200);
    const predictions = () =>
      app.inject({
        method: 'GET',
        url: '/v1/predictions/open',
        headers: { authorization: `Bearer ${fan.token}` },
      });
    const me = () =>
      app.inject({ method: 'GET', url: '/v1/fans/me', headers: { authorization: `Bearer ${fan.token}` } });
    const before = await predictions();
    expect(before.json().age_gate?.reason).not.toBe('daily_limit');
    const meBefore = (await me()).json().data;
    expect(meBefore.daily_limit).toEqual({ minutes: 30, used_minutes: 1, reached: false });
    expect(meBefore.capabilities).toContain('predict');
    // 31 minutos com atividade hoje, no fuso do México
    const { day, minute } = localDayMinute(clock, 'America/Mexico_City');
    const key = `${keyPrefix}fan-usage:${t.id}:${fan.profileId}:${day}`;
    // na beira: 30 minutos contando o de agora, a próxima ação neste minuto ainda passa
    const others = Array.from({ length: 40 }, (_, i) => String(minute - 100 - i));
    await redis.sadd(key, ...others.slice(0, 29));
    expect((await me()).json().data.daily_limit).toEqual({ minutes: 30, used_minutes: 30, reached: false });
    expect((await predictions()).json().age_gate?.reason).not.toBe('daily_limit');
    // 30 minutos antes, sem o de agora: a próxima ação marca o 31º e o portão recusa, o /me já avisa
    await redis.del(key);
    await redis.sadd(key, ...others.slice(0, 30));
    expect((await me()).json().data.daily_limit).toEqual({ minutes: 30, used_minutes: 30, reached: true });
    await redis.del(key);
    await redis.sadd(key, ...Array.from({ length: 31 }, (_, i) => String(i)));
    const after = await predictions();
    expect(after.statusCode).toBe(403);
    expect(after.json().age_gate).toEqual({ reason: 'daily_limit' });
    // o /me mostra o limite e esconde o que não dá mais, sem gastar minuto
    const meAfter = (await me()).json().data;
    expect(meAfter.daily_limit).toEqual({ minutes: 30, used_minutes: 32, reached: true });
    expect(meAfter.capabilities).toEqual(['read']);
    expect(await redis.scard(key)).toBe(32);
    // ler continua
    expect((await wallet(fan.token)).statusCode).toBe(200);
    // sem limite, volta na hora
    await settings({ token: secret, features: ['read', 'predict'], dailyMinutes: null });
    expect((await predictions()).json().age_gate?.reason).not.toBe('daily_limit');
    expect((await me()).json().data.daily_limit).toBeNull();
    await redis.del(key);
  });

  it('o próprio adolescente revoga; sem autorização da Galaxie dá 404', async () => {
    const t = await tenantKey('guardiao-revoga-fan');
    const fan = await fanToken(t.key);
    expect((await revokeMine(fan.token)).statusCode).toBe(404);
    await ask(fan.token);
    const secret = linkSecret(outbox.at(-1));
    expect((await grant(secret)).statusCode).toBe(200);
    expect((await latest(fan.token)).json().data.status).toBe('granted');
    expect((await revokeMine(fan.token)).statusCode).toBe(200);
    expect((await wallet(fan.token)).json().age_gate.reason).toBe('guardian_consent');
    // o widget lê o último pedido: autorizado e revogado não é mais "já autorizou" (#1909)
    expect((await latest(fan.token)).json().data.status).toBe('revoked');
    const rows =
      await sql`select revoked_by from fan.guardian_revocation where profile_id = ${fan.profileId}`;
    expect(rows.map((r) => r.revoked_by)).toEqual(['fan']);
    // o link do responsável diz que a autorização acabou, em vez de "link inválido" (#1983)
    expect((await view(secret)).statusCode).toBe(409);
    expect((await revokeMine(fan.token)).statusCode).toBe(404);
    // pode pedir de novo na hora
    expect((await ask(fan.token)).statusCode).toBe(201);
    expect((await latest(fan.token)).json().data.status).toBe('pending');
  });

  it('a autorização do cliente no lugar da da Galaxie: o pedido não vale mais e não há o que cancelar (#1909)', async () => {
    const t = await tenantKey('guardiao-cliente');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    expect((await grant(linkSecret(outbox.at(-1)))).statusCode).toBe(200);
    const same = { externalAccountId: `acc_${fanSeq}`, externalProfileId: `prof_${fanSeq}` };
    await fanToken(t.key, { ...same, guardian: { status: 'revoked', linkedAccount: true } });
    const client = await fanToken(t.key, {
      ...same,
      guardian: { status: 'granted', linkedAccount: true, consentId: 'cli-1' },
    });
    expect(client.profileId).toBe(fan.profileId);
    const [profile] =
      await sql`select guardian_status, guardian_consent_id from fan.profile where id = ${fan.profileId}`;
    expect(profile).toMatchObject({ guardian_status: 'granted', guardian_consent_id: 'cli-1' });
    expect((await latest(client.token)).json().data.status).toBe('revoked');
    expect((await revokeMine(client.token)).statusCode).toBe(404);
  });

  it('mudou o país: a autorização da Galaxie cai e o link aberto deixa de valer', async () => {
    const t = await tenantKey('guardiao-pais');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    expect((await grant(linkSecret(outbox.at(-1)))).statusCode).toBe(200);
    const moved = await fanToken(t.key, {
      externalAccountId: `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
      country: 'AR',
      locale: 'es-AR',
    });
    expect(moved.profileId).toBe(fan.profileId);
    const [profile] = await sql`select guardian_status, guardian_consent_id, guardian_features
      from fan.profile where id = ${fan.profileId}`;
    expect(profile).toMatchObject({ guardian_consent_id: null, guardian_features: null });
    expect(profile!.guardian_status).not.toBe('granted');
    // o widget não oferece mais cancelar nem diz "já autorizou" (#1909)
    expect((await latest(moved.token)).json().data.status).toBe('revoked');

    // pedido aberto num país e o Perfil mudou de país antes da decisão: o link não autoriza
    const other = await fanToken(t.key);
    await ask(other.token);
    const secret = linkSecret(outbox.at(-1));
    await fanToken(t.key, {
      externalAccountId: `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
      country: 'AR',
      locale: 'es-AR',
    });
    expect((await grant(secret)).statusCode).toBe(404);
    expect((await latest(other.token)).json().data.status).toBe('expired');
  });

  it('negou: o adolescente vê `denied` e só pede de novo depois de 30 dias', async () => {
    const t = await tenantKey('guardiao-nega');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    const secret = linkSecret(outbox.at(-1));
    expect(
      (await decide({ token: secret, decision: 'deny', textVersion: GUARDIAN_TEXT_VERSION })).statusCode,
    ).toBe(200);
    expect((await latest(fan.token)).json().data.status).toBe('denied');
    expect((await ask(fan.token)).statusCode).toBe(409);
    expect((await wallet(fan.token)).json().age_gate.reason).toBe('guardian_consent');
    const [n] =
      await sql`select count(*)::int as n from fan.guardian_consent where profile_id = ${fan.profileId}`;
    expect(n!.n).toBe(0);
  });

  it('autorizar exige a declaração, ao menos ler e o texto mostrado', async () => {
    const t = await tenantKey('guardiao-regras');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    const secret = linkSecret(outbox.at(-1));
    expect((await grant(secret, { declaration: { legalGuardian: true, adult: false } })).statusCode).toBe(
      400,
    );
    expect((await grant(secret, { features: ['predict'] })).statusCode).toBe(400);
    expect((await grant(secret, { textVersion: 'antigo' })).statusCode).toBe(409);
    // nada disso consumiu o link
    expect((await grant(secret)).statusCode).toBe(200);
  });

  it('pedido novo invalida o link anterior; link vencido não vale', async () => {
    const t = await tenantKey('guardiao-vence');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    const first = linkSecret(outbox.at(-1));
    await ask(fan.token, { guardianEmail: 'papa@ejemplo.com' });
    const second = linkSecret(outbox.at(-1));
    expect((await view(first)).statusCode).toBe(404);
    expect((await view(second)).statusCode).toBe(200);
    clock += GUARDIAN_LINK_TTL_MS + 1_000;
    try {
      expect((await view(second)).statusCode).toBe(404);
      expect((await latest(fan.token)).json().data.status).toBe('expired');
      expect(await expireGuardianRequests(db, new Date(clock))).toBeGreaterThanOrEqual(1);
    } finally {
      clock = Date.now();
    }
  });

  it('pedido ignorado some 30 dias depois de vencer, com o código do e-mail; o negado fica (#1113)', async () => {
    const t = await tenantKey('guardiao-expurgo');
    const ignored = await fanToken(t.key);
    await ask(ignored.token);
    const refused = await fanToken(t.key);
    await ask(refused.token, { guardianEmail: 'avo@exemplo.com.br' });
    expect(
      (
        await decide({
          token: linkSecret(outbox.at(-1)),
          decision: 'deny',
          textVersion: GUARDIAN_TEXT_VERSION,
        })
      ).statusCode,
    ).toBe(200);
    const vencido = new Date(Date.now() + GUARDIAN_LINK_TTL_MS + 1_000);
    await expireGuardianRequests(db, vencido);
    const count = async (profileId: string) =>
      (await sql`select count(*)::int as n from fan.guardian_request where profile_id = ${profileId}`)[0]!.n;
    // ainda dentro dos 30 dias: fica
    await purgeStaleGuardianRequests(db, new Date(vencido.getTime() + GUARDIAN_STALE_PURGE_MS - 60_000));
    expect(await count(ignored.profileId)).toBe(1);
    // passou: o ignorado some, o negado fica (vai na prova)
    expect(
      await purgeStaleGuardianRequests(db, new Date(vencido.getTime() + GUARDIAN_STALE_PURGE_MS + 60_000)),
    ).toBeGreaterThanOrEqual(1);
    expect(await count(ignored.profileId)).toBe(0);
    expect(await count(refused.profileId)).toBe(1);
  });

  it('varredura atrasada: o prazo de 30 dias conta do vencimento do link, não da marcação (#1113)', async () => {
    const t = await tenantKey('guardiao-expurgo-atrasado');
    const fan = await fanToken(t.key);
    await ask(fan.token);
    const [row] = await sql`select expires_at from fan.guardian_request where profile_id = ${fan.profileId}`;
    const venceu = new Date(row!.expires_at as Date);
    // a API ficou parada 20 dias: a varredura só marca o vencido bem depois
    await expireGuardianRequests(db, new Date(venceu.getTime() + 20 * 86_400_000));
    const count = async () =>
      (await sql`select count(*)::int as n from fan.guardian_request where profile_id = ${fan.profileId}`)[0]!
        .n;
    await purgeStaleGuardianRequests(db, new Date(venceu.getTime() + GUARDIAN_STALE_PURGE_MS + 60_000));
    expect(await count()).toBe(0);
  });

  it('sem a política de privacidade do cliente, o pedido não sai (#1113)', async () => {
    const t = await tenantKey('guardiao-sem-politica', ['core_data', 'live_chat'], null);
    const fan = await fanToken(t.key);
    const sent = outbox.length;
    expect((await ask(fan.token)).statusCode).toBe(503);
    expect(outbox.length).toBe(sent);
    await sql`update api.tenant set privacy_url = 'https://clube.exemplo/privacidade' where id = ${t.id}`;
    expect((await ask(fan.token)).statusCode).toBe(201);
  });

  it('limites contra abuso: por Perfil e por contato', async () => {
    const t = await tenantKey('guardiao-limite');
    const a = await fanToken(t.key);
    for (let i = 0; i < 3; i += 1) expect((await ask(a.token)).statusCode).toBe(201);
    expect((await ask(a.token)).statusCode).toBe(429);
    // outro Perfil do mesmo cliente, mesmo contato: o contato já recebeu 3
    const b = await fanToken(t.key);
    expect((await ask(b.token)).statusCode).toBe(429);
    expect((await ask(b.token, { guardianEmail: 'tia@ejemplo.com' })).statusCode).toBe(201);
  });

  it('e-mail que não sai não deixa pedido aberto', async () => {
    const t = await tenantKey('guardiao-smtp');
    const fan = await fanToken(t.key);
    mailer.fail = true;
    expect((await ask(fan.token)).statusCode).toBe(503);
    expect((await latest(fan.token)).json().data.status).toBe('expired');
  });

  it('quem não precisa não pede; Colômbia ouve o menor; Brasil pede estimativa do responsável', async () => {
    const t = await tenantKey('guardiao-paises');
    const adult = await fanToken(t.key, { ageBand: '18plus' });
    expect((await ask(adult.token)).statusCode).toBe(403);
    expect((await ask(adult.token, { guardianEmail: 'nao-e-email' })).statusCode).toBe(400);

    const co = await fanToken(t.key, { country: 'CO', locale: 'es-CO' });
    expect((await ask(co.token)).statusCode).toBe(400);
    expect(
      (
        await ask(co.token, {
          guardianEmail: 'madre@ejemplo.co',
          minorVoice: { wants: 'yes', note: 'quiero' },
        })
      ).statusCode,
    ).toBe(201);
    const [voice] =
      await sql`select minor_voice from fan.guardian_request where profile_id = ${co.profileId}`;
    expect(voice!.minor_voice).toEqual({ wants: 'yes', note: 'quiero' });

    const br = await fanToken(t.key, { country: 'BR', locale: 'pt-BR', ageBand: '14_15' });
    expect((await ask(br.token, { guardianEmail: 'mae@exemplo.com.br' })).statusCode).toBe(201);
    const mail = outbox.at(-1)!;
    expect(mail.subject).toContain('um adolescente pede a sua autorização');
    const secret = linkSecret(mail);
    expect((await view(secret)).json().data).toMatchObject({
      method: 'estimated',
      verification: 'unavailable',
    });
    // sem a estimativa do responsável (aqui sem provedor nem módulo), não autoriza só com a declaração
    expect((await grant(secret)).statusCode).toBe(409);
  });
});
