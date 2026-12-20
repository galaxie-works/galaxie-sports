import { AGENT_EVENT_CONCURRENCY, forEachLimit } from '../concurrency.js';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { competition, event, type Database } from '@galaxie/db';
import { effectiveTiers, tierCondition } from '../common/tiers.js';
import { AGENT_LOCALES, type AgentLocale } from '../guardrails/index.js';
import type { BudgetDay } from '@galaxie/runtime-config';
import { LLM_PRIORITIES, PRIORITY_RANK, type AiPriority, type PriorityResolver } from '../llm/priority.js';
import type { LlmClient } from '../llm/types.js';
import { loadEventCore, type EventCore } from './event-core.js';
import {
  buildScenarioFacts,
  SCENARIO_PROMPT_VERSION,
  scenarioFactSheet,
  scenarioFallback,
  scenarioStakes,
  scenarioSystemPrompt,
  scenarioUserPrompt,
} from './scenario.js';
import { loadLastFinalBetween } from './history.js';
import { computeEventStakes } from './stakes.js';
import {
  localeFactsHashes,
  latestContents,
  latestFactsHashes,
  newRunInfo,
  saveEventContexts,
  withoutBudgetDowngrade,
  type ContextSource,
} from './store.js';
import { writeLocalizedTexts, type LocaleText } from './writer.js';

/**
 * Execução do Agente Cenário: escolhe os eventos (próximas horas, tier da competição), calcula
 * stakes, redige (LLM + validador + fallback) e grava em enrich.event_context (kind = scenario).
 */

export interface AgentRunItem {
  eventId: string;
  label: string;
  startsAt: string;
  action: 'generated' | 'planned' | 'skipped' | 'error';
  reason?: string;
  /** Códigos de stakes (cenário) ou placar (resumo). */
  summary?: string;
  origins?: { llm: number; fallback: number };
  llmCalls?: number;
  /** Prioridade do evento (#357): P0 e P1 usam o LLM; o resto sai com o texto determinístico. */
  priority?: AiPriority;
  /** O orçamento recusou a chamada (faixa esgotada): o texto gravado é o determinístico. */
  budgetSkipped?: boolean;
}

export interface AgentRunReport {
  agent: 'scenario' | 'recap';
  items: AgentRunItem[];
  generated: number;
  llmCalls: number;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  /** Eventos que ficaram com o texto determinístico porque o orçamento recusou (status `budget_skipped`). */
  budgetSkipped: number;
  /**
   * Eventos da fila descartados antes de montar os fatos: o insumo é o mesmo da última montagem (Resumo,
   * recap/input-stamp.ts). Não entram em `items`.
   */
  unchanged?: number;
}

export interface ScenarioRunOptions {
  /** Eventos ao mesmo tempo (padrão `AGENT_EVENT_CONCURRENCY`, #2080). */
  concurrency?: number;
  /** Relógio de parede para a espera depois de erro do LLM (testes; padrão: agora, #2067). */
  wallClock?: () => Date;
  now?: Date;
  /** Um evento específico (ignora janela e tier). */
  eventId?: string;
  /** Janela à frente, em horas (padrão 72). */
  horizonHours?: number;
  /** Tier máximo da competição (padrão 2: tiers 1 e 2). */
  maxTier?: number;
  /** Tiers do módulo `ai-content` do painel (MODULES_FOOTBALL); a opção `maxTier` da CLI vale por cima. */
  tiers?: readonly number[];
  locales?: readonly AgentLocale[];
  /** Regenera mesmo se os fatos não mudaram. */
  force?: boolean;
  /** Só mostra o que seria feito (sem LLM e sem gravar). */
  plan?: boolean;
  /** null = sem LLM (texto determinístico). */
  llm: LlmClient | null;
  rulesDir?: string;
  limit?: number;
  /**
   * Prioridade por competição (#357): a fila sai em P0 → P1 → resto (e por horário dentro de cada uma),
   * e só P0 e P1 chamam o LLM. Ausente: todos contam como P1 (ordem por horário, LLM para todos).
   */
  priorityOf?: PriorityResolver;
  /** Virada do dia de orçamento: o determinístico por orçamento só volta a tentar o LLM depois dela. */
  budgetDay?: BudgetDay;
}

export function emptyReport(agent: AgentRunReport['agent']): AgentRunReport {
  return {
    agent,
    items: [],
    generated: 0,
    llmCalls: 0,
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    budgetSkipped: 0,
  };
}

/** Candidato da fila: o evento, o horário e a competição (para a prioridade). */
export interface QueueCandidate {
  id: string;
  startsAt: Date;
  sport: string | null;
  slug: string | null;
}

/**
 * Fila por prioridade (P0 → P1 → resto) e, dentro dela, pela ordem do horário que veio do banco; corta
 * no `limit` depois de ordenar (o P0 nunca fica de fora por causa do horário de um jogo do resto).
 */
export function byPriority(
  rows: readonly QueueCandidate[],
  priorityOf: PriorityResolver | undefined,
  limit: number,
): { id: string; priority: AiPriority }[] {
  return rows
    .map((r, i) => ({
      id: r.id,
      i,
      priority: priorityOf ? priorityOf(r.slug ? { sport: r.sport, slug: r.slug } : null) : ('p1' as const),
    }))
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.i - b.i)
    .slice(0, limit)
    .map(({ id, priority }) => ({ id, priority }));
}

/** O evento usa o LLM? Só P0 e P1 (#357); o resto, o texto determinístico. */
export const usesLlm = (priority: AiPriority) => LLM_PRIORITIES.includes(priority);

/** Soma o que saiu da redação ao item e ao relatório (gerado, chamadas, uso, recusa do orçamento). */
export function countWritten(
  report: AgentRunReport,
  item: AgentRunItem,
  written: {
    llmCalls: number;
    usage: { inputTokens: number; outputTokens: number; costUsd?: number };
    budgetSkipped: boolean;
    texts: readonly LocaleText[];
  },
): void {
  item.action = 'generated';
  item.origins = countOrigins(written.texts);
  item.llmCalls = written.llmCalls;
  if (written.budgetSkipped) {
    item.budgetSkipped = true;
    item.reason = 'orçamento de IA recusou: texto determinístico';
    report.budgetSkipped++;
  }
  report.generated++;
  report.llmCalls += written.llmCalls;
  report.usage.inputTokens += written.usage.inputTokens;
  report.usage.outputTokens += written.usage.outputTokens;
  report.usage.costUsd += written.usage.costUsd ?? 0;
}

export function eventMatchLabel(core: EventCore): string {
  return `${core.home.name} x ${core.away.name}`;
}

export function countOrigins(texts: readonly LocaleText[]) {
  return {
    llm: texts.filter((t) => t.origin === 'llm').length,
    fallback: texts.filter((t) => t.origin === 'fallback').length,
  };
}

/**
 * Eventos de futebol agendados na janela, das competições até o tier informado, por prioridade (P0 → P1
 * → resto) e horário.
 */
export async function scenarioCandidates(
  db: Database,
  opts: {
    now: Date;
    horizonHours: number;
    tiers: readonly number[];
    limit: number;
    priorityOf?: PriorityResolver;
  },
): Promise<{ id: string; priority: AiPriority }[]> {
  const until = new Date(opts.now.getTime() + opts.horizonHours * 3_600_000);
  const rows = await db
    .select({ id: event.id, startsAt: event.startsAt, sport: competition.sport, slug: competition.slug })
    .from(event)
    .innerJoin(competition, eq(competition.id, event.competitionId))
    .where(
      and(
        eq(event.sport, 'football'),
        inArray(event.status, ['scheduled', 'starting']),
        gte(event.startsAt, opts.now),
        lte(event.startsAt, until),
        tierCondition(opts.tiers),
      ),
    )
    .orderBy(asc(event.startsAt), asc(event.id));
  return byPriority(rows, opts.priorityOf, opts.limit);
}

export async function runScenarioAgent(db: Database, opts: ScenarioRunOptions): Promise<AgentRunReport> {
  const now = opts.now ?? new Date();
  const locales = opts.locales ?? AGENT_LOCALES;
  const report = emptyReport('scenario');
  const queue = opts.eventId
    ? [{ id: opts.eventId, priority: undefined }]
    : await scenarioCandidates(db, {
        now,
        horizonHours: opts.horizonHours ?? 72,
        tiers: effectiveTiers(opts),
        limit: opts.limit ?? 200,
        ...(opts.priorityOf ? { priorityOf: opts.priorityOf } : {}),
      });

  // eventos em paralelo, com limite (#2080); a checagem de orçamento continua por chamada, dentro de cada um
  await forEachLimit<{ id: string; priority: AiPriority | undefined }>(
    queue,
    opts.concurrency ?? AGENT_EVENT_CONCURRENCY,
    async ({ id, priority: queued }) => {
      const core = await loadEventCore(db, id);
      if (!core) {
        report.items.push({
          eventId: id,
          label: '?',
          startsAt: '',
          action: 'skipped',
          reason: 'evento não encontrado',
        });
        return;
      }
      const item: AgentRunItem = {
        eventId: id,
        label: eventMatchLabel(core),
        startsAt: core.startsAt.toISOString(),
        action: 'skipped',
      };
      report.items.push(item);
      const competitionRef = core.competition ? { sport: 'football', slug: core.competition.slug } : null;
      const priority = queued ?? (opts.priorityOf ? opts.priorityOf(competitionRef) : ('p1' as const));
      item.priority = priority;
      try {
        if (core.status === 'finished' || core.status === 'cancelled') {
          item.reason = `evento ${core.status}`;
          return;
        }
        const stakes = await computeEventStakes(db, core, {
          titles: true,
          ...(opts.rulesDir ? { rulesDir: opts.rulesDir } : {}),
        });
        if (!stakes.stakes.length) {
          item.reason = stakes.reason ?? 'nenhum stake calculado';
          return;
        }
        // o texto conta só os salientes (até 3 por time); o resumo do item mostra todos
        const chosen = scenarioStakes(stakes);
        item.summary = stakes.stakes
          .map((s) => `${s.team}:${s.code}${chosen.includes(s) ? '' : ' (não saliente)'}`)
          .join(', ');
        const lastFinal = stakes.knockout?.decidesTitle ? await loadLastFinalBetween(db, core) : null;
        const facts = buildScenarioFacts(core, stakes, locales, { lastFinal });
        const hashes = localeFactsHashes(facts, SCENARIO_PROMPT_VERSION);
        // só os locales cujos fatos mudaram (ou que faltam, como o `en` na chegada do inglês)
        let pending: readonly AgentLocale[] = locales;
        if (!opts.force) {
          const llm = usesLlm(priority) ? opts.llm : null;
          const previous = await latestFactsHashes(db, id, 'scenario', {
            now,
            ...(opts.budgetDay ? { budgetDay: opts.budgetDay } : {}),
            ...(opts.wallClock ? { wall: opts.wallClock() } : {}),
            // determinístico por orçamento: tenta de novo no mesmo dia se a faixa tiver saldo agora
            ...(llm?.hasRoom ? { hasRoom: (need) => llm.hasRoom!('context', competitionRef, need) } : {}),
          });
          pending = locales.filter((l) => !hashes.isFresh(l, previous.get(l)));
          if (!pending.length) {
            item.reason = 'fatos inalterados desde a última geração';
            return;
          }
        }
        if (opts.plan) {
          item.action = 'planned';
          return;
        }
        const written = await writeLocalizedTexts({
          locales: pending,
          system: scenarioSystemPrompt(),
          userPrompt: (ls) => scenarioUserPrompt(facts, ls),
          factsFor: (l) => scenarioFactSheet(core, facts, chosen, l),
          fallback: (l) => scenarioFallback(core, facts, chosen, l),
          surface: 'tv',
          minSentences: 1,
          maxSentences: 3,
          // só P0 e P1 chamam o LLM; o resto sai com o texto determinístico
          llm: usesLlm(priority) ? opts.llm : null,
          purpose: `context:scenario:${id}`,
          tier: 'standard',
          competition: competitionRef,
        });
        const sources: ContextSource[] = [
          { kind: 'core', ref: `core.event:${id}` },
          ...(stakes.rules
            ? [
                { kind: 'rules' as const, ref: `config/rules/${stakes.rules.slug}.yaml` },
                ...stakes.rules.sources.map((url) => ({ kind: 'rules' as const, ref: 'regulamento', url })),
              ]
            : []),
          // títulos anteriores: edições do Wikidata (P1346) gravadas em core.competition_title
          ...(facts.history?.titles ? [{ kind: 'core' as const, ref: 'core.competition_title' }] : []),
        ];
        // a recusa do orçamento nunca troca o texto do LLM com os mesmos fatos pelo determinístico
        const texts = written.budgetSkipped
          ? withoutBudgetDowngrade(written.texts, await latestContents(db, id, 'scenario'), hashes.isFresh)
          : written.texts;
        if (!texts.length) {
          item.reason = 'orçamento de IA recusou; fica o texto do LLM com os mesmos fatos';
          item.budgetSkipped = true;
          report.budgetSkipped++;
          return;
        }
        await saveEventContexts(db, {
          eventId: id,
          kind: 'scenario',
          texts,
          ...(written.budgetRefusal ? { budgetRefusal: written.budgetRefusal } : {}),
          factsHash: hashes.hashOf,
          sources,
          run: newRunInfo({
            llmCalls: written.llmCalls,
            usage: written.usage,
            model: written.model,
            errors: written.errors,
          }),
          data: {
            stakes: chosen,
            stakes_all: stakes.stakes,
            knockout: facts.knockout ?? null,
            league: facts.league ?? null,
            history: facts.history ?? null,
          },
        });
        countWritten(report, item, written);
      } catch (err) {
        item.action = 'error';
        item.reason = err instanceof Error ? err.message : String(err);
      }
    },
  );
  // a ordem do relatório é a da fila, como antes
  const order = new Map(queue.map((q, i) => [q.id, i]));
  report.items.sort((a, b) => (order.get(a.eventId) ?? 0) - (order.get(b.eventId) ?? 0));
  return report;
}
