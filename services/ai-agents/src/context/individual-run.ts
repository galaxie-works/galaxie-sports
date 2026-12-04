import { and, asc, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  apiResponse,
  competition,
  event,
  eventParticipant,
  participant,
  sportEventDetail,
  stage,
  standing,
  venue,
  type Database,
} from '@galaxie/db';
import { fixMojibake, mmaFightResult, mmaWeightClass } from '@galaxie/providers';
import type { BudgetDay } from '@galaxie/runtime-config';
import { tierCondition } from '../common/tiers.js';
import { AGENT_LOCALES, type AgentLocale } from '../guardrails/index.js';
import type { PriorityResolver } from '../llm/priority.js';
import type { LlmClient } from '../llm/types.js';
import {
  buildF1Facts,
  buildMmaFacts,
  INDIVIDUAL_PROMPT_VERSION,
  individualFactSheet,
  individualFallback,
  individualSummary,
  individualSystemPrompt,
  individualUserPrompt,
  isIndividualSport,
  type F1StandingRow,
  type IndividualFacts,
  type IndividualSport,
  type MmaRecord,
} from './individual.js';
import {
  byPriority,
  countWritten,
  emptyReport,
  usesLlm,
  type AgentRunItem,
  type AgentRunReport,
} from './run.js';
import {
  latestContents,
  latestFactsHashes,
  localeFactsHashes,
  newRunInfo,
  saveEventContexts,
  withoutBudgetDowngrade,
  type ContextKind,
  type ContextSource,
} from './store.js';
import { writeLocalizedTexts } from './writer.js';

/**
 * Execução do cenário e do resumo de IA da F1 e do MMA (#1492): escolhe os eventos dos esportes com o módulo
 * `ai-context` ligado no painel (tiers de cada um), lê os fatos do `core` (classificação, resultado, card) e do
 * espelho (cartel do lutador), redige (LLM + validador + texto determinístico) e grava em `enrich.event_context`,
 * como o futebol. Na F1 só a corrida (sessão `Race`) tem texto: treino e classificação ficam de fora.
 */

export interface IndividualRunOptions {
  kind: ContextKind;
  /** Esportes com o módulo ligado e os tiers de cada um (`aiContentSports`); os sem gerador aqui são ignorados. */
  sports: Record<string, readonly number[]>;
  now?: Date;
  eventId?: string;
  /** Janela: à frente no cenário (padrão 72 h), para trás no resumo (padrão 36 h). */
  hours?: number;
  locales?: readonly AgentLocale[];
  force?: boolean;
  plan?: boolean;
  llm: LlmClient | null;
  limit?: number;
  priorityOf?: PriorityResolver;
  budgetDay?: BudgetDay;
}

/** Corrida de F1 (não treino nem classificação): o `type` da sessão no espelho. */
const isRace = sql`(${sportEventDetail.summary} ->> 'type') = 'Race'`;

export async function individualCandidates(
  db: Database,
  opts: Required<Pick<IndividualRunOptions, 'kind' | 'sports' | 'hours' | 'limit'>> & {
    now: Date;
    priorityOf?: PriorityResolver;
  },
) {
  const sports = Object.entries(opts.sports).filter(([s, t]) => isIndividualSport(s) && t.length);
  if (!sports.length) return [];
  const bySport: SQL[] = sports.map(([s, tiers]) =>
    and(eq(event.sport, s), tierCondition(tiers), s === 'formula-1' ? isRace : sql`true`)!,
  );
  const window =
    opts.kind === 'scenario'
      ? and(
          inArray(event.status, ['scheduled', 'starting']),
          gte(event.startsAt, opts.now),
          lte(event.startsAt, new Date(opts.now.getTime() + opts.hours * 3_600_000)),
        )
      : and(
          eq(event.status, 'finished'),
          gte(event.startsAt, new Date(opts.now.getTime() - opts.hours * 3_600_000)),
          lte(event.startsAt, opts.now),
        );
  const rows = await db
    .select({ id: event.id, startsAt: event.startsAt, sport: competition.sport, slug: competition.slug })
    .from(event)
    .innerJoin(competition, eq(competition.id, event.competitionId))
    .innerJoin(sportEventDetail, eq(sportEventDetail.eventId, event.id))
    .where(and(window, or(...bySport)))
    .orderBy(opts.kind === 'scenario' ? asc(event.startsAt) : desc(event.startsAt), asc(event.id));
  return byPriority(rows, opts.priorityOf, opts.limit);
}

interface LoadedEvent {
  id: string;
  sport: IndividualSport;
  status: string;
  startsAt: Date;
  seasonId: string | null;
  stageId: string | null;
  stageName: string | null;
  venueName: string | null;
  competitionSlug: string | null;
  summary: Record<string, unknown>;
  detail: Record<string, unknown> | null;
  participants: {
    side: string;
    name: string;
    position: number | null;
    result: Record<string, unknown> | null;
  }[];
}

/** Esporte de um evento (o `--evento` dos CLIs escolhe o agente por ele); desconhecido = null. */
export async function eventSport(db: Database, id: string): Promise<string | null> {
  const [row] = await db.select({ sport: event.sport }).from(event).where(eq(event.id, id)).limit(1);
  return row?.sport ?? null;
}

async function loadEvent(db: Database, id: string): Promise<LoadedEvent | null> {
  const [row] = await db
    .select({
      id: event.id,
      sport: event.sport,
      status: event.status,
      startsAt: event.startsAt,
      seasonId: event.seasonId,
      stageId: event.stageId,
      stageName: stage.name,
      venueName: venue.name,
      competitionSlug: competition.slug,
      summary: sportEventDetail.summary,
      detail: sportEventDetail.detail,
    })
    .from(event)
    .innerJoin(sportEventDetail, eq(sportEventDetail.eventId, event.id))
    .leftJoin(competition, eq(competition.id, event.competitionId))
    .leftJoin(stage, eq(stage.id, event.stageId))
    .leftJoin(venue, eq(venue.id, event.venueId))
    .where(eq(event.id, id))
    .limit(1);
  if (!row || !isIndividualSport(row.sport)) return null;
  const parts = await db
    .select({
      side: eventParticipant.side,
      name: participant.name,
      position: eventParticipant.position,
      result: eventParticipant.result,
    })
    .from(eventParticipant)
    .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
    .where(eq(eventParticipant.eventId, id));
  const name = row.stageName as Partial<Record<string, string>> | null;
  return {
    ...row,
    sport: row.sport,
    stageName: name?.['en'] ?? name?.['pt-BR'] ?? name?.['es'] ?? null,
    summary: (row.summary ?? {}) as Record<string, unknown>,
    detail: (row.detail ?? null) as Record<string, unknown> | null,
    participants: parts.map((p) => ({
      side: p.side,
      name: fixMojibake(p.name),
      position: p.position,
      result: (p.result ?? null) as Record<string, unknown> | null,
    })),
  };
}

const sessionType = (summary: unknown) => String((summary as Record<string, unknown> | null)?.['type'] ?? '');

async function f1Facts(db: Database, ev: LoadedEvent, kind: ContextKind): Promise<IndividualFacts | null> {
  if (sessionType(ev.summary) !== 'Race' || !ev.seasonId) return null;
  // calendário da temporada: corridas e sprints, para a etapa e os pontos que ainda estão em jogo
  const sessions = await db
    .select({
      id: event.id,
      startsAt: event.startsAt,
      status: event.status,
      stageId: event.stageId,
      summary: sportEventDetail.summary,
    })
    .from(event)
    .innerJoin(sportEventDetail, eq(sportEventDetail.eventId, event.id))
    .where(
      and(
        eq(event.seasonId, ev.seasonId),
        sql`(${sportEventDetail.summary} ->> 'type') in ('Race', 'Sprint')`,
      ),
    );
  const live = sessions.filter((s) => s.status !== 'cancelled' && s.status !== 'postponed');
  const races = live
    .filter((s) => sessionType(s.summary) === 'Race')
    .sort((a, b) => +a.startsAt - +b.startsAt);
  const index = races.findIndex((r) => r.id === ev.id);
  const after = (s: { startsAt: Date; stageId: string | null }) =>
    s.startsAt > ev.startsAt && s.stageId !== ev.stageId;
  const sprints = live.filter((s) => sessionType(s.summary) === 'Sprint');

  const rows = await db
    .select({
      group: standing.group,
      name: participant.name,
      rank: standing.rank,
      points: standing.points,
      updatedAt: standing.updatedAt,
    })
    .from(standing)
    .innerJoin(participant, eq(participant.id, standing.participantId))
    .where(and(eq(standing.seasonId, ev.seasonId), inArray(standing.group, ['drivers', 'constructors'])))
    .orderBy(asc(standing.rank))
    .limit(200);
  // no resumo, a classificação só vale se já foi atualizada depois da corrida (senão é a de antes dela)
  const fresh =
    kind === 'scenario' ||
    rows.some((r) => r.group === 'drivers' && +r.updatedAt >= +ev.startsAt + 90 * 60_000);
  const table = (group: string): F1StandingRow[] =>
    fresh
      ? rows.filter((r) => r.group === group).map((r) => ({ name: r.name, rank: r.rank, points: r.points }))
      : [];

  const result = ev.participants
    .filter((p) => p.side === 'grid' && p.position != null && p.position > 0)
    .map((p) => {
      const team = (p.result?.['team'] as { name?: string } | null)?.name ?? null;
      return { position: p.position!, name: p.name, team };
    });

  return buildF1Facts(
    {
      grandPrix: ev.stageName ?? 'Grand Prix',
      circuit: ev.venueName,
      round: index >= 0 ? index + 1 : null,
      totalRounds: races.length || null,
      racesAfter: races.filter(after).length,
      sprintsAfter: sprints.filter(after).length,
      sprintThisWeekend: sprints.some(
        (s) => s.stageId === ev.stageId && s.startsAt < ev.startsAt && s.status !== 'finished',
      ),
      drivers: table('drivers').slice(0, 3),
      constructors: table('constructors'),
      ...(kind === 'recap' ? { result } : {}),
    },
    kind,
  );
}

/** Cartel do `fighters/records` (espelho do raw): `total.win/loss/draw`, com formatos alternativos tolerados. */
export function parseMmaRecord(body: unknown): MmaRecord | null {
  const response = (body as { response?: unknown } | null)?.response;
  const item = (Array.isArray(response) ? response[0] : response) as Record<string, unknown> | undefined;
  if (!item) return null;
  const total = (item['total'] ?? item['record'] ?? item) as Record<string, unknown>;
  const n = (...keys: string[]) => {
    for (const k of keys) {
      const v = Number(total[k]);
      if (Number.isInteger(v) && v >= 0) return v;
    }
    return null;
  };
  const wins = n('win', 'wins');
  const losses = n('loss', 'losses');
  if (wins == null || losses == null) return null;
  return { wins, losses, draws: n('draw', 'draws') ?? 0 };
}

/** Cartel mais velho que isso não entra: pode não contar a última luta do atleta (o espelho busca perto da luta). */
const MMA_RECORD_MAX_AGE_DAYS = 60;

async function mmaRecord(db: Database, providerId: string | null, now: Date): Promise<MmaRecord | null> {
  if (!providerId) return null;
  const seen = sql`coalesce(${apiResponse.lastSeenAt}, ${apiResponse.fetchedAt})`;
  const since = new Date(now.getTime() - MMA_RECORD_MAX_AGE_DAYS * 86_400_000);
  // provider + sport + endpoint + coalesce(visto): desce o `api_response_endpoint_seen_idx` só nas linhas de
  // `/fighters/records`, sem varrer o raw do MMA
  const [row] = await db
    .select({ body: apiResponse.body })
    .from(apiResponse)
    .where(
      and(
        eq(apiResponse.provider, 'api-sports'),
        eq(apiResponse.sport, 'mma'),
        eq(apiResponse.endpoint, '/fighters/records'),
        sql`${seen} >= ${since.toISOString()}`,
        eq(apiResponse.statusCode, 200),
        sql`(${apiResponse.params} ->> 'id') = ${providerId}`,
      ),
    )
    .orderBy(desc(seen))
    .limit(1);
  return row ? parseMmaRecord(row.body) : null;
}

async function mmaFacts(
  db: Database,
  ev: LoadedEvent,
  kind: ContextKind,
  now: Date,
): Promise<IndividualFacts | null> {
  const fighters = (ev.summary['fighters'] ?? {}) as Record<string, { id?: unknown } | undefined>;
  const red = ev.participants.find((p) => p.side === 'corner_red');
  const blue = ev.participants.find((p) => p.side === 'corner_blue');
  if (!red || !blue) return null;
  const pid = (key: string) => (fighters[key]?.id != null ? String(fighters[key]!.id) : null);
  const wc = mmaWeightClass(ev.summary['category']);
  const outcome = kind === 'recap' ? mmaFightResult(ev.detail?.['result']) : null;
  const winner = red.result?.['winner'] === true ? 'red' : blue.result?.['winner'] === true ? 'blue' : null;
  return buildMmaFacts(
    {
      card: ev.stageName ? fixMojibake(ev.stageName) : null,
      mainEvent: ev.summary['is_main'] === true,
      weightClass: wc
        ? { pt: wc.name['pt-BR'] ?? wc.code, es: wc.name['es'] ?? wc.code, en: wc.name['en'] ?? wc.code }
        : null,
      red: { name: red.name, record: kind === 'scenario' ? await mmaRecord(db, pid('first'), now) : null },
      blue: { name: blue.name, record: kind === 'scenario' ? await mmaRecord(db, pid('second'), now) : null },
      result: outcome ? { winner, method: outcome.method, round: outcome.round } : null,
    },
    kind,
  );
}

export async function runIndividualAgent(db: Database, opts: IndividualRunOptions): Promise<AgentRunReport> {
  const now = opts.now ?? new Date();
  const locales = opts.locales ?? AGENT_LOCALES;
  const report = emptyReport(opts.kind);
  const queue = opts.eventId
    ? [{ id: opts.eventId, priority: undefined }]
    : await individualCandidates(db, {
        kind: opts.kind,
        sports: opts.sports,
        now,
        hours: opts.hours ?? (opts.kind === 'scenario' ? 72 : 36),
        limit: opts.limit ?? 200,
        ...(opts.priorityOf ? { priorityOf: opts.priorityOf } : {}),
      });

  for (const { id, priority: queued } of queue) {
    const ev = await loadEvent(db, id);
    if (!ev) {
      report.items.push({
        eventId: id,
        label: '?',
        startsAt: '',
        action: 'skipped',
        reason: 'evento sem gerador',
      });
      continue;
    }
    const label =
      ev.sport === 'mma'
        ? ev.participants
            .filter((p) => p.side.startsWith('corner_'))
            .map((p) => p.name)
            .join(' x ') || '?'
        : (ev.stageName ?? '?');
    const item: AgentRunItem = { eventId: id, label, startsAt: ev.startsAt.toISOString(), action: 'skipped' };
    report.items.push(item);
    const competitionRef = ev.competitionSlug ? { sport: ev.sport, slug: ev.competitionSlug } : null;
    const priority = queued ?? (opts.priorityOf ? opts.priorityOf(competitionRef) : ('p1' as const));
    item.priority = priority;
    try {
      if (opts.kind === 'scenario' && (ev.status === 'finished' || ev.status === 'cancelled')) {
        item.reason = `evento ${ev.status}`;
        continue;
      }
      if (opts.kind === 'recap' && ev.status !== 'finished') {
        item.reason = `evento ainda não encerrado (${ev.status})`;
        continue;
      }
      const facts =
        ev.sport === 'formula-1' ? await f1Facts(db, ev, opts.kind) : await mmaFacts(db, ev, opts.kind, now);
      if (!facts) {
        item.reason =
          ev.sport === 'formula-1'
            ? opts.kind === 'scenario'
              ? 'sessão que não é corrida, ou sem classificação do campeonato'
              : 'sessão que não é corrida, ou sem resultado'
            : opts.kind === 'scenario'
              ? 'luta sem os dois lutadores'
              : 'luta sem desfecho do fornecedor';
        continue;
      }
      item.summary = individualSummary(facts);
      const hashes = localeFactsHashes(facts, INDIVIDUAL_PROMPT_VERSION);
      let pending: readonly AgentLocale[] = locales;
      if (!opts.force) {
        const llm = usesLlm(priority) ? opts.llm : null;
        const previous = await latestFactsHashes(db, id, opts.kind, {
          now,
          ...(opts.budgetDay ? { budgetDay: opts.budgetDay } : {}),
          ...(llm?.hasRoom ? { hasRoom: (need) => llm.hasRoom!('context', competitionRef, need) } : {}),
        });
        pending = locales.filter((l) => !hashes.isFresh(l, previous.get(l)));
        if (!pending.length) {
          item.reason = 'fatos inalterados desde a última geração';
          continue;
        }
      }
      if (opts.plan) {
        item.action = 'planned';
        continue;
      }
      const written = await writeLocalizedTexts({
        locales: pending,
        system: individualSystemPrompt(ev.sport, opts.kind),
        userPrompt: (ls) => individualUserPrompt(facts, ls),
        factsFor: () => individualFactSheet(facts),
        fallback: (l) => individualFallback(facts, opts.kind, l),
        surface: 'tv',
        minSentences: 1,
        maxSentences: 3,
        llm: usesLlm(priority) ? opts.llm : null,
        purpose: `context:${opts.kind}:${id}`,
        tier: 'standard',
        competition: competitionRef,
      });
      const texts = written.budgetSkipped
        ? withoutBudgetDowngrade(written.texts, await latestContents(db, id, opts.kind), hashes.isFresh)
        : written.texts;
      if (!texts.length) {
        item.reason = 'orçamento de IA recusou; fica o texto do LLM com os mesmos fatos';
        item.budgetSkipped = true;
        report.budgetSkipped++;
        continue;
      }
      const sources: ContextSource[] = [
        { kind: 'core', ref: `core.event:${id}` },
        ...(ev.sport === 'formula-1' ? [{ kind: 'core' as const, ref: 'core.standing' }] : []),
        ...(facts.sport === 'mma' && (facts.red.record || facts.blue.record)
          ? [{ kind: 'core' as const, ref: 'raw.api_response:/fighters/records' }]
          : []),
      ];
      await saveEventContexts(db, {
        eventId: id,
        kind: opts.kind,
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
        data: { facts },
      });
      countWritten(report, item, written);
    } catch (err) {
      item.action = 'error';
      item.reason = err instanceof Error ? err.message : String(err);
    }
  }
  return report;
}
