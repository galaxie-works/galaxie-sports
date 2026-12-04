import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { sql } from 'drizzle-orm';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import type { AppContext } from '../src/context.js';
import { BracketScorer } from '../src/engage/community-bracket-sweep.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { RulesRegistry } from '../src/events/rules-registry.js';
import { buildServer } from '../src/server.js';

/** Palpite de chaveamento (#961): abrir, preencher, travar e pontuar, no futebol e no basquete. */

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
let clock = new Date('2026-12-01T12:00:00Z');
const now = () => clock;
const HOUR = 3_600_000;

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
    now,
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

let fanSeq = 0;
const fan = async (key: string, ageBand = '18plus') => {
  fanSeq += 1;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
      nickname: `Torcedor${fanSeq}`,
      ageBand,
      country: 'br',
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      locale: 'pt-BR',
    },
  });
  expect(res.statusCode).toBe(201);
  return { token: res.json().data.token as string, profileId: res.json().data.profile_id as string };
};

const one = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
  (await db.execute<T>(q))[0]!;

/** Mata-mata de 4 times (semifinais e final) numa temporada nova. */
async function knockout(sport: string, slug: string) {
  await db.execute(
    sql`insert into core.sport (slug, name) values (${sport}, '{"en":"x"}') on conflict (slug) do nothing`,
  );
  const comp = await one<{ id: string }>(
    sql`insert into core.competition (sport, slug, name, type) values (${sport}, ${slug}, ${slug}, 'cup') returning id`,
  );
  const season = await one<{ id: string }>(
    sql`insert into core.season (competition_id, label, year, current) values (${comp.id}, '2026', 2026, true) returning id`,
  );
  const stage = async (kind: string, order: number) =>
    (
      await one<{ id: string }>(
        sql`insert into core.stage (season_id, kind, name, "order") values (${season.id}, ${kind}, '{"en":"x"}', ${order}) returning id`,
      )
    ).id;
  const semi = await stage('semi_final', 1);
  const final = await stage('final', 2);
  const teams: string[] = [];
  for (const n of ['A', 'B', 'C', 'D'])
    teams.push(
      (
        await one<{ id: string }>(
          sql`insert into core.participant (sport, kind, name) values (${sport}, 'club', ${`${slug} ${n}`}) returning id`,
        )
      ).id,
    );
  const game = async (stageId: string, home: string, away: string, at: Date) => {
    const ev = await one<{ id: string }>(
      sql`insert into core.event (sport, competition_id, season_id, stage_id, starts_at, ends_at_expected)
          values (${sport}, ${comp.id}, ${season.id}, ${stageId}, ${at.toISOString()}::timestamptz,
                  ${new Date(at.getTime() + 2 * HOUR).toISOString()}::timestamptz) returning id`,
    );
    await db.execute(
      sql`insert into core.event_participant (event_id, participant_id, side) values (${ev.id}, ${home}, 'home'), (${ev.id}, ${away}, 'away')`,
    );
    return ev.id;
  };
  const finish = async (eventId: string, winner: string, home: number, away: number) => {
    await db.execute(
      sql`update core.event set status = 'finished', score = ${JSON.stringify({ home, away })}::jsonb, updated_at = now() where id = ${eventId}`,
    );
    await db.execute(
      sql`update core.event_participant set result = '{"winner":true}'::jsonb where event_id = ${eventId} and participant_id = ${winner}`,
    );
  };
  return { competitionId: comp.id, semi, final, teams, game, finish };
}

const scorer = () =>
  new BracketScorer({
    db,
    now,
    rules: new RulesRegistry(),
    logos: { enabled: () => false },
  } as unknown as AppContext & { db: Database });

describe('Palpite de chaveamento (#961)', () => {
  it('abre, preenche, trava e pontua por fase, com peso que dobra (futebol)', async () => {
    const t = await tenantKey('bolao-fut', ['core_data', 'communities', 'gamification']);
    const k = await knockout('football', 'copa-teste');
    const [A, B, C, D] = k.teams as [string, string, string, string];
    const kickoff = new Date(clock.getTime() + 24 * HOUR);
    const s1 = await k.game(k.semi, A, B, kickoff);
    const s2 = await k.game(k.semi, C, D, new Date(kickoff.getTime() + 3 * HOUR));

    // a final ainda não existe: a ordem do /bracket é por data, então o bolão pede a ordem oficial (#1803)
    const noSlots = await app.inject({
      method: 'POST',
      url: '/v1/brackets',
      headers: { 'x-galaxie-key': t.key },
      payload: { competition_id: k.competitionId },
    });
    expect(noSlots.statusCode).toBe(400);
    expect(JSON.stringify(noSlots.json())).toContain('slots');
    const draw = [
      { home_id: A, away_id: B },
      { home_id: C, away_id: D },
    ];
    const open = await app.inject({
      method: 'POST',
      url: '/v1/brackets',
      headers: { 'x-galaxie-key': t.key },
      payload: { competition_id: k.competitionId, slots: draw },
    });
    expect(open.statusCode).toBe(201);
    const contest = open.json().data;
    expect(contest.rounds).toBe(2);
    expect(contest.round_points).toEqual([10, 20]);
    expect(contest.locks_at).toBe(kickoff.toISOString());
    expect(
      new Set(contest.slots.flatMap((x: { home_id: string; away_id: string }) => [x.home_id, x.away_id])),
    ).toEqual(new Set([A, B, C, D]));
    const again = await app.inject({
      method: 'POST',
      url: '/v1/brackets',
      headers: { 'x-galaxie-key': t.key },
      payload: { competition_id: k.competitionId, slots: draw },
    });
    expect(again.statusCode).toBe(409);

    // a ordem oficial: os slots seguem a ordem que o bolão devolveu
    const slotOf = (id: string) =>
      contest.slots.findIndex(
        (x: { home_id: string; away_id: string }) => x.home_id === id || x.away_id === id,
      );
    const firstPick = (team: string, other: string) => (slotOf(team) === 0 ? [team, other] : [other, team]);

    const ana = await fan(t.key);
    const bia = await fan(t.key);
    const teen = await fan(t.key, '16_17');
    const put = (token: string, picks: string[][]) =>
      app.inject({
        method: 'PUT',
        url: `/v1/brackets/${contest.id}/entry`,
        headers: { authorization: `Bearer ${token}` },
        payload: { picks },
      });
    // Ana: A e C passam, A campeão (acerta tudo); Bia: B e C passam, C campeão (1 acerto na semi)
    expect((await put(ana.token, [firstPick(A, C), [A]])).statusCode).toBe(200);
    expect((await put(bia.token, [firstPick(B, C), [C]])).statusCode).toBe(200);
    expect((await put(teen.token, [firstPick(A, D), [D]])).statusCode).toBe(200);
    // campeão que não passou da semi, e fases faltando: recusado
    const bad = await put(ana.token, [firstPick(A, C), [B]]);
    expect(bad.statusCode).toBe(409);
    expect(bad.json().errors[0].message).toBe('bad_picks');
    expect((await put(ana.token, [firstPick(A, C)])).statusCode).toBe(409);
    // troca antes de travar vale
    expect((await put(ana.token, [firstPick(A, C), [C]])).statusCode).toBe(200);
    expect((await put(ana.token, [firstPick(A, C), [A]])).statusCode).toBe(200);

    const read = await app.inject({
      method: 'GET',
      url: `/v1/brackets/${contest.id}`,
      headers: { authorization: `Bearer ${ana.token}` },
    });
    expect(read.statusCode).toBe(200);
    expect(read.json().data.entry.picks).toEqual([firstPick(A, C), [A]]);
    expect(read.json().data.contest.open).toBe(true);

    // começou: trava
    clock = new Date(kickoff.getTime() + HOUR);
    const late = await put(bia.token, [firstPick(A, C), [A]]);
    expect(late.statusCode).toBe(409);
    expect(late.json().errors[0].message).toBe('locked');

    // nada decidido: a varredura não pontua
    expect(await scorer().sweep()).toBe(0);

    // semis decididas (A e C) e a final marcada
    await k.finish(s1, A, 2, 1);
    await k.finish(s2, C, 1, 0);
    const fin = await k.game(k.final, A, C, new Date(kickoff.getTime() + 7 * 24 * HOUR));
    clock = new Date(kickoff.getTime() + 24 * HOUR);
    expect(await scorer().sweep()).toBe(3);
    expect(await scorer().sweep()).toBe(0); // idempotente

    const entry = (profileId: string) =>
      one<{ points: number; hits: number[] }>(
        sql`select points, hits from community.bracket_entry where profile_id = ${profileId}`,
      );
    expect(await entry(ana.profileId)).toEqual({ points: 20, hits: [2] });
    expect(await entry(bia.profileId)).toEqual({ points: 10, hits: [1] });
    expect(await entry(teen.profileId)).toEqual({ points: 10, hits: [1] });

    // final: A campeão
    await k.finish(fin, A, 3, 0);
    clock = new Date(kickoff.getTime() + 8 * 24 * HOUR);
    expect(await scorer().sweep()).toBe(3);
    expect(await entry(ana.profileId)).toEqual({ points: 40, hits: [2, 1] });
    expect(await entry(bia.profileId)).toEqual({ points: 10, hits: [1, 0] });

    // Pontos na carteira única e no Ranking, uma vez por fase
    const ledger = await db.execute<{ amount: number; source_event: string }>(
      sql`select points_delta as amount, source_event from fan.points_ledger
           where profile_id = ${ana.profileId} and reason = 'prediction' and source = 'communities'
           order by source_event`,
    );
    expect(ledger.map((r) => [Number(r.amount), r.source_event])).toEqual([
      [20, `bracket:${contest.id}:1`],
      [20, `bracket:${contest.id}:2`],
    ]);
    const wallet = await one<{ points: number }>(
      sql`select points from fan.wallet where profile_id = ${ana.profileId}`,
    );
    expect(Number(wallet.points)).toBe(40);
    const done = await app.inject({
      method: 'GET',
      url: `/v1/brackets/${contest.id}`,
      headers: { authorization: `Bearer ${ana.token}` },
    });
    expect(done.json().data.contest).toMatchObject({
      finished: true,
      scored_rounds: 2,
      winners: [[A, C], [A]],
    });
    expect(await scorer().sweep()).toBe(0);
  });

  it('basquete: série melhor de N, e o bolão sem Gamificação só guarda o placar do torcedor', async () => {
    const t = await tenantKey('bolao-nba', ['core_data', 'communities']);
    const k = await knockout('basketball', 'playoffs-teste');
    const [A, B, C, D] = k.teams as [string, string, string, string];
    const kickoff = new Date(clock.getTime() + 24 * HOUR);
    // séries melhor de 3: dois jogos de cada semifinal já marcados
    const ab = [
      await k.game(k.semi, A, B, kickoff),
      await k.game(k.semi, B, A, new Date(kickoff.getTime() + 48 * HOUR)),
    ];
    const cd = [
      await k.game(k.semi, C, D, new Date(kickoff.getTime() + 2 * HOUR)),
      await k.game(k.semi, D, C, new Date(kickoff.getTime() + 50 * HOUR)),
    ];
    const open = await app.inject({
      method: 'POST',
      url: '/v1/brackets',
      headers: { 'x-galaxie-key': t.key },
      payload: {
        competition_id: k.competitionId,
        // ordem oficial do sorteio: C x D primeiro
        slots: [
          { home_id: C, away_id: D },
          { home_id: A, away_id: B },
        ],
      },
    });
    expect(open.statusCode).toBe(201);
    const contest = open.json().data;
    expect(contest.slots[0]).toEqual({ home_id: C, away_id: D });
    const wrong = await app.inject({
      method: 'POST',
      url: '/v1/brackets',
      headers: { 'x-galaxie-key': t.key },
      payload: {
        competition_id: k.competitionId,
        slots: [
          { home_id: A, away_id: C },
          { home_id: B, away_id: D },
        ],
      },
    });
    expect(wrong.statusCode).toBe(400);

    const ana = await fan(t.key);
    const res = await app.inject({
      method: 'PUT',
      url: `/v1/brackets/${contest.id}/entry`,
      headers: { authorization: `Bearer ${ana.token}` },
      payload: { picks: [[D, A], [A]] },
    });
    expect(res.statusCode).toBe(200);

    clock = new Date(kickoff.getTime() + 60 * HOUR);
    for (const id of ab) await k.finish(id, A, 100, 90);
    for (const id of cd) await k.finish(id, C, 100, 90);
    // a série sem regulamento fica decidida quando o vencedor já tem jogo na fase seguinte
    await k.game(k.final, A, C, new Date(kickoff.getTime() + 96 * HOUR));
    expect(await scorer().sweep()).toBe(1);
    const entry = await one<{ points: number; hits: number[] }>(
      sql`select points, hits from community.bracket_entry where profile_id = ${ana.profileId}`,
    );
    expect(entry).toEqual({ points: 10, hits: [1] });
    const ledger = await db.execute(sql`select 1 from fan.points_ledger where profile_id = ${ana.profileId}`);
    expect(ledger.length).toBe(0);
  });

  it('sem o módulo Comunidades, nem o cliente abre nem o torcedor vê', async () => {
    const t = await tenantKey('bolao-sem', ['core_data']);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/brackets',
      headers: { 'x-galaxie-key': t.key },
      payload: { competition_id: '00000000-0000-7000-8000-000000000000' },
    });
    expect(res.statusCode).toBe(403);
  });
});
