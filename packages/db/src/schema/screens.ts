import { index, integer, jsonb, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pkUuidV7, updatedAt } from './_shared.js';
import { tenant } from './api.js';
import { ops } from './ops.js';

// ─── Screens: telas compostas por widgets no Builder (docs/17) ──────────────────────────────────

/**
 * Documento da Screen como o banco guarda. O formato (blocos, colunas, abas, vínculos) é conferido por
 * `parseScreen` de `@galaxie/widgets` antes de gravar; aqui fica só o que o banco precisa saber.
 */
export interface ScreenDocumentJson {
  schema: number;
  context: string;
  sport: string | null;
  locale: string;
  market: string;
  brandThemeId?: string;
  blocks: unknown[];
  [key: string]: unknown;
}

/**
 * Screen do tenant e o rascunho em edição. O `id` é o `screen_id` do snippet e não muda ao editar nem ao
 * publicar. O que está no ar é a versão `published_version` em `ops.screen_version` (decisão do dono de
 * 15/12/2026: rascunho, Publicar e volta a versões anteriores).
 */
export const screen = ops.table(
  'screen',
  {
    id: pkUuidV7(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    draft: jsonb('draft').$type<ScreenDocumentJson>().notNull(),
    /** Sobe a cada gravação do rascunho: gravar com revisão antiga é recusado (duas pessoas editando). */
    draftRevision: integer('draft_revision').notNull().default(1),
    /** Versão no ar; null enquanto nunca foi publicada. */
    publishedVersion: integer('published_version'),
    createdBy: text('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('screen_tenant_idx').on(t.tenantId, t.archivedAt)],
);

/**
 * Versões publicadas. A linha nunca muda: voltar a uma versão antiga publica uma cópia dela com número novo,
 * então o histórico é linear.
 */
export const screenVersion = ops.table(
  'screen_version',
  {
    screenId: uuid('screen_id')
      .notNull()
      .references(() => screen.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    document: jsonb('document').$type<ScreenDocumentJson>().notNull(),
    /** Versão de onde veio, quando a publicação foi uma volta a uma versão anterior. */
    restoredFrom: integer('restored_from'),
    publishedBy: text('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.screenId, t.version] })],
);
