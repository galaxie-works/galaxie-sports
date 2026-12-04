import { standingsTableOf } from '../config/parse.js';
import type { CompetitionRules, StandingsTableRule } from '../config/types.js';
import { unknownRoundPhase } from '../standings/tables.js';
import type { Stake } from './codes.js';
import { LeagueInputError, leagueSideStakes, type Fixture } from './league.js';
import { pickGroupTable } from './result.js';

/**
 * Escolha da tabela de um jogo de pontos corridos pelo regulamento (`tables:`): a fase do jogo vem do rótulo
 * da rodada, e a tabela e a matemática (times, jogos, zonas) são as da fase. Sem isso, entre a zona do
 * Clausura, a anual e os promedios da mesma temporada, ficaria a de mais jogos somados (os promedios). Usada
 * pelos stakes do motor (`computeEventStakes`) e pela API (montador de eventos).
 */

/** Tipos de estágio que só podem ser de tabela (rodada fora do regulamento ainda tem tabela). */
export const TABLE_STAGE_KINDS: ReadonlySet<string> = new Set(['group', 'league_phase']);

export interface LeagueTableRow {
  group: string;
  participantId: string;
  rank: number;
  played: number;
  updatedAt?: Date | null;
}

export type LeagueTableChoice<R extends LeagueTableRow> =
  | {
      /** Fase do jogo; null quando o regulamento não tem fases (tabela única ou grupos do fornecedor). */
      phase: StandingsTableRule | null;
      /** Regulamento com a matemática da fase por cima da competição. */
      rules: CompetitionRules;
      /** Tabela do grupo dos dois times, na ordem de classificação. */
      table: R[];
      reason?: undefined;
      sides?: undefined;
    }
  | {
      phase?: undefined;
      rules: CompetitionRules;
      table?: undefined;
      reason: string;
      /**
       * Jogo entre tabelas paralelas que contam o jogo (`cross_group_matches`, conferências da NBA): a tabela de
       * cada lado, para o que está em jogo de um lado só (`leagueSideStakes`).
       */
      sides?: { home: LeagueSideTable<R>; away: LeagueSideTable<R> };
    };

/** A tabela de um lado numa partida entre tabelas paralelas. */
export interface LeagueSideTable<R extends LeagueTableRow> {
  phase: StandingsTableRule;
  rules: CompetitionRules;
  table: R[];
}

/**
 * Tabela de um jogo de pontos corridos entre as linhas de `core.standing` da temporada.
 * - Regulamento com fases: a fase cujo `rounds` casa com o rótulo da rodada. Rodada desconhecida em estágio
 *   de grupo ou fase de liga: a fase inequívoca pelos grupos (`unknownRoundPhase`); em estágio "regular",
 *   nenhuma (pode ser mata-mata rotulado como rodada, como a Liguilla).
 * - Entre os grupos da fase com os dois times, o de mais jogos (dois rótulos da mesma tabela, um velho).
 */
export function pickLeagueTable<R extends LeagueTableRow>(
  competitionRules: CompetitionRules,
  stage: { kind: string; label: string | null } | null,
  rows: readonly R[],
  homeId: string,
  awayId: string,
): LeagueTableChoice<R> {
  const phases = competitionRules.tables.filter((t) => t.kind === 'phase' && t.rounds);
  const parallel = competitionRules.tables.filter((t) => t.kind === 'phase' && !t.rounds);
  if (!phases.length && parallel.length) return parallelTable(competitionRules, rows, homeId, awayId);
  const found: StandingsTableRule | null | undefined = !phases.length
    ? null
    : stage
      ? phases.find((t) => t.rounds!.test(stage.label ?? ''))
      : undefined;
  if (found === undefined && !TABLE_STAGE_KINDS.has(stage?.kind ?? ''))
    return { rules: competitionRules, reason: 'rodada fora das fases do regulamento' };
  const phase = found === undefined ? unknownRoundPhase(competitionRules, rows, homeId, awayId) : found;
  if (found === undefined && !phase)
    return {
      rules: competitionRules,
      reason: 'rodada fora das fases do regulamento, sem fase inequívoca para os dois times',
    };
  const rules = phase?.league ? { ...competitionRules, league: phase.league } : competitionRules;
  const scoped = phase ? rows.filter((r) => standingsTableOf(rules, r.group)?.key === phase.key) : rows;
  if (!scoped.some((r) => r.participantId === homeId) || !scoped.some((r) => r.participantId === awayId))
    return { rules, reason: 'times fora da tabela da temporada' };
  const groups = new Map<string, R[]>();
  for (const r of scoped) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  const picked = pickGroupTable(groups.values(), homeId, awayId);
  if (!picked) return { rules, reason: 'times em grupos diferentes' };
  return { phase: phase ?? null, rules, table: [...picked].sort((x, y) => x.rank - y.rank) };
}

/**
 * Tabelas paralelas da mesma temporada, sem rodadas próprias (conferências da NBA): o jogo é da tabela do grupo
 * com os dois times, com a matemática dela. Os grupos de fora das tabelas (divisões, a liga inteira) não
 * entram. Jogo entre conferências fica sem tabela: cada lado está numa.
 */
function parallelTable<R extends LeagueTableRow>(
  competitionRules: CompetitionRules,
  rows: readonly R[],
  homeId: string,
  awayId: string,
): LeagueTableChoice<R> {
  const groups = new Map<string, R[]>();
  for (const r of rows) {
    const t = standingsTableOf(competitionRules, r.group);
    if (t?.kind !== 'phase' || t.rounds) continue;
    groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  }
  const has = (id: string) => [...groups.values()].some((g) => g.some((r) => r.participantId === id));
  if (!has(homeId) || !has(awayId))
    return { rules: competitionRules, reason: 'times fora da tabela da temporada' };
  const picked = pickGroupTable(groups.values(), homeId, awayId);
  if (!picked) {
    const home = sideTable(competitionRules, groups, homeId);
    const away = sideTable(competitionRules, groups, awayId);
    return {
      rules: competitionRules,
      reason: 'times em grupos diferentes',
      ...(home && away ? { sides: { home, away } } : {}),
    };
  }
  const phase = standingsTableOf(competitionRules, picked[0]!.group)!;
  const rules = phase.league ? { ...competitionRules, league: phase.league } : competitionRules;
  return { phase, rules, table: [...picked].sort((x, y) => x.rank - y.rank) };
}

/** A tabela de um time entre as paralelas, se ela contar jogos contra as outras (`cross_group_matches`). */
function sideTable<R extends LeagueTableRow>(
  competitionRules: CompetitionRules,
  groups: Map<string, R[]>,
  teamId: string,
): LeagueSideTable<R> | null {
  let best: R[] | undefined;
  for (const g of groups.values())
    if (g.some((r) => r.participantId === teamId) && (!best || played(g) > played(best))) best = g;
  if (!best) return null;
  const phase = standingsTableOf(competitionRules, best[0]!.group)!;
  if (!phase.crossGroupMatches) return null;
  const rules = phase.league ? { ...competitionRules, league: phase.league } : competitionRules;
  return { phase, rules, table: [...best].sort((x, y) => x.rank - y.rank) };
}

const played = (g: readonly LeagueTableRow[]) => g.reduce((sum, r) => sum + r.played, 0);

/**
 * Por que a tabela de antes de um jogo encerrado não sai do placar com este regulamento (null quando sai):
 * prorrogação, pênaltis e bônus mudam os pontos sem aparecer no placar, e a tabela por aproveitamento não é
 * a soma de pontos que o recálculo faz. Usada pelos stakes do motor e pelo montador de eventos da API.
 */
export function finishedTableBlocker(rules: Pick<CompetitionRules, 'standings'>): string | null {
  const pr = rules.standings.points;
  if (pr.overtime || pr.bonus || pr.shootout)
    return 'os pontos do jogo não saem só do placar (prorrogação, pênaltis ou bônus)';
  if (rules.standings.order === 'win_percentage')
    return 'tabela por aproveitamento: a de antes do jogo não sai da soma de vitórias';
  return null;
}

/** Resultado com o rótulo da rodada e o tipo do estágio (`loadLeagueResults`). */
export interface PhaseResultInput {
  homeId: string;
  awayId: string;
  roundLabel: string | null;
  stageKind: string;
}

/**
 * Os resultados que o recálculo soma na tabela da fase: os das rodadas dela (`rounds`) e os de rodada que
 * nenhuma fase reconhece, em estágio de grupo ou fase de liga, adotados nela por serem inequívocos
 * (`unknownRoundPhase`, a mesma regra do recálculo). Sem fase, ou fase sem `rounds`, todos. A tabela de antes
 * de um jogo encerrado só fecha com exatamente esses jogos.
 */
export function phaseResults<M extends PhaseResultInput>(
  rules: Pick<CompetitionRules, 'tables'>,
  phase: StandingsTableRule | null,
  results: readonly M[],
  rows: readonly Pick<LeagueTableRow, 'group' | 'participantId'>[],
): M[] {
  if (!phase?.rounds) return [...results];
  const rounds = rules.tables.filter((t) => t.kind === 'phase' && t.rounds).map((t) => t.rounds!);
  return results.filter((m) => {
    const label = m.roundLabel ?? '';
    if (phase.rounds!.test(label)) return true;
    if (rounds.some((re) => re.test(label)) || !TABLE_STAGE_KINDS.has(m.stageKind)) return false;
    return unknownRoundPhase(rules, rows, m.homeId, m.awayId)?.key === phase.key;
  });
}

/**
 * Jogos da rodada para o "nesta rodada", só entre times da tabela. Numa tabela que soma jogos contra
 * times de fora (`cross_group_matches`), um jogo da rodada com um só lado nela deixaria esse time como
 * se não jogasse: aí a rodada fica desconhecida (todos podem pontuar), que é o limite seguro.
 */
export function roundWithin(
  round: readonly Fixture[],
  ids: ReadonlySet<string>,
  crossGroup: boolean,
): Fixture[] | undefined {
  const sides = (f: Fixture) => Number(ids.has(f.homeId)) + Number(ids.has(f.awayId));
  if (crossGroup && round.some((f) => sides(f) === 1)) return undefined;
  return round.filter((f) => sides(f) === 2);
}

/** Linha de tabela com os pontos (para o cálculo de um lado só). */
export type LeagueSideRow = LeagueTableRow & { points: number };

/** O que está em jogo de cada lado numa partida entre tabelas paralelas (cada time na sua, adversário de fora). */
export function crossTableStakes<R extends LeagueSideRow>(
  sides: { home: LeagueSideTable<R>; away: LeagueSideTable<R> },
  homeId: string,
  awayId: string,
): Stake[] {
  const out: Stake[] = [];
  for (const [side, teamId] of [
    ['home', homeId],
    ['away', awayId],
  ] as const) {
    const { rules, table } = sides[side];
    if (!rules.league || (rules.league.teams !== null && table.length !== rules.league.teams)) continue;
    try {
      out.push(
        ...leagueSideStakes({
          table: table.map((r) => ({ teamId: r.participantId, points: r.points, played: r.played })),
          league: rules.league,
          points: rules.standings.points,
          side,
          teamId,
        }),
      );
    } catch (err) {
      // tabela incompatível com o regulamento (ex.: mais jogos que o previsto): sem stakes deste lado
      if (!(err instanceof LeagueInputError)) throw err;
    }
  }
  return out;
}
