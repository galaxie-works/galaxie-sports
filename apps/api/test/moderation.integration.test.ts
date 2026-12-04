import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySanction,
  closeDb,
  createDb,
  decideAppeal,
  freezeAgeByDecision,
  listQueue,
  requestAgeProof,
  readAudit,
  runMigrations,
  type Database,
} from '@galaxie/db';
import { sql } from 'drizzle-orm';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { settleAgeProofTimeouts } from '../src/engage/moderation-routes.js';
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

let pg: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  app = buildServer({
    db,
    redis,
    keyPrefix,
    usagePersist: false,
    moduleUsage: false,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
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
  if (db) await closeDb(db);
  await pg.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await pg.end();
});

async function tenantKey(slug: string, modules: string[]): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules },
  });
  expect(res.statusCode).toBe(201);
  return { id: res.json().tenant.id, key: res.json().key.key };
}

const issue = (key: string, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/v1/fans/tokens', headers: { 'x-galaxie-key': key }, payload: body });
const fan = async (key: string, n: number, ageBand = '18plus') => {
  const res = await issue(key, {
    externalAccountId: `acc_${n}`,
    externalProfileId: `prof_${n}`,
    nickname: `Torcedor${n}`,
    ageBand,
    country: 'br',
    locale: 'pt-BR',
    // o Brasil pede comprovação estimada para os recursos sociais (ficha do #1104, portão do #1106)
    ageAssurance: { method: 'estimated', at: '2026-11-01' },
  });
  expect(res.statusCode).toBe(201);
  return { token: res.json().data.token as string, profileId: res.json().data.profile_id as string };
};
const call = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload ? { payload } : {}),
  });
const day = 24 * 3600_000;
/** Mensagem do chat numa sala nova (o alvo da denúncia tem de existir, #1817). */
const chatMessage = async (tenantId: string, profileId: string, visibility = 'public') => {
  const [room] = await db.execute<{ id: string }>(
    sql`insert into chat.room (tenant_id, event_id) values (${tenantId}, gen_random_uuid()) returning id`,
  );
  const [msg] = await db.execute<{ id: string }>(sql`
    insert into chat.message (tenant_id, room_id, profile_id, body, visibility, purge_at)
    values (${tenantId}, ${room!.id}, ${profileId}, 'oi', ${visibility}, now() + interval '30 days') returning id`);
  return { roomId: room!.id, id: msg!.id };
};
const clocks = () => ({
  contentPurgeAt: new Date(Date.now() + 30 * day),
  decisionPurgeAt: new Date(Date.now() + 365 * day),
});

describe('moderação do torcedor (#953)', () => {
  it('denúncia entra na fila, não conta duas vezes e oculta com três denunciantes', async () => {
    const t = await tenantKey('mod-a', ['core_data', 'live_chat']);
    const author = await fan(t.key, 1);
    const reporters = [await fan(t.key, 2), await fan(t.key, 3), await fan(t.key, 4)];
    const msg = await chatMessage(t.id, author.profileId);
    const report = (token: string) =>
      call(token, 'POST', '/v1/moderation/reports', {
        targetType: 'message',
        targetId: msg.id,
        // autor e sala informados pelo torcedor não valem: vêm da mensagem (#1817)
        targetProfileId: reporters[2]!.profileId,
        module: 'chat',
        room: 'jogo-1',
        reason: 'harassment',
        note: 'xingou',
      });
    const first = await report(reporters[0]!.token);
    expect(first.statusCode).toBe(201);
    expect(first.json().data).toMatchObject({ hidden: false, duplicate: false });
    expect((await report(reporters[0]!.token)).json().data.duplicate).toBe(true);
    await report(reporters[1]!.token);
    const third = await report(reporters[2]!.token);
    expect(third.json().data.hidden).toBe(true);
    const [c] = await listQueue(db, t.id);
    expect(c).toMatchObject({
      id: first.json().data.case_id,
      reportCount: 3,
      module: 'chat',
      room: msg.roomId,
      targetProfileId: author.profileId,
    });
    expect(c!.content).toBeNull();
    // o autor não denuncia a própria mensagem, mesmo dizendo que é de outro
    const own = await call(author.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: msg.id,
      targetProfileId: reporters[0]!.profileId,
      module: 'chat',
      reason: 'spam',
    });
    expect(own.statusCode).toBe(409);
    // o id em maiúsculas é o mesmo conteúdo: não abre outro caso
    const upper = await call(reporters[0]!.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: msg.id.toUpperCase(),
      module: 'chat',
      reason: 'spam',
    });
    expect(upper.json().data).toMatchObject({ case_id: first.json().data.case_id, duplicate: true });
    // a mensagem só vale no chat: outro módulo cairia no mesmo caso sem a conferência
    const otherModule = await call(reporters[0]!.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: msg.id,
      module: 'gamification',
      reason: 'spam',
    });
    expect(otherModule.statusCode).toBe(400);
    // mensagem que não existe, ou em silêncio invisível (só o autor vê): 404
    const shadow = await chatMessage(t.id, author.profileId, 'shadow');
    // o autor em silêncio invisível recebe o 409 de sempre, não um 404 que contaria o silêncio
    const ownShadow = await call(author.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: shadow.id,
      module: 'chat',
      reason: 'spam',
    });
    expect(ownShadow.statusCode).toBe(409);
    // tirada do ar depois de pública (o limite de denúncias): ainda vale denunciar
    const reportHidden = await chatMessage(t.id, author.profileId, 'hidden');
    const late = await call(reporters[0]!.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: reportHidden.id,
      module: 'chat',
      reason: 'spam',
    });
    expect(late.statusCode).toBe(201);
    for (const targetId of [shadow.id, '00000000-0000-4000-8000-000000000000', 'msg_1']) {
      const res = await call(reporters[0]!.token, 'POST', '/v1/moderation/reports', {
        targetType: 'message',
        targetId,
        module: 'chat',
        reason: 'spam',
      });
      expect(res.statusCode).toBe(404);
    }

    const self = await call(author.token, 'POST', '/v1/moderation/reports', {
      targetType: 'profile',
      targetId: author.profileId,
      module: 'profile',
      reason: 'spam',
    });
    expect(self.statusCode).toBe(409);
    const notUuid = await call(author.token, 'POST', '/v1/moderation/reports', {
      targetType: 'profile',
      targetId: 'nao-e-uuid',
      module: 'profile',
      reason: 'spam',
    });
    expect(notUuid.statusCode).toBe(400);
    const bad = await call(author.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: 'msg_2',
      module: 'chat',
      reason: 'spam',
      content: 'texto do torcedor',
    });
    expect(bad.statusCode).toBe(400);
  });

  it('menor de 13 não denuncia nem bloqueia', async () => {
    const t = await tenantKey('mod-b', ['core_data', 'live_chat']);
    const kid = await fan(t.key, 10, 'under13');
    const other = await fan(t.key, 11);
    expect((await call(kid.token, 'PUT', `/v1/fans/me/blocks/${other.profileId}`)).statusCode).toBe(403);
    expect(
      (
        await call(kid.token, 'POST', '/v1/moderation/reports', {
          targetType: 'message',
          targetId: 'm',
          module: 'chat',
          reason: 'spam',
        })
      ).statusCode,
    ).toBe(403);
  });

  it('menor denuncia e bloqueia mesmo sem o responsável, mas sem texto livre (#1106)', async () => {
    const t = await tenantKey('mod-teen', ['core_data', 'live_chat']);
    const teen = await fan(t.key, 12, '14_15');
    const other = await fan(t.key, 13);
    expect((await call(teen.token, 'PUT', `/v1/fans/me/blocks/${other.profileId}`)).statusCode).toBe(204);
    const msg = await chatMessage(t.id, other.profileId);
    const report = { targetType: 'message', targetId: msg.id, module: 'chat', reason: 'spam' };
    expect((await call(teen.token, 'POST', '/v1/moderation/reports', report)).statusCode).toBe(201);
    const withNote = await call(teen.token, 'POST', '/v1/moderation/reports', {
      ...report,
      targetId: (await chatMessage(t.id, other.profileId)).id,
      note: 'ele me xingou',
    });
    expect(withNote.statusCode).toBe(403);
    expect(withNote.json().age_gate.reason).toBe('adult_only');
  });

  it('bloqueia, lista e desbloqueia; não bloqueia a si nem Perfil de outro cliente', async () => {
    const t = await tenantKey('mod-c', ['core_data', 'live_chat']);
    const other = await tenantKey('mod-d', ['core_data', 'live_chat']);
    const a = await fan(t.key, 20);
    const b = await fan(t.key, 21);
    const outsider = await fan(other.key, 22);
    expect((await call(a.token, 'PUT', `/v1/fans/me/blocks/${b.profileId}`)).statusCode).toBe(204);
    expect((await call(a.token, 'PUT', `/v1/fans/me/blocks/${b.profileId}`)).statusCode).toBe(204);
    expect((await call(a.token, 'PUT', `/v1/fans/me/blocks/${a.profileId}`)).statusCode).toBe(409);
    expect((await call(a.token, 'PUT', `/v1/fans/me/blocks/${outsider.profileId}`)).statusCode).toBe(404);
    const list = await call(a.token, 'GET', '/v1/fans/me/blocks');
    expect(list.json().data.map((x: { profile_id: string }) => x.profile_id)).toEqual([b.profileId]);
    expect((await call(a.token, 'DELETE', `/v1/fans/me/blocks/${b.profileId}`)).statusCode).toBe(204);
    expect((await call(a.token, 'GET', '/v1/fans/me/blocks')).json().data).toEqual([]);
  });

  it('punição aparece para o torcedor; apela uma vez e, depois da Cosmos, vai à Galaxie', async () => {
    const t = await tenantKey('mod-e', ['core_data', 'live_chat']);
    const f = await fan(t.key, 30);
    const s = await applySanction(db, {
      tenantId: t.id,
      profileId: f.profileId,
      accountId: null,
      level: 'mute',
      hidden: false,
      scope: 'place',
      scopeId: 'jogo-1',
      reason: 'flood',
      caseId: null,
      actor: { id: 'user:mod1', kind: 'person' },
      endsAt: new Date(Date.now() + day),
      clocks: clocks(),
    });
    const hidden = await applySanction(db, {
      tenantId: t.id,
      profileId: f.profileId,
      accountId: null,
      level: 'mute',
      hidden: true,
      scope: 'place',
      scopeId: 'jogo-1',
      reason: 'flood',
      caseId: null,
      actor: { id: 'user:mod', kind: 'person' },
      endsAt: new Date(Date.now() + day),
      clocks: clocks(),
    });
    const list = await call(f.token, 'GET', '/v1/fans/me/sanctions');
    expect(list.json().data.map((x: { id: string }) => x.id)).toEqual([s.id]);
    expect(list.json().data[0]).toMatchObject({ level: 'mute', active: true, appeals: [] });

    const url = `/v1/fans/me/sanctions/${s.id}/appeals`;
    expect((await call(f.token, 'POST', url, { statement: 'x'.repeat(1001) })).statusCode).toBe(400);
    const ap1 = await call(f.token, 'POST', url, { statement: 'não fui eu' });
    expect(ap1.statusCode).toBe(201);
    expect(ap1.json().data).toMatchObject({ stage: 1, route: 'team' });
    expect((await call(f.token, 'POST', url, {})).statusCode).toBe(409);
    expect((await call(f.token, 'POST', `/v1/fans/me/sanctions/${hidden.id}/appeals`, {})).statusCode).toBe(
      404,
    );

    const decided = await decideAppeal(db, {
      tenantId: t.id,
      appealId: ap1.json().data.appeal_id,
      decision: 'upheld',
      actor: { id: 'cosmos', kind: 'cosmos' },
      note: null,
      clocks: clocks(),
    });
    expect(decided).toBe('decided');
    const ap2 = await call(f.token, 'POST', url, { statement: 'quero uma pessoa' });
    expect(ap2.statusCode).toBe(201);
    expect(ap2.json().data).toMatchObject({ stage: 2, route: 'galaxie' });
    expect((await call(f.token, 'POST', url, {})).statusCode).toBe(409);
    const after = await call(f.token, 'GET', '/v1/fans/me/sanctions');
    expect(after.json().data[0].appeals.map((a: { stage: number }) => a.stage)).toEqual([1, 2]);
    expect((await readAudit(db, t.id, { subjectProfileId: f.profileId })).length).toBeGreaterThanOrEqual(5);
  });

  it('a exclusão do torcedor apaga o conteúdo dele na moderação', async () => {
    const t = await tenantKey('mod-f', ['core_data', 'live_chat']);
    const a = await fan(t.key, 40);
    const b = await fan(t.key, 41);
    await call(a.token, 'PUT', `/v1/fans/me/blocks/${b.profileId}`);
    await call(a.token, 'POST', '/v1/moderation/reports', {
      targetType: 'profile',
      targetId: b.profileId,
      module: 'profile',
      reason: 'harassment',
      note: 'me persegue',
    });
    const del = await app.inject({
      method: 'DELETE',
      url: '/v1/fans/acc_40/profiles/prof_40',
      headers: { 'x-galaxie-key': t.key },
    });
    expect(del.statusCode).toBe(204);
    const blocks = await db.execute(
      // bloqueios caem com o Perfil excluído
      sql`select count(*)::int as n from engage.fan_block where blocker_profile_id = ${a.profileId}`,
    );
    expect((blocks as unknown as Array<{ n: number }>)[0]!.n).toBe(0);
    const reports = await db.execute(
      sql`select note from engage.moderation_report where reporter_profile_id = ${a.profileId}`,
    );
    expect((reports as unknown as Array<{ note: string | null }>)[0]!.note).toBeNull();
  });
});

describe('denúncia de adulto que parece menor (#1376)', () => {
  const me = async (token: string) => (await call(token, 'GET', '/v1/fans/me')).json().data;

  it('a denúncia é do Perfil e não muda nada até o moderador decidir', async () => {
    const t = await tenantKey('idade-denuncia', ['core_data', 'live_chat']);
    const target = await fan(t.key, 1);
    const reporter = await fan(t.key, 2);
    const res = await call(reporter.token, 'POST', '/v1/moderation/reports', {
      targetType: 'profile',
      targetId: target.profileId,
      module: 'profile',
      reason: 'underage',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.hidden).toBe(false);
    const [c] = await listQueue(db, t.id);
    expect(c).toMatchObject({ reasons: ['underage'], targetProfileId: target.profileId });
    // sobre uma mensagem não vale: a idade é do Perfil
    const onMessage = await call(reporter.token, 'POST', '/v1/moderation/reports', {
      targetType: 'message',
      targetId: 'msg_1',
      targetProfileId: target.profileId,
      module: 'chat',
      room: 'jogo-1',
      reason: 'underage',
    });
    expect(onMessage.statusCode).toBe(400);
    // a conta segue igual
    expect(await me(target.token)).toMatchObject({ age_band: '18plus', age_proof_due_at: null });
  });

  it('pedir comprovação: 7 dias de prazo; sem comprovação congela, a comprovação nova fecha o pedido na hora', async () => {
    const t = await tenantKey('idade-prazo', ['core_data', 'live_chat']);
    const late = await fan(t.key, 1);
    const proven = await fan(t.key, 2);
    const sameDay = await fan(t.key, 3);
    const asked = new Date(Date.now() - 8 * day);
    for (const p of [late, proven, sameDay])
      expect(await requestAgeProof(db, { tenantId: t.id, profileId: p.profileId, now: asked })).toBe(true);
    expect((await me(late.token)).age_proof_due_at).toBe(new Date(asked.getTime() + 7 * day).toISOString());
    const token = (n: number, ageAssurance?: object) =>
      issue(t.key, {
        externalAccountId: `acc_${n}`,
        externalProfileId: `prof_${n}`,
        nickname: `Torcedor${n}`,
        ageBand: '18plus',
        country: 'br',
        locale: 'pt-BR',
        ...(ageAssurance ? { ageAssurance } : {}),
      });
    // o segundo comprova pelo cliente (estimativa feita agora, depois do pedido) e o pedido fecha
    expect((await token(2, { method: 'estimated', at: new Date().toISOString() })).statusCode).toBe(201);
    expect((await me(proven.token)).age_proof_due_at).toBeNull();
    // o token seguinte sem o bloco não reabre o pedido
    expect((await token(2)).statusCode).toBe(201);
    expect((await me(proven.token)).age_proof_due_at).toBeNull();
    // o terceiro manda só a data, do mesmo dia do pedido: vale
    expect((await token(3, { method: 'estimated', at: asked.toISOString().slice(0, 10) })).statusCode).toBe(
      201,
    );
    expect((await me(sameDay.token)).age_proof_due_at).toBeNull();
    // a comprovação de antes do pedido não fecha
    expect((await token(1, { method: 'estimated', at: '2026-11-01' })).statusCode).toBe(201);
    expect((await me(late.token)).age_proof_due_at).not.toBeNull();

    expect(await settleAgeProofTimeouts(db, new Date(), null)).toEqual({ frozen: 1, dropped: 0, skipped: 0 });
    expect(await me(late.token)).toMatchObject({ age_band: '13_17', age_proof_due_at: null });
    expect(await me(proven.token)).toMatchObject({ age_band: '18plus', age_proof_due_at: null });
    expect(await me(sameDay.token)).toMatchObject({ age_band: '18plus', age_proof_due_at: null });
    const audit = await readAudit(db, t.id, { subjectProfileId: late.profileId });
    expect(audit.map((a) => a.action)).toContain('age.frozen');
    // o token seguinte com `18plus` e sem comprovação nova não descongela
    await token(1, { method: 'estimated', at: '2026-11-01' });
    expect((await me(late.token)).age_band).toBe('13_17');
    // em páginas: com uma linha por página, os dois vencidos de outro cliente também fecham
    const t2 = await tenantKey('idade-pagina', ['core_data', 'live_chat']);
    const p1 = await fan(t2.key, 1);
    const p2 = await fan(t2.key, 2);
    for (const p of [p1, p2])
      expect(await requestAgeProof(db, { tenantId: t2.id, profileId: p.profileId, now: asked })).toBe(true);
    expect(await settleAgeProofTimeouts(db, new Date(), null, undefined, 1)).toEqual({
      frozen: 2,
      dropped: 0,
      skipped: 0,
    });
    // a varredura seguinte não tem o que fazer
    expect(await settleAgeProofTimeouts(db, new Date(), null)).toEqual({ frozen: 0, dropped: 0, skipped: 0 });
  });

  it('a varredura não congela quem comprovou depois de ser listado (pedido fechado na mesma linha)', async () => {
    const t = await tenantKey('idade-corrida', ['core_data', 'live_chat']);
    const a = await fan(t.key, 1);
    const asked = new Date(Date.now() - 8 * day);
    expect(await requestAgeProof(db, { tenantId: t.id, profileId: a.profileId, now: asked })).toBe(true);
    const cutoff = new Date(Date.now() - 7 * day);
    // a comprovação chega entre a lista e o congelamento
    await issue(t.key, {
      externalAccountId: 'acc_1',
      externalProfileId: 'prof_1',
      nickname: 'Torcedor1',
      ageBand: '18plus',
      country: 'br',
      locale: 'pt-BR',
      ageAssurance: { method: 'estimated', at: new Date().toISOString() },
    });
    expect(
      await freezeAgeByDecision(db, {
        tenantId: t.id,
        profileId: a.profileId,
        now: new Date(),
        requestedBefore: cutoff,
      }),
    ).toBe(false);
    expect((await me(a.token)).age_band).toBe('18plus');
  });

  it('congelar na hora vale só para adulto e tira a foto própria', async () => {
    const t = await tenantKey('idade-congela', ['core_data', 'live_chat']);
    const a = await fan(t.key, 1);
    await db.execute(
      sql`update fan.profile set avatar_url = 'https://cdn.example.com/a.png', avatar_status = 'visible' where id = ${a.profileId}`,
    );
    expect(await freezeAgeByDecision(db, { tenantId: t.id, profileId: a.profileId, now: new Date() })).toBe(
      true,
    );
    expect((await me(a.token)).age_band).toBe('13_17');
    const [row] = await db.execute<{ avatar_url: string | null; avatar_status: string | null }>(
      sql`select avatar_url, avatar_status from fan.profile where id = ${a.profileId}`,
    );
    expect(row).toEqual({ avatar_url: null, avatar_status: null });
    expect(await freezeAgeByDecision(db, { tenantId: t.id, profileId: a.profileId, now: new Date() })).toBe(
      false,
    );
    expect(await requestAgeProof(db, { tenantId: t.id, profileId: a.profileId, now: new Date() })).toBe(
      false,
    );
  });
});
