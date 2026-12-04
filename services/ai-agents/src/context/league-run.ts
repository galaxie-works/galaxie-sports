import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, type SQL } from 'drizzle-orm';
import {
  competition,
  event,
  eventParticipant,
  participant,
  season,
  stage,
  standing,
  type Database,
  type EventScore,
} from '@galaxie/db';
import { fixMojibake } from '@galaxie/providers';
import type { Stake } from '@galaxie/rules';
import type { BudgetDay } from '@galaxie/runtime-config';
import { tierCondition } from '../common/tiers.js';
import { AGENT_LOCALES, type AgentLocale } from '../guardrails/index.js';
import type { PriorityResolver } from '../llm/priority.js';
import type { LlmClient } from '../llm/types.js';
import {
  buildLeagueFacts,
  isLeagueSport,
  LEAGUE_PROMPT_VERSION,
  leagueFactSheet,
  leagueFallback,
  leagueSummary,
  leagueSystemPrompt,
  leagueUserPrompt,
  type LeagueSport,
  type LeagueTeamInput,
} from './league.js';
import { scenarioStakes } from './scenario.js';
import { computeEventStakes, KNOCKOUT_STAGE_KINDS } from './stakes.js';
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
 * Execução do cenário e do resumo de IA dos esportes de liga (#1491): escolhe os jogos dos esportes com o módulo
 * `ai-context` ligado no painel (tiers de cada um), lê a tabela, a forma recente e o placar do `core`, redige (LLM +
 * validador + texto determinístico) e grava em `enrich.event_context`, como o futebol.
 */

export interface LeagueRunOptions {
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
  /** Diretório dos regulamentos (padrão: config/rules), para "o que está em jogo" (#1490). */
  rulesDir?: string;
}

/** Ligas que classificam por campanha (vitórias e derrotas), sem coluna de pontos que valha citar. */
const NO_POINTS = new Set<LeagueSport>(['basketball', 'nba', 'baseball', 'american-football']);

/** Jogos da forma recente. */
const FORM_GAMES = 5;

export async function leagueCandidates(
  db: Database,
  opts: Required<Pick<LeagueRunOptions, 'kind' | 'sports' | 'hours' | 'limit'>> & {
    now: Date;
    priorityOf?: PriorityResolver;
  },
) {
  const sports = Object.entries(opts.sports).filter(([s, t]) => isLeagueSport(s) && t.length);
  if (!sports.length) return [];
  const bySport: SQL[] = sports.map(([s, tiers]) => and(eq(event.sport, s), tierCondition(tiers))!);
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
    .where(and(window, or(...bySport)))
    .orderBy(opts.kind === 'scenario' ? asc(event.startsAt) : desc(event.startsAt), asc(event.id));
  return byPriority(rows, opts.priorityOf, opts.limit);
}

interface LoadedGame {
  id: string;
  sport: LeagueSport;
  status: string;
  startsAt: Date;
  seasonId: string | null;
  seasonYear: number | null;
  competitionId: string;
  stage: { id: string; kind: string; providerLabel: string | null } | null;
  competitionName: string;
  competitionSlug: string;
  score: EventScore | null;
  statusDetail: string | null;
  home: { id: string; name: string; shortName: string | null };
  away: { id: string; name: string; shortName: string | null };
}

async function loadGame(db: Database, id: string): Promise<LoadedGame | null> {
  const [row] = await db
    .select({
      id: event.id,
      sport: event.sport,
      status: event.status,
      startsAt: event.startsAt,
      seasonId: event.seasonId,
      seasonYear: season.year,
      competitionId: competition.id,
      stageId: stage.id,
      stageKind: stage.kind,
      stageLabel: stage.providerLabel,
      score: event.score,
      statusDetail: event.statusDetail,
      competitionName: competition.name,
      competitionSlug: competition.slug,
    })
    .from(event)
    .innerJoin(competition, eq(competition.id, event.competitionId))
    .leftJoin(season, eq(season.id, event.seasonId))
    .leftJoin(stage, eq(stage.id, event.stageId))
    .where(eq(event.id, id))
    .limit(1);
  if (!row || !isLeagueSport(row.sport)) return null;
  const parts = await db
    .select({
      side: eventParticipant.side,
      id: participant.id,
      name: participant.name,
      shortName: participant.shortName,
    })
    .from(eventParticipant)
    .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
    .where(and(eq(eventParticipant.eventId, id), inArray(eventParticipant.side, ['home', 'away'])));
  const side = (s: 'home' | 'away') => {
    const p = parts.find((x) => x.side === s);
    return p
      ? { id: p.id, name: fixMojibake(p.name), shortName: p.shortName ? fixMojibake(p.shortName) : null }
      : null;
  };
  const home = side('home');
  const away = side('away');
  if (!home || !away) return null;
  const { stageId, stageKind, stageLabel, ...rest } = row;
  return {
    ...rest,
    sport: row.sport,
    stage: stageId && stageKind ? { id: stageId, kind: stageKind, providerLabel: stageLabel } : null,
    competitionName: fixMojibake(row.competitionName),
    score: row.score ?? null,
    home,
    away,
  };
}

/** Linha da tabela de cada time na temporada: o grupo em que os dois estão, senão o primeiro de cada um. */
async function standings(db: Database, g: LoadedGame) {
  if (!g.seasonId) return { home: null, away: null };
  const rows = await db
    .select({
      participantId: standing.participantId,
      group: standing.group,
      rank: standing.rank,
      points: standing.points,
      played: standing.played,
      won: standing.won,
      drawn: standing.drawn,
      lost: standing.lost,
    })
    .from(standing)
    .where(and(eq(standing.seasonId, g.seasonId), inArray(standing.participantId, [g.home.id, g.away.id])))
    .orderBy(asc(standing.group));
  const groupsOf = (pid: string) => new Set(rows.filter((r) => r.participantId === pid).map((r) => r.group));
  const awayGroups = groupsOf(g.away.id);
  const homeGroups = groupsOf(g.home.id);
  const shared = [...homeGroups].find((x) => awayGroups.has(x));
  // conferências ou divisões diferentes: "1º" de cada um parece uma tabela só e engana
  if (shared === undefined && homeGroups.size > 0 && awayGroups.size > 0) return { home: null, away: null };
  const pick = (pid: string) =>
    rows.find((r) => r.participantId === pid && (shared === undefined || r.group === shared)) ?? null;
  return { home: pick(g.home.id), away: pick(g.away.id) };
}

/** Os últimos jogos encerrados do time na temporada, antes deste: V, E ou D, do mais recente ao mais antigo. */
async function form(db: Database, g: LoadedGame, teamId: string): Promise<('W' | 'D' | 'L')[]> {
  if (!g.seasonId) return [];
  const rows = await db
    .select({ side: eventParticipant.side, score: event.score })
    .from(eventParticipant)
    .innerJoin(event, eq(event.id, eventParticipant.eventId))
    .leftJoin(stage, eq(stage.id, event.stageId))
    .where(
      and(
        eq(eventParticipant.participantId, teamId),
        // pré-temporada (NBA, NFL, NHL) e amistosos não contam na forma
        or(isNull(event.stageId), ne(stage.kind, 'friendly')),
        inArray(eventParticipant.side, ['home', 'away']),
        eq(event.seasonId, g.seasonId),
        eq(event.status, 'finished'),
        lt(event.startsAt, g.startsAt),
      ),
    )
    .orderBy(desc(event.startsAt))
    .limit(FORM_GAMES);
  const out: ('W' | 'D' | 'L')[] = [];
  for (const r of rows) {
    const s = r.score;
    if (s?.home == null || s.away == null) continue;
    const mine = r.side === 'home' ? s.home : s.away;
    const theirs = r.side === 'home' ? s.away : s.home;
    out.push(mine > theirs ? 'W' : mine < theirs ? 'L' : 'D');
  }
  return out;
}

/** Ordem das parciais: q1..q4, s1..s5, p1..p3, h1/h2, i1..iN; ot e so por último. */
export function orderedPeriods(score: EventScore | null) {
  const entries = Object.entries(score?.periods ?? {}).flatMap(([code, v]) =>
    v?.home != null && v.away != null ? [{ code, home: v.home, away: v.away }] : [],
  );
  // tempo normal pelo número (q1, s2, i9...); depois et/extra, as prorrogações em ordem (ot, ot2...) e os pênaltis
  const rank = (code: string) => {
    if (code === 'so') return 3000;
    if (code === 'et' || code === 'extra') return 1000;
    const ot = /^ot(\d*)$/.exec(code);
    if (ot) return 2000 + Number(ot[1] || 1);
    return Number(/^[a-z]+(\d+)$/.exec(code)?.[1] ?? 999);
  };
  return entries.sort((a, b) => rank(a.code) - rank(b.code));
}

/** Stakes salientes pelo motor de regras (#1490); sem regulamento da liga ou sem tabela, nenhum. */
async function leagueStakes(db: Database, g: LoadedGame, rulesDir: string | undefined): Promise<Stake[]> {
  if (!g.seasonId || g.seasonYear == null) return [];
  const result = await computeEventStakes(
    db,
    {
      id: g.id,
      sport: g.sport,
      startsAt: g.startsAt,
      competition: { slug: g.competitionSlug, id: g.competitionId },
      season: { id: g.seasonId, year: g.seasonYear },
      stage: g.stage,
      home: { id: g.home.id },
      away: { id: g.away.id },
      status: g.status,
    },
    rulesDir ? { rulesDir } : {},
  );
  // fase eliminatória sem mata-mata no regulamento (séries de playoff da NBA, NHL…): o motor cai no padrão do
  // futebol (ida e volta, gols, pênaltis), que não vale aqui; sem stakes, como no /v1/events
  const kind = g.stage?.kind ?? null;
  if (kind && KNOCKOUT_STAGE_KINDS.has(kind) && !result.rules?.knockout) return [];
  return result.stakes.length ? scenarioStakes(result) : [];
}

async function leagueInput(db: Database, g: LoadedGame, kind: ContextKind, rulesDir?: string) {
  const usesPoints = !NO_POINTS.has(g.sport);
  const st = kind === 'scenario' ? await standings(db, g) : { home: null, away: null };
  const team = async (t: LoadedGame['home'], row: Awaited<ReturnType<typeof standings>>['home']) =>
    ({
      name: t.name,
      shortName: t.shortName,
      standing: row
        ? {
            rank: row.rank,
            points: row.points,
            played: row.played,
            won: row.won,
            drawn: row.drawn,
            lost: row.lost,
          }
        : null,
      form: kind === 'scenario' ? await form(db, g, t.id) : [],
    }) satisfies LeagueTeamInput;
  const score = g.score;
  return {
    sport: g.sport,
    competition: g.competitionName,
    // tabela sem pontos de fato (todos zero) não fala em pontos
    tableUsesPoints: usesPoints && [st.home, st.away].some((r) => (r?.points ?? 0) > 0),
    home: await team(g.home, st.home),
    away: await team(g.away, st.away),
    ...(kind === 'scenario' ? { stakes: await leagueStakes(db, g, rulesDir) } : {}),
    ...(kind === 'recap' && score?.home != null && score.away != null
      ? {
          result: {
            home: score.home,
            away: score.away,
            periods: orderedPeriods(score),
            statusDetail: g.statusDetail,
          },
        }
      : {}),
  };
}

export async function runLeagueAgent(db: Database, opts: LeagueRunOptions): Promise<AgentRunReport> {
  const now = opts.now ?? new Date();
  const locales = opts.locales ?? AGENT_LOCALES;
  const report = emptyReport(opts.kind);
  const queue = opts.eventId
    ? [{ id: opts.eventId, priority: undefined }]
    : await leagueCandidates(db, {
        kind: opts.kind,
        sports: opts.sports,
        now,
        hours: opts.hours ?? (opts.kind === 'scenario' ? 72 : 36),
        limit: opts.limit ?? 200,
        ...(opts.priorityOf ? { priorityOf: opts.priorityOf } : {}),
      });

  for (const { id, priority: queued } of queue) {
    const g = await loadGame(db, id);
    if (!g) {
      report.items.push({
        eventId: id,
        label: '?',
        startsAt: '',
        action: 'skipped',
        reason: 'jogo sem gerador',
      });
      continue;
    }
    const item: AgentRunItem = {
      eventId: id,
      label: `${g.home.name} x ${g.away.name}`,
      startsAt: g.startsAt.toISOString(),
      action: 'skipped',
    };
    report.items.push(item);
    const competitionRef = { sport: g.sport, slug: g.competitionSlug };
    const priority = queued ?? (opts.priorityOf ? opts.priorityOf(competitionRef) : ('p1' as const));
    item.priority = priority;
    try {
      if (opts.kind === 'scenario' && (g.status === 'finished' || g.status === 'cancelled')) {
        item.reason = `jogo ${g.status}`;
        continue;
      }
      if (opts.kind === 'recap' && g.status !== 'finished') {
        item.reason = `jogo ainda não encerrado (${g.status})`;
        continue;
      }
      const facts = buildLeagueFacts(await leagueInput(db, g, opts.kind, opts.rulesDir), opts.kind);
      if (!facts) {
        item.reason = 'jogo sem placar final';
        continue;
      }
      item.summary = leagueSummary(facts);
      const hashes = localeFactsHashes(facts, LEAGUE_PROMPT_VERSION);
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
        system: leagueSystemPrompt(g.sport, opts.kind),
        userPrompt: (ls) => leagueUserPrompt(facts, ls),
        factsFor: () => leagueFactSheet(facts),
        fallback: (l) => leagueFallback(facts, opts.kind, l),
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
        ...(opts.kind === 'scenario' && (facts.home.rank != null || facts.away.rank != null)
          ? [{ kind: 'core' as const, ref: 'core.standing' }]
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
