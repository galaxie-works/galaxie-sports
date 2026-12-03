/**
 * Curadoria do Catálogo de Conquistas pela Galaxie em Ajustes (#910). Combinado com o importador do motor (#1275):
 * - A tela muda só o texto (nome e descrição em pt, es e en), ligar ou desligar (com o motivo) e o limite de um Degrau.
 *   Regra, id, Degraus, bônus, Carta, Coleção e `requires_data` são do importador (docs + migration).
 * - Só liga pela tela a Conquista desligada pela curadoria (`inactive_source = 'curation'`). A desligada pelo motor
 *   (`engine`) ou por falta de dado (`data`) mostra o motivo e só liga por migration do importador.
 * - O limite só muda enquanto nenhum Perfil tiver o Degrau (`step_grant`): baixar concederia na próxima contagem e
 *   subir não tiraria o que já saiu. Os limites ficam crescentes do Degrau 1 ao 5.
 * - Toda mudança grava `curated_at` (o importador do #1275 deixa de sobrescrever essa linha) e uma linha em `game.catalog_revision`, com o
 *   antes, o depois, quem e o porquê. A gravação confere a versão lida (`updated_at`) para não pisar em outra pessoa.
 */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import {
  gameCatalogAchievement,
  gameCatalogRevision,
  gameCatalogStep,
  gameStepGrant,
  type GameI18n,
  type GameInactiveSource,
} from './schema/game.js';

export type CatalogCurationError =
  | 'not_found'
  | 'stale'
  | 'invalid_text'
  | 'invalid_reason'
  | 'locked_source'
  | 'step_granted'
  | 'invalid_threshold'
  | 'no_change';

export class CatalogCurationFailure extends Error {
  constructor(readonly code: CatalogCurationError) {
    super(`curadoria do Catálogo: ${code}`);
  }
}

export interface CatalogCurationStep {
  step: number;
  threshold: number;
  bonusPoints: number;
  cardKey: string | null;
  /** Perfis (em todos os programas) que já têm o Degrau: com algum, o limite não muda. */
  granted: number;
  curatedAt: Date | null;
}

export interface CatalogCurationItem {
  id: string;
  sport: string | null;
  category: string;
  family: string;
  stepped: boolean;
  seasonal: boolean;
  active: boolean;
  inactiveReason: string | null;
  inactiveSource: GameInactiveSource | null;
  name: GameI18n;
  description: GameI18n;
  curatedAt: Date | null;
  /** Versão lida (para a gravação conferir). */
  updatedAt: Date;
  steps: CatalogCurationStep[];
}

export interface CatalogRevisionView {
  id: string;
  achievementId: string;
  step: number | null;
  actor: string;
  reason: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  createdAt: Date;
}

/** O Catálogo inteiro para a tela, com os Degraus e quantos Perfis já têm cada um. */
export async function listCatalogForCuration(db: Database): Promise<CatalogCurationItem[]> {
  const [achievements, steps, grants] = await Promise.all([
    db.select().from(gameCatalogAchievement).orderBy(asc(gameCatalogAchievement.id)),
    db.select().from(gameCatalogStep).orderBy(asc(gameCatalogStep.achievementId), asc(gameCatalogStep.step)),
    db
      .select({
        achievementId: gameStepGrant.achievementId,
        step: gameStepGrant.step,
        n: sql<number>`count(distinct (${gameStepGrant.tenantId}, ${gameStepGrant.profileId}))::int`,
      })
      .from(gameStepGrant)
      .groupBy(gameStepGrant.achievementId, gameStepGrant.step),
  ]);
  const granted = new Map(grants.map((g) => [`${g.achievementId}:${g.step}`, g.n]));
  const byAchievement = new Map<string, CatalogCurationStep[]>();
  for (const s of steps) {
    const list = byAchievement.get(s.achievementId) ?? [];
    list.push({
      step: s.step,
      threshold: s.threshold,
      bonusPoints: s.bonusPoints,
      cardKey: s.cardKey,
      granted: granted.get(`${s.achievementId}:${s.step}`) ?? 0,
      curatedAt: s.curatedAt,
    });
    byAchievement.set(s.achievementId, list);
  }
  return achievements.map((a) => ({
    id: a.id,
    sport: a.sport,
    category: a.category,
    family: a.family,
    stepped: a.stepped,
    seasonal: a.seasonal,
    active: a.active,
    inactiveReason: a.inactiveReason,
    inactiveSource: a.inactiveSource ?? null,
    name: a.name,
    description: a.description,
    curatedAt: a.curatedAt,
    updatedAt: a.updatedAt,
    steps: byAchievement.get(a.id) ?? [],
  }));
}

/** Histórico da curadoria, o mais novo primeiro (de uma Conquista ou de todas). */
export async function listCatalogRevisions(
  db: Database,
  options: { achievementId?: string; limit?: number } = {},
): Promise<CatalogRevisionView[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const rows = await db
    .select()
    .from(gameCatalogRevision)
    .where(options.achievementId ? eq(gameCatalogRevision.achievementId, options.achievementId) : undefined)
    .orderBy(desc(gameCatalogRevision.createdAt), desc(gameCatalogRevision.id))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    achievementId: r.achievementId,
    step: r.step,
    actor: r.actor,
    reason: r.reason,
    before: r.before,
    after: r.after,
    createdAt: r.createdAt,
  }));
}

const LANGS = ['pt', 'es', 'en'] as const;
const NAME_MAX = 60;
const DESCRIPTION_MAX = 240;

function cleanReason(reason: string): string {
  const r = reason.trim().replace(/\s+/g, ' ');
  if (r.length < 3 || r.length > 500) throw new CatalogCurationFailure('invalid_reason');
  return r;
}

/** Texto nos três idiomas: nome obrigatório em todos, descrição opcional; sem controle nem espaço sobrando. */
export function cleanCatalogText(input: { name: GameI18n; description: GameI18n }): {
  name: Required<GameI18n>;
  description: GameI18n;
} {
  const name = {} as Required<GameI18n>;
  const description: GameI18n = {};
  // controle, e também os invisíveis (largura zero e direção do texto), que esconderiam texto num nome público
  // eslint-disable-next-line no-control-regex -- barra caracteres de controle de propósito
  const bad = (v: string) => /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(v);
  for (const l of LANGS) {
    const n = String(input.name?.[l] ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!n || n.length > NAME_MAX || bad(n)) throw new CatalogCurationFailure('invalid_text');
    name[l] = n;
    const d = String(input.description?.[l] ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    if (d.length > DESCRIPTION_MAX || bad(d)) throw new CatalogCurationFailure('invalid_text');
    if (d) description[l] = d;
  }
  return { name, description };
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function lockAchievement(tx: Tx, id: string, expectedUpdatedAt: Date) {
  const [row] = await tx
    .select()
    .from(gameCatalogAchievement)
    .where(eq(gameCatalogAchievement.id, id))
    .for('no key update');
  if (!row) throw new CatalogCurationFailure('not_found');
  // a tela leu outra versão: alguém mudou no meio (o milissegundo basta; o banco guarda microssegundo)
  if (Math.abs(row.updatedAt.getTime() - expectedUpdatedAt.getTime()) >= 1)
    throw new CatalogCurationFailure('stale');
  return row;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sortKeys = (o: GameI18n) =>
  Object.fromEntries(LANGS.filter((l) => o[l] !== undefined).map((l) => [l, o[l]]));

/** Muda nome e descrição. */
export async function updateCatalogText(
  db: Database,
  input: {
    achievementId: string;
    expectedUpdatedAt: Date;
    name: GameI18n;
    description: GameI18n;
    reason: string;
    actor: string;
  },
): Promise<{ updatedAt: Date }> {
  const reason = cleanReason(input.reason);
  const text = cleanCatalogText(input);
  return db.transaction(async (tx) => {
    const row = await lockAchievement(tx, input.achievementId, input.expectedUpdatedAt);
    const before = { name: sortKeys(row.name), description: sortKeys(row.description) };
    const after = { name: sortKeys(text.name), description: sortKeys(text.description) };
    if (same(before, after)) throw new CatalogCurationFailure('no_change');
    const [updated] = await tx
      .update(gameCatalogAchievement)
      .set({ name: text.name, description: text.description, curatedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(gameCatalogAchievement.id, row.id))
      .returning({ updatedAt: gameCatalogAchievement.updatedAt });
    await tx
      .insert(gameCatalogRevision)
      .values({ achievementId: row.id, step: null, actor: input.actor, reason, before, after });
    return { updatedAt: updated!.updatedAt };
  });
}

/**
 * Liga ou desliga. Desligar grava a origem `curation` com o motivo; ligar só vale para a desligada pela curadoria
 * (a do motor ou a sem dado liga por migration do importador).
 */
export async function setCatalogActive(
  db: Database,
  input: { achievementId: string; expectedUpdatedAt: Date; active: boolean; reason: string; actor: string },
): Promise<{ updatedAt: Date }> {
  const reason = cleanReason(input.reason);
  return db.transaction(async (tx) => {
    const row = await lockAchievement(tx, input.achievementId, input.expectedUpdatedAt);
    if (row.active === input.active) throw new CatalogCurationFailure('no_change');
    if (input.active && row.inactiveSource !== 'curation') throw new CatalogCurationFailure('locked_source');
    const before = {
      active: row.active,
      inactive_reason: row.inactiveReason,
      inactive_source: row.inactiveSource ?? null,
    };
    const after = input.active
      ? { active: true, inactive_reason: null, inactive_source: null }
      : { active: false, inactive_reason: reason, inactive_source: 'curation' as const };
    const [updated] = await tx
      .update(gameCatalogAchievement)
      .set({
        active: after.active,
        inactiveReason: after.inactive_reason,
        inactiveSource: after.inactive_source,
        curatedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(gameCatalogAchievement.id, row.id))
      .returning({ updatedAt: gameCatalogAchievement.updatedAt });
    await tx
      .insert(gameCatalogRevision)
      .values({ achievementId: row.id, step: null, actor: input.actor, reason, before, after });
    return { updatedAt: updated!.updatedAt };
  });
}

/** Muda o limite de um Degrau que ninguém tem ainda, mantendo os limites crescentes. */
export async function setCatalogStepThreshold(
  db: Database,
  input: {
    achievementId: string;
    expectedUpdatedAt: Date;
    step: number;
    threshold: number;
    reason: string;
    actor: string;
  },
): Promise<{ updatedAt: Date }> {
  const reason = cleanReason(input.reason);
  if (!Number.isInteger(input.threshold) || input.threshold < 1 || input.threshold > 1_000_000)
    throw new CatalogCurationFailure('invalid_threshold');
  return db.transaction(async (tx) => {
    // a Conquista é a trava: duas pessoas mudando Degraus dela não se cruzam
    const row = await lockAchievement(tx, input.achievementId, input.expectedUpdatedAt);
    const steps = await tx
      .select()
      .from(gameCatalogStep)
      .where(eq(gameCatalogStep.achievementId, row.id))
      .orderBy(asc(gameCatalogStep.step));
    const current = steps.find((s) => s.step === input.step);
    if (!current) throw new CatalogCurationFailure('not_found');
    if (current.threshold === input.threshold) throw new CatalogCurationFailure('no_change');
    const prev = steps.filter((s) => s.step < input.step).at(-1);
    const next = steps.find((s) => s.step > input.step);
    if ((prev && input.threshold <= prev.threshold) || (next && input.threshold >= next.threshold))
      throw new CatalogCurationFailure('invalid_threshold');
    // trava em comum com o motor (#1719): ele pega a versão compartilhada antes de conceder Degrau desta Conquista,
    // então a conferência abaixo e o novo limite não se cruzam com uma concessão em andamento
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('game.achievement'), hashtext(${row.id}))`);
    const [grant] = await tx
      .select({ one: sql<number>`1` })
      .from(gameStepGrant)
      .where(and(eq(gameStepGrant.achievementId, row.id), eq(gameStepGrant.step, input.step)))
      .limit(1);
    if (grant) throw new CatalogCurationFailure('step_granted');
    await tx
      .update(gameCatalogStep)
      .set({ threshold: input.threshold, curatedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(gameCatalogStep.achievementId, row.id), eq(gameCatalogStep.step, input.step)));
    // a versão da Conquista anda junto: a tela de outra pessoa vê que mudou
    const [updated] = await tx
      .update(gameCatalogAchievement)
      .set({ updatedAt: sql`now()` })
      .where(eq(gameCatalogAchievement.id, row.id))
      .returning({ updatedAt: gameCatalogAchievement.updatedAt });
    await tx.insert(gameCatalogRevision).values({
      achievementId: row.id,
      step: input.step,
      actor: input.actor,
      reason,
      before: { threshold: current.threshold },
      after: { threshold: input.threshold },
    });
    return { updatedAt: updated!.updatedAt };
  });
}
