/**
 * Correções manuais de evento (`core.event_override`, #1372): o que o fornecedor mandar de novo não desfaz.
 *
 * Vale, por campo, a correção mais recente que nenhuma linha posterior desfez (`revokes`). O writer aplica a
 * correção por cima do estado que a observação produziu e, quando o fornecedor discorda, anota o valor dele na
 * própria correção (`provider_value`, `diverged_at`) para revisão.
 */
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { EVENT_STATUSES, event, eventOverride, eventStateLog } from '@galaxie/db/schema';
import type { EventScore, EventState, EventStatus, Transition } from '@galaxie/providers';
import { chunks, type Executor } from './sql-helpers.js';

export const OVERRIDE_FIELDS = ['status', 'score'] as const;

/** Erro de uma correção pedida pelo painel ou pela CLI, com o código para a tela traduzir. */
export class EventOverrideError extends Error {
  constructor(
    readonly code: 'not_found' | 'already_revoked' | 'invalid' | 'reason' | 'author',
    message: string,
  ) {
    super(message);
    this.name = 'EventOverrideError';
  }
}
export type OverrideField = (typeof OVERRIDE_FIELDS)[number];

export interface ActiveOverride {
  id: string;
  value: unknown;
  providerValue: unknown;
  /** Já anotada como divergente (`diverged_at`). */
  diverged: boolean;
}

/** Correções que valem, por evento e campo. */
export type EventOverrides = Map<string, Partial<Record<OverrideField, ActiveOverride>>>;

export async function loadOverrides(db: Executor, eventIds: readonly string[]): Promise<EventOverrides> {
  const out: EventOverrides = new Map();
  const undo = alias(eventOverride, 'undo');
  for (const chunk of chunks([...new Set(eventIds)], 500)) {
    if (!chunk.length) continue;
    const rows = await db
      .select({
        id: eventOverride.id,
        eventId: eventOverride.eventId,
        field: eventOverride.field,
        value: eventOverride.value,
        providerValue: eventOverride.providerValue,
        divergedAt: eventOverride.divergedAt,
      })
      .from(eventOverride)
      .where(
        and(
          inArray(eventOverride.eventId, chunk),
          isNull(eventOverride.revokes),
          notExists(
            db
              .select({ one: sql`1` })
              .from(undo)
              .where(eq(undo.revokes, eventOverride.id)),
          ),
        ),
      )
      .orderBy(eventOverride.createdAt, eventOverride.id);
    // em ordem de criação: a mais recente de cada campo fica
    for (const r of rows) {
      if (!isField(r.field)) continue;
      const current = out.get(r.eventId) ?? {};
      current[r.field] = {
        id: r.id,
        value: r.value,
        providerValue: r.providerValue,
        diverged: r.divergedAt !== null,
      };
      out.set(r.eventId, current);
    }
  }
  return out;
}

const isField = (f: string): f is OverrideField => (OVERRIDE_FIELDS as readonly string[]).includes(f);

export const isEventStatus = (v: unknown): v is EventStatus =>
  typeof v === 'string' && (EVENT_STATUSES as readonly string[]).includes(v);

export const isOverrideScore = (v: unknown): v is EventScore => {
  if (!v || typeof v !== 'object') return false;
  const { home, away } = v as Record<string, unknown>;
  const goal = (n: unknown) => n === null || (Number.isInteger(n) && (n as number) >= 0);
  return goal(home) && goal(away);
};

/** Valida o valor de uma correção nova (o banco só confere o campo). */
export function parseOverrideValue(field: OverrideField, value: unknown): EventStatus | EventScore {
  if (field === 'status') {
    if (!isEventStatus(value))
      throw new EventOverrideError('invalid', `status inválido: ${JSON.stringify(value)}`);
    return value;
  }
  if (!isOverrideScore(value))
    throw new EventOverrideError(
      'invalid',
      `placar inválido: ${JSON.stringify(value)} (esperado {home, away})`,
    );
  return { home: value.home, away: value.away };
}

export interface ForcedState {
  state: EventState;
  /** As transições que ainda valem: as que levam a outro status que não o corrigido saem. */
  transitions: Transition[];
  /** Campos em que o fornecedor discorda da correção, com o valor dele. */
  divergent: { override: ActiveOverride; providerValue: unknown }[];
  /** Correções que o fornecedor contestava e agora confirma: a anotação sai. */
  agreed: ActiveOverride[];
}

/** O estado que o fornecedor produziu com as correções por cima. */
export function forceState(
  state: EventState,
  transitions: Transition[],
  overrides: Partial<Record<OverrideField, ActiveOverride>> | undefined,
): ForcedState {
  if (!overrides) return { state, transitions, divergent: [], agreed: [] };
  let next = state;
  let kept = transitions;
  const divergent: ForcedState['divergent'] = [];
  const agreed: ActiveOverride[] = [];
  const status = overrides.status;
  if (status && isEventStatus(status.value)) {
    if (state.status !== status.value) {
      divergent.push({ override: status, providerValue: state.status });
      next = { ...next, status: status.value };
    } else if (status.diverged) agreed.push(status);
    kept = kept.filter((t) => t.to === status.value);
  }
  const score = overrides.score;
  if (score && isOverrideScore(score.value)) {
    const forced = { ...(state.score ?? {}), home: score.value.home, away: score.value.away } as EventScore;
    if (state.score?.home !== forced.home || state.score?.away !== forced.away) {
      divergent.push({
        override: score,
        providerValue: state.score ? { home: state.score.home, away: state.score.away } : null,
      });
      next = { ...next, score: forced };
    } else if (score.diverged) agreed.push(score);
  }
  return { state: next, transitions: kept, divergent, agreed };
}

/**
 * Anota na correção o valor do fornecedor que discorda dela (só quando muda, para não regravar a cada lote). A
 * comparação ignora a ordem das chaves: o jsonb volta com as chaves reordenadas.
 */
export async function recordDivergences(
  db: Executor,
  divergent: ForcedState['divergent'],
  agreed: ForcedState['agreed'] = [],
): Promise<void> {
  // o fornecedor passou a mandar o valor corrigido: a correção deixa de aparecer como contestada
  for (const override of agreed) {
    await db
      .update(eventOverride)
      .set({ providerValue: null, divergedAt: null })
      .where(eq(eventOverride.id, override.id));
    override.providerValue = null;
    override.diverged = false;
  }
  for (const { override, providerValue } of divergent) {
    if (override.diverged && isDeepStrictEqual(override.providerValue ?? null, providerValue ?? null))
      continue;
    await db
      .update(eventOverride)
      .set({ providerValue: providerValue ?? null, divergedAt: new Date() })
      .where(eq(eventOverride.id, override.id));
    override.providerValue = providerValue;
    override.diverged = true;
  }
}

export interface NewOverride {
  eventId: string;
  field: OverrideField;
  value: unknown;
  reason: string;
  createdBy: string;
}

/** Põe o valor da correção no evento já travado; a mudança de status fica no log como `correction`. */
async function applyToEvent(
  tx: Executor,
  row: typeof event.$inferSelect,
  field: OverrideField,
  value: unknown,
  overrideId: string,
  by: string,
): Promise<void> {
  if (field === 'status' && isEventStatus(value) && row.status !== value) {
    await tx.update(event).set({ status: value, updatedAt: new Date() }).where(eq(event.id, row.id));
    await tx.insert(eventStateLog).values({
      eventId: row.id,
      fromStatus: row.status,
      toStatus: value,
      reason: 'correction',
      payload: { override: overrideId, by },
    });
  }
  if (field === 'score' && isOverrideScore(value)) {
    await tx
      .update(event)
      .set({
        score: { ...(row.score ?? {}), home: value.home, away: value.away } as EventScore,
        updatedAt: new Date(),
      })
      .where(eq(event.id, row.id));
  }
}

/**
 * Grava a correção e já a aplica ao evento (sem esperar o próximo lote do fornecedor), com a transição registrada
 * como `correction`. Motivo e autor são obrigatórios.
 */
export async function createEventOverride(
  db: { transaction: <T>(fn: (tx: Executor) => Promise<T>) => Promise<T> },
  input: NewOverride,
): Promise<{ id: string }> {
  const value = parseOverrideValue(input.field, input.value);
  if (!input.reason.trim()) throw new EventOverrideError('reason', 'motivo obrigatório');
  if (!input.createdBy.trim()) throw new EventOverrideError('author', 'autor obrigatório');
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(event).where(eq(event.id, input.eventId)).for('update');
    if (!row) throw new EventOverrideError('not_found', `evento não encontrado: ${input.eventId}`);
    const [created] = await tx
      .insert(eventOverride)
      .values({
        eventId: input.eventId,
        field: input.field,
        value,
        reason: input.reason.trim(),
        createdBy: input.createdBy.trim(),
      })
      .returning({ id: eventOverride.id });
    await applyToEvent(tx, row, input.field, value, created!.id, input.createdBy.trim());
    return { id: created!.id };
  });
}

/**
 * Desfaz uma correção com uma linha nova (o histórico fica). Se havia uma correção anterior do mesmo campo, ela volta
 * a valer na hora; senão o evento guarda o valor corrigido até o próximo lote do fornecedor, que volta a valer.
 */
export async function revokeEventOverride(
  db: { transaction: <T>(fn: (tx: Executor) => Promise<T>) => Promise<T> },
  input: { overrideId: string; reason: string; createdBy: string },
): Promise<{ id: string }> {
  if (!input.reason.trim()) throw new EventOverrideError('reason', 'motivo obrigatório');
  if (!input.createdBy.trim()) throw new EventOverrideError('author', 'autor obrigatório');
  return db.transaction(async (tx) => {
    // a trava na correção serializa dois "desfazer" ao mesmo tempo (o índice único em `revokes` também barra)
    const [target] = await tx
      .select()
      .from(eventOverride)
      .where(eq(eventOverride.id, input.overrideId))
      .for('update');
    if (!target || target.revokes)
      throw new EventOverrideError('not_found', `correção não encontrada: ${input.overrideId}`);
    const [done] = await tx
      .select({ id: eventOverride.id })
      .from(eventOverride)
      .where(eq(eventOverride.revokes, target.id));
    if (done) throw new EventOverrideError('already_revoked', `correção já desfeita: ${input.overrideId}`);
    const [created] = await tx
      .insert(eventOverride)
      .values({
        eventId: target.eventId,
        field: target.field,
        revokes: target.id,
        reason: input.reason.trim(),
        createdBy: input.createdBy.trim(),
      })
      .returning({ id: eventOverride.id });
    const previous = (await loadOverrides(tx, [target.eventId])).get(target.eventId)?.[
      target.field as OverrideField
    ];
    if (previous) {
      const [row] = await tx.select().from(event).where(eq(event.id, target.eventId)).for('update');
      if (row)
        await applyToEvent(
          tx,
          row,
          target.field as OverrideField,
          previous.value,
          previous.id,
          input.createdBy.trim(),
        );
    }
    return { id: created!.id };
  });
}
