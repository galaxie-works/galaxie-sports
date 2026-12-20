import { and, desc, eq, gte } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  eventContext,
  eventContextReview,
  lockEventContext,
  publishChange,
  readEventContext as readStoredContext,
  type Database,
  type EventContextRow,
} from '@galaxie/db';
import { UTC_BUDGET_DAY, budgetDayOf, type BudgetDay } from '@galaxie/runtime-config';
import { AGENT_LOCALES, joinSentences, surfaceFit, type Surface } from '../guardrails/index.js';
import type { BudgetNeed, LlmUsage } from '../llm/types.js';
import { confidenceOf, type LocaleText } from './writer.js';

/**
 * Persistência em `enrich.event_context` (histórico: uma linha por evento × locale × tipo ×
 * geração) e aviso no change feed (`event.context_published`) para purge de cache e webhooks.
 */

export type ContextKind = 'scenario' | 'recap';

/** Tópico do change feed / webhook (docs/05 §8). */
export const CONTEXT_PUBLISHED_TOPIC = 'event.context_published';

export interface ContextSource {
  /** core (dados do provedor normalizados), rules (regulamento), knowledge (base semântica), llm (citação). */
  kind: 'core' | 'rules' | 'knowledge' | 'llm';
  ref: string;
  url?: string;
}

export interface ContextRunInfo {
  id: string;
  llmCalls: number;
  usage: LlmUsage;
  model: string | null;
  errors: string[];
}

/** Conteúdo JSON de cada linha (o texto + rastreabilidade da geração). */
export interface StoredContextContent {
  text: string;
  sentences: string[];
  origin: LocaleText['origin'];
  attempts: number;
  /** Tentativas reprovadas: tipo e valor das violações (auditoria e métricas). */
  rejected: { attempt: number; violations: { kind: string; value: string }[] }[];
  fallbackReason?: string;
  /** `fallbackReason: 'budget'`: o que a chamada recusada pedia (unidade e estimativa). */
  budgetRefusal?: BudgetNeed;
  /** Violações do próprio texto determinístico (deveria ser vazio; senão é bug do template). */
  fallbackViolations?: { kind: string; value: string }[];
  factsHash: string;
  generatedAt: string;
  fits: Record<Surface, boolean>;
  run: ContextRunInfo;
  /** Dados estruturados do tipo (stakes do cenário, placar do resumo). */
  data: Record<string, unknown>;
}

export const FALLBACK_MODEL: Record<ContextKind, string> = {
  scenario: 'template:scenario-rules-labels@v1',
  recap: 'template:recap-timeline@v1',
};

/** Hash estável (chaves ordenadas) dos fatos + versão do prompt: decide se precisa regenerar. */
export function factsHash(facts: unknown, version: string): string {
  const stable = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => [k, stable(x)]),
      );
    return v;
  };
  return createHash('sha256')
    .update(`${version}\n${JSON.stringify(stable(facts))}`)
    .digest('hex')
    .slice(0, 32);
}

const LOCALE_KEYS: ReadonlySet<string> = new Set(AGENT_LOCALES);
/** Locales de antes do inglês: hash das gerações gravadas até o PR #864 (um hash para os 8 juntos). */
const LEGACY_LOCALES: readonly string[] = AGENT_LOCALES.filter((l) => l !== 'en');

/**
 * Os fatos só com os locales pedidos: todo objeto cujas chaves são todas locales (`{ "pt-BR": …, "es-AR": … }`)
 * fica só com esses. O resto (placar, stakes, tabela) não muda.
 */
export function factsForLocales(facts: unknown, keep: readonly string[]): unknown {
  if (Array.isArray(facts)) return facts.map((v) => factsForLocales(v, keep));
  if (facts && typeof facts === 'object') {
    const entries = Object.entries(facts as Record<string, unknown>);
    const byLocale = entries.length > 0 && entries.every(([k]) => LOCALE_KEYS.has(k));
    return Object.fromEntries(
      entries
        .filter(([k]) => !byLocale || keep.includes(k))
        .map(([k, v]) => [k, byLocale ? v : factsForLocales(v, keep)]),
    );
  }
  return facts;
}

/**
 * Hash dos fatos por locale: o que muda só em um idioma (um rótulo, ou um locale novo como o `en`) não
 * regera os outros. `isFresh` também aceita o hash único dos 8 mercados gravado antes do hash por locale,
 * para que a chegada do inglês gere só o inglês.
 */
export function localeFactsHashes(facts: unknown, version: string) {
  const cache = new Map<string, string>();
  let legacy: string | undefined;
  const hashOf = (locale: string): string => {
    let h = cache.get(locale);
    if (!h) cache.set(locale, (h = factsHash(factsForLocales(facts, [locale]), version)));
    return h;
  };
  const isFresh = (locale: string, previous: string | undefined): boolean => {
    if (!previous) return false;
    if (previous === hashOf(locale)) return true;
    if (!LEGACY_LOCALES.includes(locale)) return false;
    legacy ??= factsHash(factsForLocales(facts, LEGACY_LOCALES), version);
    return previous === legacy;
  };
  return { hashOf, isFresh };
}

export function newRunInfo(partial: Omit<ContextRunInfo, 'id'>): ContextRunInfo {
  return { id: randomUUID(), ...partial };
}

export interface SaveContextInput {
  eventId: string;
  kind: ContextKind;
  texts: readonly LocaleText[];
  /** Hash dos fatos: um só, ou um por locale (`localeFactsHashes().hashOf`). */
  factsHash: string | ((locale: string) => string);
  sources: readonly ContextSource[];
  run: ContextRunInfo;
  data: Record<string, unknown>;
  /** Tags extras de cache para o purge. */
  tags?: readonly string[];
  /** O que a chamada recusada pelo orçamento pedia (vai nas linhas `fallbackReason: 'budget'`). */
  budgetRefusal?: BudgetNeed;
}

/** Grava as linhas (uma por locale) e publica `event.context_published`. Retorna o id do change feed. */
export async function saveEventContexts(db: Database, input: SaveContextInput): Promise<number> {
  const rowsAt = (generatedAt: Date) =>
    input.texts.map((t) => {
      const content: StoredContextContent = {
        text: t.text,
        sentences: t.sentences,
        origin: t.origin,
        attempts: t.attempts,
        rejected: t.rejected.map((r) => ({
          attempt: r.attempt,
          violations: r.violations.map((v) => ({ kind: v.kind, value: v.value })),
        })),
        factsHash: typeof input.factsHash === 'string' ? input.factsHash : input.factsHash(t.locale),
        generatedAt: generatedAt.toISOString(),
        fits: surfaceFit(t.text),
        run: input.run,
        data: input.data,
      };
      if (t.fallbackReason) content.fallbackReason = t.fallbackReason;
      if (t.fallbackReason === 'budget' && input.budgetRefusal) content.budgetRefusal = input.budgetRefusal;
      if (t.fallbackViolations?.length)
        content.fallbackViolations = t.fallbackViolations.map((v) => ({ kind: v.kind, value: v.value }));
      return {
        eventId: input.eventId,
        locale: t.locale,
        kind: input.kind,
        content,
        sources: input.sources,
        model: t.origin === 'llm' ? (input.run.model ?? 'llm') : FALLBACK_MODEL[input.kind],
        confidence: confidenceOf(t).toFixed(2),
        reviewStatus: 'auto',
        createdAt: generatedAt,
      };
    });
  // Mesma transação e mesma entidade do trigger de captura (ops.capture_context_published): o
  // ops.publish_change funde as duas publicações numa única linha do change feed, unindo as tags.
  // o texto do LLM reprovado nas tentativas vai para a revisão humana (#2062); o determinístico segue no ar
  const reviews = input.texts
    .filter((t) => t.fallbackReason === 'rejected')
    .map((t) => {
      const tried = t.rejected.filter((r) => r.sentences?.length);
      const last = tried.at(-1);
      if (!last) return null;
      const text = joinSentences(last.sentences!);
      return {
        eventId: input.eventId,
        locale: t.locale,
        kind: input.kind,
        sentences: last.sentences!,
        attempts: tried.map((r) => ({
          attempt: r.attempt,
          sentences: r.sentences!,
          violations: r.violations.map((v) => ({ kind: v.kind, value: v.value })),
          // a aprovação no painel publica este texto, já com a medida por superfície (#2641)
          ...(r === last ? { text, fits: surfaceFit(text) } : {}),
        })),
        model: input.run.model,
        factsHash: typeof input.factsHash === 'string' ? input.factsHash : input.factsHash(t.locale),
      };
    })
    .filter((r) => r !== null);
  return db.transaction(async (tx) => {
    // a aprovação no painel usa a mesma trava (#2641): a hora da versão sai depois dela
    await lockEventContext(tx, input.eventId);
    const rows = rowsAt(new Date());
    if (rows.length) await tx.insert(eventContext).values(rows);
    if (reviews.length)
      await tx
        .insert(eventContextReview)
        .values(reviews)
        // uma pendência aberta por evento, locale e tipo: a reprovação mais nova troca o rascunho
        .onConflictDoUpdate({
          target: [eventContextReview.eventId, eventContextReview.locale, eventContextReview.kind],
          targetWhere: sql`${eventContextReview.status} = 'pending_review'`,
          set: {
            sentences: sql`excluded.sentences`,
            attempts: sql`excluded.attempts`,
            model: sql`excluded.model`,
            factsHash: sql`excluded.facts_hash`,
            updatedAt: sql`now()`,
          },
        });
    return publishChange(tx, {
      topic: CONTEXT_PUBLISHED_TOPIC,
      entityType: 'event_context',
      entityId: input.eventId,
      payload: {
        kind: input.kind,
        locales: input.texts.map((t) => t.locale),
        origins: Object.fromEntries(input.texts.map((t) => [t.locale, t.origin])),
        tags: [`event_context:${input.eventId}`, ...(input.tags ?? [])],
      },
    });
  });
}

export type StoredContextRow = EventContextRow<StoredContextContent> & { sources: ContextSource[] };

/**
 * Versão mais recente por (tipo, locale) do evento — ignora linhas `rejected` pela revisão editorial.
 * A leitura mora em `@galaxie/db` (`readEventContext`), compartilhada com a rota
 * `GET /v1/events/{id}/context` da API; aqui o conteúdo vem tipado como os agentes o gravam.
 */
export async function readEventContext(
  db: Database,
  eventId: string,
  options: { kinds?: readonly ContextKind[]; locales?: readonly string[] } = {},
): Promise<StoredContextRow[]> {
  return readStoredContext<StoredContextContent>(db, eventId, options);
}

/**
 * O texto determinístico saiu porque o LLM falhou (erro de API, orçamento, timeout), não porque
 * reprovou nos guardrails: vale tentar de novo na próxima rodada, mesmo com os fatos iguais. Vale o
 * motivo gravado no próprio locale; os erros da execução inteira só decidem nas linhas antigas, sem ele
 * (um locale reprovado numa execução com erro em outra tentativa não é regerado a cada rodada).
 */
export function fellBackOnLlmError(content: StoredContextContent): boolean {
  if (content.origin !== 'fallback') return false;
  if (content.fallbackReason) return content.fallbackReason === 'llm_error';
  return content.run.llmCalls > 0 && content.run.errors.length > 0;
}

/**
 * Espera entre as tentativas de um locale que caiu no determinístico por erro do LLM (#2067): 15 min depois da 1ª,
 * 30 min depois da 2ª, e no máximo 3 tentativas com os mesmos fatos em 24 h. Fatos novos começam a conta de novo.
 */
export const LLM_ERROR_RETRY = { firstWaitMs: 15 * 60_000, maxPerDay: 3, windowMs: 24 * 3_600_000 } as const;

/**
 * Hora de tentar o LLM de novo? `failures`: os horários das gerações que caíram por erro do LLM com os mesmos fatos,
 * nas últimas 24 h.
 */
export function llmErrorRetryDue(failures: readonly Date[], now: Date): boolean {
  if (failures.length >= LLM_ERROR_RETRY.maxPerDay) return false;
  const last = Math.max(...failures.map((d) => d.getTime()));
  if (!Number.isFinite(last)) return true;
  return now.getTime() - last >= LLM_ERROR_RETRY.firstWaitMs * 2 ** (failures.length - 1);
}

/** Horários das gerações por erro do LLM do evento nas últimas 24 h, por locale e hash dos fatos. */
async function llmErrorFailures(
  db: Database,
  eventId: string,
  kind: ContextKind,
  now: Date,
): Promise<Map<string, Date[]>> {
  const rows = await db
    .select({ locale: eventContext.locale, content: eventContext.content, createdAt: eventContext.createdAt })
    .from(eventContext)
    .where(
      and(
        eq(eventContext.eventId, eventId),
        eq(eventContext.kind, kind),
        gte(eventContext.createdAt, new Date(now.getTime() - LLM_ERROR_RETRY.windowMs)),
      ),
    )
    .orderBy(desc(eventContext.createdAt));
  const out = new Map<string, Date[]>();
  for (const r of rows) {
    const content = r.content as StoredContextContent;
    if (!fellBackOnLlmError(content)) continue;
    const key = `${r.locale}|${content.factsHash}`;
    out.set(key, [...(out.get(key) ?? []), r.createdAt]);
  }
  return out;
}

/** Quando o determinístico por orçamento volta a tentar o LLM: o dia de orçamento de agora e a virada. */
export interface BudgetRetry {
  now: Date;
  /**
   * Relógio de parede, o mesmo do `created_at` das gerações, para a espera depois de erro do LLM (#2067). Padrão: a
   * hora de agora (o `now` da rodada pode ser simulado nos testes e no --plan).
   */
  wall?: Date;
  budgetDay?: BudgetDay;
  /**
   * A faixa (e os outros tetos) tem saldo agora para a chamada recusada? Com saldo (o operador subiu o
   * teto ou a faixa, ou sobrou da faixa), tenta de novo no mesmo dia; sem saldo, a linha fica.
   */
  hasRoom?: (need: BudgetNeed | undefined) => Promise<boolean>;
}

/**
 * O texto determinístico saiu porque o orçamento recusou, e o dia de orçamento em que foi gravado já
 * virou: vale tentar o LLM de novo. No mesmo dia, a linha fica (não regrava nem republica a cada rodada).
 */
export function budgetFallbackExpired(content: StoredContextContent, retry: BudgetRetry): boolean {
  if (content.origin !== 'fallback' || content.fallbackReason !== 'budget') return false;
  const day = retry.budgetDay ?? UTC_BUDGET_DAY;
  return budgetDayOf(new Date(content.generatedAt), day) !== budgetDayOf(retry.now, day);
}

/**
 * Hash dos fatos da geração mais recente por locale (para não regenerar o que não mudou). Fica de
 * fora o locale cujo texto caiu no determinístico por falha do LLM, para ser regerado, e o que caiu
 * por orçamento num dia de orçamento que já virou.
 */
export async function latestFactsHashes(
  db: Database,
  eventId: string,
  kind: ContextKind,
  retry: BudgetRetry = { now: new Date() },
): Promise<Map<string, string>> {
  const rows = await readEventContext(db, eventId, { kinds: [kind] });
  // a consulta ao saldo é uma só por evento (todas as linhas `budget` vêm da mesma recusa)
  let room: Promise<boolean> | undefined;
  let failures: Promise<Map<string, Date[]>> | undefined;
  const out = new Map<string, string>();
  for (const r of rows) {
    if (fellBackOnLlmError(r.content)) {
      // erro do LLM: tenta de novo com espera e teto por dia (#2067); fora disso, a linha fica como está
      // relógio de parede, o mesmo do `created_at` das gerações (o `now` da rodada pode ser simulado)
      const wall = retry.wall ?? new Date();
      failures ??= llmErrorFailures(db, eventId, kind, wall);
      const tried = (await failures).get(`${r.locale}|${r.content.factsHash}`) ?? [r.createdAt];
      if (llmErrorRetryDue(tried, wall)) continue;
      out.set(r.locale, r.content.factsHash);
      continue;
    }
    if (budgetFallbackExpired(r.content, retry)) continue;
    if (r.content.origin === 'fallback' && r.content.fallbackReason === 'budget' && retry.hasRoom) {
      room ??= retry.hasRoom(r.content.budgetRefusal);
      if (await room) continue;
    }
    out.set(r.locale, r.content.factsHash);
  }
  return out;
}

/**
 * Tira da gravação o determinístico por orçamento de um locale que já tem texto do LLM com os mesmos
 * fatos: a recusa nunca troca um texto bom pelo modelo (acontece com `--forcar` ou locale faltando).
 */
export function withoutBudgetDowngrade<T extends Pick<LocaleText, 'locale' | 'origin' | 'fallbackReason'>>(
  texts: readonly T[],
  previous: ReadonlyMap<string, Pick<StoredContextContent, 'origin' | 'factsHash'>>,
  /** Hash único, ou se o hash gravado ainda vale para o locale (`localeFactsHashes().isFresh`). */
  factsHash: string | ((locale: string, previous: string) => boolean),
): T[] {
  const same = (locale: string, prev: string) =>
    typeof factsHash === 'string' ? prev === factsHash : factsHash(locale, prev);
  return texts.filter((t) => {
    if (t.origin !== 'fallback' || t.fallbackReason !== 'budget') return true;
    const prev = previous.get(t.locale);
    return !(prev && prev.origin === 'llm' && same(t.locale, prev.factsHash));
  });
}

/** Conteúdo mais recente por locale (origem e hash), para `withoutBudgetDowngrade`. */
export async function latestContents(
  db: Database,
  eventId: string,
  kind: ContextKind,
): Promise<Map<string, StoredContextContent>> {
  const rows = await readEventContext(db, eventId, { kinds: [kind] });
  return new Map(rows.map((r) => [r.locale, r.content]));
}
