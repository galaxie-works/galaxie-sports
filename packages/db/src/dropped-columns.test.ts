import { describe, expect, it } from 'vitest';
import { droppedColumns, parsePendingDrops, stillDeclared, unexpectedDrift } from './dropped-columns.js';

/* DROP COLUMN de coluna que o schema do drizzle da versão anterior ainda declara (#1928). */

const CHAT = {
  file: 'schema/chat.ts',
  text: `
export const chat = pgSchema('chat');
export const chatRoom = chat.table(
  'room',
  {
    tenantId: uuid('tenant_id').notNull(),
    shield: boolean('shield').notNull().default(false),
  },
  (t) => [uniqueIndex('room_event_uq').on(t.tenantId)],
);
export const chatMessage = chat.table('message', {
  body: text('body').notNull(),
});
`,
};
const PUBLIC = {
  file: 'schema/legacy.ts',
  text: `export const old = pgTable('old', { flag: boolean('flag') });`,
};

describe('colunas removidas', () => {
  it('lê schema, tabela e coluna de cada DROP COLUMN, com ou sem COLUMN, IF EXISTS e aspas', () => {
    const sql = [
      'ALTER TABLE "chat"."room" DROP COLUMN "shield";',
      '--> statement-breakpoint',
      'alter table if exists only chat.message drop column if exists body, drop "x", drop constraint room_uq;',
      'ALTER TABLE old DROP flag;',
      'ALTER TABLE "chat"."room" ALTER COLUMN "y" DROP DEFAULT, ALTER COLUMN "y" DROP NOT NULL;',
      '-- ALTER TABLE "chat"."room" DROP COLUMN "comentado";',
    ].join('\n');
    expect(droppedColumns(sql)).toEqual([
      { line: 1, schema: 'chat', table: 'room', column: 'shield' },
      { line: 3, schema: 'chat', table: 'message', column: 'body' },
      { line: 3, schema: 'chat', table: 'message', column: 'x' },
      { line: 4, schema: 'public', table: 'old', column: 'flag' },
    ]);
  });

  it('acusa a coluna que o schema da base ainda declara, na tabela certa do schema certo', () => {
    const hits = stillDeclared(
      droppedColumns(
        [
          'ALTER TABLE "chat"."room" DROP COLUMN "shield";',
          'ALTER TABLE "chat"."message" DROP COLUMN "shield";',
          'ALTER TABLE "presence"."room" DROP COLUMN "shield";',
          'ALTER TABLE "chat"."room" DROP COLUMN "tenant";',
          'ALTER TABLE "old" DROP COLUMN "flag";',
        ].join('\n'),
      ),
      [CHAT, PUBLIC],
    );
    expect(hits.map((h) => `${h.schema}.${h.table}.${h.column} @ ${h.file}`)).toEqual([
      'chat.room.shield @ schema/chat.ts',
      'public.old.flag @ schema/legacy.ts',
    ]);
  });

  it('coluna que já saiu do schema (PR A no ar) passa', () => {
    const semShield = { ...CHAT, text: CHAT.text.replace(/\n\s*shield: .*\n/, '\n') };
    expect(
      stillDeclared(droppedColumns('ALTER TABLE "chat"."room" DROP COLUMN "shield";'), [semShield]),
    ).toEqual([]);
  });

  it('o schema de um arquivo vale para as tabelas declaradas em outro', () => {
    const decl = { file: 'schema/chat.ts', text: `export const chat = pgSchema('chat');` };
    const table = {
      file: 'schema/chat-extra.ts',
      text: `import { chat } from './chat.js';\nexport const t = chat.table('pin', { by: text('pinned_by') });`,
    };
    expect(
      stillDeclared(droppedColumns('ALTER TABLE "chat"."pin" DROP COLUMN "pinned_by";'), [decl, table]),
    ).toHaveLength(1);
  });

  it('drift aceito só com DROP COLUMN de coluna pendente', () => {
    const pending = parsePendingDrops('# comentário\nchat.room.shield  # escudo\n\n');
    expect([...pending]).toEqual(['chat.room.shield']);
    const ok = 'ALTER TABLE "chat"."room" DROP COLUMN "shield";';
    expect(unexpectedDrift(ok, pending)).toEqual([]);
    expect(unexpectedDrift('ALTER TABLE "chat"."room" DROP COLUMN "pinned_at";', pending)).toEqual([
      'ALTER TABLE "chat"."room" DROP COLUMN "pinned_at"',
    ]);
    expect(
      unexpectedDrift(
        `${ok}--> statement-breakpoint\nALTER TABLE "chat"."room" ADD COLUMN "x" text;`,
        pending,
      ),
    ).toEqual(['ALTER TABLE "chat"."room" ADD COLUMN "x" text']);
    expect(
      unexpectedDrift('ALTER TABLE "chat"."room" DROP COLUMN "shield", DROP COLUMN "y";', pending),
    ).toHaveLength(1);
    expect(unexpectedDrift(ok, new Set())).toHaveLength(1);
  });
});

describe('coluna declarada por ajudante (#1942)', () => {
  const SHARED = {
    file: 'schema/_shared.ts',
    text: `export const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull();
export function updatedAt() {
  return timestamp('updated_at').notNull();
}`,
  };
  const ROOMS = {
    file: 'schema/rooms.ts',
    text: `export const chat = pgSchema('chat');
const tenantRef = () =>
  uuid('tenant_id')
    .notNull();
export const chatRoom = chat.table('room', {
  tenantId: tenantRef(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
export const chatMessage = chat.table('message', { body: text('body') });`,
  };
  const drop = (column: string, table = 'room') => [{ line: 1, schema: 'chat', table, column }];

  it('o ajudante do mesmo arquivo ou de outro conta como declaração da coluna', () => {
    for (const column of ['created_at', 'updated_at', 'tenant_id'])
      expect(stillDeclared(drop(column), [SHARED, ROOMS]).map((h) => h.column)).toEqual([column]);
  });

  it('tabela que não chama o ajudante não declara a coluna', () => {
    expect(stillDeclared(drop('created_at', 'message'), [SHARED, ROOMS])).toEqual([]);
  });

  it('o schema de verdade: chat.room declara created_at pelo ajudante', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = new URL('./schema/', import.meta.url);
    const sources = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => ({ file: f, text: readFileSync(new URL(f, dir), 'utf8') }));
    expect(stillDeclared(drop('created_at'), sources).map((h) => h.file)).toEqual(['chat.ts']);
  });
});
