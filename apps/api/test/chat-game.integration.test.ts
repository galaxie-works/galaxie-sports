import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDb,
  createDb,
  event,
  eventIncident,
  eventParticipant,
  participant,
  person,
  runMigrations,
  sport,
  type Database,
} from '@galaxie/db';
import { eq, sql } from 'drizzle-orm';
import { addEntry, ensureWallet, getWallet, type TaskDeps } from '@galaxie/cosmos';
import { gameText } from '@galaxie/engage';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { ChatCosmosHost } from '../src/chat/cosmos-host.js';
import { FanTenantAccess } from '../src/engage/fan-tenant.js';
import { buildServer } from '../src/server.js';
import { openSse, type SseClient, type SseMessage } from './sse-client.js';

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
/** Duas instâncias: as duas recebem a mudança, só uma grava e publica. */
let appA: FastifyInstance;
let appB: FastifyInstance;
let baseB: string;
const clients: SseClient[] = [];
let home: string;
let away: string;
let scorer: string;

const server = () =>
  buildServer({
    db,
    redis,
    keyPrefix,
    usagePersist: false,
    moduleUsage: false,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    realtime: { pollIntervalMs: 200 },
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
    chat: { stream: { heartbeatMs: 1_000 } },
  });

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
  const teams = await db
    .insert(participant)
    .values([
      { sport: 'football', kind: 'club', name: 'Palmeiras' },
      { sport: 'football', kind: 'club', name: 'Botafogo' },
    ])
    .returning({ id: participant.id });
  home = teams[0]!.id;
  away = teams[1]!.id;
  scorer = (await db.insert(person).values({ name: 'Estêvão' }).returning({ id: person.id }))[0]!.id;
  appA = server();
  appB = server();
  await appA.listen({ host: '127.0.0.1', port: 0 });
  await appB.listen({ host: '127.0.0.1', port: 0 });
  baseB = `http://127.0.0.1:${(appB.server.address() as AddressInfo).port}`;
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

async function tenantKey(slug: string, eventKinds?: string[]): Promise<string> {
  const res = await appA.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules: ['core_data', 'live_chat'] },
  });
  expect(res.statusCode).toBe(201);
  const key = res.json().key.key as string;
  if (eventKinds) {
    const cfg = await appA.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': key },
      payload: { eventKinds },
    });
    expect(cfg.json().data.event_kinds).toEqual(eventKinds);
  }
  return key;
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
      score: { home: 0, away: 0 },
    })
    .returning({ id: event.id });
  await db.insert(eventParticipant).values([
    { eventId: row!.id, participantId: home, side: 'home' },
    { eventId: row!.id, participantId: away, side: 'away' },
  ]);
  return row!.id;
}

let seq = 0;
const incident = (
  eventId: string,
  type: string,
  detail: string,
  participantId = home,
  personId: string | null = scorer,
  minute = 23,
  sequence = ++seq,
) => db.insert(eventIncident).values({ eventId, type, detail, participantId, personId, minute, sequence });

async function stream(key: string, fixture: string) {
  const c = await openSse(`${baseB}/v1/chat/rooms/${fixture}/stream`, { 'x-galaxie-key': key });
  clients.push(c);
  await c.waitFor((m) => m.event === 'ready');
  return c;
}
type Game = {
  id: string;
  kind: string;
  cancelled: boolean;
  text: Record<string, string>;
  team: { name: string } | null;
};
const games = (c: SseClient) =>
  c.messages
    .filter((m) => m.event === 'chat.game')
    .flatMap((m) => (JSON.parse(m.data) as { messages: Game[] }).messages);
const live = (m: SseMessage) =>
  m.event === 'chat.game' && !(JSON.parse(m.data) as { snapshot?: boolean }).snapshot;

describe('Chat ao vivo: o jogo dentro do chat (#965)', () => {
  it('gol aparece em até 2 s, com time, autor e placar; VAR anula sem apagar', async () => {
    const key = await tenantKey('jogo-a');
    const fixture = await game();
    const reader = await stream(key, fixture);

    await db
      .update(event)
      .set({ score: { home: 1, away: 0 } })
      .where(eq(event.id, fixture));
    const at = Date.now();
    await incident(fixture, 'goal', 'Normal Goal');
    const got = await reader.waitFor(live, 4_000);
    expect(got.receivedAt - at).toBeLessThanOrEqual(2_000);
    const [goal] = games(reader);
    expect(goal).toMatchObject({ kind: 'goal', cancelled: false, team: { name: 'Palmeiras' } });
    expect(goal!.text['pt-BR']).toBe("23' ⚽ Gol: Palmeiras (Estêvão). 1-0");
    // duas instâncias receberam a mudança: uma mensagem só
    await new Promise((r) => setTimeout(r, 1_500));
    expect(games(reader).filter((g) => g.kind === 'goal')).toHaveLength(1);

    // VAR inferido pelo writer e, depois, o do próprio fornecedor: um gol anulado, um VAR só
    await incident(fixture, 'var', 'Goal cancelled', home, null, 24, 100_000);
    await incident(fixture, 'var', 'Goal cancelled', home, null, 25);
    // o gol anulado e a mensagem do VAR podem chegar em lotes diferentes: espera os dois
    await reader.waitFor(
      () =>
        games(reader).some((g) => g.kind === 'goal' && g.cancelled) &&
        games(reader).some((g) => g.kind === 'var'),
      4_000,
    );
    const fixed = games(reader)
      .filter((g) => g.id === goal!.id)
      .at(-1)!;
    expect(fixed.text['pt-BR']).toMatch(/Anulado pelo VAR/);
    expect(games(reader).some((g) => g.kind === 'var')).toBe(true);

    // o GET traz o jogo dentro do chat (o gol continua, anulado)
    const room = await appA.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': key },
    });
    const list = room.json().data.game_messages as Game[];
    expect(list.map((g) => g.kind)).toEqual(['goal', 'var']);
    expect(list[0]!.cancelled).toBe(true);

    // quem entra depois recebe a lista inteira na abertura
    const late = await stream(key, fixture);
    expect(games(late).map((g) => g.kind)).toEqual(['goal', 'var']);
  });

  it('dois VAR iguais no mesmo minuto não travam o jogo do chat (#2018: insert de várias linhas)', async () => {
    const key = await tenantKey('jogo-var-dobro');
    const fixture = await game();
    const reader = await stream(key, fixture);
    // gol já anulado na origem e dois VAR de anulação no mesmo minuto e time: a mesma chave duas vezes
    await incident(fixture, 'goal', 'Goal Disallowed', home, scorer, 67);
    await incident(fixture, 'var', 'Goal cancelled', home, null, 67);
    await incident(fixture, 'var', 'Goal Disallowed - offside', home, null, 67);
    await reader.waitFor(() => games(reader).some((g) => g.kind === 'var'), 4_000);
    // o próximo gol continua chegando
    await db
      .update(event)
      .set({ score: { home: 1, away: 0 } })
      .where(eq(event.id, fixture));
    await incident(fixture, 'goal', 'Normal Goal', home, scorer, 70);
    await reader.waitFor(() => games(reader).some((g) => g.kind === 'goal' && !g.cancelled), 4_000);
  });

  it('cliente que desliga cartões não recebe cartão; amarelo nunca vira mensagem', async () => {
    const noCards = await tenantKey('jogo-sem-cartao', ['goal', 'var', 'kickoff', 'half_time', 'full_time']);
    const all = await tenantKey('jogo-com-cartao');
    const fixture = await game();
    const quiet = await stream(noCards, fixture);
    const loud = await stream(all, fixture);

    await incident(fixture, 'card', 'Yellow Card', away);
    await incident(fixture, 'card', 'Red Card', away);
    await loud.waitFor(live, 4_000);
    expect(games(loud).map((g) => g.kind)).toEqual(['red_card']);

    await db.update(event).set({ status: 'finished' }).where(eq(event.id, fixture));
    await quiet.waitFor(live, 4_000);
    expect(games(quiet).map((g) => g.kind)).toEqual(['full_time']);
  });

  it('gol que o fornecedor regravou por UPDATE (sem lance novo) entra na mudança de placar; gol antigo não volta', async () => {
    const key = await tenantKey('jogo-update');
    const fixture = await game();
    const reader = await stream(key, fixture);
    await incident(fixture, 'subst', 'Substitution 1', home, scorer, 46, 1);
    await new Promise((r) => setTimeout(r, 1_000));
    // a linha da substituição vira o gol de 45+2 (lance atrasado entrou no meio da lista)
    await db
      .update(eventIncident)
      .set({ type: 'goal', detail: 'Normal Goal', minute: 45, extra: 2 })
      .where(eq(eventIncident.eventId, fixture));
    await db
      .update(event)
      .set({ score: { home: 1, away: 0 } })
      .where(eq(event.id, fixture));
    await reader.waitFor(() => games(reader).some((g) => g.kind === 'goal'), 4_000);
    // a mesma linha agora em outra posição (lance atrasado antes dela): nenhuma mensagem nova
    await db.update(eventIncident).set({ sequence: 9 }).where(eq(eventIncident.eventId, fixture));
    await incident(fixture, 'card', 'Yellow Card', away, null, 10, 2);
    await new Promise((r) => setTimeout(r, 1_500));
    expect(games(reader).filter((g) => g.kind === 'goal')).toHaveLength(1);
  });

  it('jogo encerrado sem acompanhamento ao vivo não despeja gols no chat', async () => {
    const key = await tenantKey('jogo-tardio');
    const fixture = await game();
    await db.update(event).set({ status: 'finished' }).where(eq(event.id, fixture));
    await incident(fixture, 'goal', 'Normal Goal');
    await new Promise((r) => setTimeout(r, 1_500));
    const room = await appA.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${fixture}`,
      headers: { 'x-galaxie-key': key },
    });
    expect(room.json().data.game_messages).toEqual([]);
  });

  it('Cosmos anfitriã (#1828): destaque no lance, só no cliente que ligou; gol anulado sai do topo', async () => {
    const key = await tenantKey('jogo-cosmos');
    const other = await tenantKey('jogo-sem-cosmos');
    await db.execute(sql`
      insert into chat.tenant_config (tenant_id, cosmos_host, updated_by)
      select id, true, 'test' from api.tenant where slug = 'jogo-cosmos'
      on conflict (tenant_id) do update set cosmos_host = true`);
    const fixture = await game();
    const reader = await stream(key, fixture);
    const outsider = await stream(other, fixture);
    type H = { body: string; host_label: string; minute: number | null };
    const tops = (c: SseClient) =>
      c.messages
        .filter((m) => m.event === 'chat.highlights')
        .map((m) => (JSON.parse(m.data) as { highlights: H[] }).highlights);

    await incident(fixture, 'goal', 'Normal Goal', home, scorer, 31);
    await reader.waitFor(() => tops(reader).some((l) => l.length > 0), 4_000);
    expect(tops(reader).at(-1)![0]).toMatchObject({ host_label: 'jogo-cosmos', minute: 31 });
    expect(tops(reader).at(-1)![0]!.body).toMatch(/Gol: Palmeiras/);

    // e a enquete do momento: próximo gol, com os dois times e "Ninguém", no stream da sala
    type P = {
      id: string;
      open: boolean;
      question: string | null;
      auto_kind: string | null;
      options: { label: string | null }[];
    };
    const polls = (c: SseClient) =>
      c.messages.filter((m) => m.event === 'chat.poll').map((m) => (JSON.parse(m.data) as { poll: P }).poll);
    await reader.waitFor(() => polls(reader).length > 0, 4_000);
    expect(polls(reader)[0]).toMatchObject({ question: 'Quem marca o próximo gol?', auto_kind: null });
    expect(
      polls(reader)[0]!
        .options.map((o) => o.label)
        .at(-1),
    ).toBe('Ninguém');

    await incident(fixture, 'var', 'Goal cancelled', home, null, 32);
    await reader.waitFor(
      () => tops(reader).some((l) => l.length > 0 && l.every((h) => !/Gol: Palmeiras/.test(h.body))),
      4_000,
    );
    // o VAR virou o destaque de cima; o do gol anulado saiu
    expect(
      tops(reader)
        .at(-1)!
        .map((h) => h.body)
        .join(' '),
    ).not.toMatch(/Gol: Palmeiras/);
    await new Promise((r) => setTimeout(r, 500));
    expect(tops(outsider).every((l) => l.length === 0)).toBe(true);
    expect(polls(outsider)).toEqual([]);

    // gol que o provedor entrega depois do fim: destaque sim, "próximo gol" não
    // o VAR fechou o "próximo gol" do gol anulado (o aviso chega pelo stream)
    await reader.waitFor(() => polls(reader).some((p) => !p.open), 4_000);
    const before = new Set(polls(reader).map((p) => p.id));
    await db.update(event).set({ status: 'finished' }).where(eq(event.id, fixture));
    await incident(fixture, 'goal', 'Normal Goal', away, null, 88);
    await reader.waitFor(() => tops(reader).some((l) => l.some((h) => h.minute === 88)), 4_000);
    await new Promise((r) => setTimeout(r, 500));
    expect(polls(reader).filter((p) => !before.has(p.id))).toEqual([]);
  });

  it('Cosmos anfitriã: a cópia que achou o lance novo mas chegou depois acerta o destaque da outra', async () => {
    await tenantKey('jogo-cosmos-corrida');
    await db.execute(sql`
      insert into chat.tenant_config (tenant_id, cosmos_host, updated_by)
      select id, true, 'test' from api.tenant where slug = 'jogo-cosmos-corrida'
      on conflict (tenant_id) do update set cosmos_host = true`);
    const fixture = await game();
    const host = new ChatCosmosHost(db);
    const key = 'goal:x:y:31';
    const data = (home: number) => ({
      minute: 31,
      extra: null,
      detail: 'Normal Goal',
      team: { id: randomBytes(4).toString('hex'), name: 'Palmeiras', crest_url: null },
      player: 'Fulano',
      score: { home, away: 0 },
    });
    const v1 = data(1);
    const v2 = { ...data(2), team: v1.team };
    const bodies = async () =>
      [
        ...(await db.execute<{ body: string }>(sql`
          select h.body from chat.room_highlight h join api.tenant t on t.id = h.tenant_id
           where t.slug = 'jogo-cosmos-corrida' and h.event_id = ${fixture}::uuid and h.removed_at is null`)),
      ].map((r) => r.body);
    // A grava o lance (1x0) e publica
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${fixture}::uuid, ${key}, 'goal', ${JSON.stringify(v1)}::jsonb)`);
    await host.handle({ eventId: fixture, sourceKey: key, kind: 'goal', data: v1, created: true });
    expect(await bodies()).toEqual([gameText({ kind: 'goal', ...v1 })['pt-BR']]);
    // B leu antes de A gravar (achou o lance novo) e grava o placar acertado (2x0) depois do destaque de A
    await db.execute(sql`update chat.game_message set data = ${JSON.stringify(v2)}::jsonb
      where event_id = ${fixture}::uuid and source_key = ${key}`);
    await host.handle({ eventId: fixture, sourceKey: key, kind: 'goal', data: v2, created: true });
    expect(await bodies()).toEqual([gameText({ kind: 'goal', ...v2 })['pt-BR']]);
  });
  it('Cosmos anfitriã segue os direitos e o estado do cliente (#2409): trial vencido não recebe, concedido recebe', async () => {
    await tenantKey('jogo-cosmos-trial');
    await tenantKey('jogo-cosmos-pago');
    await db.execute(sql`
      insert into chat.tenant_config (tenant_id, cosmos_host, updated_by)
      select id, true, 'test' from api.tenant where slug in ('jogo-cosmos-trial', 'jogo-cosmos-pago')
      on conflict (tenant_id) do update set cosmos_host = true`);
    // a coluna segue com o live_chat, mas o trial venceu
    await db.execute(sql`update api.tenant set state = 'trial', trial_ends_at = now() - interval '1 day'
      where slug = 'jogo-cosmos-trial'`);
    const fixture = await game();
    const host = new ChatCosmosHost(db, { access: new FanTenantAccess(db) });
    const data = {
      minute: 31,
      extra: null,
      detail: 'Normal Goal',
      team: { id: home, name: 'Palmeiras', crest_url: null },
      player: 'Estêvão',
      score: { home: 1, away: 0 },
    };
    const write = async (key: string, h: ChatCosmosHost) => {
      await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
        values (${fixture}::uuid, ${key}, 'goal', ${JSON.stringify(data)}::jsonb)`);
      await h.handle({ eventId: fixture, sourceKey: key, kind: 'goal', data, created: true });
      await h.drain();
    };
    const count = async (slug: string, table: 'chat.room_highlight' | 'community.poll') =>
      (
        await db.execute<{ n: number }>(sql`
          select count(*)::int as n from ${sql.raw(table)} x join api.tenant t on t.id = x.tenant_id
           where t.slug = ${slug} and x.event_id = ${fixture}::uuid`)
      )[0]!.n;
    await write('goal:t:p:31', host);
    expect(await count('jogo-cosmos-pago', 'chat.room_highlight')).toBe(1);
    expect(await count('jogo-cosmos-pago', 'community.poll')).toBe(1);
    expect(await count('jogo-cosmos-trial', 'chat.room_highlight')).toBe(0);
    expect(await count('jogo-cosmos-trial', 'community.poll')).toBe(0);

    // módulo concedido no acordo, fora da coluna: recebe (a decisão é dos direitos, não da coluna)
    await db.execute(sql`update api.tenant set state = 'active', trial_ends_at = null, modules = array['core_data']
      where slug = 'jogo-cosmos-trial'`);
    const [granted] = await db.execute<{ id: string }>(
      sql`select id from api.tenant where slug = 'jogo-cosmos-trial'`,
    );
    const rights = {
      hasModule: async (tenantId: string, module: string) =>
        tenantId === granted!.id && module === 'live_chat',
    } as unknown as FanTenantAccess;
    await write('goal:t:p:32', new ChatCosmosHost(db, { access: rights }));
    expect(await count('jogo-cosmos-trial', 'chat.room_highlight')).toBe(1);
    // e o pago, sem o módulo nos direitos, não recebe o segundo
    expect(await count('jogo-cosmos-pago', 'chat.room_highlight')).toBe(1);
  });

  it('Cosmos anfitriã (#1828 parte 3): resumo do intervalo pelo LLM, conferido e cobrado de quem tem saldo', async () => {
    await tenantKey('jogo-cosmos-resumo');
    await db.execute(sql`
      insert into chat.tenant_config (tenant_id, cosmos_host, updated_by)
      select id, true, 'test' from api.tenant where slug = 'jogo-cosmos-resumo'
      on conflict (tenant_id) do update set cosmos_host = true`);
    const [{ id: tenantId }] = [
      ...(await db.execute<{ id: string }>(sql`select id from api.tenant where slug = 'jogo-cosmos-resumo'`)),
    ] as [{ id: string }];
    await ensureWallet(db, tenantId);
    await addEntry(db, {
      tenantId,
      kind: 'purchase',
      credits: 1000,
      idempotencyKey: `k-${randomBytes(6).toString('hex')}`,
    });
    type Client = NonNullable<TaskDeps['client']>;
    /** Modelo de mentira: a resposta pode olhar o pedido (os fatos) e fazer algo durante a chamada. */
    const fake = (
      answer: string | ((facts: string) => string),
      seen: string[],
      during?: () => Promise<void>,
    ): Client => ({
      provider: 'fake',
      async complete(req) {
        const facts = req.messages.map((m) => JSON.stringify(m.content)).join('\n');
        seen.push(facts);
        await during?.();
        return {
          text: typeof answer === 'string' ? answer : answer(facts),
          usage: { inputTokens: 500, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 60 },
          final: true,
          finishReason: 'stop',
          provider: 'fake',
          model: req.model,
        };
      },
      stream() {
        throw new Error('não usado');
      },
    });
    const env = { COSMOS_ANTHROPIC_API_KEY: 'k' };
    const goal = {
      minute: 12,
      extra: null,
      detail: 'Normal Goal',
      team: { id: home, name: 'Palmeiras', crest_url: null },
      player: 'Estêvão',
      score: { home: 1, away: 0 },
    };
    // como o feed grava o intervalo: sem minuto
    const half = {
      minute: null,
      extra: null,
      detail: null,
      team: null,
      player: null,
      score: { home: 1, away: 0 },
    };
    const write = (fixture: string, data = half, created = true) => ({
      eventId: fixture,
      sourceKey: 'status:break:1',
      kind: 'half_time' as const,
      data,
      created,
    });
    const seed = async () => {
      const fixture = await game();
      await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data) values
        (${fixture}::uuid, 'goal:a:b:12', 'goal', ${JSON.stringify(goal)}::jsonb),
        (${fixture}::uuid, 'status:break:1', 'half_time', ${JSON.stringify(half)}::jsonb)`);
      return fixture;
    };
    const bodies = async (fixture: string) => [
      ...(await db.execute<{ body: string; cosmos_key: string }>(sql`
          select body, cosmos_key from chat.room_highlight
           where tenant_id = ${tenantId}::uuid and event_id = ${fixture}::uuid and removed_at is null
           order by created_at, id`)),
    ];
    const interval = async (client: Client) => {
      const fixture = await seed();
      const host = new ChatCosmosHost(db, { task: { client, env } });
      await host.handle(write(fixture));
      await host.drain();
      return bodies(fixture);
    };
    const available = async () => (await getWallet(db, tenantId))!.available;

    // o modelo escreve só com o que está nos fatos: vira destaque ao lado da frase pronta do intervalo
    const start = await available();
    const seen: string[] = [];
    const text = 'Intervalo: Palmeiras 1 x 0 Botafogo, gol de Estêvão aos 12.';
    const ok = await interval(fake(JSON.stringify({ text }), seen));
    expect(ok.map((h) => h.body)).toEqual([gameText({ kind: 'half_time', ...half })['pt-BR'], text]);
    expect(ok[1]!.cosmos_key).toBe('summary:status:break:1');
    // só o cliente com saldo chamou o modelo (as outras salas da Cosmos não têm carteira)
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('<facts>');
    expect(seen[0]).not.toMatch(/torcedor|fan_profile/);
    const afterOk = await available();
    expect(afterOk).toBeLessThanOrEqual(start - 5);

    // número inventado: recusa, fica só a frase pronta, e a resposta recusada não é cobrada
    const bad = await interval(fake(JSON.stringify({ text: 'Palmeiras 3 x 0 no intervalo.' }), []));
    expect(bad.map((h) => h.body)).toEqual([gameText({ kind: 'half_time', ...half })['pt-BR']]);
    expect(await available()).toBe(afterOk);

    // duas cópias da API acham o intervalo novo ao mesmo tempo: só uma toma a vez da sala e chama o modelo
    const twice: string[] = [];
    const both = await seed();
    const client = fake(JSON.stringify({ text }), twice);
    const copies = [
      new ChatCosmosHost(db, { task: { client, env } }),
      new ChatCosmosHost(db, { task: { client, env } }),
    ];
    await Promise.all(copies.map((h) => h.handle(write(both))));
    await Promise.all(copies.map((h) => h.drain()));
    expect(twice).toHaveLength(1);
    expect((await bodies(both)).filter((h) => h.cosmos_key.startsWith('summary:'))).toHaveLength(1);

    // o provedor entrega um gol do primeiro tempo enquanto o modelo escreve: o resumo com o placar velho não sai, e a
    // releitura dessa gravação escreve o novo (o placar do intervalo sai dos gols do período)
    const goal30 = { ...goal, minute: 30, player: 'Lima', score: { home: 2, away: 0 } };
    const late = await seed();
    const asked: string[] = [];
    const host = new ChatCosmosHost(db, {
      task: {
        env,
        client: fake(
          (facts) =>
            JSON.stringify({
              text: /full_time/.test(facts)
                ? 'Fim: Palmeiras 3 x 0.'
                : /\\"home\\":2/.test(facts)
                  ? 'Intervalo: Palmeiras 2 x 0.'
                  : 'Intervalo: Palmeiras 1 x 0.',
            }),
          asked,
          async () => {
            if (asked.length > 1) return;
            await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
              values (${late}::uuid, 'goal:a:b:30', 'goal', ${JSON.stringify(goal30)}::jsonb)`);
          },
        ),
      },
    });
    await host.handle(write(late));
    await host.drain();
    expect((await bodies(late)).some((h) => h.cosmos_key.startsWith('summary:'))).toBe(false);
    await host.handle({ eventId: late, sourceKey: 'goal:a:b:30', kind: 'goal', data: goal30, created: true });
    await host.drain();
    expect((await bodies(late)).find((h) => h.cosmos_key.startsWith('summary:'))?.body).toBe(
      'Intervalo: Palmeiras 2 x 0.',
    );

    // correção depois de publicado (o gol do intervalo foi anulado): o resumo velho sai do ar e entra o novo
    await db.execute(sql`update chat.game_message set data = ${JSON.stringify({ ...goal, cancelled: true })}::jsonb
      where event_id = ${late}::uuid and source_key = 'goal:a:b:12'`);
    await host.handle({
      eventId: late,
      sourceKey: 'goal:a:b:12',
      kind: 'goal',
      data: { ...goal, cancelled: true },
      created: false,
    });
    await host.drain();
    expect(asked).toHaveLength(3);
    expect(asked[2]).toMatch(/cancelled/);
    expect((await bodies(late)).filter((h) => h.cosmos_key.startsWith('summary:'))).toHaveLength(1);
    // e a mesma correção de novo (outra cópia) não chama o modelo outra vez
    await host.handle({
      eventId: late,
      sourceKey: 'goal:a:b:12',
      kind: 'goal',
      data: { ...goal, cancelled: true },
      created: false,
    });
    await host.drain();
    expect(asked).toHaveLength(3);

    // lance do segundo tempo gravado depois do intervalo: não muda o resumo do intervalo
    const second = { ...goal, minute: 60, score: { home: 3, away: 0 } };
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${late}::uuid, 'goal:a:b:60', 'goal', ${JSON.stringify(second)}::jsonb)`);
    await host.handle({ eventId: late, sourceKey: 'goal:a:b:60', kind: 'goal', data: second, created: true });
    await host.drain();
    expect(asked).toHaveLength(3);

    // vermelho do primeiro tempo que o provedor entrega depois do intervalo: entra no resumo do intervalo
    const red40 = { ...goal, minute: 40, detail: 'Red Card', player: 'Costa', score: null };
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${late}::uuid, 'red:a:b:40', 'red_card', ${JSON.stringify(red40)}::jsonb)`);
    await host.handle({
      eventId: late,
      sourceKey: 'red:a:b:40',
      kind: 'red_card',
      data: red40,
      created: true,
    });
    await host.drain();
    expect(asked).toHaveLength(4);
    expect(asked[3]).toMatch(/red_card/);

    // fim de jogo: o vermelho que o provedor entrega depois do fim entra no resumo do fim (o de antes sai do ar)
    const full = { ...half, minute: 90, score: { home: 3, away: 0 } };
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${late}::uuid, 'status:finished', 'full_time', ${JSON.stringify(full)}::jsonb)`);
    await host.handle({
      eventId: late,
      sourceKey: 'status:finished',
      kind: 'full_time',
      data: full,
      created: true,
    });
    await host.drain();
    expect(asked).toHaveLength(5);
    expect(asked[4]).not.toMatch(/Red Card.*80|\\"minute\\":80/);
    const red = { ...goal, minute: 80, detail: 'Red Card', player: 'Costa', score: null };
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${late}::uuid, 'red:a:b:80', 'red_card', ${JSON.stringify(red)}::jsonb)`);
    await host.handle({ eventId: late, sourceKey: 'red:a:b:80', kind: 'red_card', data: red, created: true });
    await host.drain();
    expect(asked).toHaveLength(6);
    expect(asked[5]).toMatch(/\\"minute\\":80/);
    expect((await bodies(late)).find((h) => h.cosmos_key === 'summary:status:finished')?.body).toBe(
      'Fim: Palmeiras 3 x 0.',
    );

    // a equipe tirou o resumo do fim do ar: a correção seguinte nem chama o modelo (não cobra um resumo que não sai)
    await db.execute(sql`update chat.room_highlight set removed_at = now(), removed_by = 'user:equipe'
      where tenant_id = ${tenantId}::uuid and event_id = ${late}::uuid and cosmos_key = 'summary:status:finished'`);
    const var85 = { ...goal, minute: 85, detail: 'Penalty confirmed', player: null, score: null };
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${late}::uuid, 'var:a:b:85', 'var', ${JSON.stringify(var85)}::jsonb)`);
    await host.handle({ eventId: late, sourceKey: 'var:a:b:85', kind: 'var', data: var85, created: true });
    await host.drain();
    expect(asked).toHaveLength(6);

    // uma correção do provedor grava o gol atrasado e depois o placar do intervalo: uma chamada só, com o estado final
    const batch = await seed();
    const calls: string[] = [];
    const batcher = new ChatCosmosHost(db, {
      summarySettleMs: 200,
      task: { env, client: fake(JSON.stringify({ text: 'Intervalo: Palmeiras 2 x 0.' }), calls) },
    });
    await batcher.handle(write(batch));
    await batcher.drain();
    expect(calls).toHaveLength(1);
    const goal30b = { ...goal, minute: 30, score: { home: 2, away: 0 } };
    const half2 = { ...half, score: { home: 2, away: 0 } };
    await db.execute(sql`insert into chat.game_message (event_id, source_key, kind, data)
      values (${batch}::uuid, 'goal:a:b:30', 'goal', ${JSON.stringify(goal30b)}::jsonb)`);
    await batcher.handle({
      eventId: batch,
      sourceKey: 'goal:a:b:30',
      kind: 'goal',
      data: goal30b,
      created: true,
    });
    await db.execute(sql`update chat.game_message set data = ${JSON.stringify(half2)}::jsonb
      where event_id = ${batch}::uuid and source_key = 'status:break:1'`);
    await batcher.handle(write(batch, half2, false));
    await new Promise((r) => setTimeout(r, 600));
    await batcher.drain();
    expect(calls).toHaveLength(2);
    const last = JSON.parse((JSON.parse(calls[1]!) as string).replace(/<\/?facts>/g, '')) as {
      score: unknown;
      plays: { minute: number }[];
    };
    expect(last.score).toEqual({ home: 2, away: 0 });
    expect(last.plays.map((p) => p.minute)).toEqual([12, 30]);

    // muitas salas na fila: a correção que tomou a vez de uma sala com fatos novos enquanto ela esperava não deixa essa
    // sala pagar o resumo velho
    await tenantKey('jogo-cosmos-resumo-2');
    await db.execute(sql`
      insert into chat.tenant_config (tenant_id, cosmos_host, updated_by)
      select id, true, 'test' from api.tenant where slug = 'jogo-cosmos-resumo-2'
      on conflict (tenant_id) do update set cosmos_host = true`);
    const [{ id: tenant2 }] = [
      ...(await db.execute<{ id: string }>(
        sql`select id from api.tenant where slug = 'jogo-cosmos-resumo-2'`,
      )),
    ] as [{ id: string }];
    await ensureWallet(db, tenant2);
    await addEntry(db, {
      tenantId: tenant2,
      kind: 'purchase',
      credits: 1000,
      idempotencyKey: `k-${randomBytes(6).toString('hex')}`,
    });
    const queued = await seed();
    const one: string[] = [];
    const serial = new ChatCosmosHost(db, {
      summaryConcurrency: 1,
      task: {
        env,
        client: fake(JSON.stringify({ text }), one, async () => {
          // a outra sala já foi tomada por um resumo com fatos novos
          await db.execute(sql`update chat.cosmos_summary set facts_hash = 'fatos-novos'
            where event_id = ${queued}::uuid and source_key = 'status:break:1'
              and tenant_id <> (select tenant_id from chat.cosmos_summary
                                 where event_id = ${queued}::uuid and source_key = 'status:break:1'
                                 order by tenant_id limit 1)`);
        }),
      },
    });
    await serial.handle(write(queued));
    await serial.drain();
    expect(one).toHaveLength(1);
  });
});
