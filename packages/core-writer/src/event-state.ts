/**
 * Persistência da máquina de estados do evento (docs/04 §3.1): carrega o estado atual de
 * `core.event`, aplica a lógica pura de `@galaxie/providers` e grava o novo estado e as transições
 * em `core.event_state_log`.
 */
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { EVENT_STATUSES as DB_EVENT_STATUSES, event, eventStateLog, type Database } from '@galaxie/db';
import {
  applyObservation,
  sameState,
  STARTING_WINDOW_MS,
  tick,
  type EventState,
  type EventStatus,
  type FailureReason,
  type MachineOptions,
  type StatusSource,
  type Transition,
} from '@galaxie/providers';
import { chunks, resolveIds, type Executor, type ProviderScope } from './sql-helpers.js';
import { forceState, loadOverrides } from './event-overrides.js';

// O enum do banco e o da lógica pura precisam ser idênticos.
type DbStatus = (typeof DB_EVENT_STATUSES)[number];
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const STATUS_ENUMS_MATCH: Same<DbStatus, EventStatus> = true;

export type EventRow = typeof event.$inferSelect;

export function stateFromRow(row: EventRow): EventState {
  return {
    status: row.status,
    statusDetail: row.statusDetail,
    statusSource: (row.statusSource === 'temporal' ? 'temporal' : 'provider') as StatusSource,
    clock: row.clock ?? null,
    score: row.score ?? null,
    startsAt: row.startsAt,
    endsAtExpected: row.endsAtExpected,
    lastValidAt: row.lastValidAt,
    isStale: row.isStale,
  };
}

/** Campos de `core.event` que vêm do estado. */
export function stateColumns(s: EventState) {
  return {
    status: s.status,
    statusDetail: s.statusDetail,
    statusSource: s.statusSource,
    clock: s.clock,
    score: s.score,
    startsAt: s.startsAt,
    endsAtExpected: s.endsAtExpected,
    lastValidAt: s.lastValidAt,
    isStale: s.isStale,
  };
}

export function logRows(eventId: string, transitions: Transition[], provider: string | null) {
  return transitions.map((t) => ({
    eventId,
    fromStatus: t.from,
    toStatus: t.to,
    reason: t.reason,
    payload: { provider, statusDetail: t.statusDetail },
    occurredAt: t.at,
  }));
}

export async function insertLogs(db: Executor, rows: (typeof eventStateLog.$inferInsert)[]): Promise<void> {
  for (const chunk of chunks(rows, 1000)) if (chunk.length) await db.insert(eventStateLog).values(chunk);
}

async function updateStates(
  db: Executor,
  changes: { id: string; prev: EventState; state: EventState; transitions: Transition[] }[],
  provider: string | null,
): Promise<{ written: number; transitions: number }> {
  // correção manual (#1372): o relógio e a falha da fonte também não passam por cima dela
  const overrides = await loadOverrides(
    db,
    changes.map((c) => c.id),
  );
  const forced = changes.map((c) => {
    const f = forceState(c.state, c.transitions, overrides.get(c.id));
    return { id: c.id, state: f.state, transitions: f.transitions, same: sameState(c.prev, f.state) };
  });
  // a correção desfez a mudança: não regrava a linha (nem dispara o change feed) a cada volta do relógio
  for (const c of forced.filter((f) => !f.same))
    await db
      .update(event)
      .set({ ...stateColumns(c.state), updatedAt: new Date() })
      .where(eq(event.id, c.id));
  await insertLogs(
    db,
    forced.flatMap((c) => logRows(c.id, c.transitions, provider)),
  );
  const written = forced.filter((f) => !f.same);
  return { written: written.length, transitions: forced.reduce((n, c) => n + c.transitions.length, 0) };
}

export interface FailureInput extends ProviderScope {
  /** IDs do provedor dos eventos que a consulta deveria ter trazido. */
  providerEventIds: string[];
  at: Date;
  reason: FailureReason;
}

/**
 * A fonte falhou (4xx/5xx), veio vazia ou não trouxe os eventos pedidos: mantém o último estado
 * válido, marca `is_stale` e deixa o relógio avançar. Devolve quantos eventos mudaram.
 */
export async function applyProviderFailure(
  db: Pick<Database, 'transaction'>,
  input: FailureInput,
  options: MachineOptions = {},
): Promise<{ changed: number; transitions: number }> {
  return db.transaction(async (tx) => {
    const ids = [...(await resolveIds(tx, input, 'event', input.providerEventIds)).values()];
    if (!ids.length) return { changed: 0, transitions: 0 };
    const rows = await tx.select().from(event).where(inArray(event.id, ids)).for('update');
    const changes = [];
    for (const row of rows) {
      const step = applyObservation(
        stateFromRow(row),
        { kind: 'failure', observedAt: input.at, reason: input.reason },
        options,
      );
      if (step.changed)
        changes.push({
          id: row.id,
          prev: stateFromRow(row),
          state: step.state,
          transitions: step.transitions,
        });
    }
    const r = await updateStates(tx, changes, null);
    return { changed: r.written, transitions: r.transitions };
  });
}

const CLOCK_STATUSES: EventStatus[] = ['scheduled', 'starting', 'live', 'break'];
/** Candidatos do relógio por página (e por transação), padrão da opção `pageSize`. */
export const CLOCK_PAGE = 500;

/**
 * Relógio dos eventos (regras 2 e 3 de docs/04 §3.1): `scheduled → starting` em T-10, e — sem dado
 * fresco da fonte — `starting → live` no apito e `live → finished` em `ends_at_expected`.
 * Roda periodicamente (ex.: a cada minuto) e é idempotente para o mesmo `now`.
 *
 * Os candidatos saem em páginas por `(starts_at, id)`, do mais antigo ao horizonte: com `order by` e `limit` o
 * Postgres lê pelo índice parcial dos jogos abertos (`event_open_starts_idx`, migration 0190), que só tem alguns
 * milhares de linhas. Sem isso ele não sabe que quase todos os `scheduled` estão no futuro (a estatística de
 * `starts_at` é da tabela inteira, de jogos encerrados) e lia os 48 mil `scheduled` pelo índice de status para
 * descartar quase todos no filtro, a cada minuto.
 */
/**
 * Há evento que o relógio pode mover agora? Uma consulta por índice, feita no processo do scheduler antes de subir o
 * job `events-clock` (idleCheck, #2039): sem candidato, nenhum processo Node sobe naquele minuto.
 */
export async function hasEventClockWork(db: Database, now: Date = new Date()): Promise<boolean> {
  const horizon = new Date(now.getTime() + STARTING_WINDOW_MS);
  const [row] = await db
    .select({ id: event.id })
    .from(event)
    .where(and(inArray(event.status, CLOCK_STATUSES), lte(event.startsAt, horizon)))
    .limit(1);
  return Boolean(row);
}

export async function advanceEventClock(
  db: Database,
  now: Date,
  options: MachineOptions & { sport?: string; pageSize?: number } = {},
): Promise<{ examined: number; changed: number; transitions: number }> {
  const horizon = new Date(now.getTime() + STARTING_WINDOW_MS);
  const pageSize = options.pageSize ?? CLOCK_PAGE;
  let examined = 0;
  let changed = 0;
  let transitions = 0;
  // fim da página anterior; `starts_at` em texto para a comparação não perder os microssegundos do Postgres
  let after: { at: string; id: string } | null = null;
  for (;;) {
    const conditions = [inArray(event.status, CLOCK_STATUSES), lte(event.startsAt, horizon)];
    if (options.sport) conditions.push(eq(event.sport, options.sport));
    if (after)
      conditions.push(sql`(${event.startsAt}, ${event.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`);
    const page: { id: string; at: string }[] = await db
      .select({ id: event.id, at: sql<string>`${event.startsAt}::text` })
      .from(event)
      .where(and(...conditions))
      .orderBy(asc(event.startsAt), asc(event.id))
      .limit(pageSize);
    if (!page.length) break;
    examined += page.length;
    await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(event)
        .where(
          and(
            inArray(
              event.id,
              page.map((c) => c.id),
            ),
            inArray(event.status, CLOCK_STATUSES),
          ),
        )
        .for('update');
      const changes = [];
      for (const row of rows) {
        const step = tick(stateFromRow(row), now, options);
        if (step.changed)
          changes.push({
            id: row.id,
            prev: stateFromRow(row),
            state: step.state,
            transitions: step.transitions,
          });
      }
      const r = await updateStates(tx, changes, null);
      changed += r.written;
      transitions += r.transitions;
    });
    if (page.length < pageSize) break;
    after = page[page.length - 1]!;
  }
  return { examined, changed, transitions };
}

/** Conta transições por motivo (relatórios e testes). */
export async function transitionsByReason(db: Executor): Promise<Record<string, number>> {
  const rows = await db
    .select({ reason: eventStateLog.reason, n: sql<number>`count(*)::int` })
    .from(eventStateLog)
    .groupBy(eventStateLog.reason);
  return Object.fromEntries(rows.map((r) => [r.reason, r.n]));
}
