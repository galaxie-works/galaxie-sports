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
  /** Campanha, para `standings.points_from_record` (NFL). */
  won?: number | null;
  drawn?: number | null;
  lost?: number | null;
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
      /** Times de cada divisão da tabela (`divisions` da fase), para as zonas por divisão + wildcard. */
      divisions?: string[][];
      /** Tabela montada pela soma de grupos (`merge_groups`): a ordem não desempata os mesmos pontos. */
      tiesUnresolved?: boolean;
      reason?: undefined;
      sides?: undefined;
    }
  | {
      phase?: undefined;
      rules: CompetitionRules;
      table?: undefined;
      divisions?: undefined;
      tiesUnresolved?: undefined;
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
  divisions?: string[][];
  tiesUnresolved?: boolean;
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
  rows = rescored(competitionRules, rows);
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
  return withDivisions(
    phase ?? null,
    rules,
    [...picked].sort((x, y) => x.rank - y.rank),
    rows,
  );
}

/**
 * A escolha com as divisões da tabela (`divisions` da fase): os grupos que casam e cujos times são, na maioria,
 * dela (só esses times entram). Um time em dois grupos de divisão (rótulo velho e novo) fica no de mais jogos.
 * Só valem se cobrem todos os times da tabela; senão, nenhuma (o motor fica no limite seguro).
 */
function withDivisions<R extends LeagueTableRow, P extends StandingsTableRule | null>(
  phase: P,
  rules: CompetitionRules,
  table: R[],
  rows: readonly R[],
): { phase: P; rules: CompetitionRules; table: R[]; divisions?: string[][]; tiesUnresolved?: boolean } {
  const divisions = phase ? divisionsOf(phase, table, rows) : null;
  return {
    phase,
    rules,
    table,
    ...(divisions ? { divisions } : {}),
    ...(phase?.mergeGroups ? { tiesUnresolved: true } : {}),
  };
}

function divisionsOf<R extends LeagueTableRow>(
  phase: StandingsTableRule,
  table: readonly R[],
  rows: readonly R[],
): string[][] | null {
  if (!phase.divisions) return null;
  const inTable = new Set(table.map((r) => r.participantId));
  const groups = new Map<string, R[]>();
  for (const r of rows) {
    if (!phase.divisions.test(r.group)) continue;
    groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  }
  const owner = new Map<string, { group: string; played: number }>();
  for (const [group, all] of groups) {
    // divisão de outra tabela (a outra conferência) fica de fora; um time de fora perdido no grupo, não
    const g = all.filter((r) => inTable.has(r.participantId));
    if (g.length * 2 <= all.length) continue;
    const total = played(g);
    for (const r of g) {
      const cur = owner.get(r.participantId);
      if (!cur || total > cur.played) owner.set(r.participantId, { group, played: total });
    }
  }
  // divisões incompletas (time da tabela sem divisão) dariam garantia contra um subconjunto: fica o limite seguro
  if (!table.every((r) => owner.has(r.participantId))) return null;
  const byGroup = new Map<string, string[]>();
  for (const [id, { group }] of owner) byGroup.set(group, [...(byGroup.get(group) ?? []), id]);
  return byGroup.size ? [...byGroup.values()] : null;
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
  // grupo do fornecedor → tabela; numa tabela `merge_groups` (NFL), todos os grupos dela viram um só
  const groups = new Map<string, R[]>();
  const phaseOf = new Map<string, StandingsTableRule>();
  for (const r of rows) {
    const t = standingsTableOf(competitionRules, r.group);
    if (t?.kind !== 'phase' || t.rounds) continue;
    const key = t.mergeGroups ? `${MERGED}${t.key}` : r.group;
    phaseOf.set(key, t);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [key, g] of groups) if (phaseOf.get(key)!.mergeGroups) groups.set(key, merged(g));
  const has = (id: string) => [...groups.values()].some((g) => g.some((r) => r.participantId === id));
  if (!has(homeId) || !has(awayId))
    return { rules: competitionRules, reason: 'times fora da tabela da temporada' };
  const picked = pickGroupTable(groups.values(), homeId, awayId);
  if (!picked) {
    const home = sideTable(competitionRules, groups, phaseOf, homeId, rows);
    const away = sideTable(competitionRules, groups, phaseOf, awayId, rows);
    return {
      rules: competitionRules,
      reason: 'times em grupos diferentes',
      ...(home && away ? { sides: { home, away } } : {}),
    };
  }
  const phase = phaseOfTable(groups, phaseOf, picked);
  const rules = phase.league ? { ...competitionRules, league: phase.league } : competitionRules;
  return withDivisions(phase, rules, ordered(competitionRules, phase, picked), rows);
}

/** Chave de uma tabela `merge_groups` no mapa de grupos (não colide com nome de grupo do fornecedor). */
const MERGED = '\u0000';

function phaseOfTable<R extends LeagueTableRow>(
  groups: Map<string, R[]>,
  phaseOf: Map<string, StandingsTableRule>,
  table: readonly R[],
): StandingsTableRule {
  for (const [key, g] of groups) if (g === table) return phaseOf.get(key)!;
  throw new Error('tabela fora do mapa de grupos');
}

/** A soma dos grupos de uma tabela `merge_groups`: um time em dois grupos (rótulo velho) fica no de mais jogos. */
function merged<R extends LeagueTableRow>(rows: readonly R[]): R[] {
  const best = new Map<string, R>();
  for (const r of rows) {
    const cur = best.get(r.participantId);
    if (!cur || r.played > cur.played) best.set(r.participantId, r);
  }
  return [...best.values()];
}

/**
 * Linhas da tabela na ordem de classificação. Numa tabela `merge_groups`, as posições do fornecedor são de cada
 * grupo: a ordem sai dos pontos (ou do aproveitamento, com `order: win_percentage`, como a NFL mostra no meio da
 * temporada, com folgas), a posição é 1 + quantos estão estritamente melhor, e o grupo vira o nome da tabela. O
 * motor não usa essa posição: com `tiesUnresolved`, ele a refaz pelos pontos.
 */
function ordered<R extends LeagueTableRow>(
  rules: CompetitionRules,
  phase: StandingsTableRule,
  table: readonly R[],
): R[] {
  if (!phase.mergeGroups) return [...table].sort((x, y) => x.rank - y.rank);
  const pts = (r: R) => pointsOf(r) ?? 0;
  const win = rules.standings.points.win || 1;
  const pct = (r: R) => (r.played > 0 ? pts(r) / (r.played * win) : 0);
  const score = rules.standings.order === 'win_percentage' ? pct : pts;
  const group = phase.groupName ?? phase.name.en ?? phase.name['pt-BR'];
  return [...table]
    .sort((x, y) => score(y) - score(x) || pts(y) - pts(x) || x.rank - y.rank)
    .map((r) => ({ ...r, group, rank: 1 + table.filter((o) => score(o) > score(r)).length }));
}

const pointsOf = (r: LeagueTableRow) => (r as { points?: number }).points;

/**
 * Com `standings.points_from_record`, os pontos de cada linha saem da campanha (vitórias, empates e derrotas ×
 * `points`). Linha sem campanha fica como veio.
 */
function rescored<R extends LeagueTableRow>(rules: CompetitionRules, rows: readonly R[]): readonly R[] {
  if (!rules.standings.pointsFromRecord) return rows;
  const p = rules.standings.points;
  return rows.map((r) =>
    typeof r.won === 'number' && typeof r.drawn === 'number' && typeof r.lost === 'number'
      ? { ...r, points: r.won * p.win + r.drawn * p.draw + r.lost * p.loss }
      : r,
  );
}

/** A tabela de um time entre as paralelas, se ela contar jogos contra as outras (`cross_group_matches`). */
function sideTable<R extends LeagueTableRow>(
  competitionRules: CompetitionRules,
  groups: Map<string, R[]>,
  phaseOf: Map<string, StandingsTableRule>,
  teamId: string,
  rows: readonly R[],
): LeagueSideTable<R> | null {
  let best: R[] | undefined;
  for (const g of groups.values())
    if (g.some((r) => r.participantId === teamId) && (!best || played(g) > played(best))) best = g;
  if (!best) return null;
  const phase = phaseOfTable(groups, phaseOf, best);
  if (!phase.crossGroupMatches) return null;
  const rules = phase.league ? { ...competitionRules, league: phase.league } : competitionRules;
  return withDivisions(phase, rules, ordered(competitionRules, phase, best), rows);
}

const played = (g: readonly LeagueTableRow[]) => g.reduce((sum, r) => sum + r.played, 0);

/**
 * Por que a tabela de antes de um jogo encerrado não sai do placar com este regulamento (null quando sai):
 * pênaltis no lugar do empate e bônus mudam os pontos sem aparecer no placar, e a tabela por aproveitamento não
 * é a soma de pontos que o recálculo faz. A prorrogação e o tie-break do vôlei (`points.overtime`) saem das
 * parciais (`MatchResult.overtime`), e `prepareFinishedLeagueMatch` confere os pontos (#1988). Usada pelos stakes
 * do motor e pelo montador de eventos da API.
 */
export function finishedTableBlocker(rules: Pick<CompetitionRules, 'standings'>): string | null {
  const pr = rules.standings.points;
  if (pr.bonus || pr.shootout) return 'os pontos do jogo não saem só do placar (pênaltis ou bônus)';
  if (rules.standings.order === 'win_percentage')
    return 'tabela por aproveitamento: a de antes do jogo não sai da soma de vitórias';
  if (rules.standings.pointsFromRecord)
    return 'pontos da campanha (soma de grupos sem desempate): a tabela de antes do jogo não sai da soma';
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
    const { rules, table, divisions, tiesUnresolved } = sides[side];
    if (!rules.league || (rules.league.teams !== null && table.length !== rules.league.teams)) continue;
    try {
      out.push(
        ...leagueSideStakes({
          table: table.map((r) => ({ teamId: r.participantId, points: r.points, played: r.played })),
          league: rules.league,
          points: rules.standings.points,
          side,
          teamId,
          ...(divisions ? { divisions } : {}),
          ...(tiesUnresolved ? { tiesUnresolved } : {}),
        }),
      );
    } catch (err) {
      // tabela incompatível com o regulamento (ex.: mais jogos que o previsto): sem stakes deste lado
      if (!(err instanceof LeagueInputError)) throw err;
    }
  }
  return out;
}
