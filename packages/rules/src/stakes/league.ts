import type { LeagueRules, PointsRule, Zone, ZoneKind } from '../config/types.js';
import type { TeamId } from '../standings/types.js';
import { makeStake, type Stake, type StakeSide } from './codes.js';

/**
 * Matemática de pontos corridos (liga, grupo ou fase de liga).
 *
 * Os limites são **seguros**: um time só é dado como campeão/rebaixado/classificado quando
 * nenhuma combinação de resultados restantes muda isso, contando empate em pontos como
 * ameaça (critérios de desempate futuros são desconhecidos). Por isso `bestRank`/`worstRank`
 * delimitam um superconjunto das posições alcançáveis, e "possível" é condição necessária.
 */

export interface LeagueTeamInput {
  teamId: TeamId;
  points: number;
  played: number;
}

export interface Fixture {
  homeId: TeamId;
  awayId: TeamId;
}

export interface LeagueOutlookInput {
  /** Tabela atual, na ordem de classificação (rank = índice + 1). */
  table: readonly LeagueTeamInput[];
  league: LeagueRules;
  points?: PointsRule;
  /** Calendário restante; sem ele, usa `league.matchesPerTeam − played`. */
  remainingFixtures?: readonly Fixture[];
  /**
   * Times de cada divisão da tabela, para as zonas com `division` (NHL, MLB). Sem elas, essas zonas ficam no
   * limite seguro: garantida só entre os `spots + wildcards` primeiros da tabela, e nunca impossível.
   */
  divisions?: readonly (readonly TeamId[])[];
  /**
   * A ordem da tabela não desempata times com os mesmos pontos (tabela montada pela soma de grupos, NFL): entre
   * times encerrados com os mesmos pontos, cada um pode terminar à frente do outro.
   */
  tiesUnresolved?: boolean;
}

export type ZoneStatus = 'clinched' | 'possible' | 'impossible';

export interface TeamOutlook {
  teamId: TeamId;
  rank: number;
  points: number;
  played: number;
  remaining: number;
  maxPoints: number;
  /** Melhor e pior posição ainda matematicamente possíveis (limites seguros). */
  bestRank: number;
  worstRank: number;
  /** null quando a tabela não define campeão. */
  champion: boolean | null;
  titlePossible: boolean | null;
  /**
   * Zonas boas (vaga, acesso): clinched = garante ao menos esta zona; possible = ainda alcança.
   * Zonas ruins (rebaixamento, eliminação): clinched = confirmado nela ou abaixo; impossible = a salvo.
   */
  zones: { zone: string; kind: ZoneKind; status: ZoneStatus }[];
}

export class LeagueInputError extends Error {
  override readonly name = 'LeagueInputError';
}

const DEFAULT_POINTS: PointsRule = { win: 3, draw: 1, loss: 0 };
const BAD_KINDS: ReadonlySet<ZoneKind> = new Set(['relegation', 'relegation_playoff', 'elimination']);

export function isBadZone(zone: Zone): boolean {
  return BAD_KINDS.has(zone.kind);
}

interface TeamState {
  teamId: TeamId;
  rank: number;
  points: number;
  played: number;
  remaining: number;
  maxPoints: number;
}

type Result = 'W' | 'D' | 'L';
const RESULTS: readonly Result[] = ['W', 'D', 'L'];
const INVERSE: Record<Result, Result> = { W: 'L', D: 'D', L: 'W' };

/**
 * Pontos possíveis de um jogo por resultado (#1490). No futebol cada resultado vale um número só; fora dele a
 * vitória pode valer menos (prorrogação do hóquei, 3 a 2 do vôlei), a derrota mais, e o rúgbi soma bônus. Os
 * limites continuam seguros: a vitória de X conta o mínimo dela, e o adversário que ameaça conta o máximo.
 */
interface PointsModel {
  results: readonly Result[];
  range: Record<Result, { min: number; max: number }>;
  /** O máximo que um time soma num jogo. */
  max: number;
}

export function pointsModel(pr: PointsRule): PointsModel {
  const bonus = pr.bonus ?? { win: 0, draw: 0, loss: 0 };
  const ot = pr.overtime;
  const range: Record<Result, { min: number; max: number }> = {
    W: { min: Math.min(pr.win, ot?.win ?? pr.win), max: Math.max(pr.win, ot?.win ?? pr.win) + bonus.win },
    // empate decidido nos pênaltis (Leagues Cup): vale shootout.loss ou shootout.win no lugar de `draw`
    D: pr.shootout
      ? { min: pr.shootout.loss, max: pr.shootout.win + bonus.draw }
      : { min: pr.draw, max: pr.draw + bonus.draw },
    L: {
      min: Math.min(pr.loss, ot?.loss ?? pr.loss),
      max: Math.max(pr.loss, ot?.loss ?? pr.loss) + bonus.loss,
    },
  };
  const results = pr.draws === false ? RESULTS.filter((r) => r !== 'D') : RESULTS;
  return { results, range, max: Math.max(...results.map((r) => range[r].max)) };
}

function buildStates(input: LeagueOutlookInput): Map<TeamId, TeamState> {
  const pm = pointsModel(input.points ?? DEFAULT_POINTS);
  const remainingByTeam = new Map<TeamId, number>();
  if (input.remainingFixtures) {
    for (const f of input.remainingFixtures) {
      for (const id of [f.homeId, f.awayId]) remainingByTeam.set(id, (remainingByTeam.get(id) ?? 0) + 1);
    }
  }
  const states = new Map<TeamId, TeamState>();
  input.table.forEach((t, i) => {
    if (states.has(t.teamId)) throw new LeagueInputError(`Time ${t.teamId} repetido na tabela.`);
    let remaining: number;
    if (input.remainingFixtures) remaining = remainingByTeam.get(t.teamId) ?? 0;
    else if (input.league.matchesPerTeam !== null) remaining = input.league.matchesPerTeam - t.played;
    else {
      throw new LeagueInputError(
        'Sem calendário restante, o regulamento precisa de league.matches_per_team.',
      );
    }
    if (remaining < 0) {
      throw new LeagueInputError(`Time ${t.teamId} tem mais jogos (${t.played}) do que o regulamento prevê.`);
    }
    states.set(t.teamId, {
      teamId: t.teamId,
      // sem desempate, os mesmos pontos dão a mesma posição (1 + quantos têm mais pontos)
      rank: input.tiesUnresolved ? 1 + input.table.filter((o) => o.points > t.points).length : i + 1,
      points: t.points,
      played: t.played,
      remaining,
      maxPoints: t.points + remaining * pm.max,
    });
  });
  for (const id of remainingByTeam.keys()) {
    if (!states.has(id)) throw new LeagueInputError(`Jogo restante com time fora da tabela: ${id}.`);
  }
  return states;
}

/** `o` termina, com certeza, à frente de `x`? (empate final entre times encerrados usa a tabela atual). */
function certainlyAbove(o: TeamState, x: TeamState): boolean {
  if (o.points > x.maxPoints) return true;
  return o.remaining === 0 && x.remaining === 0 && o.points === x.points && o.rank < x.rank;
}

/**
 * `o` pode terminar à frente de (ou empatado com) `x`? Entre encerrados com os mesmos pontos, decide a posição;
 * na mesma posição (tabela sem desempate), sim.
 */
function possiblyAbove(o: TeamState, x: TeamState): boolean {
  if (o.remaining === 0 && x.remaining === 0 && o.points === x.points) return o.rank <= x.rank;
  return o.maxPoints >= x.points;
}

interface RankBounds {
  best: number;
  worst: number;
}

function rankBounds(x: TeamState, states: Map<TeamId, TeamState>): RankBounds {
  let above = 0;
  let threats = 0;
  for (const o of states.values()) {
    if (o.teamId === x.teamId) continue;
    if (certainlyAbove(o, x)) above++;
    if (possiblyAbove(o, x)) threats++;
  }
  return { best: 1 + above, worst: 1 + threats };
}

/** A divisão de X (zonas com `division`) e, por divisão, quantos times certamente terminam à frente dele. */
interface DivisionView {
  /** Os times da divisão de X, com os estados da tabela. */
  own: Map<TeamId, TeamState>;
  /** Times certamente à frente de X em cada divisão da tabela. */
  aboveBy: number[];
}

/** null sem divisões ou com X fora de todas. */
function divisionOf(
  x: TeamState,
  states: Map<TeamId, TeamState>,
  divisions: LeagueOutlookInput['divisions'],
): DivisionView | null {
  const ids = divisions?.find((d) => d.includes(x.teamId));
  if (!divisions || !ids) return null;
  const own = new Map<TeamId, TeamState>();
  for (const id of ids) {
    const s = states.get(id);
    if (s) own.set(id, s);
  }
  const aboveBy = divisions.map(
    (d) =>
      d.filter((id) => {
        const o = states.get(id);
        return o !== undefined && o.teamId !== x.teamId && certainlyAbove(o, x);
      }).length,
  );
  return { own, aboveBy };
}

/**
 * Zona por divisão + wildcard.
 * - Garantida: entre os `spots` primeiros da divisão, ou entre os `spots + wildcards` primeiros da tabela (fora
 *   das vagas da divisão, há `spots` da própria divisão à frente, que já são vagas de divisão, e no máximo
 *   `wildcards − 1` dos demais).
 * - Impossível: fora dos `spots` da divisão e com pelo menos `wildcards` times sem vaga de divisão certamente à
 *   frente. Em cada divisão, dos que certamente terminam à frente, no máximo `spots` têm vaga de divisão; os
 *   demais disputam o wildcard à frente dele. Sem a contagem por divisão, vale a da tabela inteira (à frente, mais
 *   que as vagas de divisão e os wildcards).
 * - Sem a divisão, nunca impossível: o líder de uma divisão fraca entra de qualquer posição da tabela.
 */
function divisionZoneStatus(
  zone: Zone,
  conf: RankBounds,
  div: RankBounds | null,
  aboveBy: readonly number[] | null,
): ZoneStatus {
  const { spots, wildcards } = zone.division!;
  if ((div && div.worst <= spots) || conf.worst <= spots + wildcards) return 'clinched';
  if (!div || div.best <= spots) return 'possible';
  const blocked = aboveBy ? aboveBy.reduce((sum, n) => sum + Math.max(0, n - spots), 0) : 0;
  if (blocked >= wildcards || conf.best > zone.to) return 'impossible';
  return 'possible';
}

function zoneStatus(
  zone: Zone,
  best: number,
  worst: number,
  div: RankBounds | null = null,
  aboveBy: readonly number[] | null = null,
): ZoneStatus {
  if (isBadZone(zone)) return best >= zone.from ? 'clinched' : worst >= zone.from ? 'possible' : 'impossible';
  if (zone.division) return divisionZoneStatus(zone, { best, worst }, div, aboveBy);
  return worst <= zone.to ? 'clinched' : best <= zone.to ? 'possible' : 'impossible';
}

function outlookOf(
  x: TeamState,
  states: Map<TeamId, TeamState>,
  league: LeagueRules,
  division: DivisionView | null = null,
): TeamOutlook {
  const { best: bestRank, worst: worstRank } = rankBounds(x, states);
  const div = division ? rankBounds(x, division.own) : null;
  return {
    teamId: x.teamId,
    rank: x.rank,
    points: x.points,
    played: x.played,
    remaining: x.remaining,
    maxPoints: x.maxPoints,
    bestRank,
    worstRank,
    champion: league.title ? worstRank === 1 : null,
    titlePossible: league.title ? bestRank === 1 : null,
    zones: league.zones.map((z) => ({
      zone: z.id,
      kind: z.kind,
      status: zoneStatus(z, bestRank, worstRank, div, division?.aboveBy ?? null),
    })),
  };
}

/** Situação matemática de cada time: pontos máximos, posições alcançáveis, título e zonas. */
export function analyzeLeague(input: LeagueOutlookInput): TeamOutlook[] {
  const states = buildStates(input);
  return [...states.values()].map((x) =>
    outlookOf(x, states, input.league, divisionOf(x, states, input.divisions)),
  );
}

// ─── projeção de uma rodada ──────────────────────────────────────────────────────────────────────

/** O que um resultado soma: no mínimo `dpMin`, e quanto o teto de pontos do time cai (`dmax` ≤ 0). */
interface Delta {
  dpMin: number;
  dmax: number;
}

function delta(r: Result, pm: PointsModel): Delta {
  return { dpMin: pm.range[r].min, dmax: pm.range[r].max - pm.max };
}

/** Unidade independente da rodada: um jogo (dois times) ou um time de rodada desconhecida. */
type Unit = { kind: 'pair'; homeId: TeamId; awayId: TeamId } | { kind: 'single'; teamId: TeamId };

/**
 * Indicador por adversário `o` dado o estado projetado de X:
 * - threat: `o` ainda pode terminar empatado ou à frente de X;
 * - above: `o` certamente termina à frente de X.
 */
type Indicator = 'threat' | 'above';

interface RoundModel {
  states: Map<TeamId, TeamState>;
  units: Unit[];
  pm: PointsModel;
}

function indicator(kind: Indicator, o: TeamState, d: Delta, xp: number, xmax: number): number {
  if (kind === 'threat') return o.maxPoints + d.dmax >= xp ? 1 : 0;
  return o.points + d.dpMin > xmax ? 1 : 0;
}

/** Contagem extrema (máxima ou mínima) do indicador sobre todos os resultados da rodada, com X fixo. */
function extremeCount(
  model: RoundModel,
  x: TeamState,
  xResult: Result,
  kind: Indicator,
  mode: 'max' | 'min',
): number {
  const xd = delta(xResult, model.pm);
  const xp = x.points + xd.dpMin;
  const xmax = x.maxPoints + xd.dmax;
  const pick = mode === 'max' ? Math.max : Math.min;
  const zero: Delta = { dpMin: 0, dmax: 0 };
  const covered = new Set<TeamId>([x.teamId]);
  let total = 0;
  for (const u of model.units) {
    if (u.kind === 'pair') {
      covered.add(u.homeId);
      covered.add(u.awayId);
      if (u.homeId === x.teamId || u.awayId === x.teamId) {
        const opp = model.states.get(u.homeId === x.teamId ? u.awayId : u.homeId)!;
        total += indicator(kind, opp, delta(INVERSE[xResult], model.pm), xp, xmax);
        continue;
      }
      const h = model.states.get(u.homeId)!;
      const a = model.states.get(u.awayId)!;
      total += pick(
        ...model.pm.results.map(
          (r) =>
            indicator(kind, h, delta(r, model.pm), xp, xmax) +
            indicator(kind, a, delta(INVERSE[r], model.pm), xp, xmax),
        ),
      );
    } else {
      if (u.teamId === x.teamId) continue;
      covered.add(u.teamId);
      const o = model.states.get(u.teamId)!;
      total += pick(...model.pm.results.map((r) => indicator(kind, o, delta(r, model.pm), xp, xmax)));
    }
  }
  for (const o of model.states.values()) {
    if (!covered.has(o.teamId)) total += indicator(kind, o, zero, xp, xmax);
  }
  return total;
}

/** "X termina entre os K primeiros" para todo (forall) ou algum (exists) resultado dos demais jogos. */
function topK(model: RoundModel, x: TeamState, r: Result, k: number, q: 'forall' | 'exists'): boolean {
  return extremeCount(model, x, r, 'threat', q === 'forall' ? 'max' : 'min') <= k - 1;
}

/** "X termina na posição `from` ou abaixo" para todo/algum resultado dos demais jogos. */
function atOrBelow(
  model: RoundModel,
  x: TeamState,
  r: Result,
  from: number,
  q: 'forall' | 'exists',
): boolean {
  return extremeCount(model, x, r, 'above', q === 'forall' ? 'min' : 'max') >= from - 1;
}

function buildRoundModel(
  states: Map<TeamId, TeamState>,
  pm: PointsModel,
  match: Fixture,
  nextRound: readonly Fixture[] | undefined,
): RoundModel {
  const seen = new Set<TeamId>();
  const units: Unit[] = [];
  const addPair = (f: Fixture) => {
    for (const id of [f.homeId, f.awayId]) {
      const s = states.get(id);
      if (!s) throw new LeagueInputError(`Jogo da rodada com time fora da tabela: ${id}.`);
      if (s.remaining < 1) throw new LeagueInputError(`Time ${id} não tem jogos restantes.`);
      if (seen.has(id)) throw new LeagueInputError(`Time ${id} aparece duas vezes na mesma rodada.`);
      seen.add(id);
    }
    units.push({ kind: 'pair', homeId: f.homeId, awayId: f.awayId });
  };
  const sameMatch = (f: Fixture) =>
    (f.homeId === match.homeId && f.awayId === match.awayId) ||
    (f.homeId === match.awayId && f.awayId === match.homeId);
  addPair(match);
  if (nextRound) {
    for (const f of nextRound) if (!sameMatch(f)) addPair(f);
  } else {
    // Rodada desconhecida: qualquer time com jogos restantes pode vencer, empatar ou perder.
    for (const s of states.values()) {
      if (!seen.has(s.teamId) && s.remaining > 0) units.push({ kind: 'single', teamId: s.teamId });
    }
  }
  return { states, units, pm };
}

/**
 * A rodada vista de dentro de uma divisão: só os times dela; jogo contra time de fora vira time de rodada
 * desconhecida (o adversário não está na conta), jogo entre dois de fora some.
 */
function divisionRoundModel(model: RoundModel, division: Map<TeamId, TeamState>): RoundModel {
  const units: Unit[] = [];
  for (const u of model.units) {
    if (u.kind === 'single') {
      if (division.has(u.teamId)) units.push(u);
      continue;
    }
    const home = division.has(u.homeId);
    const away = division.has(u.awayId);
    if (home && away) units.push(u);
    else if (home) units.push({ kind: 'single', teamId: u.homeId });
    else if (away) units.push({ kind: 'single', teamId: u.awayId });
  }
  return { states: division, units, pm: model.pm };
}

// ─── stakes de uma partida de liga ───────────────────────────────────────────────────────────────

export interface LeagueMatchInput extends LeagueOutlookInput {
  homeId: TeamId;
  awayId: TeamId;
  /** Jogos da mesma rodada (aumenta a precisão de can_clinch / can_be_relegated). */
  nextRound?: readonly Fixture[];
  /**
   * Inclui códigos de mera possibilidade (in_title_race, can_qualify_for_*, at_risk_of_*,
   * safe_from_relegation). Padrão: só na reta final (jogos restantes ≤ max(3, ¼ da fase)).
   */
  includePossibilities?: boolean;
}

function possibilityWindow(league: LeagueRules, remaining: number): boolean {
  const quarter = league.matchesPerTeam === null ? 3 : Math.ceil(league.matchesPerTeam / 4);
  return remaining <= Math.max(3, quarter);
}

function sideStakes(
  side: StakeSide,
  x: TeamState,
  model: RoundModel,
  input: Pick<LeagueMatchInput, 'league' | 'includePossibilities' | 'divisions'>,
): Stake[] {
  const { league } = input;
  const division = divisionOf(x, model.states, input.divisions);
  const outlook = outlookOf(x, model.states, league, division);
  const divModel = division ? divisionRoundModel(model, division.own) : null;
  const teams = model.states.size;
  const out: Stake[] = [];
  const showPossible = input.includePossibilities ?? possibilityWindow(league, x.remaining);
  // sem empate no esporte, não há "com o empate"; "a menos que vença" e "se perder" viram a mesma coisa
  const draws = model.pm.results.includes('D');
  const anyResult = (k: number) => model.pm.results.some((r) => topK(model, x, r, k, 'exists'));
  // X garante a zona com o resultado `r`. Na zona por divisão, basta uma das duas portas: os `spots` da divisão
  // ou os `spots + wildcards` primeiros da tabela (para todo resultado, cada porta sozinha é condição suficiente)
  const reaches = (z: Zone, r: Result, q: 'forall' | 'exists') =>
    z.division
      ? (divModel !== null && topK(divModel, x, r, z.division.spots, q)) ||
        topK(model, x, r, z.division.spots + z.division.wildcards, q)
      : topK(model, x, r, z.to, q);
  const status = (z: Zone) => outlook.zones.find((o) => o.zone === z.id)!.status;

  // Título.
  if (league.title) {
    if (outlook.champion) out.push(makeStake(side, 'mathematically_champion'));
    else if (outlook.titlePossible) {
      if (draws && topK(model, x, 'D', 1, 'forall')) out.push(makeStake(side, 'clinches_title_with_draw'));
      else if (topK(model, x, 'W', 1, 'forall')) out.push(makeStake(side, 'clinches_title_with_win'));
      else if (anyResult(1)) out.push(makeStake(side, 'can_clinch_title'));
      else if (showPossible) out.push(makeStake(side, 'in_title_race'));
    }
  }

  // Zonas boas: a melhor garantida e a melhor ainda em disputa.
  const good = league.zones.filter((z) => !isBadZone(z)).sort((a, b) => a.to - b.to);
  const guaranteed = good.find((z) => status(z) === 'clinched');
  if (guaranteed) out.push(makeStake(side, 'qualifies_for_zone', { zone: guaranteed.id }));
  const better = good.filter((z) => (guaranteed ? z.to < guaranteed.to : true) && status(z) !== 'impossible');
  const clinchable = better.find((z) => model.pm.results.some((r) => reaches(z, r, 'exists')));
  if (clinchable) {
    if (draws && reaches(clinchable, 'D', 'forall'))
      out.push(makeStake(side, 'clinches_zone_with_draw', { zone: clinchable.id }));
    else if (reaches(clinchable, 'W', 'forall'))
      out.push(makeStake(side, 'clinches_zone_with_win', { zone: clinchable.id }));
    else out.push(makeStake(side, 'can_clinch_zone', { zone: clinchable.id }));
  }
  const target = better[0];
  if (target && showPossible && target.id !== clinchable?.id) {
    out.push(makeStake(side, 'can_qualify_for_zone', { zone: target.id }));
  }

  // Zonas ruins: rebaixamento e eliminação (a de playoff de rebaixamento só descreve a tabela).
  for (const zone of league.zones) {
    if (zone.kind !== 'relegation' && zone.kind !== 'elimination') continue;
    const rel = zone.kind === 'relegation';
    const status = outlook.zones.find((z) => z.zone === zone.id)!.status;
    if (status === 'clinched') {
      out.push(makeStake(side, rel ? 'mathematically_relegated' : 'mathematically_eliminated'));
      continue;
    }
    if (status === 'impossible') {
      if (rel && showPossible && x.rank > teams / 2) out.push(makeStake(side, 'safe_from_relegation'));
      continue;
    }
    if (draws && atOrBelow(model, x, 'D', zone.from, 'forall')) {
      out.push(makeStake(side, rel ? 'relegated_unless_wins' : 'eliminated_unless_wins'));
    } else if (atOrBelow(model, x, 'L', zone.from, 'forall')) {
      out.push(makeStake(side, rel ? 'relegated_if_loses' : 'eliminated_if_loses'));
    } else if (atOrBelow(model, x, 'L', zone.from, 'exists')) {
      out.push(makeStake(side, rel ? 'can_be_relegated' : 'can_be_eliminated'));
    } else if (showPossible) {
      out.push(makeStake(side, rel ? 'at_risk_of_relegation' : 'at_risk_of_elimination'));
    }
    if (rel) {
      // Permanência é ficar acima da repescagem de rebaixamento também, quando o regulamento tem uma
      // (Top 14: o 13º joga o barrage; Bundesliga: o 16º joga contra o 3º da 2. Bundesliga).
      const barrage = league.zones.filter((z) => z.kind === 'relegation_playoff' && z.from < zone.from);
      const safeTop = Math.min(zone.from, ...barrage.map((z) => z.from)) - 1;
      if (draws && topK(model, x, 'D', safeTop, 'forall'))
        out.push(makeStake(side, 'secures_safety_with_draw'));
      else if (topK(model, x, 'W', safeTop, 'forall')) out.push(makeStake(side, 'secures_safety_with_win'));
      else if (anyResult(safeTop)) out.push(makeStake(side, 'can_secure_safety'));
    }
  }
  return out;
}

/**
 * Stakes de uma partida de pontos corridos (liga, grupo, fase de liga) para os dois lados,
 * a partir da tabela atual e do regulamento. Determinístico; nenhum texto livre.
 */
export function leagueMatchStakes(input: LeagueMatchInput): Stake[] {
  if (input.homeId === input.awayId) throw new LeagueInputError('Mandante e visitante devem ser diferentes.');
  const states = buildStates(input);
  const pm = pointsModel(input.points ?? DEFAULT_POINTS);
  const model = buildRoundModel(states, pm, { homeId: input.homeId, awayId: input.awayId }, input.nextRound);
  const out: Stake[] = [];
  for (const [side, id] of [
    ['home', input.homeId],
    ['away', input.awayId],
  ] as const) {
    out.push(...sideStakes(side, states.get(id)!, model, input));
  }
  return out;
}

export interface LeagueSideInput extends LeagueOutlookInput {
  /** O lado do time na partida. */
  side: StakeSide;
  teamId: TeamId;
  includePossibilities?: boolean;
}

/**
 * Stakes de um lado só, quando o adversário é de outra tabela que conta o jogo (partida entre conferências da
 * NBA, `cross_group_matches`): o resultado muda só os pontos deste time aqui. A rodada fica desconhecida (os
 * outros jogos dela também podem ser entre tabelas), que é o limite seguro.
 */
export function leagueSideStakes(input: LeagueSideInput): Stake[] {
  const states = buildStates(input);
  const x = states.get(input.teamId);
  if (!x) throw new LeagueInputError(`Time ${input.teamId} fora da tabela.`);
  if (x.remaining < 1) throw new LeagueInputError(`Time ${input.teamId} não tem jogos restantes.`);
  const pm = pointsModel(input.points ?? DEFAULT_POINTS);
  const units: Unit[] = [...states.values()]
    .filter((s) => s.remaining > 0)
    .map((s) => ({ kind: 'single', teamId: s.teamId }));
  return sideStakes(input.side, x, { states, units, pm }, input);
}
