import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiResponse, closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { playerTransfers } from '../src/people/queries.js';

/*
 * Transferências do jogador lidas do raw (#2773): a resposta /transfers mais nova de cada time, por uma descida no
 * índice api_response_transfers_team_idx. Antes, um distinct on sobre todas as respostas /transfers estourava o
 * statement_timeout na produção e derrubava a página do jogador.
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

async function insertRaw(team: string, response: unknown[], fetchedAt: string) {
  const params = { team };
  const body = { get: 'transfers', parameters: params, errors: [], results: response.length, response };
  await db.insert(apiResponse).values({
    provider: 'api-sports',
    sport: 'football',
    apiVersion: 'v3',
    endpoint: '/transfers',
    params,
    requestHash: createHash('sha256').update(`/transfers${team}${fetchedAt}`).digest('hex'),
    statusCode: 200,
    results: response.length,
    errors: [],
    body,
    bodyHash: createHash('sha256')
      .update(JSON.stringify(body) + fetchedAt)
      .digest('hex'),
    fetchedAt: new Date(fetchedAt),
    jobId: 'teste',
  });
}

const move = (date: string, out: number, inn: number) => ({
  date,
  type: 'Free',
  teams: { out: { id: out, name: `T${out}` }, in: { id: inn, name: `T${inn}` } },
});

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database "${dbName}"`);
  await runMigrations(testUrl);
  db = createDb(testUrl);
  // time 856: a resposta antiga tinha uma transferência que a nova corrigiu; vale só a nova
  await insertRaw(
    '856',
    [{ player: { id: 448620 }, transfers: [move('2024-01-01', 1, 856)] }],
    '2026-10-01T00:00:00Z',
  );
  await insertRaw(
    '856',
    [
      { player: { id: 448620 }, transfers: [move('2025-07-01', 2, 856)] },
      { player: { id: 999 }, transfers: [move('2025-07-01', 3, 856)] },
    ],
    '2026-12-01T00:00:00Z',
  );
  // time 448: a mesma transferência repetida sai uma vez só; uma mais antiga entra
  await insertRaw(
    '448',
    [{ player: { id: 448620 }, transfers: [move('2025-07-01', 2, 856), move('2023-02-01', 448, 2)] }],
    '2026-11-15T00:00:00Z',
  );
  // time de fora da lista não entra
  await insertRaw(
    '77',
    [{ player: { id: 448620 }, transfers: [move('2026-01-01', 77, 78)] }],
    '2026-12-02T00:00:00Z',
  );
}, 120_000);

afterAll(async () => {
  await closeDb(db);
  await admin.unsafe(`drop database if exists "${dbName}" with (force)`);
  await admin.end();
});

describe('playerTransfers (#2773)', () => {
  it('lê a resposta mais nova de cada time, sem repetir e da mais recente para a mais antiga', async () => {
    const out = await playerTransfers(db, '448620', ['856', '448']);
    expect(out.map((t) => `${t.date} ${t.teams?.out?.id}>${t.teams?.in?.id}`)).toEqual([
      '2025-07-01 2>856',
      '2023-02-01 448>2',
    ]);
  });

  it('sem time, não consulta nada', async () => {
    expect(await playerTransfers(db, '448620', [])).toEqual([]);
  });

  it('a consulta por time desce no índice parcial, sem ordenar', async () => {
    // mesma conexão: set local, explain e o fim da transação juntos
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      return tx.execute<{ 'QUERY PLAN': string }>(sql`
        explain select r.body from raw.api_response r
         where r.provider = 'api-sports' and r.sport = 'football' and r.endpoint = '/transfers'
           and r.params->>'team' = '856'
         order by r.fetched_at desc nulls last limit 1`);
    });
    const text = plan.map((r) => r['QUERY PLAN']).join('\n');
    expect(text).toContain('api_response_transfers_team_idx');
    expect(text).not.toContain('Sort');
  });
});
