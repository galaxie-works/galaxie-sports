import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeFeed, closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { replay } from '../src/realtime/sse.js';

/*
 * Retomada do SSE (Last-Event-ID), auditoria #1998: o teto de replay conta só o que foi entregue (#2009) e o
 * `lastId` devolvido no teto é o da última linha tratada, nunca o de uma que ficou de fora (#2008).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: postgres.Sql;
let db: Database;
let ids: number[] = [];
const filter = { topics: new Set(['event.score_changed'] as const) };

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 2 });
  // seis mudanças de placar; o "escopo" do teste descarta as de evento `fora`
  const rows = await db
    .insert(changeFeed)
    .values(
      ['a', 'fora', 'b', 'fora', 'c', 'd'].map((e) => ({
        topic: 'event.score_changed',
        entityType: 'event',
        entityId: e,
        payload: { event_id: e },
      })),
    )
    .returning({ id: changeFeed.id });
  ids = rows.map((r) => r.id).sort((a, b) => a - b);
}, 120_000);

afterAll(async () => {
  if (db) await closeDb(db);
  if (admin) {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  }
});

describe('replay do SSE (#2008, #2009)', () => {
  it('o que o escopo descarta não consome o teto; no teto, lastId é a última linha tratada', async () => {
    const sent: string[] = [];
    const r = await replay(db, ids[0]! - 1, filter, 3, (c) => {
      if (c.event_id === 'fora') return false;
      sent.push(c.event_id);
      return true;
    });
    // a, b, c entregues (as duas `fora` não contam); `d` ficou de fora pelo teto
    expect(sent).toEqual(['a', 'b', 'c']);
    expect(r).toEqual({ lastId: ids[4], truncated: 'max_replay' });
    // retomar do lastId entrega o que faltou, sem pular nada
    const rest: string[] = [];
    const again = await replay(db, r.lastId, filter, 3, (c) => {
      rest.push(c.event_id);
      return true;
    });
    expect(rest).toEqual(['d']);
    expect(again).toEqual({ lastId: ids[5], truncated: null });
  });

  it('teto exato no fim do feed: sem truncamento', async () => {
    const r = await replay(db, ids[3]!, filter, 2, () => true);
    expect(r).toEqual({ lastId: ids[5], truncated: null });
  });

  it('escopo estreito não varre o feed inteiro: no máximo max × 10 linhas lidas', async () => {
    const extra = await db
      .insert(changeFeed)
      .values(
        Array.from({ length: 12 }, () => ({
          topic: 'event.score_changed',
          entityType: 'event',
          entityId: 'fora',
          payload: { event_id: 'fora' },
        })),
      )
      .returning({ id: changeFeed.id });
    const extraIds = extra.map((r) => r.id).sort((a, b) => a - b);
    let calls = 0;
    // teto 1 e tudo fora do escopo: lê 10 linhas, para e devolve a décima
    const r = await replay(db, ids[5]!, filter, 1, () => {
      calls += 1;
      return false;
    });
    expect(calls).toBe(10);
    expect(r).toEqual({ lastId: extraIds[9], truncated: 'max_replay' });
  });
});
