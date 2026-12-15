/**
 * O fim do migrate lista os CHECKs e FKs que ficaram `NOT VALID` (a validação em `DO … EXCEPTION` da 0293 não
 * derruba o deploy e o WARNING dela some): o que foi validado sai da lista, o que ficou aparece com tabela e nome.
 */
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unvalidatedConstraints } from '../src/unvalidated-constraints.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const schema = `uc_${randomBytes(4).toString('hex')}`;
let sql: postgres.Sql;

beforeAll(async () => {
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql.unsafe(`
    create schema ${schema};
    create table ${schema}.pai (id int primary key);
    create table ${schema}.t (id int, pai int);
    insert into ${schema}.t values (-1, 99), (2, null);
    alter table ${schema}.t add constraint t_pos check (id > 0) not valid;
    alter table ${schema}.t add constraint t_pai foreign key (pai) references ${schema}.pai (id) not valid;
    alter table ${schema}.t add constraint t_ok check (id > -10) not valid;
  `);
  await sql.unsafe(`
    do $$ begin
      alter table ${schema}.t validate constraint t_pos;
    exception when check_violation then raise warning 'ficou';
    end $$;
    alter table ${schema}.t validate constraint t_ok;
  `);
});

afterAll(async () => {
  await sql.unsafe(`drop schema if exists ${schema} cascade`);
  await sql.end();
});

describe('unvalidatedConstraints', () => {
  it('lista o CHECK e a FK que ficaram NOT VALID, e não o que foi validado', async () => {
    const mine = (await unvalidatedConstraints(url)).filter((c) => c.table.startsWith(`${schema}.`));
    expect(mine).toEqual([
      { table: `${schema}.t`, name: 't_pai', kind: 'foreign key' },
      { table: `${schema}.t`, name: 't_pos', kind: 'check' },
    ]);
  });
});
