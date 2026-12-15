/**
 * #2086: num banco que já tem migrations, cada pendente entra na sua própria transação. A trava de uma ALTER TABLE
 * solta no COMMIT dela, não no fim do lote, e uma falha devolve só a migration que falhou.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const tag = randomBytes(4).toString('hex');
const schema = `mp_${tag}`;
const migrationsSchema = `mp_${tag}_drizzle`;
let sql: postgres.Sql;
const dirs: string[] = [];

function folder(files: [string, string][], whens?: number[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'galaxie-mp-test-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'meta'));
  const entries = files.map(([t], idx) => ({
    idx,
    version: '7',
    when: whens?.[idx] ?? 1_000 + idx,
    tag: t,
    breakpoints: true,
  }));
  writeFileSync(
    join(dir, 'meta', '_journal.json'),
    JSON.stringify({ version: '7', dialect: 'postgresql', entries }),
  );
  for (const [t, text] of files) writeFileSync(join(dir, `${t}.sql`), text);
  return dir;
}

const M0: [string, string] = [
  '0000_tabela',
  `CREATE SCHEMA "${schema}";--> statement-breakpoint
CREATE TABLE "${schema}"."t" ("id" int PRIMARY KEY);`,
];
const M1: [string, string] = ['0001_coluna', `ALTER TABLE "${schema}"."t" ADD COLUMN "a" int;`];
// a segunda pendente falha; com o lote único, a coluna da primeira também voltaria
const M2_FAIL: [string, string] = ['0002_quebra', `ALTER TABLE "${schema}"."nao_existe" ADD COLUMN "b" int;`];
const M2_OK: [string, string] = ['0002_quebra', `ALTER TABLE "${schema}"."t" ADD COLUMN "b" int;`];

const applied = async () =>
  (await sql.unsafe(`select count(*)::int as n from "${migrationsSchema}"."__drizzle_migrations"`))[0]!
    .n as number;
const columns = async () =>
  (
    await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns where table_schema = ${schema} and table_name = 't'
       order by column_name`
  ).map((c) => c.column_name);

beforeAll(() => {
  sql = postgres(url, { max: 2, onnotice: () => {} });
});

afterAll(async () => {
  await sql.unsafe(`drop schema if exists "${schema}" cascade`);
  await sql.unsafe(`drop schema if exists "${migrationsSchema}" cascade`);
  await sql.end();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('runMigrations: uma transação por migration pendente (#2086)', () => {
  it('a falha de uma pendente não desfaz as anteriores, e a próxima rodada continua dela', async () => {
    await runMigrations(url, { folder: folder([M0]), migrationsSchema });
    await expect(
      runMigrations(url, { folder: folder([M0, M1, M2_FAIL]), migrationsSchema, attempts: 1 }),
    ).rejects.toThrow();
    expect(await applied()).toBe(2);
    expect(await columns()).toEqual(['a', 'id']);

    await runMigrations(url, { folder: folder([M0, M1, M2_OK]), migrationsSchema });
    expect(await applied()).toBe(3);
    expect(await columns()).toEqual(['a', 'b', 'id']);
  });

  it('banco vazio: um lote só (uma falha desfaz tudo)', async () => {
    await sql.unsafe(`drop schema if exists "${schema}" cascade`);
    await sql.unsafe(`drop schema if exists "${migrationsSchema}" cascade`);
    await expect(
      runMigrations(url, { folder: folder([M0, M1, M2_FAIL]), migrationsSchema, attempts: 1 }),
    ).rejects.toThrow();
    const [t] = await sql<{ oid: string | null }[]>`select to_regclass(${`"${schema}"."t"`})::text as oid`;
    expect(t?.oid ?? null).toBeNull();
  });

  it('journal fora de ordem: recusa antes de aplicar qualquer pendente', async () => {
    await runMigrations(url, { folder: folder([M0]), migrationsSchema });
    await expect(
      runMigrations(url, { folder: folder([M0, M1, M2_OK], [1_000, 1_003, 1_002]), migrationsSchema }),
    ).rejects.toThrow(/journal fora de ordem/);
    expect(await applied()).toBe(1);
  });
});
