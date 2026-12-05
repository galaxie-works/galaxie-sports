import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, createDb, jobRun, runMigrations, type Database } from '@galaxie/db';
import { enqueue, takeNext } from '@galaxie/db/queue';
import { lastJobStarts } from '../src/catch-up.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: Database;
let db: Database;

beforeAll(async () => {
  admin = createDb(adminUrl, { max: 1 });
  await admin.$client.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 3 });
});

afterAll(async () => {
  if (db) await closeDb(db);
  await admin.$client.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await closeDb(admin);
});

beforeEach(async () => {
  await db.delete(jobRun);
});

describe('lastJobStarts (#1375)', () => {
  it('execução da fila com o nome de um job agendado não conta como execução do job', async () => {
    const scheduled = new Date('2026-12-01T03:00:00Z');
    await db.insert(jobRun).values({ job: 'recap-run', status: 'ok', startedAt: scheduled });
    // tarefa da fila cujo tipo coincide com o job: o worker grava job_run com job = tipo e request_id preenchido
    await enqueue(db, { type: 'recap-run' });
    const task = await takeNext(db, 'worker-a', ['recap-run']);
    expect(task).not.toBeNull();

    const starts = await lastJobStarts(db, ['recap-run']);
    expect(starts.get('recap-run')?.toISOString()).toBe(scheduled.toISOString());
  });

  it('o "rodar agora" do painel (sem request_id) conta', async () => {
    await db
      .insert(jobRun)
      .values({ job: 'recap-run', status: 'ok', startedAt: new Date('2026-12-01T03:00:00Z') });
    const panel = new Date('2026-12-01T05:00:00Z');
    await db.insert(jobRun).values({ job: 'recap-run', status: 'ok', startedAt: panel });
    expect((await lastJobStarts(db, ['recap-run'])).get('recap-run')?.toISOString()).toBe(
      panel.toISOString(),
    );
  });

  it('só execuções da fila: o job aparece como nunca rodado', async () => {
    await enqueue(db, { type: 'recap-run' });
    await takeNext(db, 'worker-a', ['recap-run']);
    expect((await lastJobStarts(db, ['recap-run'])).has('recap-run')).toBe(false);
  });
});
