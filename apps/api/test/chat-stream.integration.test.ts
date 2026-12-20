import { CHAT_GUIDELINES_VERSION } from '@galaxie/engage';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySanction,
  chatGameMessage,
  chatOverflowInMonth,
  closeChatRoomReport,
  closeDb,
  createDb,
  event,
  readChatRoomStats,
  pendingChatRoomReports,
  runMigrations,
  saveChatRoomStats,
  sport,
  notifyChatVisibility,
  postRoomHighlight,
  removeRoomHighlight,
  type Database,
} from '@galaxie/db';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { buildServer } from '../src/server.js';
import { RedisChatRoomStats } from '../src/chat/room-stats.js';
import { openSse, type SseClient } from './sse-client.js';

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
const signer = new FanTokenSigner({ secret: 's'.repeat(48) });
const PEAK_LIMIT = 2;

let pg: postgres.Sql;
let db: Database;
let redis: Redis;
/** Duas instâncias da API no mesmo banco e no mesmo Valkey. */
let appA: FastifyInstance;
let appB: FastifyInstance;
let baseA: string;
let baseB: string;
const clients: SseClient[] = [];
const tenantIds = new Map<string, string>();

const server = () =>
  buildServer({
    db,
    redis,
    keyPrefix,
    usagePersist: false,
    moduleUsage: false,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: signer,
    realtime: false,
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
    chat: { stream: { heartbeatMs: 1_000, peakLimitOverride: PEAK_LIMIT } },
  });

async function start(app: FastifyInstance): Promise<string> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 10 });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  await db
    .insert(sport)
    .values({ slug: 'football', name: { 'pt-BR': 'Futebol' } })
    .onConflictDoNothing();
  appA = server();
  appB = server();
  baseA = await start(appA);
  baseB = await start(appB);
}, 60_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await appA?.close();
  await appB?.close();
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

async function tenantKey(slug: string): Promise<string> {
  const res = await appA.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules: ['core_data', 'live_chat'] },
  });
  expect(res.statusCode).toBe(201);
  const key = res.json().key.key as string;
  tenantIds.set(key, res.json().tenant.id as string);
  // sem modo lento: o teste manda várias mensagens seguidas
  await appA.inject({
    method: 'PUT',
    url: '/v1/chat/config',
    headers: { 'x-galaxie-key': key },
    payload: { slowModeSeconds: 0 },
  });
  return key;
}

async function fan(key: string, n: number, ageBand = '18plus'): Promise<string> {
  const res = await appA.inject({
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
      // 13 a 17 no Brasil: autorização do responsável com conta ligada (#1103)
      ...(ageBand === '13_17' ? { guardian: { status: 'granted', linkedAccount: true } } : {}),
      locale: 'pt-BR',
    },
  });
  expect(res.statusCode).toBe(201);
  const token = res.json().data.token as string;
  // as Diretrizes do chat (#957): o adulto aceita antes de escrever
  if (ageBand === '18plus') {
    const accepted = await appA.inject({
      method: 'POST',
      url: '/v1/chat/guidelines/accept',
      headers: { authorization: `Bearer ${token}` },
      payload: { version: CHAT_GUIDELINES_VERSION },
    });
    // sem o módulo live_chat o aceite também recusa (403): o teste do módulo confere o envio
    expect([204, 403]).toContain(accepted.statusCode);
  }
  return token;
}

async function game(): Promise<string> {
  const now = Date.now();
  const [row] = await db
    .insert(event)
    .values({
      sport: 'football',
      startsAt: new Date(now - 20 * 60_000),
      endsAtExpected: new Date(now + 95 * 60_000),
      status: 'live',
    })
    .returning({ id: event.id });
  return row!.id;
}

const send = (base: string, token: string, fixture: string, body: string) =>
  fetch(`${base}/v1/chat/rooms/${fixture}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ body }),
  });

async function stream(base: string, key: string, fixture: string, headers: Record<string, string> = {}) {
  const c = await openSse(`${base}/v1/chat/rooms/${fixture}/stream`, { 'x-galaxie-key': key, ...headers });
  clients.push(c);
  return c;
}
const batches = (c: SseClient) =>
  c.messages
    .filter((m) => m.event === 'chat.batch')
    .map((m) => JSON.parse(m.data) as { batch_id: number; messages: { body: string }[] });

describe('Chat ao vivo: lotes pelo SSE (#964)', () => {
  it('mensagem enviada numa instância chega em lote à outra em até 2 s, só para o cliente dela', async () => {
    const keyA = await tenantKey('lote-a');
    const keyB = await tenantKey('lote-b');
    const fixture = await game();
    const token = await fan(keyA, 1);

    const reader = await stream(baseB, keyA, fixture);
    const other = await stream(baseB, keyB, fixture);
    expect(reader.status).toBe(200);
    expect(reader.headers['x-robots-tag']).toContain('noindex');
    await reader.waitFor((m) => m.event === 'ready');
    await other.waitFor((m) => m.event === 'ready');
    expect(JSON.parse(reader.messages.find((m) => m.event === 'chat.state')!.data)).toEqual({
      state: 'open',
    });

    const sentAt = Date.now();
    expect((await send(baseA, token, fixture, 'Golaço!')).status).toBe(201);
    expect((await send(baseA, token, fixture, 'Que jogo')).status).toBe(201);
    const got = await reader.waitFor((m) => m.event === 'chat.batch', 3_000);
    expect(got.receivedAt - sentAt).toBeLessThanOrEqual(2_000);
    await reader.waitFor(() => batches(reader).flatMap((b) => b.messages).length === 2, 3_000);
    expect(batches(reader).flatMap((b) => b.messages.map((m) => m.body))).toEqual(['Golaço!', 'Que jogo']);
    expect(got.id).toBe(`${got.id!.split('-')[0]}-${batches(reader)[0]!.batch_id}`);

    // rajada: 12 mensagens de torcedores diferentes, enviadas juntas pelas duas instâncias, saem em poucos lotes (no
    // máximo um por segundo por instância; os relógios das instâncias não andam juntos, então não é sempre um só)
    const fans = await Promise.all(Array.from({ length: 12 }, (_, i) => fan(keyA, 100 + i)));
    const before = batches(reader).length;
    const codes = await Promise.all(
      fans.map((t, i) => send(i % 2 ? baseA : baseB, t, fixture, `rajada ${i}`)),
    );
    expect(codes.every((r) => r.status === 201)).toBe(true);
    await reader.waitFor(() => batches(reader).flatMap((b) => b.messages).length === 14, 4_000);
    expect(batches(reader).length - before).toBeLessThan(12);

    // o outro cliente, no mesmo jogo e na mesma instância, não recebe nada
    await new Promise((r) => setTimeout(r, 1_500));
    expect(batches(other)).toEqual([]);
  });

  it('reconexão com Last-Event-ID recupera os lotes perdidos', async () => {
    const key = await tenantKey('lote-reconexao');
    const fixture = await game();
    const token = await fan(key, 1);
    const first = await stream(baseA, key, fixture);
    await first.waitFor((m) => m.event === 'ready');
    await send(baseB, token, fixture, 'um');
    const b1 = await first.waitFor((m) => m.event === 'chat.batch', 3_000);
    first.close();

    // fora do ar: dois lotes passam sem ele
    await send(baseB, token, fixture, 'dois');
    await new Promise((r) => setTimeout(r, 1_300));
    await send(baseB, token, fixture, 'três');
    await new Promise((r) => setTimeout(r, 1_300));

    const back = await stream(baseB, key, fixture, { 'last-event-id': b1.id! });
    await back.waitFor((m) => m.event === 'ready');
    expect(batches(back).flatMap((b) => b.messages.map((m) => m.body))).toEqual(['dois', 'três']);
    expect(back.messages.some((m) => m.event === 'chat.reset')).toBe(false);

    // cursor antigo fora do histórico: chat.reset
    await redis.del(`${keyPrefix}chat:h:${tenantIds.get(key)}:${fixture}`);
    const epoch = b1.id!.split('-')[0]!;
    const lost = await stream(baseA, key, fixture, { 'last-event-id': `${epoch}-0` });
    await lost.waitFor((m) => m.event === 'chat.reset');
    // id fora do formato: 400
    const bad = await stream(baseA, key, fixture, { 'last-event-id': 'abc' });
    expect(bad.status).toBe(400);
  });

  it('reconexão pelo Last-Event-ID não devolve o que saiu do ar e tira da tela o que o widget já tinha (#2179)', async () => {
    const key = await tenantKey('lote-reconexao-moderada');
    const tenantId = tenantIds.get(key)!;
    const fixture = await game();
    const token = await fan(key, 1);
    const first = await stream(baseA, key, fixture);
    await first.waitFor((m) => m.event === 'ready');
    await send(baseB, token, fixture, 'antes');
    const b1 = await first.waitFor((m) => m.event === 'chat.batch', 3_000);
    // a aba escondida fecha o stream; a moderação age na janela fora
    first.close();
    await send(baseB, token, fixture, 'fica');
    await new Promise((r) => setTimeout(r, 1_300));
    await send(baseB, token, fixture, 'sai');
    await new Promise((r) => setTimeout(r, 1_300));
    // a moderação tira 'antes' do ar; 'sai' vira só do autor (shadow)
    const [hidden] = await db.execute<{ id: string }>(
      sql`update chat.message set visibility = 'hidden'
           where tenant_id = ${tenantId} and body = 'antes' returning id`,
    );
    const [shadowed] = await db.execute<{ id: string }>(
      sql`update chat.message set visibility = 'shadow'
           where tenant_id = ${tenantId} and body = 'sai' returning id`,
    );

    const back = await stream(baseB, key, fixture, { 'last-event-id': b1.id! });
    await back.waitFor((m) => m.event === 'ready');
    expect(batches(back).flatMap((b) => b.messages.map((m) => m.body))).toEqual(['fica']);
    const removed = back.messages
      .filter((m) => m.event === 'chat.removed')
      .map((m) => JSON.parse(m.data) as { ids: string[]; shadow?: boolean });
    // a tirada do ar sai para todos; a shadow vai marcada (o autor guarda a dele como "só você vê")
    expect(removed).toEqual([{ ids: [hidden!.id] }, { ids: [shadowed!.id], shadow: true }]);
    expect(back.messages.some((m) => m.event === 'chat.reset')).toBe(false);

    // fora do histórico curto: chat.reset (o widget relê a sala, que só soma) e as remoções mesmo assim
    await redis.del(`${keyPrefix}chat:h:${tenantId}:${fixture}`);
    const lost = await stream(baseA, key, fixture, { 'last-event-id': b1.id! });
    await lost.waitFor((m) => m.event === 'ready');
    expect(lost.messages.some((m) => m.event === 'chat.reset')).toBe(true);
    expect(
      lost.messages
        .filter((m) => m.event === 'chat.removed')
        .map((m) => JSON.parse(m.data) as { ids: string[]; shadow?: boolean }),
    ).toEqual([{ ids: [hidden!.id] }, { ids: [shadowed!.id], shadow: true }]);
  });

  it('sala cheia: a tirada do ar com mais de 300 mensagens depois dela sai da tela no stream e no feed (#2461)', async () => {
    const key = await tenantKey('lote-reconexao-multidao');
    const tenantId = tenantIds.get(key)!;
    const fixture = await game();
    const token = await fan(key, 1);
    const first = await stream(baseA, key, fixture);
    await first.waitFor((m) => m.event === 'ready');
    await send(baseB, token, fixture, 'antiga');
    const b1 = await first.waitFor((m) => m.event === 'chat.batch', 3_000);
    first.close();
    // duas gravações, com folga na segunda: dentro do mesmo milissegundo o id não segue a ordem do insert
    for (const [visibility, count] of [
      ['shadow', 320],
      ['public', 500],
    ] as const)
      await db.execute(sql`
        insert into chat.message (tenant_id, room_id, profile_id, body, purge_at, visibility)
        select m.tenant_id, m.room_id, m.profile_id, 'multidão ' || n, m.purge_at, ${visibility}
          from chat.message m, generate_series(1, ${count}::int) n
         where m.tenant_id = ${tenantId} and m.body = 'antiga'`);
    const [hidden] = await db.execute<{ id: string; newer: number }>(sql`
      update chat.message m set visibility = 'hidden'
       where m.tenant_id = ${tenantId} and m.body = 'antiga'
      returning m.id, (select count(*)::int from chat.message x
                        where x.tenant_id = m.tenant_id and x.room_id = m.room_id and x.id > m.id) as newer`);
    // 320 que só o autor vê e, por cima, 500 públicas: nenhuma pode tomar a vaga da que saiu do ar
    expect(hidden!.newer).toBe(820);

    const back = await stream(baseB, key, fixture, { 'last-event-id': b1.id! });
    await back.waitFor((m) => m.event === 'ready');
    expect(
      back.messages.filter((m) => m.event === 'chat.removed').map((m) => JSON.parse(m.data) as object),
    ).toEqual([{ ids: [hidden!.id] }]);

    const room = await appA.inject({ url: `/v1/chat/rooms/${fixture}`, headers: { 'x-galaxie-key': key } });
    const feed = await appA.inject({ url: room.json().data.feed_url, headers: { 'x-galaxie-key': key } });
    expect(feed.json().data.removed).toEqual([hidden!.id]);
  });

  it('sequência perdida no Valkey: a conexão aberta recebe chat.reset e segue recebendo', async () => {
    const key = await tenantKey('lote-epoca');
    const fixture = await game();
    const token = await fan(key, 1);
    const reader = await stream(baseB, key, fixture);
    await reader.waitFor((m) => m.event === 'ready');
    await send(baseA, token, fixture, 'antes');
    await reader.waitFor((m) => m.event === 'chat.batch', 3_000);
    const room = `${tenantIds.get(key)}:${fixture}`;
    await redis.del(`${keyPrefix}chat:seq:${room}`, `${keyPrefix}chat:epoch:${room}`);
    await send(baseA, token, fixture, 'depois');
    await reader.waitFor((m) => m.event === 'chat.reset', 3_000);
    await reader.waitFor(
      () => batches(reader).some((b) => b.messages.some((m) => m.body === 'depois')),
      3_000,
    );
  });

  it('faixa de conexões estourada: quem entra lê em só leitura e torcedor novo não escreve (D6)', async () => {
    const key = await tenantKey('lote-pico');
    const fixture = await game();
    const veteran = await fan(key, 1);
    expect((await send(baseA, veteran, fixture, 'cheguei cedo')).status).toBe(201);

    const seated = [await stream(baseA, key, fixture), await stream(baseB, key, fixture)];
    for (const c of seated) await c.waitFor((m) => m.event === 'ready');
    const late = await stream(baseB, key, fixture);
    await late.waitFor((m) => m.event === 'ready');
    expect(JSON.parse(late.messages.find((m) => m.event === 'chat.state')!.data)).toEqual({
      state: 'read_only_peak',
      reason: 'peak',
    });

    const newcomer = await fan(key, 2);
    const refused = await send(baseA, newcomer, fixture, 'oi');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { errors: { message: string }[] }).errors[0]!.message).toBe(
      'room_read_only_peak',
    );
    expect((await send(baseB, veteran, fixture, 'sigo aqui')).status).toBe(201);
    // quem excedeu a faixa continua lendo
    await late.waitFor((m) => m.event === 'chat.batch', 3_000);

    // pico da sala e estouro medidos no Valkey pelas duas instâncias, e gravados no banco (#987)
    const tenantId = tenantIds.get(key)!;
    const hash = `${keyPrefix}chat:stats:h:${tenantId}:${fixture}`;
    let h: Record<string, string> = {};
    for (let i = 0; i < 40 && h.peak !== '3'; i++) {
      h = await redis.hgetall(hash);
      if (h.peak !== '3') await new Promise((r) => setTimeout(r, 50));
    }
    expect(h).toMatchObject({ peak: '3', overflow: '1' });
    expect(Number(h.first_overflow_at)).toBeGreaterThan(0);
    const stats = new RedisChatRoomStats(redis, keyPrefix);
    const read = await stats.drain();
    await saveChatRoomStats(db, read);
    // sem a confirmação a sala continua no conjunto (a instância caiu entre ler e gravar); confirmada, sai
    expect((await stats.drain()).some((r) => r.eventId === fixture)).toBe(true);
    await stats.ack(read);
    expect((await stats.drain()).some((r) => r.eventId === fixture)).toBe(false);
    const saved = await readChatRoomStats(db, tenantId, fixture);
    expect(saved).toMatchObject({ peakConnections: 3, overflowConnections: 1 });
    expect(saved!.firstOverflowAt).toBeInstanceOf(Date);
    // leitura velha (outra instância, gravação repetida) não volta o número para trás
    await saveChatRoomStats(db, [
      { ...saved!, peakConnections: 1, overflowConnections: 0, firstOverflowAt: null, peakAt: new Date() },
    ]);
    expect(await readChatRoomStats(db, tenantId, fixture)).toMatchObject({
      peakConnections: 3,
      overflowConnections: 1,
      peakAt: saved!.peakAt,
      firstOverflowAt: saved!.firstOverflowAt,
    });
    const month = saved!.firstOverflowAt!.toISOString().slice(0, 7);
    expect(await chatOverflowInMonth(db, tenantId, month)).toEqual({ rooms: 1, connections: 1 });
    // cliente apagado com a leitura ainda no Valkey: a linha dele sai e o resto do lote grava
    const ghost = '00000000-0000-4000-8000-0000000009ee';
    await saveChatRoomStats(db, [
      { ...saved!, tenantId: ghost, peakConnections: 9 },
      { ...saved!, peakConnections: 4, peakAt: new Date() },
    ]);
    expect(await readChatRoomStats(db, ghost, fixture)).toBeNull();
    expect(await readChatRoomStats(db, tenantId, fixture)).toMatchObject({ peakConnections: 4 });

    // relatório de fim de jogo (#987 parte 2): só contagem, o lance mais perto do minuto de mais conversa, uma vez
    const pendingIds = async () =>
      (await pendingChatRoomReports(db, new Date(), new Date(Date.now() - 86_400_000), 500)).rows.map(
        (r) => `${r.tenantId}:${r.eventId}`,
      );
    expect(await pendingIds()).toContain(`${tenantId}:${fixture}`);
    // o lance entra no minuto da conversa (o relatório liga pelo horário): sem depender da velocidade do runner.
    // Na hora da PRIMEIRA mensagem: se as duas caírem em minutos diferentes, o empate põe o minuto mais antigo em
    // moments[0], e a janela dele (até 1 minuto depois do início) não alcança a última mensagem (#1913)
    const [first] = await db.execute<{ at: string }>(sql`
      select min(m.created_at)::text as at from chat.message m join chat.room r on r.id = m.room_id
       where r.tenant_id = ${tenantId} and r.event_id = ${fixture}`);
    const playedAt = new Date(first!.at);
    await db.insert(chatGameMessage).values([
      {
        eventId: fixture,
        sourceKey: 'incident:gol',
        createdAt: playedAt,
        kind: 'goal',
        data: {
          minute: 23,
          extra: null,
          detail: 'Normal Goal',
          team: { id: 't', name: 'Casa', crest_url: null },
          player: null,
          score: { home: 1, away: 0 },
        },
      },
      {
        eventId: fixture,
        sourceKey: 'incident:anulado',
        createdAt: playedAt,
        kind: 'goal',
        data: {
          minute: 24,
          extra: null,
          detail: 'Goal cancelled',
          team: null,
          player: null,
          score: null,
          cancelled: true,
        },
      },
    ]);
    // duas instâncias ao mesmo tempo: só uma conta e grava
    const closed = await Promise.all([
      closeChatRoomReport(db, { tenantId, eventId: fixture, reactions: { fire: 2, clap: 1 } }),
      closeChatRoomReport(db, { tenantId, eventId: fixture, reactions: { fire: 2, clap: 1 } }),
    ]);
    expect(closed.filter(Boolean)).toHaveLength(1);
    const [report] = await db.execute<{
      messages: number;
      held_messages: number;
      writers: number;
      reactions: Record<string, number>;
      moments: { messages: number; play: { kind: string; minute: number; team: string } | null }[];
    }>(sql`select messages, held_messages, writers, reactions, moments from chat.room_stats
            where tenant_id = ${tenantId} and event_id = ${fixture}`);
    expect(report).toMatchObject({
      messages: 2,
      held_messages: 0,
      writers: 1,
      reactions: { fire: 2, clap: 1 },
    });
    const total = report!.moments.reduce((n, m) => n + m.messages, 0);
    expect(total).toBe(2);
    expect(report!.moments[0]!.play).toEqual({ kind: 'goal', minute: 23, extra: null, team: 'Casa' });
    // fechado uma vez: a segunda rodada (outra instância) não reescreve, e a sala sai da lista
    expect(await closeChatRoomReport(db, { tenantId, eventId: fixture, reactions: null })).toBe(false);
    expect(await pendingIds()).not.toContain(`${tenantId}:${fixture}`);

    // a fila anda em páginas: sala que não pode fechar não segura as mais novas; jogo adiado fica de fora
    const extra = [randomUUID(), randomUUID(), randomUUID()];
    await saveChatRoomStats(
      db,
      extra.map((eventId) => ({ ...saved!, eventId, peakAt: new Date() })),
    );
    const postponed = await game();
    await saveChatRoomStats(db, [{ ...saved!, eventId: postponed, peakAt: new Date() }]);
    await db.execute(sql`update core.event set status = 'postponed' where id = ${postponed}`);
    const seen: string[] = [];
    let after: Awaited<ReturnType<typeof pendingChatRoomReports>>['next'] = null;
    for (let i = 0; i < 50; i++) {
      const page = await pendingChatRoomReports(db, new Date(), new Date(Date.now() - 86_400_000), 2, after);
      expect(page.rows.length).toBeLessThanOrEqual(2);
      seen.push(...page.rows.map((r) => `${r.tenantId}:${r.eventId}`));
      if (!page.next) break;
      after = page.next;
    }
    expect(seen).toEqual(expect.arrayContaining(extra.map((e) => `${tenantId}:${e}`)));
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).not.toContain(`${tenantId}:${postponed}`);

    // o apagamento pelo prazo já pode ter levado mensagens: o relatório fecha sem contagem, não com número parcial
    expect(
      await closeChatRoomReport(db, {
        tenantId,
        eventId: extra[0]!,
        reactions: null,
        messagesComplete: false,
      }),
    ).toBe(true);
    const [unknown] = await db.execute<{
      report_at: Date | null;
      messages: number | null;
      writers: number | null;
      moments: unknown;
    }>(sql`select report_at, messages, writers, moments from chat.room_stats
            where tenant_id = ${tenantId} and event_id = ${extra[0]!}`);
    expect(unknown).toMatchObject({ messages: null, writers: null, moments: null });
    expect(unknown!.report_at).not.toBeNull();
  });
});

describe('Chat ao vivo: reações (#967)', () => {
  const react = (base: string, token: string, fixture: string, reaction: string) =>
    fetch(`${base}/v1/chat/rooms/${fixture}/reactions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reaction }),
    });

  it('contagem agregada chega em até 2 s à outra instância; spam é limitado; menor de 13 não reage', async () => {
    const key = await tenantKey('reacao-a');
    const other = await tenantKey('reacao-b');
    const fixture = await game();
    const reader = await stream(baseB, key, fixture);
    const outside = await stream(baseB, other, fixture);
    await reader.waitFor((m) => m.event === 'ready');
    await outside.waitFor((m) => m.event === 'ready');
    const snapshot = reader.messages.find((m) => m.event === 'chat.reactions')!;
    expect(JSON.parse(snapshot.data)).toMatchObject({ snapshot: true, total: {} });

    const adult = await fan(key, 1);
    const spam = await Promise.all(Array.from({ length: 8 }, () => react(baseA, adult, fixture, 'fire')));
    const accepted = await Promise.all(
      spam.map(async (r) => ((await r.json()) as { data: { accepted: boolean } }).data.accepted),
    );
    expect(spam.every((r) => r.status === 202)).toBe(true);
    expect(accepted.filter(Boolean)).toHaveLength(5);

    // o limite é por pessoa por segundo: o próximo segundo volta a aceitar
    await new Promise((r) => setTimeout(r, 1_100));
    const sentAt = Date.now();
    expect((await react(baseB, adult, fixture, 'clap')).status).toBe(202);
    const got = await reader.waitFor(
      (m) => m.event === 'chat.reactions' && !JSON.parse(m.data).snapshot,
      4_000,
    );
    expect(got.receivedAt - sentAt).toBeLessThanOrEqual(2_000);
    await reader.waitFor(
      () =>
        reader.messages
          .filter((m) => m.event === 'chat.reactions')
          .some((m) => JSON.parse(m.data).total?.fire === 5 && JSON.parse(m.data).total?.clap === 1),
      4_000,
    );
    // o outro cliente no mesmo jogo não vê a contagem deste
    expect(
      outside.messages.filter((m) => m.event === 'chat.reactions' && !JSON.parse(m.data).snapshot),
    ).toEqual([]);
    const room = await appA.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': key },
    });
    expect(room.json().data.reactions).toEqual({ fire: 5, clap: 1 });

    const kid = await fan(key, 2, 'under13');
    expect((await react(baseA, kid, fixture, 'fire')).status).toBe(403);
    expect((await react(baseA, adult, fixture, 'heart')).status).toBe(400);

    // banimento no cliente barra a reação (decisão de 15/11); a punição vale em até 10 s (cache da rota)
    const banned = await fan(key, 3);
    const bannedId = JSON.parse(Buffer.from(banned.slice(4).split('.')[0]!, 'base64url').toString())
      .p as string;
    const day = 24 * 3600_000;
    await applySanction(db, {
      tenantId: tenantIds.get(key)!,
      profileId: bannedId,
      accountId: null,
      level: 'ban',
      hidden: false,
      scope: 'tenant',
      scopeId: null,
      reason: 'harassment',
      caseId: null,
      actor: { id: 'user:mod1', kind: 'person' },
      endsAt: null,
      now: new Date(Date.now() - 1_000),
      clocks: {
        contentPurgeAt: new Date(Date.now() + 30 * day),
        decisionPurgeAt: new Date(Date.now() + 365 * day),
      },
    });
    const refused = await react(baseA, banned, fixture, 'fire');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { errors: { message: string }[] }).errors[0]!.message).toBe(
      'sanctioned',
    );
  });
});

describe('Chat ao vivo: enquete na sala (#984)', () => {
  const secret = (key: string, method: 'POST' | 'PATCH', url: string, payload: object) =>
    appA.inject({ method, url, headers: { 'x-galaxie-key': key }, payload });
  const vote = (base: string, token: string, pollId: string, optionId: string) =>
    fetch(`${base}/v1/polls/${pollId}/votes`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ option_id: optionId }),
    });
  type StreamPoll = { id: string; open: boolean; total_votes: number; my_option_id: string | null };
  const polls = (c: SseClient) =>
    c.messages.filter((m) => m.event === 'chat.poll').map((m) => JSON.parse(m.data).poll as StreamPoll);

  it('enquete lançada e resultado do voto chegam à outra instância em até 2 s, só no cliente dela', async () => {
    const key = await tenantKey('enquete-a');
    const other = await tenantKey('enquete-b');
    const fixture = await game();
    const reader = await stream(baseB, key, fixture);
    const outside = await stream(baseB, other, fixture);
    await reader.waitFor((m) => m.event === 'ready');
    await outside.waitFor((m) => m.event === 'ready');
    const opening = reader.messages.find((m) => m.event === 'chat.polls')!;
    expect(JSON.parse(opening.data)).toEqual({ polls: [], snapshot: true });

    const launchedAt = Date.now();
    const created = await secret(key, 'POST', '/v1/polls', {
      fixture_id: fixture,
      question: 'Quem marca primeiro?',
      options: ['Time X', 'Time Y', 'Ninguém'],
    });
    expect(created.statusCode).toBe(201);
    const poll = created.json().data as { id: string; options: { id: string }[] };
    const launched = await reader.waitFor((m) => m.event === 'chat.poll', 4_000);
    expect(launched.receivedAt - launchedAt).toBeLessThanOrEqual(2_000);
    expect(JSON.parse(launched.data).poll).toMatchObject({ id: poll.id, open: true, total_votes: 0 });

    // 13 a 17 vota (portão `react`); o resultado sai agregado, sem o voto de ninguém
    const teen = await fan(key, 31, '13_17');
    const votedAt = Date.now();
    expect((await vote(baseA, teen, poll.id, poll.options[1]!.id)).status).toBe(201);
    const counted = await reader.waitFor(() => polls(reader).some((p) => p.total_votes === 1), 4_000);
    expect(counted.receivedAt - votedAt).toBeLessThanOrEqual(2_000);
    expect(polls(reader).every((p) => p.my_option_id === null)).toBe(true);

    // fechar também chega ao vivo
    expect((await secret(key, 'PATCH', `/v1/polls/${poll.id}`, { closed: true })).statusCode).toBe(200);
    await reader.waitFor(() => polls(reader).some((p) => !p.open), 4_000);

    // quem entra depois recebe a enquete na abertura
    const late = await stream(baseA, key, fixture);
    await late.waitFor((m) => m.event === 'ready');
    const snap = JSON.parse(late.messages.find((m) => m.event === 'chat.polls')!.data);
    expect(snap.polls).toHaveLength(1);
    expect(snap.polls[0]).toMatchObject({ id: poll.id, open: false, total_votes: 1, my_option_id: null });

    // o outro cliente no mesmo jogo não vê a enquete deste
    expect(polls(outside)).toEqual([]);
  });

  it('enquete que fecha pelo prazo chega fechada sem ninguém avisar', async () => {
    const key = await tenantKey('enquete-prazo');
    const fixture = await game();
    const created = await secret(key, 'POST', '/v1/polls', {
      fixture_id: fixture,
      question: 'Nota do juiz?',
      options: ['Boa', 'Ruim'],
      closes_at: new Date(Date.now() + 2_500).toISOString(),
    });
    expect(created.statusCode).toBe(201);
    const reader = await stream(baseB, key, fixture);
    await reader.waitFor((m) => m.event === 'ready');
    expect(JSON.parse(reader.messages.find((m) => m.event === 'chat.polls')!.data).polls[0].open).toBe(true);
    await reader.waitFor(() => polls(reader).some((p) => !p.open), 5_000);
  });
});

describe('Chat ao vivo: tirada e devolvida pela equipe no painel (#1705)', () => {
  it('tirada sai da tela nas duas instâncias; devolvida entra uma vez só no lote, marcada', async () => {
    const key = await tenantKey('liberada');
    const tenantId = tenantIds.get(key)!;
    const fixture = await game();
    const token = await fan(key, 1);
    const onA = await stream(baseA, key, fixture);
    const onB = await stream(baseB, key, fixture);
    await onA.waitFor((m) => m.event === 'ready');
    await onB.waitFor((m) => m.event === 'ready');
    expect((await send(baseA, token, fixture, 'volta já')).status).toBe(201);
    await onB.waitFor((m) => m.event === 'chat.batch', 3_000);
    const [row] = await db.execute<{ id: string; room_id: string }>(
      sql`select id, room_id from chat.message where tenant_id = ${tenantId} and body = 'volta já'`,
    );
    // o painel (fora da API): muda e avisa na mesma transação
    const panel = (hidden: boolean) =>
      db.transaction(async (tx) => {
        await tx.execute(
          sql`update chat.message set visibility = ${hidden ? 'hidden' : 'public'} where id = ${row!.id}`,
        );
        await notifyChatVisibility(tx, {
          tenantId,
          roomId: row!.room_id,
          fixtureId: fixture,
          messageId: row!.id,
          hidden,
        });
      });

    await panel(true);
    for (const c of [onA, onB]) {
      const removed = await c.waitFor((m) => m.event === 'chat.removed', 3_000);
      expect(JSON.parse(removed.data)).toEqual({ ids: [row!.id] });
    }

    await panel(false);
    const released = (c: SseClient) =>
      batches(c)
        .flatMap((b) => b.messages as Array<{ id?: string; body: string; released?: boolean }>)
        .filter((m) => m.released);
    for (const c of [onA, onB]) await c.waitFor(() => released(c).length > 0, 4_000);
    // as duas instâncias ouviram o aviso; só uma pôs na fila
    await new Promise((r) => setTimeout(r, 1_500));
    for (const c of [onA, onB]) {
      expect(released(c)).toEqual([
        expect.objectContaining({ id: row!.id, body: 'volta já', released: true }),
      ]);
      expect(c.messages.filter((m) => m.event === 'chat.removed')).toHaveLength(1);
    }

    // devolvida e tirada de novo logo em seguida (antes do lote): a devolução não sai
    await panel(false);
    await panel(true);
    for (const c of [onA, onB])
      await c.waitFor(() => c.messages.filter((m) => m.event === 'chat.removed').length === 2, 3_000);
    await new Promise((r) => setTimeout(r, 2_000));
    for (const c of [onA, onB]) expect(released(c)).toHaveLength(1);
  });
});

describe('Chat ao vivo: destaques do anfitrião (#968)', () => {
  type Highlight = { id: string; body: string; host_label: string; minute: number | null };
  const lists = (c: SseClient) =>
    c.messages
      .filter((m) => m.event === 'chat.highlights')
      .map((m) => JSON.parse(m.data) as { highlights: Highlight[]; snapshot?: true });

  it('publicado e tirado do ar no painel chegam às duas instâncias, só no cliente dele, e vão no GET', async () => {
    const key = await tenantKey('anfitriao-a');
    const other = await tenantKey('anfitriao-b');
    const tenantId = tenantIds.get(key)!;
    const fixture = await game();
    const onA = await stream(baseA, key, fixture);
    const onB = await stream(baseB, key, fixture);
    const outside = await stream(baseB, other, fixture);
    for (const c of [onA, onB, outside]) await c.waitFor((m) => m.event === 'ready');
    expect(lists(onA)).toEqual([{ highlights: [], snapshot: true }]);

    // o painel (fora da API): grava e avisa na mesma transação
    const posted = await db.transaction((tx) =>
      postRoomHighlight(tx as unknown as Database, {
        tenantId,
        eventId: fixture,
        body: 'Gol! Quem foi o melhor em campo?',
        hostLabel: 'Clube',
        minute: 63,
        by: 'tenant:u1',
      }),
    );
    for (const c of [onA, onB]) {
      await c.waitFor(() => lists(c).length === 2, 3_000);
      expect(lists(c)[1]).toEqual({
        highlights: [
          expect.objectContaining({
            id: posted.id,
            body: 'Gol! Quem foi o melhor em campo?',
            host_label: 'Clube',
            minute: 63,
          }),
        ],
      });
    }

    // sem esperar o retrato curto vencer: o aviso já trocou o retrato da sala
    const room = await appA.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': key },
    });
    expect(room.json().data.highlights).toEqual([
      expect.objectContaining({ id: posted.id, host_label: 'Clube' }),
    ]);

    await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: posted.id, by: 'tenant:u1' });
    for (const c of [onA, onB]) {
      await c.waitFor(() => lists(c).length === 3, 3_000);
      expect(lists(c)[2]).toEqual({ highlights: [] });
    }
    // quem entra logo depois abre sem ele (o retrato de antes da remoção saiu com o aviso); o outro cliente nunca
    // recebeu nada além da lista vazia da abertura
    const late = await stream(baseA, key, fixture);
    await late.waitFor((m) => m.event === 'ready');
    expect(lists(late)).toEqual([{ highlights: [], snapshot: true }]);
    expect(lists(outside)).toEqual([{ highlights: [], snapshot: true }]);
  });

  it('antes da abertura o stream não manda destaque; quando a sala abre, manda', async () => {
    const key = await tenantKey('anfitriao-c');
    const tenantId = tenantIds.get(key)!;
    const now = Date.now();
    const [row] = await db
      .insert(event)
      .values({
        sport: 'football',
        startsAt: new Date(now + 6 * 3_600_000),
        endsAtExpected: new Date(now + 8 * 3_600_000),
        status: 'scheduled',
      })
      .returning({ id: event.id });
    const fixture = row!.id;
    const post = (body: string) =>
      db.transaction((tx) =>
        postRoomHighlight(tx as unknown as Database, {
          tenantId,
          eventId: fixture,
          body,
          hostLabel: 'Clube',
          minute: null,
          by: 'tenant:u1',
        }),
      );
    const early = await post('Daqui a pouco começa');
    const c = await stream(baseA, key, fixture);
    await c.waitFor((m) => m.event === 'ready');
    await new Promise((r) => setTimeout(r, 800));
    expect(lists(c)).toEqual([]);
    const room = await appA.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': key },
    });
    expect(room.json().data.highlights).toEqual([]);

    // a sala abre: a próxima mudança chega com a lista inteira
    await db
      .update(event)
      .set({ startsAt: new Date(now - 60_000), status: 'live' })
      .where(sql`${event.id} = ${fixture}`);
    const later = await post('Começou!');
    await c.waitFor(() => lists(c).length === 1, 3_000);
    expect(lists(c)[0]!.highlights.map((h) => h.id)).toEqual([later.id, early.id]);
  });
});
