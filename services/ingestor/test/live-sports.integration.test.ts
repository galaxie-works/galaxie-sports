/**
 * Ao vivo fora do futebol contra o Postgres descartável (#2746): um jogo de basquete que atravessa a meia-noite UTC,
 * do começo ao fim, com o fornecedor falso respondendo a agenda do dia.
 */
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeFeed, competition, event, providerMap, sport, type Database } from '@galaxie/db';
import { ApiSportsLiveGamesProvider, normalizeSportGames, type ApiSportsGetter } from '@galaxie/providers';
import { upsertBatch } from '@galaxie/core-writer';
import { LiveRunner } from '../src/live/runner.js';
import { closeLiveStates, liveStateFromPlan, loadLiveState, saveLiveState } from '../src/live/state.js';
import { PgLiveStore } from '../src/live/store.js';
import { disposableDb } from './db.js';

const disposable = disposableDb();
let db: Database;

const KICK = new Date('2026-12-18T23:30:00Z');
const at = (min: number) => new Date(KICK.getTime() + min * 60_000);

/** Item de `/games` do basquete; `league` 120 é a acompanhada e 999 uma liga de tier desligado. */
function game(id: number, league: number, status: string, points: [number | null, number | null]) {
  const side = (n: number | null) => ({
    quarter_1: n,
    quarter_2: null,
    quarter_3: null,
    quarter_4: null,
    over_time: null,
    total: n,
  });
  const team = (n: number) => ({ id: id * 10 + n, name: `Time ${id}-${n}`, logo: null });
  return {
    id,
    date: KICK.toISOString(),
    time: '23:30',
    timestamp: KICK.getTime() / 1000,
    timezone: 'UTC',
    stage: null,
    week: null,
    venue: null,
    status: { long: status, short: status, timer: status === 'Q1' ? '5' : null },
    league: { id: league, name: `Liga ${league}`, type: 'League', season: '2026-2027', logo: null },
    country: { id: 5, name: 'USA', code: 'US', flag: null },
    teams: { home: team(1), away: team(2) },
    scores: { home: side(points[0]), away: side(points[1]) },
  };
}

async function rowOf(id: number) {
  const [row] = await db
    .select({ e: event })
    .from(event)
    .innerJoin(providerMap, and(eq(providerMap.entityId, event.id), eq(providerMap.entityType, 'event')))
    .where(and(eq(providerMap.providerId, String(id)), eq(providerMap.sport, 'basketball')));
  return row!.e;
}

beforeAll(async () => {
  db = await disposable.setup();
  await db.insert(sport).values({ slug: 'basketball', name: { 'pt-BR': 'Basquete' } });
  const seeded = new Date('2026-12-18T00:10:00Z');
  await upsertBatch(
    db,
    normalizeSportGames(
      'basketball',
      [game(1, 120, 'NS', [null, null]), game(2, 999, 'NS', [null, null])],
      seeded,
    ),
  );
  const comps = await db
    .select({ id: competition.id, pid: providerMap.providerId })
    .from(competition)
    .innerJoin(providerMap, eq(providerMap.entityId, competition.id));
  // tier ligado com live_priority `none`: quem decide nestes esportes é o tier
  for (const c of comps)
    await db
      .update(competition)
      .set({ tier: c.pid === '120' ? 2 : 3, livePriority: 'none' })
      .where(eq(competition.id, c.id));
});

afterAll(async () => {
  await disposable.teardown();
});

const usage = {
  dailyLimit: 7500,
  reserve: 0,
  liveUsesReserve: true,
  used: { BOOTSTRAP: 0, DAILY: 0, LIVE: 0, ADHOC: 0 },
  budget: { BOOTSTRAP: 0, DAILY: 0, LIVE: 7500, ADHOC: 0 },
  totalUsed: 0,
};

describe('ao vivo do basquete no Postgres', () => {
  it('esporte desligado com o processo fora do ar: as janelas do estado fecham, e só as dele', async () => {
    const runner = new LiveRunner({
      sport: 'basketball',
      provider: new ApiSportsLiveGamesProvider({ get: () => Promise.reject(new Error('sem chamada')) }),
      store: new PgLiveStore(db),
      governor: { usage: async () => usage, plan: async () => {} } as never,
      options: { tiers: [1, 2], minPriority: 'none' },
    });
    const { plan } = await runner.plan(at(-60));
    const state = liveStateFromPlan(plan, at(-60));
    expect(state.segments.length).toBeGreaterThan(0);
    await saveLiveState(db, state);
    await saveLiveState(db, { ...state, sport: 'hockey' });
    expect(await closeLiveStates(db, ['basketball', 'nba'])).toBe(1);
    expect(await loadLiveState(db, 'basketball')).toMatchObject({ segments: [], includedEventIds: [] });
    expect((await loadLiveState(db, 'hockey'))!.segments).toEqual(state.segments);
    expect(await closeLiveStates(db, ['basketball'])).toBe(0);
  });

  it('resposta sem fase não rebaixa a importância de um jogo que tem fase no core (ao vivo da NBA)', async () => {
    const seeded = new Date('2026-12-18T00:20:00Z');
    const final = { ...game(3, 120, 'NS', [null, null]), stage: 'Finals' };
    await upsertBatch(db, normalizeSportGames('basketball', [final], seeded));
    const before = await rowOf(3);
    expect(before.stageId).not.toBeNull();
    const live = normalizeSportGames('basketball', [{ ...final, ...game(3, 120, 'Q1', [10, 8]) }], at(5));
    live.stages = [];
    live.events = live.events.map((e) => ({ ...e, stageLabel: null }));
    await upsertBatch(db, live);
    const after = await rowOf(3);
    expect(after.status).toBe('live');
    expect(after).toMatchObject({
      stageId: before.stageId,
      importance: before.importance,
      importanceBreakdown: before.importanceBreakdown,
    });
    // fora da noite simulada abaixo
    await db.update(event).set({ status: 'finished' }).where(eq(event.id, before.id));
  });

  it('acompanha o jogo depois da meia-noite, grava só o tier ligado e para quando acaba', async () => {
    const dates: string[] = [];
    let now = at(-4).getTime();
    const clock = {
      now: () => now,
      sleep: async (ms: number) => {
        now += ms;
      },
    };
    const score = (): [string, [number | null, number | null]] => {
      const min = (now - KICK.getTime()) / 60_000;
      if (min < 0) return ['NS', [null, null]];
      return min < 100 ? ['Q1', [Math.floor(min), Math.floor(min / 2)]] : ['FT', [100, 50]];
    };
    const client: ApiSportsGetter = {
      async get(req) {
        dates.push(String(req.params!.date));
        const [status, points] = score();
        // a fonte só devolve o jogo na lista do dia em que ele começou
        const response =
          req.params!.date === '2026-12-18'
            ? [game(1, 120, status, points), game(2, 999, status, points)]
            : [];
        return {
          envelope: { get: 'games', parameters: {}, errors: [], results: response.length, response } as never,
          source: 'network',
          requestHash: 'h',
          fetchedAt: new Date(now),
        };
      },
    };
    const summary = await new LiveRunner({
      sport: 'basketball',
      provider: new ApiSportsLiveGamesProvider(client),
      store: new PgLiveStore(db),
      governor: { usage: async () => usage, plan: async () => {} } as never,
      clock,
      options: { tiers: [1, 2], minPriority: 'none', featured: 'off', minIntervalMs: 60_000 },
    }).run();

    expect(summary.stoppedBy).toBe('idle');
    expect(summary.errors).toBe(0);
    expect(summary.goals).toBe(0);
    // depois da meia-noite segue pedindo a véspera, o dia em que o jogo começou
    expect(new Set(dates)).toEqual(new Set(['2026-12-18']));
    expect(summary.calls).toBe(dates.length);
    expect(await rowOf(1)).toMatchObject({ status: 'finished', score: { home: 100, away: 50 } });
    expect(await rowOf(2)).toMatchObject({ status: 'scheduled' });

    const feed = await db
      .select()
      .from(changeFeed)
      .where(eq(changeFeed.topic, 'live'))
      .orderBy(asc(changeFeed.id));
    const payloads = feed.map((f) => f.payload as { kinds: string[]; goal: boolean; finished: boolean });
    expect(payloads.filter((p) => p.kinds.includes('score')).length).toBeGreaterThan(50);
    expect(payloads.some((p) => p.goal)).toBe(false);
    expect(payloads.filter((p) => p.finished)).toHaveLength(1);
  });
});
