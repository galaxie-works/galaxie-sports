import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { destructiveStatements, validatingConstraints } from './destructive-migrations.js';

const rules = (sql: string) => destructiveStatements(sql).map((s) => s.rule);

describe('migrations que contraem o schema', () => {
  it.each([
    ['ALTER TABLE "core"."event" DROP COLUMN "x";', 'DROP COLUMN'],
    ['alter table core.event drop column if exists x;', 'DROP COLUMN'],
    ['ALTER TABLE "core"."event" DROP "x";', 'DROP COLUMN'],
    ['ALTER TABLE "core"."event"\n  DROP\n  COLUMN\n  "x";', 'DROP COLUMN'],
    ['DROP TABLE "core"."event";', 'DROP TABLE'],
    ['DROP TABLE IF EXISTS "core"."event" CASCADE;', 'DROP TABLE'],
    ['DROP SCHEMA "enrich" CASCADE;', 'DROP SCHEMA'],
    ['ALTER TABLE "core"."event" DROP CONSTRAINT "event_uq";', 'DROP CONSTRAINT'],
    ['DROP TYPE "core"."event_status";', 'DROP TYPE'],
    ['DROP MATERIALIZED VIEW "core"."v";', 'DROP MATERIALIZED VIEW'],
    ['ALTER TABLE "core"."event" RENAME COLUMN "a" TO "b";', 'RENAME COLUMN'],
    ['ALTER TABLE "core"."event" RENAME TO "match";', 'RENAME TO'],
    ['ALTER INDEX "core"."a_idx" RENAME TO "b_idx";', 'RENAME TO'],
    ['ALTER TABLE "core"."event" ALTER COLUMN "n" SET DATA TYPE bigint;', 'ALTER COLUMN TYPE'],
    ['ALTER TABLE "core"."event" ALTER COLUMN "n" TYPE bigint USING "n"::bigint;', 'ALTER COLUMN TYPE'],
    ['alter table core.event alter n type text;', 'ALTER COLUMN TYPE'],
    ['ALTER TABLE "core"."event" ALTER COLUMN "n" SET NOT NULL;', 'SET NOT NULL'],
    ['ALTER TABLE "core"."event" ADD COLUMN "n" integer NOT NULL;', 'ADD COLUMN NOT NULL sem DEFAULT'],
    [
      'ALTER TABLE "core"."event" ADD COLUMN IF NOT EXISTS "n" text NOT NULL;',
      'ADD COLUMN NOT NULL sem DEFAULT',
    ],
    ['TRUNCATE "core"."event";', 'TRUNCATE'],
    ['DO $$ BEGIN TRUNCATE "core"."event"; END $$;', 'TRUNCATE'],
  ])('%s → %s', (sql, rule) => {
    expect(rules(sql)).toEqual([rule]);
  });

  it('DROP INDEX conta, mesmo CONCURRENTLY IF EXISTS de um índice que foi trocado por outro', () => {
    // a versão antiga ainda pode usar o índice (e o único é o alvo do ON CONFLICT dela): sai no `contrair` seguinte
    expect(rules('DROP INDEX "core"."roster_uq";')).toEqual(['DROP INDEX']);
    expect(rules('DROP INDEX CONCURRENTLY IF EXISTS "core"."roster_uq";')).toEqual(['DROP INDEX']);
    expect(
      rules(`CREATE UNIQUE INDEX IF NOT EXISTS "roster_uq2" ON "core"."roster" ("a");--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "core"."roster_uq";`),
    ).toEqual(['DROP INDEX']);
  });

  it.each([
    'ALTER TABLE "core"."event" ALTER COLUMN "n" DROP DEFAULT;',
    'ALTER TABLE "core"."event" ALTER COLUMN "n" DROP NOT NULL;',
    'ALTER TABLE "core"."event" ALTER COLUMN "n" DROP IDENTITY IF EXISTS;',
    'ALTER TABLE "core"."event" ALTER COLUMN "n" DROP EXPRESSION;',
    'ALTER TABLE "core"."event" ALTER COLUMN "n" SET DEFAULT 0;',
  ])('afrouxar a coluna não é destrutivo: %s', (sql) => {
    expect(rules(sql)).toEqual([]);
  });

  it('trigger que recusa TRUNCATE não é destrutivo', () => {
    expect(
      rules(`CREATE TRIGGER "x_no_truncate" BEFORE TRUNCATE ON "fan"."points_ledger"
  FOR EACH STATEMENT EXECUTE FUNCTION "fan"."points_ledger_append_only"();--> statement-breakpoint
CREATE TRIGGER "y" AFTER INSERT OR TRUNCATE ON "core"."event" FOR EACH STATEMENT EXECUTE FUNCTION f();`),
    ).toEqual([]);
  });

  it('expandir não é destrutivo', () => {
    expect(
      rules(`CREATE TABLE "core"."novo" ("id" uuid PRIMARY KEY NOT NULL, "n" integer NOT NULL, "t" text NOT NULL DEFAULT 'x');
--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "a" text;--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "b" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "c" bigserial NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "d" integer GENERATED ALWAYS AS IDENTITY NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "e" numeric(10, 2) CHECK ("e" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "f" text, ADD COLUMN "g" text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE "core"."event" ADD CONSTRAINT "event_fk" FOREIGN KEY ("a") REFERENCES "core"."x"("id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_a_idx" ON "core"."event" USING btree ("a");--> statement-breakpoint
ALTER TYPE "core"."event_status" ADD VALUE 'novo';`),
    ).toEqual([]);
  });

  it('acha o ADD COLUMN NOT NULL sem DEFAULT no meio de vários comandos de um ALTER', () => {
    expect(
      rules(
        'ALTER TABLE "core"."event" ADD COLUMN "f" text DEFAULT \'\' NOT NULL, ADD COLUMN "g" text NOT NULL;',
      ),
    ).toEqual(['ADD COLUMN NOT NULL sem DEFAULT']);
  });

  it('ADD sem a palavra COLUMN também é coluna nova', () => {
    expect(rules('ALTER TABLE t ADD x integer NOT NULL;')).toEqual(['ADD COLUMN NOT NULL sem DEFAULT']);
    expect(rules('ALTER TABLE t ADD "x" integer NOT NULL DEFAULT 0;')).toEqual([]);
    expect(rules('ALTER TABLE t ADD CONSTRAINT c CHECK (x IS NOT NULL);')).toEqual([]);
    expect(rules('ALTER TABLE t ADD PRIMARY KEY (a);')).toEqual([]);
    expect(rules("ALTER TYPE s ADD VALUE 'novo';")).toEqual([]);
  });

  it('DEFAULT NULL não preenche nada: NOT NULL junto continua destrutivo', () => {
    expect(rules('ALTER TABLE t ADD COLUMN x integer DEFAULT NULL NOT NULL;')).toEqual([
      'ADD COLUMN NOT NULL sem DEFAULT',
    ]);
    expect(rules('ALTER TABLE t ADD COLUMN x integer DEFAULT (NULL) NOT NULL;')).toEqual([
      'ADD COLUMN NOT NULL sem DEFAULT',
    ]);
    expect(rules('ALTER TABLE t ADD COLUMN x integer NOT NULL DEFAULT NULL::integer;')).toEqual([
      'ADD COLUMN NOT NULL sem DEFAULT',
    ]);
    expect(rules('ALTER TABLE t ADD COLUMN x text NOT NULL DEFAULT nullif(1, 1)::text;')).toEqual([]);
    expect(rules('ALTER TABLE t ADD COLUMN x integer DEFAULT NULL;')).toEqual([]);
  });

  it("E'…' tem escape com barra: a aspa escapada não fecha o texto e o resto do arquivo segue sendo lido", () => {
    expect(rules("INSERT INTO t VALUES (E'it\\'s'); DROP TABLE t;")).toEqual(['DROP TABLE']);
    expect(rules("INSERT INTO t VALUES (e'a\\\\'); DROP TABLE t;")).toEqual(['DROP TABLE']);
    // sem o E, a barra é comum e a aspa seguinte fecha o texto
    expect(rules("INSERT INTO t VALUES ('a\\'); DROP TABLE t;")).toEqual(['DROP TABLE']);
    // E dentro de um nome não é prefixo
    expect(rules("SELECT type'x\\'; DROP TABLE t;")).toEqual(['DROP TABLE']);
    expect(rules("INSERT INTO t VALUES (E'DROP TABLE x\\' RENAME');")).toEqual([]);
  });

  it('ignora comentários, texto entre aspas simples e nomes entre aspas duplas', () => {
    expect(
      rules(`-- DROP TABLE "core"."event";
/* ALTER TABLE x RENAME TO y;
   TRUNCATE x; */
COMMENT ON COLUMN "core"."event"."a" IS 'não faça DROP COLUMN nem RENAME; SET NOT NULL, TRUNCATE';
ALTER TABLE "core"."event" ADD COLUMN "drop" text;--> statement-breakpoint
ALTER TABLE "core"."event" ADD COLUMN "rename column" text;--> statement-breakpoint
INSERT INTO "core"."t" ("a") VALUES ('it''s a DROP TABLE'), ('x');`),
    ).toEqual([]);
  });

  it('acha o destrutivo dentro de um bloco DO', () => {
    expect(
      rules(`DO $$ BEGIN
  ALTER TABLE "core"."event" DROP COLUMN "x";
END $$;`),
    ).toEqual(['DROP COLUMN']);
  });

  it('informa a linha e o trecho, na ordem do arquivo', () => {
    const found = destructiveStatements(`-- migration de teste
ALTER TABLE "core"."event" ADD COLUMN "ok" text;--> statement-breakpoint
ALTER TABLE "core"."event"
  RENAME COLUMN "a" TO "b";--> statement-breakpoint
ALTER TABLE "core"."event" DROP COLUMN "c";
`);
    expect(found).toEqual([
      { line: 4, rule: 'RENAME COLUMN', excerpt: 'RENAME COLUMN "a" TO "b"' },
      { line: 5, rule: 'DROP COLUMN', excerpt: 'DROP COLUMN "c"' },
    ]);
  });

  it('a 0005 do repositório troca o índice único por uma constraint: o DROP INDEX é pego', () => {
    const text = readFileSync(new URL('../drizzle/0005_event_state_and_roster.sql', import.meta.url), 'utf8');
    expect(destructiveStatements(text)).toMatchObject([{ line: 1, rule: 'DROP INDEX' }]);
  });

  it('a 0060 (índices concorrentes) e as demais migrations de só-acrescentar passam', () => {
    for (const name of ['0060_indices_concorrentes', '0061_pessoas_da_partida', '0063_logo_tema_escuro']) {
      const text = readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), 'utf8');
      expect(destructiveStatements(text), name).toEqual([]);
    }
  });
});

describe('CHECK e FK em tabela existente sem NOT VALID (#2099)', () => {
  const found = (sql: string) => validatingConstraints(sql).map((s) => s.rule);
  it.each([
    ['ALTER TABLE "fan"."profile" ADD CONSTRAINT "p_tz" CHECK ("tz" <> \'\');', 'ADD CHECK sem NOT VALID'],
    ["alter table fan.profile add check (tz <> '');", 'ADD CHECK sem NOT VALID'],
    [
      'ALTER TABLE "game"."card" ADD CONSTRAINT "card_asset_fk" FOREIGN KEY ("asset_id") REFERENCES "core"."asset"("id") ON DELETE set null;',
      'ADD FOREIGN KEY sem NOT VALID',
    ],
    ['ALTER TABLE "a"."t" ADD COLUMN "x" int REFERENCES "b"("id");', 'ADD COLUMN com REFERENCES'],
    ['alter table a.t add x int check (x > 0);', 'ADD COLUMN com CHECK'],
    ['ALTER TABLE "a"."t" ADD CONSTRAINT "t_pk" PRIMARY KEY ("id");', 'ADD PRIMARY KEY sem USING INDEX'],
    ['ALTER TABLE "a"."t" ADD CONSTRAINT "t_uq" UNIQUE ("x");', 'ADD UNIQUE sem USING INDEX'],
    // "T" entre aspas não é o t sem aspas
    ['CREATE TABLE "a"."T" ("id" int);\nALTER TABLE a.t ADD CHECK (id > 0);', 'ADD CHECK sem NOT VALID'],
    // IF NOT EXISTS não prova que a tabela é nova: ela pode já ter linhas
    [
      'CREATE TABLE IF NOT EXISTS "fan"."profile" ("id" int);\nALTER TABLE "fan"."profile" ADD CONSTRAINT "c" CHECK ("id" > 0);',
      'ADD CHECK sem NOT VALID',
    ],
  ])('avisa: %s', (sql, rule) => {
    expect(found(sql)).toEqual([rule]);
  });

  it.each([
    'ALTER TABLE "fan"."profile" ADD CONSTRAINT "p_tz" CHECK ("tz" <> \'\') NOT VALID;',
    'ALTER TABLE "game"."card" ADD CONSTRAINT "f" FOREIGN KEY ("a") REFERENCES "core"."asset"("id") NOT VALID;',
    'ALTER TABLE "fan"."profile" VALIDATE CONSTRAINT "p_tz";',
    'ALTER TABLE "fan"."profile" ADD COLUMN "x" integer;',
    'ALTER TABLE "fan"."profile" ADD CONSTRAINT "u" UNIQUE USING INDEX "u_idx";',
    'ALTER TABLE "fan"."profile" ADD COLUMN "y" integer DEFAULT 0;',
    // sem schema é o public
    'CREATE TABLE "t" ("id" int);\nALTER TABLE "public"."t" ADD CHECK ("id" > 0);',
    // tabela criada no mesmo arquivo está vazia
    'CREATE TABLE "game"."novo" ("id" int);--> statement-breakpoint\nALTER TABLE "game"."novo" ADD CONSTRAINT "c" CHECK ("id" > 0);',
    '-- ALTER TABLE x ADD CHECK (a > 0);',
  ])('não avisa: %s', (sql) => {
    expect(found(sql)).toEqual([]);
  });

  it('acha os casos da auditoria na 0216 e na 0270', () => {
    const read = (f: string) => readFileSync(new URL(`../drizzle/${f}`, import.meta.url), 'utf8');
    expect(found(read('0216_fan_pessoa_fuso.sql'))).toEqual(['ADD CHECK sem NOT VALID']);
    expect(found(read('0270_game_arte_cartas.sql'))).toEqual(['ADD FOREIGN KEY sem NOT VALID']);
  });
});
