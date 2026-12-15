import { CHAT_GUIDELINES_VERSION } from '@galaxie/engage';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySanction,
  closeDb,
  createDb,
  ensureGameProgram,
  equipCosmetics,
  runMigrations,
  type Database,
} from '@galaxie/db';
import { sql } from 'drizzle-orm';
import { moderationPurgeOn, purgeChatMessages } from '../src/engage/moderation-purge.js';
import { purgeChatAccessLog, purgeChatLegalExports } from '../src/chat/access-log.js';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { ChatSettings } from '../src/chat/settings.js';
import { createApiKey } from '../src/auth/admin.js';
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
const MIN = 60_000;

let pg: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let clock = Date.now();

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

const fan = async (key: string, n: number, ageBand = '18plus', acceptGuidelines = true) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${n}`,
      externalProfileId: `prof_${n}`,
      nickname: `Torcedor${n}`,
      ageBand,
      country: 'br',
      // adulto do Brasil escreve com a estimativa (ficha do país, portão de idade #1106)
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      locale: 'pt-BR',
    },
  });
  expect(res.statusCode).toBe(201);
  const token = res.json().data.token as string;
  // as Diretrizes do chat (#957): o adulto aceita antes de escrever (o teste do aceite usa `acceptGuidelines = false`)
  if (acceptGuidelines && ageBand === '18plus') {
    const accepted = await app.inject({
      method: 'POST',
      url: '/v1/chat/guidelines/accept',
      headers: { authorization: `Bearer ${token}` },
      payload: { version: CHAT_GUIDELINES_VERSION },
    });
    // sem o módulo live_chat o aceite também recusa (403): o teste do módulo confere o envio
    expect([204, 403]).toContain(accepted.statusCode);
  }
  return { token, profileId: res.json().data.profile_id as string };
};

/** Jogo que começa `startsInMin` minutos depois do relógio do teste. */
async function game(startsInMin: number, status = 'scheduled'): Promise<string> {
  const [sport] = await db.execute<{ slug: string }>(sql`select slug from core.sport limit 1`);
  const slug =
    sport?.slug ??
    (
      await db.execute(
        sql`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol"}') returning slug`,
      )
    )[0]!.slug;
  const starts = new Date(clock + startsInMin * MIN);
  const ends = new Date(starts.getTime() + 110 * MIN);
  const [row] = await db.execute<{ id: string }>(
    sql`insert into core.event (sport, starts_at, ends_at_expected, status)
        values (${slug}, ${starts.toISOString()}, ${ends.toISOString()}, ${status}) returning id`,
  );
  return row!.id;
}

const room = (key: string, fixtureId: string) =>
  app.inject({ method: 'GET', url: `/v1/chat/rooms/${fixtureId}`, headers: { 'x-galaxie-key': key } });
const send = (token: string, fixtureId: string, body: string) =>
  app.inject({
    method: 'POST',
    url: `/v1/chat/rooms/${fixtureId}/messages`,
    headers: { authorization: `Bearer ${token}` },
    payload: { body },
  });

describe('Chat ao vivo: Diretrizes antes da primeira mensagem (#957)', () => {
  it('sem o aceite, o envio volta 409; o torcedor lê, aceita a versão atual e escreve', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-diretrizes', ['core_data', 'live_chat']);
    const fixture = await game(-5, 'live');
    const f = await fan(t.key, 1, '18plus', false);
    const refused = await send(f.token, fixture, 'primeira mensagem');
    expect(refused.statusCode).toBe(409);
    expect(refused.json().errors[0]).toEqual({ path: 'refusal', message: 'guidelines' });
    const g = await app.inject({
      method: 'GET',
      url: '/v1/chat/guidelines',
      headers: { authorization: `Bearer ${f.token}` },
    });
    expect(g.statusCode).toBe(200);
    expect(g.json().data).toMatchObject({ version: CHAT_GUIDELINES_VERSION, accepted_version: null });
    expect(g.json().data.not_allowed.length).toBeGreaterThan(5);
    const accept = (version: number) =>
      app.inject({
        method: 'POST',
        url: '/v1/chat/guidelines/accept',
        headers: { authorization: `Bearer ${f.token}` },
        payload: { version },
      });
    expect((await accept(CHAT_GUIDELINES_VERSION + 1)).statusCode).toBe(409);
    expect((await accept(CHAT_GUIDELINES_VERSION)).statusCode).toBe(204);
    const again = await app.inject({
      method: 'GET',
      url: '/v1/chat/guidelines',
      headers: { authorization: `Bearer ${f.token}` },
    });
    expect(again.json().data.accepted_version).toBe(CHAT_GUIDELINES_VERSION);
    expect((await send(f.token, fixture, 'primeira mensagem')).statusCode).toBe(201);
    // menor de 18 não chega às Diretrizes (portão de escrita)
    const teen = await fan(t.key, 2, '13_17', false);
    const teenRead = await app.inject({
      method: 'GET',
      url: '/v1/chat/guidelines',
      headers: { authorization: `Bearer ${teen.token}` },
    });
    expect(teenRead.statusCode).toBe(403);
  });
});

describe('Chat ao vivo: salas (#959)', () => {
  it('sala por jogo e por cliente: dois clientes no mesmo jogo não se veem', async () => {
    clock = Date.now();
    const a = await tenantKey('chat-a', ['core_data', 'live_chat']);
    const b = await tenantKey('chat-b', ['core_data', 'live_chat']);
    const fixture = await game(10);
    const fa = await fan(a.key, 1);

    const ra = await room(a.key, fixture);
    expect(ra.statusCode).toBe(200);
    expect(ra.headers['x-robots-tag']).toContain('noindex');
    expect(ra.json().data).toMatchObject({ fixture_id: fixture, state: 'open', messages: [] });

    const sent = await send(fa.token, fixture, 'Vamos, time!');
    expect(sent.statusCode).toBe(201);
    expect(sent.json().data).toMatchObject({ body: 'Vamos, time!', status: 'published' });
    expect(sent.json().data.author).toMatchObject({
      profile_id: fa.profileId,
      nickname: 'Torcedor1',
      frame: null,
      title: null,
    });

    const again = await room(a.key, fixture);
    // a leitura não cria a sala; o primeiro envio cria
    expect(ra.json().data.room_id).toBeNull();
    const roomA = again.json().data.room_id as string;
    expect(roomA).toMatch(/^[0-9a-f-]{36}$/);
    expect(again.json().data.messages.map((m: { body: string }) => m.body)).toEqual(['Vamos, time!']);

    // moldura equipada (#1747) aparece ao lado do Apelido no envio e na leitura da sala
    await ensureGameProgram(db, {
      tenantId: a.id,
      programCountry: 'BR',
      timeZone: 'America/Sao_Paulo',
      rules: {},
      changedBy: 'system',
    });
    await equipCosmetics(
      db,
      { tenantId: a.id, programCountry: 'BR', profileId: fa.profileId },
      {
        frame: 'frame.level_1_2',
      },
    );
    clock += 2 * MIN; // passa o modo lento
    const framed = await send(fa.token, fixture, 'De moldura nova');
    expect(framed.json().data.author).toMatchObject({ frame: 'frame.level_1_2', title: null });
    const withFrame = await room(a.key, fixture);
    expect(
      withFrame.json().data.messages.map((m: { author: { frame: string | null } }) => m.author.frame),
    ).toEqual(['frame.level_1_2', 'frame.level_1_2']);

    const rb = await room(b.key, fixture);
    expect(rb.statusCode).toBe(200);
    expect(rb.json().data.room_id).toBeNull();
    expect(rb.json().data.messages).toEqual([]);

    // o banco recusa mensagem do cliente B apontando para a sala do cliente A
    await expect(
      db.execute(
        sql`insert into chat.message (tenant_id, room_id, profile_id, body, purge_at)
            values (${b.id}, ${roomA}, ${fa.profileId}, 'x', now())`,
      ),
    ).rejects.toThrow();
  });

  it('feed cacheável (#978): o tenant na URL, os últimos lotes, borda de 2 s e erro sem cache', async () => {
    clock = Date.now();
    const a = await tenantKey('chat-feed-a', ['core_data', 'live_chat']);
    const b = await tenantKey('chat-feed-b', ['core_data', 'live_chat']);
    const fixture = await game(10);
    const fa = await fan(a.key, 1);
    const feedUrl = (await room(a.key, fixture)).json().data.feed_url as string;
    expect(feedUrl).toBe(`/v1/chat/rooms/${fixture}/feed?tenant=${a.id}`);
    const feed = () => app.inject({ method: 'GET', url: feedUrl, headers: { 'x-galaxie-key': a.key } });

    const empty = await feed();
    expect(empty.statusCode).toBe(200);
    expect(empty.json().data).toMatchObject({ fixture_id: fixture, state: 'open', batches: [] });
    expect(empty.headers['cache-control']).toBe('public, max-age=2, s-maxage=2');
    // vai para o Worker de borda (#1257): marca de 2 s e tag
    expect(empty.headers['x-galaxie-edge-ttl']).toBe('2');
    expect(empty.headers['cache-tag']).toBe('chat-feed');
    expect(empty.headers['x-robots-tag']).toContain('noindex');

    expect((await send(fa.token, fixture, 'pelo cache')).statusCode).toBe(201);
    // o hub fecha o lote a cada segundo
    let body = (await feed()).json().data;
    for (let i = 0; i < 40 && body.batches.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      body = (await feed()).json().data;
    }
    expect(body.batches).toHaveLength(1);
    expect(body.batches[0].id).toMatch(/^\d+-1$/);
    expect(body.batches[0].messages.map((m: { body: string }) => m.body)).toEqual(['pelo cache']);
    // nada de quem lê na resposta (a mesma para todos no cache)
    expect(JSON.stringify(body)).not.toContain(a.key);
    expect(body.removed).toEqual([]);
    expect(body.polls).toEqual([]);

    // a moderação tira do ar depois de entregue: o lote guardado não republica, e `removed` tira da tela de quem leu
    const [sent] = await db.execute<{ id: string }>(
      sql`update chat.message set visibility = 'hidden' where body = 'pelo cache' returning id`,
    );
    const afterHide = (await feed()).json().data;
    expect(afterHide.batches[0].messages).toEqual([]);
    expect(afterHide.removed).toEqual([sent!.id]);

    // enquete da sala (#984): vem no feed, sem o voto de ninguém
    const created = await app.inject({
      method: 'POST',
      url: '/v1/polls',
      headers: { 'x-galaxie-key': a.key },
      payload: { fixture_id: fixture, question: 'Quem marca primeiro?', options: ['Time X', 'Time Y'] },
    });
    expect(created.statusCode).toBe(201);
    // a lista de enquetes da abertura fica 1 s em memória
    let withPoll = (await feed()).json().data;
    for (let i = 0; i < 30 && withPoll.polls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      withPoll = (await feed()).json().data;
    }
    expect(withPoll.polls).toHaveLength(1);
    expect(withPoll.polls[0]).toMatchObject({ id: created.json().data.id, open: true, my_option_id: null });

    // a chave de outro tenant não lê o feed deste, e o erro não fica no cache
    const wrong = await app.inject({ method: 'GET', url: feedUrl, headers: { 'x-galaxie-key': b.key } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.headers['cache-control']).toBe('no-store');
    expect(wrong.headers['x-galaxie-edge-ttl']).toBeUndefined();
    const noKey = await app.inject({ method: 'GET', url: feedUrl });
    expect(noKey.statusCode).toBe(401);
    expect(noKey.headers['cache-control']).toBe('no-store');
  });

  it('sem live_chat: ler e enviar recusam', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-sem', ['core_data', 'communities']);
    const fixture = await game(10);
    const f = await fan(t.key, 1);
    expect((await room(t.key, fixture)).json().code).toBe('MODULE_NOT_IN_PLAN');
    const res = await send(f.token, fixture, 'oi');
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('MODULE_NOT_IN_PLAN');
  });

  it('13_17 lê e recebe 403 no envio; under13 não entra', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-idade', ['core_data', 'live_chat']);
    const fixture = await game(10);
    const teen = await fan(t.key, 1, '13_17');
    const kid = await fan(t.key, 2, 'under13');
    const res = await send(teen.token, fixture, 'oi');
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FAN_AGE_RESTRICTED' });
    expect(res.json().detail).toMatch(/aged 18 or over/);
    expect((await send(kid.token, fixture, 'oi')).statusCode).toBe(403);
  });

  it('congelada recusa envio, reabre, e encerrada fica só leitura', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-estado', ['core_data', 'live_chat']);
    const fixture = await game(5);
    const f = await fan(t.key, 1);
    expect((await send(f.token, fixture, 'antes')).statusCode).toBe(201);

    const frozen = await app.inject({
      method: 'PATCH',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': t.key },
      payload: { state: 'frozen' },
    });
    expect(frozen.statusCode).toBe(200);
    expect(frozen.json().data.state).toBe('frozen');
    const refused = await send(f.token, fixture, 'durante');
    expect(refused.statusCode).toBe(409);
    expect(refused.json().errors).toEqual([{ path: 'refusal', message: 'room_frozen' }]);

    await app.inject({
      method: 'PATCH',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': t.key },
      payload: { state: 'open' },
    });
    // modo lento padrão (3 s): mandar de novo na hora → 429
    expect((await send(f.token, fixture, 'depois')).statusCode).toBe(429);
    clock += 5_000;
    expect((await send(f.token, fixture, 'depois')).statusCode).toBe(201);

    // jogo encerrado + 30 min de margem: encerrada, as mensagens continuam para leitura
    await db.execute(sql`update core.event set status = 'finished' where id = ${fixture}`);
    clock += 200 * MIN;
    const closed = await room(t.key, fixture);
    expect(closed.json().data.state).toBe('closed');
    expect(closed.json().data.messages).toHaveLength(2);
    const late = await send(f.token, fixture, 'tarde');
    expect(late.statusCode).toBe(409);
    expect(late.json().errors[0].message).toBe('room_closed');
  });

  it('modo lento vale com envios paralelos do mesmo torcedor', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-paralelo', ['core_data', 'live_chat']);
    const fixture = await game(5);
    const f = await fan(t.key, 1);
    const codes = (await Promise.all([1, 2, 3, 4].map((n) => send(f.token, fixture, `msg ${n}`)))).map(
      (r) => r.statusCode,
    );
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 429)).toHaveLength(3);
  });

  it('antes da janela a sala ainda não abriu; o cliente muda a janela', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-janela', ['core_data', 'live_chat']);
    const fixture = await game(120);
    const f = await fan(t.key, 1);
    expect((await room(t.key, fixture)).json().data.state).toBe('scheduled');
    expect((await send(f.token, fixture, 'cedo')).json().errors[0].message).toBe('room_scheduled');

    const cfg = await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { openBeforeMinutes: 180, slowModeSeconds: 0 },
    });
    expect(cfg.statusCode).toBe(200);
    expect(cfg.json().data).toMatchObject({
      open_before_minutes: 180,
      slow_mode_seconds: 0,
      custom: ['open_before_minutes', 'slow_mode_seconds'],
    });
    expect((await room(t.key, fixture)).json().data.state).toBe('open');
    expect((await send(f.token, fixture, 'agora')).statusCode).toBe(201);
    expect((await send(f.token, fixture, 'sem modo lento')).statusCode).toBe(201);
  });

  it('chave de teste lê a sala e o padrão, mas não muda nenhum dos dois (#2015)', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-chave-teste', ['core_data', 'live_chat']);
    const testKey = (await createApiKey(db, t.id, { env: 'test' })).key;
    const fixture = await game(5);
    const headers = { 'x-galaxie-key': testKey };
    expect((await room(testKey, fixture)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/chat/config', headers })).statusCode).toBe(200);
    const cfg = await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers,
      payload: { slowModeSeconds: 0 },
    });
    expect(cfg.statusCode).toBe(403);
    expect(cfg.json().code).toBe('LIVE_KEY_REQUIRED');
    const frozen = await app.inject({
      method: 'PATCH',
      url: `/v1/chat/rooms/${fixture}`,
      headers,
      payload: { state: 'frozen' },
    });
    expect(frozen.statusCode).toBe(403);
    expect(frozen.json().code).toBe('LIVE_KEY_REQUIRED');
  });

  it('apagamento automático: mensagem com o relógio vencido sai e desafixa a sala', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-expurgo', ['core_data', 'live_chat']);
    const fixture = await game(5);
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0 },
    });
    const f = await fan(t.key, 1);
    const old = (await send(f.token, fixture, 'velha')).json().data.id as string;
    const fresh = (await send(f.token, fixture, 'nova')).json().data.id as string;
    await db.execute(sql`update chat.message set purge_at = now() - interval '1 minute'
                          where tenant_id = ${t.id} and id = ${old}`);
    await db.execute(sql`update chat.room set pinned_message_id = ${old}
                          where tenant_id = ${t.id} and event_id = ${fixture}`);
    // desligado por padrão: a chave do painel só liga com MODERATION_PURGE=on
    expect(await moderationPurgeOn(db, {})).toBe(false);
    expect(await moderationPurgeOn(db, { MODERATION_PURGE: 'on' })).toBe(true);
    expect(await purgeChatMessages(db, new Date())).toBeGreaterThanOrEqual(1);
    const left = await db.execute<{ id: string }>(
      sql`select id from chat.message where tenant_id = ${t.id} order by id`,
    );
    expect(left.map((r) => r.id)).toEqual([fresh]);
    const [roomRow] = await db.execute<{ pinned: string | null }>(
      sql`select pinned_message_id as pinned from chat.room where tenant_id = ${t.id} and event_id = ${fixture}`,
    );
    expect(roomRow?.pinned).toBeNull();
  });

  it('registro de acesso (#975): cada envio deixa IP, navegador e hora; sai pelo relógio de acesso, não o de conteúdo', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-acesso', ['core_data', 'live_chat']);
    const fixture = await game(5);
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0 },
    });
    const f = await fan(t.key, 1);
    const sent = await app.inject({
      method: 'POST',
      url: `/v1/chat/rooms/${fixture}/messages`,
      headers: { authorization: `Bearer ${f.token}`, 'user-agent': 'Navegador de teste/1.0' },
      remoteAddress: '203.0.113.7',
      payload: { body: 'com registro' },
    });
    expect(sent.statusCode).toBe(201);
    const id = sent.json().data.id as string;
    expect((await send(f.token, fixture, 'outra')).statusCode).toBe(201);
    const rows = await db.execute<{
      kind: string;
      message_id: string | null;
      ip: string;
      user_agent: string | null;
      days: number;
    }>(sql`select kind, message_id, host(ip) as ip, user_agent,
                  round(extract(epoch from purge_at - at) / 86400)::int as days
             from chat.access_log where tenant_id = ${t.id} order by at, id`);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'message', message_id: id, ip: '203.0.113.7' });
    expect(rows[0]!.user_agent).toBe('Navegador de teste/1.0');
    // ficha do Brasil: 6 meses de acesso, 90 dias de conteúdo
    expect(rows[0]!.days).toBe(183);
    // reação: só a primeira da visita vira linha
    for (let i = 0; i < 3; i++)
      await app.inject({
        method: 'POST',
        url: `/v1/chat/rooms/${fixture}/reactions`,
        headers: { authorization: `Bearer ${f.token}` },
        remoteAddress: '203.0.113.7',
        payload: { reaction: 'fire' },
      });
    // a linha da reação sai fora do caminho da resposta
    const reactionRows = async () =>
      (
        await db.execute<{ n: number }>(
          sql`select count(*)::int as n from chat.access_log where tenant_id = ${t.id} and kind = 'reaction'`,
        )
      )[0]!.n;
    for (let i = 0; i < 40 && (await reactionRows()) === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(await reactionRows()).toBe(1);
    // vencido sai; vencido com ordem judicial fica
    await db.execute(
      sql`update chat.access_log set purge_at = now() - interval '1 minute' where tenant_id = ${t.id}`,
    );
    await db.execute(sql`update chat.access_log set legal_hold_until = now() + interval '30 days'
                          where tenant_id = ${t.id} and message_id = ${id}`);
    expect(await purgeChatAccessLog(db, new Date())).toBeGreaterThanOrEqual(2);
    const left = await db.execute<{ message_id: string | null }>(
      sql`select message_id from chat.access_log where tenant_id = ${t.id}`,
    );
    expect(left.map((r) => r.message_id)).toEqual([id]);
    // a mensagem continua: o relógio de conteúdo é outro
    const msgs = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from chat.message where tenant_id = ${t.id}`,
    );
    expect(msgs[0]!.n).toBe(2);
    // pedido de exportação judicial (#975): some só quando passaram o prazo e a preservação
    const pid = (
      await db.execute<{ profile_id: string }>(
        sql`select profile_id from chat.access_log where tenant_id = ${t.id} limit 1`,
      )
    )[0]!.profile_id;
    const legal = (refs: string, hold: string) =>
      db.execute(sql`insert into chat.legal_export
        (tenant_id, profile_id, case_ref, authority, period_from, period_to, requested_by, hold_until, purge_at)
        values (${t.id}, ${pid}, ${refs}, 'Vara', now() - interval '10 days', now() - interval '1 day', 'dono',
                now() + ${hold}::interval, now() - interval '1 minute')`);
    await legal('vencido', '-1 day');
    await legal('preservado', '30 days');
    expect(await purgeChatLegalExports(db, new Date())).toBe(1);
    const legalLeft = await db.execute<{ case_ref: string }>(
      sql`select case_ref from chat.legal_export where tenant_id = ${t.id}`,
    );
    expect(legalLeft.map((r) => r.case_ref)).toEqual(['preservado']);
    // pedido que cobre hoje: o que chega depois dele, dentro do período, já nasce guardado; o recusado não guarda
    await db.execute(sql`insert into chat.legal_export
      (tenant_id, profile_id, case_ref, authority, period_from, period_to, requested_by, hold_until, purge_at, status)
      values (${t.id}, ${pid}, 'recusado', 'Vara', now() - interval '1 day', now() + interval '1 day', 'dono',
              now() + interval '900 days', now() + interval '900 days', 'rejected')`);
    await db.execute(sql`insert into chat.legal_export
      (tenant_id, profile_id, case_ref, authority, period_from, period_to, requested_by, hold_until, purge_at)
      values (${t.id}, ${pid}, 'hoje', 'Vara', now() - interval '1 day', now() + interval '1 day', 'dono',
              now() + interval '365 days', now() + interval '365 days')`);
    const later = (await send(f.token, fixture, 'depois do pedido')).json().data.id as string;
    const [heldMsg] = await db.execute<{ days: number }>(
      sql`select round(extract(epoch from legal_hold_until - now()) / 86400)::int as days
            from chat.message where tenant_id = ${t.id} and id = ${later}`,
    );
    expect(heldMsg!.days).toBe(365);
    const [heldAccess] = await db.execute<{ days: number }>(
      sql`select round(extract(epoch from legal_hold_until - now()) / 86400)::int as days
            from chat.access_log where tenant_id = ${t.id} and message_id = ${later}`,
    );
    expect(heldAccess!.days).toBe(365);
  });

  it('anti-flood: passou do limite do cliente em 60 s, fica sem enviar (429 com retry-after)', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-flood', ['core_data', 'live_chat']);
    const fixture = await game(5);
    const cfg = await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0, floodMaxPerMinute: 3, floodBlockSeconds: 60 },
    });
    expect(cfg.json().data).toMatchObject({ flood_max_per_minute: 3, flood_block_seconds: 60 });
    const f = await fan(t.key, 1);
    // o /metrics conta cada envio pelo resultado (#980)
    const counter = async (outcome: string) => {
      const text = (await app.inject({ method: 'GET', url: '/metrics' })).body;
      return Number(
        new RegExp(`galaxie_chat_messages_total\\{outcome="${outcome}"\\} (\\d+)`).exec(text)?.[1],
      );
    };
    const [published0, flood0] = [await counter('published'), await counter('flood')];
    for (const body of ['um', 'dois', 'três'])
      expect((await send(f.token, fixture, body)).statusCode).toBe(201);
    const blocked = await send(f.token, fixture, 'quatro');
    expect(await counter('published')).toBe(published0 + 3);
    expect(await counter('flood')).toBe(flood0 + 1);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('60');
    expect(blocked.json().errors[0].message).toBe('flood');
    // outro torcedor segue escrevendo
    const g = await fan(t.key, 2);
    expect((await send(g.token, fixture, 'oi')).statusCode).toBe(201);
  });

  it('robô (#1290): ritmo de máquina trava o envio e abre caso na fila do Perfil', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-bot', ['core_data', 'live_chat']);
    const fixture = await game(5);
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0, floodMaxPerMinute: 60, floodBlockSeconds: 30 },
    });
    const f = await fan(t.key, 1);
    const codes: number[] = [];
    let last;
    for (let i = 0; i < 8; i++) {
      clock += 4_000;
      last = await send(f.token, fixture, `mensagem número ${i} do robô`);
      codes.push(last.statusCode);
    }
    expect(codes.slice(0, 7)).toEqual([201, 201, 201, 201, 201, 201, 201]);
    expect(last!.statusCode).toBe(429);
    expect(last!.json().errors[0].message).toBe('bot');
    expect(Number(last!.headers['retry-after'])).toBe(1800);
    const cases = await db.execute<{ reasons: string[]; module: string; target_type: string }>(
      sql`select reasons, module, target_type from engage.moderation_case where tenant_id = ${t.id}`,
    );
    expect(cases).toEqual([{ reasons: ['bot_cadence'], module: 'chat', target_type: 'behavior' }]);
    // outro torcedor segue escrevendo
    const g = await fan(t.key, 2);
    expect((await send(g.token, fixture, 'oi')).statusCode).toBe(201);
  });

  it('filtro e punição: link recusa e Silenciar na sala recusa o envio', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-mod', ['core_data', 'live_chat']);
    const fixture = await game(5);
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0 },
    });
    const f = await fan(t.key, 1);
    const link = await send(f.token, fixture, 'olha https://exemplo-qualquer.test/x');
    expect(link.statusCode).toBe(400);

    const roomId = (await room(t.key, fixture)).json().data.room_id as string;
    await applySanction(db, {
      tenantId: t.id,
      profileId: f.profileId,
      accountId: null,
      level: 'mute',
      hidden: false,
      scope: 'place',
      scopeId: roomId,
      reason: 'harassment',
      caseId: null,
      actor: { id: 'user:mod1', kind: 'person' },
      endsAt: new Date(clock + 60 * MIN),
      now: new Date(clock - 1000),
      clocks: {
        contentPurgeAt: new Date(clock + 30 * 24 * 60 * MIN),
        decisionPurgeAt: new Date(clock + 365 * 24 * 60 * MIN),
      },
    });
    const muted = await send(f.token, fixture, 'oi');
    expect(muted.statusCode).toBe(409);
    expect(muted.json().errors[0].message).toBe('sanctioned');
  });

  it('mensagem fixada aparece na leitura da sala e some quando sai do ar', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-fixada', ['core_data', 'live_chat']);
    const fixture = await game(5);
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0 },
    });
    const f = await fan(t.key, 1);
    const sent = await send(f.token, fixture, 'bem-vindos à sala');
    expect(sent.statusCode).toBe(201);
    const messageId = sent.json().data.id as string;
    expect((await room(t.key, fixture)).json().data.pinned).toBeNull();

    // o painel do cliente (#973) grava a fixada direto na sala
    await db.execute(sql`update chat.room set pinned_message_id = ${messageId}, pinned_by = 'tenant:user:x', pinned_at = now()
              where tenant_id = ${t.id} and event_id = ${fixture}`);
    const pinned = (await room(t.key, fixture)).json().data.pinned;
    expect(pinned).toMatchObject({ id: messageId, body: 'bem-vindos à sala' });

    await db.execute(
      sql`update chat.message set visibility = 'hidden' where tenant_id = ${t.id} and id = ${messageId}`,
    );
    expect((await room(t.key, fixture)).json().data.pinned).toBeNull();
  });

  it('punição do painel do cliente vale com o id do jogo como escopo', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-mod-jogo', ['core_data', 'live_chat']);
    const fixture = await game(5);
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { slowModeSeconds: 0 },
    });
    const f = await fan(t.key, 1);
    expect((await send(f.token, fixture, 'antes')).statusCode).toBe(201);
    // o painel (#973) grava a sala pelo id do jogo, não pelo id da sala
    await applySanction(db, {
      tenantId: t.id,
      profileId: f.profileId,
      accountId: null,
      level: 'mute',
      hidden: false,
      scope: 'place',
      scopeId: fixture,
      reason: 'harassment',
      caseId: null,
      actor: { id: 'user:mod1', kind: 'person' },
      endsAt: new Date(clock + 60 * MIN),
      now: new Date(clock - 1000),
      clocks: {
        contentPurgeAt: new Date(clock + 30 * 24 * 60 * MIN),
        decisionPurgeAt: new Date(clock + 365 * 24 * 60 * MIN),
      },
    });
    const muted = await send(f.token, fixture, 'oi');
    expect(muted.statusCode).toBe(409);
    expect(muted.json().errors[0].message).toBe('sanctioned');
  });
});

describe('ChatSettings', () => {
  it('lê o padrão do registro', async () => {
    expect(await new ChatSettings(undefined).get()).toMatchObject({
      openBeforeMinutes: 60,
      closeAfterMinutes: 30,
      slowModeSeconds: 3,
      maxChars: 280,
      historyOnJoin: 50,
    });
  });
});
