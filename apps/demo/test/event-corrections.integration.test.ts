import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { createEventOverride, revokeEventOverride } from '@galaxie/core-writer/event-overrides';

/*
 * Ajustes → Correções de jogos (#1690) contra um Postgres descartável com as migrations reais: a busca acha o jogo
 * pelo time (sem acento), pelo ID do fornecedor e pelo UUID; a lista separa o que vale, o que o fornecedor contesta
 * e o histórico com o desfazer. Nomes genéricos.
 */

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração.');
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let server: typeof import('../src/lib/event-overrides/server');
let db: Database;
const ids: Record<string, string> = {};

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${dbName}`);
  await admin.end();
  await runMigrations(testUrl);
  const sql = new Client({ connectionString: testUrl });
  await sql.connect();
  await sql.query(`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol"}')`);
  const one = async (q: string, v: unknown[] = []) => (await sql.query<{ id: string }>(q, v)).rows[0]!.id;
  const comp = await one(
    `insert into core.competition (sport, slug, name, type) values ('football', 'liga-exemplo', 'Liga Exemplo', 'league')
     returning id::text`,
  );
  const team = (name: string) =>
    one(
      `insert into core.participant (sport, kind, name) values ('football', 'club', $1) returning id::text`,
      [name],
    );
  const home = await team('São Exemplo');
  const away = await team('Vila Teste');
  const match = async (days: number, providerId: string) => {
    const id = await one(
      `insert into core.event (sport, competition_id, starts_at, ends_at_expected, status, score)
       values ('football', $1, now() + ($2 || ' days')::interval, now() + ($2 || ' days')::interval + interval '2 hours',
               'finished', '{"home": 1, "away": 0}') returning id::text`,
      [comp, String(days)],
    );
    await sql.query(
      `insert into core.event_participant (event_id, participant_id, side) values ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, home, away],
    );
    await sql.query(
      `insert into core.provider_map (provider, sport, entity_type, provider_id, entity_id)
       values ('api-sports', 'football', 'event', $1, $2)`,
      [providerId, id],
    );
    return id;
  };
  ids.dup = await match(-5, '900001');
  ids.real = await match(-2, '900002');
  await sql.end();

  db = createDb(testUrl, { max: 2 });
  process.env.DEMO_DATABASE_URL = testUrl;
  server = await import('../src/lib/event-overrides/server');
});

afterAll(async () => {
  await closeDb(db);
  const { pool } = await import('../src/lib/auth/db');
  await pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName} with (force)`);
  await admin.end();
});

describe('searchCorrectionEvents', () => {
  it('acha o jogo pelo time sem acento, pelo ID do fornecedor e pelo UUID, o mais perto de hoje primeiro', async () => {
    const byTeam = await server.searchCorrectionEvents('sao exemplo');
    expect(byTeam.map((e) => e.id)).toEqual([ids.real, ids.dup]);
    expect(byTeam[0]).toMatchObject({
      home: 'São Exemplo',
      away: 'Vila Teste',
      competition: 'Liga Exemplo',
      status: 'finished',
      score: { home: 1, away: 0 },
      providerId: '900002',
    });
    expect((await server.searchCorrectionEvents('900001')).map((e) => e.id)).toEqual([ids.dup]);
    expect((await server.searchCorrectionEvents(ids.dup!)).map((e) => e.id)).toEqual([ids.dup]);
    expect(await server.searchCorrectionEvents('x')).toEqual([]);
    expect(await server.searchCorrectionEvents('%%')).toEqual([]);
  });
});

describe('listCorrections', () => {
  it('separa o que vale, o contestado e o histórico com o desfazer', async () => {
    const first = await createEventOverride(db, {
      eventId: ids.dup!,
      field: 'status',
      value: 'postponed',
      reason: 'primeira tentativa',
      createdBy: 'admin@exemplo.test',
    });
    const second = await createEventOverride(db, {
      eventId: ids.dup!,
      field: 'status',
      value: 'cancelled',
      reason: 'duplicata',
      createdBy: 'admin@exemplo.test',
    });
    const score = await createEventOverride(db, {
      eventId: ids.real!,
      field: 'score',
      value: { home: 2, away: 2 },
      reason: 'súmula',
      createdBy: 'admin@exemplo.test',
    });
    // o fornecedor contesta o placar (o writer anota na ingestão)
    const note = new Client({ connectionString: testUrl });
    await note.connect();
    await note.query(
      `update core.event_override set provider_value = '{"home": 1, "away": 0}', diverged_at = now() where id = $1`,
      [score.id],
    );
    await note.end();

    const active = await server.listCorrections('active');
    expect(active.map((r) => r.id).sort()).toEqual([second.id, score.id].sort());
    expect(active.find((r) => r.id === score.id)).toMatchObject({
      field: 'score',
      value: { home: 2, away: 2 },
      providerValue: { home: 1, away: 0 },
      active: true,
      event: { home: 'São Exemplo', providerId: '900002' },
    });
    expect((await server.listCorrections('divergent')).map((r) => r.id)).toEqual([score.id]);
    expect(await server.countDivergentCorrections()).toBe(1);

    await revokeEventOverride(db, {
      overrideId: second.id,
      reason: 'federação confirmou',
      createdBy: 'outra@exemplo.test',
    });
    // desfeita a mais nova, a anterior volta a valer
    expect((await server.listCorrections('active')).map((r) => r.id).sort()).toEqual(
      [first.id, score.id].sort(),
    );
    const all = await server.listCorrections('all');
    expect(all).toHaveLength(3);
    expect(all.find((r) => r.id === second.id)).toMatchObject({
      active: false,
      revoked: { by: 'outra@exemplo.test', reason: 'federação confirmou' },
    });
    await expect(
      revokeEventOverride(db, { overrideId: second.id, reason: 'de novo', createdBy: 'x' }),
    ).rejects.toMatchObject({ code: 'already_revoked' });
  });
});
