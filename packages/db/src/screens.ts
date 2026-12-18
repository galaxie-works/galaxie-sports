/**
 * Screens: telas compostas por widgets no Builder (docs/17). O rascunho fica em `ops.screen.draft`; o que está
 * no ar é uma linha imutável de `ops.screen_version`. O formato do documento é conferido por quem chama
 * (`parseScreen` de `@galaxie/widgets`): este módulo cuida de dono, concorrência e versões.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { recordKeyEvent } from './key-events.js';
import { publishableKey, screen, screenVersion, type ScreenDocumentJson } from './schema/index.js';

export type { ScreenDocumentJson } from './schema/index.js';

export type Screen = typeof screen.$inferSelect;
export type ScreenVersion = typeof screenVersion.$inferSelect;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Teto de Screens ativas por tenant. */
export const MAX_SCREENS_PER_TENANT = 200;

/** Screen inexistente, de outro tenant ou arquivada. */
export class ScreenNotFoundError extends Error {
  constructor() {
    super('Screen não encontrada para este tenant.');
  }
}

/** O rascunho mudou desde que foi lido: outra pessoa (ou outra aba) gravou antes. */
export class ScreenRevisionConflictError extends Error {
  constructor(readonly currentRevision: number) {
    super(`O rascunho mudou (revisão atual ${currentRevision}).`);
  }
}

export class ScreenLimitError extends Error {
  constructor() {
    super(`Limite de ${MAX_SCREENS_PER_TENANT} Screens por marca.`);
  }
}

/** Versão pedida não existe nesta Screen. */
export class ScreenVersionNotFoundError extends Error {
  constructor() {
    super('Versão da Screen não encontrada.');
  }
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const cleanName = (name: string) => {
  const n = name.trim();
  if (!n) throw new Error('Nome da Screen obrigatório.');
  return n;
};

/** Screens ativas do tenant, da mais recente para a mais antiga. */
export async function listScreens(db: Database, tenantId: string): Promise<Screen[]> {
  return db
    .select()
    .from(screen)
    .where(and(eq(screen.tenantId, tenantId), isNull(screen.archivedAt)))
    .orderBy(desc(screen.updatedAt), desc(screen.id));
}

/** Screen pelo id, arquivada ou não (quem chama confere dono e `archivedAt`); null se não existe. */
export async function getScreen(db: Database, id: string): Promise<Screen | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db.select().from(screen).where(eq(screen.id, id)).limit(1);
  return row ?? null;
}

export interface CreateScreenInput {
  tenantId: string;
  name: string;
  draft: ScreenDocumentJson;
  createdBy: string;
}

/** Cria a Screen só com o rascunho; nada vai ao ar até publicar. */
export async function createScreen(db: Database, input: CreateScreenInput): Promise<Screen> {
  const name = cleanName(input.name);
  return db.transaction(async (tx) => {
    // trava por tenant: duas criações juntas não passam do teto
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`screen:${input.tenantId}`}))`);
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(screen)
      .where(and(eq(screen.tenantId, input.tenantId), isNull(screen.archivedAt)));
    if ((count?.n ?? 0) >= MAX_SCREENS_PER_TENANT) throw new ScreenLimitError();
    const [row] = await tx
      .insert(screen)
      .values({ tenantId: input.tenantId, name, draft: input.draft, createdBy: input.createdBy })
      .returning();
    return row!;
  });
}

export interface SaveScreenDraftInput {
  tenantId: string;
  id: string;
  /** Revisão lida pelo editor; diferente da gravada = conflito. */
  revision: number;
  name: string;
  draft: ScreenDocumentJson;
}

/** Grava o rascunho se ninguém gravou desde a revisão lida. O que está no ar não muda. */
export async function saveScreenDraft(db: Database, input: SaveScreenDraftInput): Promise<Screen> {
  const name = cleanName(input.name);
  if (!UUID_RE.test(input.id)) throw new ScreenNotFoundError();
  const [row] = await db
    .update(screen)
    .set({
      name,
      draft: input.draft,
      draftRevision: sql`${screen.draftRevision} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(screen.id, input.id),
        eq(screen.tenantId, input.tenantId),
        isNull(screen.archivedAt),
        eq(screen.draftRevision, input.revision),
      ),
    )
    .returning();
  if (row) return row;
  const current = await getScreen(db, input.id);
  if (!current || current.tenantId !== input.tenantId || current.archivedAt) throw new ScreenNotFoundError();
  throw new ScreenRevisionConflictError(current.draftRevision);
}

/** Grava a próxima versão numa transação que trava a Screen; `pick` escolhe o documento. */
async function publishDocument(
  db: Database,
  tenantId: string,
  id: string,
  pick: (s: Screen, tx: Tx) => Promise<{ document: ScreenDocumentJson; restoredFrom: number | null }>,
  publishedBy: string,
): Promise<{ screen: Screen; version: ScreenVersion }> {
  if (!UUID_RE.test(id)) throw new ScreenNotFoundError();
  return db.transaction(async (tx) => {
    const [s] = await tx
      .select()
      .from(screen)
      .where(and(eq(screen.id, id), eq(screen.tenantId, tenantId), isNull(screen.archivedAt)))
      .for('update');
    if (!s) throw new ScreenNotFoundError();
    const { document, restoredFrom } = await pick(s, tx);
    const [latest] = await tx
      .select({ last: sql<number>`coalesce(max(${screenVersion.version}), 0)::int` })
      .from(screenVersion)
      .where(eq(screenVersion.screenId, id));
    const [version] = await tx
      .insert(screenVersion)
      .values({ screenId: id, version: (latest?.last ?? 0) + 1, document, restoredFrom, publishedBy })
      .returning();
    const [updated] = await tx
      .update(screen)
      .set({ publishedVersion: version!.version, updatedAt: new Date() })
      .where(eq(screen.id, id))
      .returning();
    return { screen: updated!, version: version! };
  });
}

/**
 * Publica o rascunho como versão nova. Com `revision`, só publica se o rascunho ainda é o que o editor viu
 * (quem publica sabe o que vai ao ar).
 */
export async function publishScreen(
  db: Database,
  input: { tenantId: string; id: string; publishedBy: string; revision?: number },
): Promise<{ screen: Screen; version: ScreenVersion }> {
  return publishDocument(
    db,
    input.tenantId,
    input.id,
    async (s) => {
      if (input.revision !== undefined && s.draftRevision !== input.revision)
        throw new ScreenRevisionConflictError(s.draftRevision);
      return { document: s.draft, restoredFrom: null };
    },
    input.publishedBy,
  );
}

/**
 * Volta a uma versão anterior: publica uma cópia dela com número novo e põe a mesma cópia no rascunho, na
 * mesma transação, para a próxima edição partir do que está no ar.
 */
export async function restoreScreenVersion(
  db: Database,
  input: { tenantId: string; id: string; version: number; publishedBy: string; revision?: number },
): Promise<{ screen: Screen; version: ScreenVersion }> {
  return publishDocument(
    db,
    input.tenantId,
    input.id,
    async (s, tx) => {
      // o rascunho vai ser trocado pela versão: só se ninguém salvou depois do que o editor leu
      if (input.revision !== undefined && s.draftRevision !== input.revision)
        throw new ScreenRevisionConflictError(s.draftRevision);
      const [old] = await tx
        .select()
        .from(screenVersion)
        .where(and(eq(screenVersion.screenId, input.id), eq(screenVersion.version, input.version)))
        .limit(1);
      if (!old) throw new ScreenVersionNotFoundError();
      await tx
        .update(screen)
        .set({ draft: old.document, draftRevision: sql`${screen.draftRevision} + 1` })
        .where(eq(screen.id, input.id));
      return { document: old.document, restoredFrom: old.version };
    },
    input.publishedBy,
  );
}

/** Versões publicadas, da mais nova para a mais antiga (sem o documento: a lista do painel). */
export async function listScreenVersions(
  db: Database,
  tenantId: string,
  id: string,
): Promise<Omit<ScreenVersion, 'document'>[]> {
  if (!UUID_RE.test(id)) return [];
  return db
    .select({
      screenId: screenVersion.screenId,
      version: screenVersion.version,
      restoredFrom: screenVersion.restoredFrom,
      publishedBy: screenVersion.publishedBy,
      publishedAt: screenVersion.publishedAt,
    })
    .from(screenVersion)
    .innerJoin(screen, eq(screen.id, screenVersion.screenId))
    .where(and(eq(screenVersion.screenId, id), eq(screen.tenantId, tenantId)))
    .orderBy(desc(screenVersion.version));
}

/** Uma versão com o documento (comparar com o rascunho, prévia de uma versão antiga). */
export async function getScreenVersion(
  db: Database,
  tenantId: string,
  id: string,
  version: number,
): Promise<ScreenVersion | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db
    .select({ v: screenVersion })
    .from(screenVersion)
    .innerJoin(screen, eq(screen.id, screenVersion.screenId))
    .where(
      and(eq(screenVersion.screenId, id), eq(screenVersion.version, version), eq(screen.tenantId, tenantId)),
    )
    .limit(1);
  return row?.v ?? null;
}

/**
 * O que está no ar, para a rota pública `/s/<id>.json`: a Screen ativa e a versão publicada dela. null se não
 * existe, está arquivada ou nunca foi publicada.
 */
export async function getPublishedScreen(
  db: Database,
  id: string,
): Promise<{ screen: Screen; version: ScreenVersion } | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db
    .select({ s: screen, v: screenVersion })
    .from(screen)
    .innerJoin(
      screenVersion,
      and(eq(screenVersion.screenId, screen.id), eq(screenVersion.version, screen.publishedVersion)),
    )
    .where(and(eq(screen.id, id), isNull(screen.archivedAt)))
    .limit(1);
  return row ? { screen: row.s, version: row.v } : null;
}

/** Arquiva (some do painel e sai do ar). false se não havia o que arquivar. */
export async function archiveScreen(db: Database, tenantId: string, id: string): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  return db.transaction(async (tx) => {
    const at = new Date();
    const rows = await tx
      .update(screen)
      .set({ archivedAt: at })
      .where(and(eq(screen.id, id), eq(screen.tenantId, tenantId), isNull(screen.archivedAt)))
      .returning({ id: screen.id });
    if (!rows.length) return false;
    // as chaves presas à Screen (#2539) saem do ar junto
    const revoked = await tx
      .update(publishableKey)
      .set({ revokedAt: at })
      .where(
        and(
          eq(publishableKey.screenId, id),
          eq(publishableKey.tenantId, tenantId),
          isNull(publishableKey.revokedAt),
        ),
      )
      .returning({ id: publishableKey.id, prefix: publishableKey.prefix });
    for (const k of revoked)
      await recordKeyEvent(tx, {
        tenantId,
        keyKind: 'publishable',
        keyId: k.id,
        prefix: k.prefix,
        action: 'revoked',
        actor: 'screen',
        detail: { screenId: id, reason: 'Screen arquivada' },
      });
    return true;
  });
}
