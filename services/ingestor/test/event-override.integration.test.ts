/**
 * Correção manual de evento (#1372): o fixture que volta do fornecedor não desfaz a correção, a divergência fica
 * anotada para revisão, o recálculo da tabela respeita o status corrigido e desfazer devolve o evento ao fornecedor.
 */
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  event,
  eventOverride,
  eventStateLog,
  providerMap,
  sport,
  standing,
  type Database,
} from '@galaxie/db';
import { normalizeFixtures, type ApiFixture } from '@galaxie/providers';
import { createEventOverride, revokeEventOverride, upsertBatch } from '@galaxie/core-writer';
import { recomputeStandings } from '../src/standings/recompute.js';
import { disposableDb } from './db.js';

const disposable = disposableDb();
let db: Database;

const HOME = { id: 7101, name: 'Fortaleza', logo: null, winner: null };
const AWAY = { id: 7102, name: 'Vila Real', logo: null, winner: null };
const DAY = 86_400_000;
const today = Math.floor(Date.now() / 60_000) * 60_000;

function fixture(id: number, kick: Date, goals: [number, number]): ApiFixture {
  return {
    fixture: {
      id,
      referee: null,
      timezone: 'UTC',
      date: kick.toISOString(),
      timestamp: Math.floor(kick.getTime() / 1000),
      periods: { first: null, second: null },
      venue: { id: null, name: null, city: null },
      status: { long: 'Match Finished', short: 'FT', elapsed: 90, extra: null },
    },
    league: {
      id: 1112,
      name: 'Cearense U20',
      country: 'Brazil',
      logo: null,
      flag: null,
      season: 2026,
      round: 'Regular Season - 4',
    },
    teams: { home: HOME, away: AWAY },
    goals: { home: goals[0], away: goals[1] },
    score: {
      halftime: { home: 0, away: 0 },
      fulltime: { home: goals[0], away: goals[1] },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
    events: [],
  };
}

// o mesmo jogo duas vezes na mesma rodada (o caso do Cearense sub-20)
const DUP = { id: 1540213, kick: new Date(today - 5 * DAY), goals: [0, 0] as [number, number] };
const REAL = { id: 1540299, kick: new Date(today - 2 * DAY), goals: [2, 2] as [number, number] };
const poll = (f: typeof DUP, observed = new Date()) =>
  upsertBatch(db, normalizeFixtures([fixture(f.id, f.kick, f.goals)], observed));

async function eventIdOf(fixtureId: number): Promise<string> {
  const [row] = await db
    .select({ id: providerMap.entityId })
    .from(providerMap)
    .where(and(eq(providerMap.entityType, 'event'), eq(providerMap.providerId, String(fixtureId))));
  return row!.id;
}
const row = async (id: string) => (await db.select().from(event).where(eq(event.id, id)))[0]!;

beforeAll(async () => {
  db = await disposable.setup();
  await db.insert(sport).values({ slug: 'football', name: { 'pt-BR': 'Futebol' } });
});

afterAll(async () => {
  await disposable.teardown();
});

describe('correção manual de evento', () => {
  it('sobrevive à reingestão, anota a divergência, vale no recálculo e desfaz com registro', async () => {
    await poll(DUP);
    await poll(REAL);
    const dup = await eventIdOf(DUP.id);
    expect((await row(dup)).status).toBe('finished');

    const { id: overrideId } = await createEventOverride(db, {
      eventId: dup,
      field: 'status',
      value: 'cancelled',
      reason: 'Duplicata do jogo de 04/07',
      createdBy: 'teste',
    });
    // vale na hora, com a transição registrada como correção
    expect((await row(dup)).status).toBe('cancelled');
    const log = await db
      .select({ to: eventStateLog.toStatus, reason: eventStateLog.reason })
      .from(eventStateLog)
      .where(eq(eventStateLog.eventId, dup))
      .orderBy(asc(eventStateLog.occurredAt));
    expect(log.at(-1)).toEqual({ to: 'cancelled', reason: 'correction' });

    // o fornecedor manda o fixture de novo como encerrado: a correção fica, e a divergência é anotada
    await poll(DUP, new Date(Date.now() + 60_000));
    expect((await row(dup)).status).toBe('cancelled');
    const [noted] = await db.select().from(eventOverride).where(eq(eventOverride.id, overrideId));
    expect(noted).toMatchObject({
      providerValue: 'finished',
      reason: 'Duplicata do jogo de 04/07',
      createdBy: 'teste',
    });
    expect(noted!.divergedAt).toBeInstanceOf(Date);

    // a tabela calculada conta o jogo uma vez só
    const seasonId = (await row(dup)).seasonId!;
    await recomputeStandings(db, { seasonIds: [seasonId], publish: false });
    const table = await db
      .select({ played: standing.played })
      .from(standing)
      .where(and(eq(standing.seasonId, seasonId), eq(standing.source, 'computed')));
    expect(table.map((r) => r.played)).toEqual([1, 1]);

    // placar corrigido também passa por cima do fornecedor
    const real = await eventIdOf(REAL.id);
    await createEventOverride(db, {
      eventId: real,
      field: 'score',
      value: { home: 3, away: 2 },
      reason: 'Súmula da federação',
      createdBy: 'teste',
    });
    await poll(REAL, new Date(Date.now() + 120_000));
    expect((await row(real)).score).toMatchObject({ home: 3, away: 2 });
    const scoreNote = async () =>
      (await db.select().from(eventOverride).where(eq(eventOverride.eventId, real)))[0]!;
    const first = await scoreNote();
    expect(first.providerValue).toEqual({ home: 2, away: 2 });
    expect(first.divergedAt).toBeInstanceOf(Date);
    // o mesmo placar do fornecedor no lote seguinte não regrava a anotação (o jsonb volta com as chaves reordenadas)
    await poll(REAL, new Date(Date.now() + 150_000));
    expect((await scoreNote()).divergedAt).toEqual(first.divergedAt);
    // o fornecedor passa a mandar o placar corrigido: a correção deixa de aparecer como contestada
    await poll({ ...REAL, goals: [3, 2] }, new Date(Date.now() + 160_000));
    expect(await scoreNote()).toMatchObject({ providerValue: null, divergedAt: null });

    // desfazer é um registro novo; o próximo lote do fornecedor volta a valer
    await revokeEventOverride(db, {
      overrideId,
      reason: 'Federação confirmou os dois jogos',
      createdBy: 'teste',
    });
    await expect(
      revokeEventOverride(db, { overrideId, reason: 'de novo', createdBy: 'teste' }),
    ).rejects.toThrow(/já desfeita/);
    await poll(DUP, new Date(Date.now() + 180_000));
    expect((await row(dup)).status).toBe('finished');
    const history = await db.select().from(eventOverride).where(eq(eventOverride.eventId, dup));
    expect(history).toHaveLength(2);
  });

  it('desfazer a correção mais nova devolve na hora a anterior do mesmo campo', async () => {
    const real = await eventIdOf(REAL.id);
    const by = { reason: 'x', createdBy: 'teste' };
    await createEventOverride(db, { eventId: real, field: 'status', value: 'postponed', ...by });
    const { id: newer } = await createEventOverride(db, {
      eventId: real,
      field: 'status',
      value: 'abandoned',
      ...by,
    });
    expect((await row(real)).status).toBe('abandoned');
    await revokeEventOverride(db, { overrideId: newer, ...by });
    expect((await row(real)).status).toBe('postponed');
  });

  it('recusa correção sem motivo ou com valor inválido', async () => {
    const dup = await eventIdOf(DUP.id);
    const base = { eventId: dup, field: 'status' as const, createdBy: 'teste' };
    await expect(createEventOverride(db, { ...base, value: 'cancelled', reason: ' ' })).rejects.toThrow(
      /motivo/,
    );
    await expect(createEventOverride(db, { ...base, value: 'apagado', reason: 'x' })).rejects.toThrow(
      /status/,
    );
    await expect(
      createEventOverride(db, { ...base, field: 'score', value: { home: -1, away: 0 }, reason: 'x' }),
    ).rejects.toThrow(/placar/);
  });
});
