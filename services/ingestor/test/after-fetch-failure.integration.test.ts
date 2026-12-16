import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiResponse, normalizeFailure, type Database } from '@galaxie/db';
import {
  noteAfterFetchFailure,
  normalizeAfterFetch,
  normalizeRunOutcome,
} from '../src/normalize/after-fetch.js';
import { disposableDb } from './db.js';

const tdb = disposableDb();
let db: Database;

beforeAll(async () => {
  db = await tdb.setup();
});
afterAll(() => tdb.teardown());

async function rawRow(hash: string): Promise<number> {
  const [row] = await db
    .insert(apiResponse)
    .values({
      sport: 'football',
      apiVersion: 'v3',
      endpoint: '/fixtures',
      params: { league: 71, season: 2024 },
      requestHash: hash,
      statusCode: 200,
      body: { response: [{ quebrado: true }] },
      bodyHash: `body-${hash}`,
    })
    .returning({ id: apiResponse.id });
  return Number(row!.id);
}

const failureOf = async (rawId: number) =>
  (
    await db
      .select()
      .from(normalizeFailure)
      .where(and(eq(normalizeFailure.sport, 'football'), eq(normalizeFailure.rawId, rawId)))
  )[0];

describe('falha de normalização no gancho dos jobs (#2030)', () => {
  it('vai para ops.normalize_failure em poison, soma tentativas e reabre a resolvida', async () => {
    const id = await rawRow('a'.repeat(64));
    const request = { sport: 'football', endpoint: '/fixtures', requestHash: 'a'.repeat(64) } as const;
    await noteAfterFetchFailure(db, request, new Error('campo inesperado'));
    expect(await failureOf(id)).toMatchObject({ attempts: 1, error: 'campo inesperado', resolvedAt: null });
    expect((await failureOf(id))!.poisonedAt).not.toBeNull();
    await noteAfterFetchFailure(db, request, new Error('de novo'));
    expect(await failureOf(id)).toMatchObject({ attempts: 2, error: 'de novo' });
    await db.update(normalizeFailure).set({ resolvedAt: new Date() }).where(eq(normalizeFailure.rawId, id));
    await noteAfterFetchFailure(db, request, new Error('voltou'));
    expect(await failureOf(id)).toMatchObject({ attempts: 1, resolvedAt: null });
  });

  it('sem a linha no raw, não grava nada', async () => {
    await noteAfterFetchFailure(
      db,
      { sport: 'football', endpoint: '/fixtures', requestHash: 'z'.repeat(64) },
      'x',
    );
    expect(await db.select().from(normalizeFailure).where(eq(normalizeFailure.error, 'x'))).toHaveLength(0);
  });

  it('o afterRun pede partial quando alguma resposta falhou', () => {
    const base = normalizeAfterFetch(db).report();
    expect(normalizeRunOutcome(base)).toEqual({
      stats: { normalize: { responses: 0, normalized: 0, empty: 0, skipped: 0, errors: 0 } },
    });
    const outcome = normalizeRunOutcome({ ...base, responses: 3, normalized: 2, errors: 1 });
    expect(outcome.degraded).toMatch(/1 resposta/);
    expect(outcome.stats).toMatchObject({ normalize: { errors: 1 } });
  });
  it('a mesma instância em vários runJob: cada afterRun conta só desde o anterior', () => {
    const n = normalizeAfterFetch(db);
    const live = n.report();
    live.responses = 2;
    live.errors = 1;
    expect(n.afterRun().degraded).toMatch(/1 resposta/);
    live.responses = 3;
    live.normalized = 1;
    expect(n.afterRun()).toEqual({
      stats: { normalize: { responses: 1, normalized: 1, empty: 0, skipped: 0, errors: 0 } },
    });
  });
});
