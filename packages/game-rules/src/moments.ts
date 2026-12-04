/**
 * Entrada `moment` do motor de Conquistas, fatos do futebol (#1277, épico #1273). Parte pura: recebe o jogo encerrado
 * (placar, lances, participantes, registro de estado) e o torcedor (time do coração, janelas de presença) e diz se a
 * regra de momento conta. A linguagem está em `docs/gamificacao/catalogo/regras/linguagem.md` (seção 3.3).
 *
 * - **Gol válido**: `goal` ou `own_goal`, fora as cobranças da disputa de pênaltis. O gol contra vai para o time que o
 *   recebe pela convenção que reproduz o placar final (`creditedGoals`); sem nenhuma, ele não conta para fato que
 *   depende de time. Gol anulado pelo VAR não conta: o lance `var` do fornecedor que anula gol (`Goal cancelled`,
 *   `Goal Disallowed - *`) dispensa um gol do mesmo time, no máximo 5 min antes, só quando a lista tem gol a mais que
 *   o placar. O gol que o fornecedor já tirou da timeline nem chega aqui (o VAR inferido pela Galaxie só o marca).
 * - **Placar reconstruído** pela `sequence` dos gols válidos. Se não bater com o placar final, os fatos que dependem
 *   dele (`decisive`, `equalizer`, `winner`, virada) não contam: na dúvida, nada é concedido.
 * - **Presença**: `game` = assistiu pelo menos 2/3 do jogo (`watchedEnough`); `at_moment` = alguma janela cobre o
 *   instante do lance, calculado pelo início real de cada tempo confirmado pelo fornecedor no registro de estado
 *   (`periodStarts`). Sem esse início, o lance não é verificável e não conta. Fato sem minuto usa a presença `game`.
 * - **Parâmetros**: valor fora do aceito (time desconhecido, número não finito) deixa a regra sem suporte.
 * - **Time**: `any` (padrão), `favorite` (o time do coração está no jogo e é ele) ou `opponent` (o adversário dele).
 */
import { watchedEnough } from './achievements.js';
import { OTHER_MOMENT_FACTS, OTHER_MOMENT_PARAMS, factSports, otherOccurrences } from './score-moments.js';
import { RACE_SESSIONS, whereMatches, whereSupported, type WhereContext } from './where.js';

export const FOOTBALL_MOMENT_FACTS = [
  'football.goal',
  'football.hat_trick',
  'football.penalty_missed',
  'football.red_card',
  'football.var_goal_disallowed',
  'football.comeback',
  'football.result',
  'football.team_stat',
  'football.player_stat',
] as const;
export type FootballMomentFact = (typeof FOOTBALL_MOMENT_FACTS)[number];

/** Fatos que o motor avalia: os do futebol (#1277) e os de placar por período, F1 e MMA (#1278). */
export const SUPPORTED_MOMENT_FACTS: ReadonlySet<string> = new Set([
  ...FOOTBALL_MOMENT_FACTS,
  ...OTHER_MOMENT_FACTS,
]);

export type MomentPresence = 'at_moment' | 'game';
export type MomentTeam = 'any' | 'favorite' | 'opponent';

export interface MomentRule {
  input: 'moment';
  fact: string;
  params?: Record<string, unknown>;
  presence?: MomentPresence;
  where?: Record<string, unknown>;
}

export interface MatchIncident {
  sequence: number;
  minute: number | null;
  extra: number | null;
  type: string;
  detail: string | null;
  participantId: string | null;
  personId: string | null;
  /** Cobrança da disputa de pênaltis (`comments = 'penalty shootout'`): não é gol nem pênalti perdido do jogo. */
  shootout?: boolean;
}

export interface MatchStateChange {
  fromStatus?: string | null;
  toStatus: string;
  /** provider | temporal | temporal_fallback | correction | editorial */
  reason?: string | null;
  /** `payload.statusDetail` do fornecedor: 1H, HT, 2H, ET, BT, P... */
  statusDetail?: string | null;
  occurredAt: Date;
}

export interface FootballMatch {
  sport: string;
  status: string;
  /** `FT`, `AET`, `PEN`... */
  statusDetail: string | null;
  score: {
    home: number | null;
    away: number | null;
    penalty?: { home: number | null; away: number | null } | null;
    /** Parciais fora do futebol (`q1`..`q4`, `p1`..`p3`, `s1`..`s5`, `h1`/`h2`, `i1`..`i9`, `ot`, `ot2`, `so`, `extra`). */
    periods?: Record<string, { home: number | null; away: number | null } | null> | null;
    /** Beisebol (`hits`, `errors`) e AFL (`goals`, `behinds`). */
    breakdown?: Record<string, Record<string, number | null> | null> | null;
  } | null;
  /** Na F1, `position` é a classificação final e `result` traz `grid` e `pits` (`core.event_participant`). */
  participants: {
    participantId: string;
    side: string;
    position?: number | null;
    result?: Record<string, unknown> | null;
  }[];
  incidents: MatchIncident[];
  stateLog: MatchStateChange[];
  /**
   * MMA: `sport_event_detail.detail.result` (`won_type`, `round`, `minute`) e, do `summary`, `is_main` (card
   * principal), `category` e os nomes dos lutadores, mais o nome do card (`core.stage.name`): de onde saem a luta
   * principal e os rounds programados (#1703).
   */
  fight?: {
    wonType: string | null;
    round: number | null;
    minute: string | null;
    isMain?: boolean | null;
    category?: string | null;
    cardName?: string | null;
    fighters?: (string | null)[] | null;
  } | null;
  /** F1: sessão como o fornecedor manda (`sport_event_detail.summary.type`: "1st Practice", "Sprint", "Race"). */
  raceSession?: string | null;
  /** Horário marcado: o `1H` observado só vale como início do jogo até 30 min depois dele. */
  startsAt?: Date | null;
  /**
   * Futebol (#1284): estatística por time (`football_fixture.detail.statistics`, código estável de
   * `TEAM_STAT_CODES`) e por jogador (`detail.players`, `PLAYER_STAT_CODES`), cada um com o lado (`home`/`away`).
   */
  footballStats?: FootballStats | null;
}

/** Códigos de estatística de time que o fato `football.team_stat` lê (os de `@galaxie/providers`). */
export const TEAM_STAT_CODES = Object.freeze([
  'possession_pct',
  'shots_total',
  'shots_on_goal',
  'shots_off_goal',
  'shots_blocked',
  'shots_inside_box',
  'shots_outside_box',
  'xg',
  'passes_total',
  'passes_accurate',
  'pass_accuracy_pct',
  'corners',
  'fouls',
  'offsides',
  'yellow_cards',
  'red_cards',
  'saves',
] as const);

/** Códigos de estatística de jogador que o fato `football.player_stat` lê. */
export const PLAYER_STAT_CODES = Object.freeze([
  'rating',
  'minutes',
  'goals',
  'assists',
  'saves',
  'shots_total',
  'shots_on',
  'passes_key',
  'tackles',
  'penalty_saved',
] as const);

export interface FootballStats {
  teams: { side: string; stats: Record<string, number> }[];
  players: { side: string; stats: Record<string, number> }[];
}

/** O jogo encerrado como o motor de momento lê, em qualquer esporte (#1278). */
export type MomentMatch = FootballMatch;

export interface MomentFan {
  favoriteTeamId: string | null;
  /** Piloto ou lutador do coração (#1286), para `driver: favorite` e `fighter: favorite`. */
  favoritePersonId?: string | null;
  presence: { startedAt: Date; lastSeenAt: Date }[];
  /** Presença recortada ao jogo e duração real, para `presence: game`. */
  presentMs: number;
  eventMs: number;
}

/** Um acontecimento do fato: o time a que ele se refere e, quando houver, o minuto. */
export interface Occurrence {
  /** null em F1 e MMA: não há time do coração. */
  team: string | null;
  minute: number | null;
  extra: number | null;
}

const RULE_KEYS = new Set(['input', 'fact', 'params', 'presence', 'where']);
const PARAMS: Readonly<Record<FootballMomentFact, ReadonlySet<string>>> = {
  'football.goal': new Set([
    'team',
    'in_extra',
    'min_minute',
    'max_minute',
    'period',
    'detail',
    'decisive',
    'equalizer',
    'winner',
  ]),
  'football.hat_trick': new Set(['team', 'min_goals']),
  'football.penalty_missed': new Set(['team']),
  'football.red_card': new Set(['team']),
  'football.var_goal_disallowed': new Set(['team']),
  'football.comeback': new Set(['team', 'from_behind_by']),
  'football.result': new Set([
    'team',
    'side',
    'outcome',
    'extra_time',
    'penalties',
    'clean_sheet',
    'margin_min',
    'total_min',
    'scoreless',
  ]),
  'football.team_stat': new Set(['team', 'stat', 'min', 'max', 'outcome', 'clean_sheet']),
  'football.player_stat': new Set(['team', 'stat', 'min', 'max', 'min_minutes']),
};

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown) => typeof v === 'boolean';
const oneOf =
  (...values: string[]) =>
  (v: unknown) =>
    typeof v === 'string' && values.includes(v);
/** O valor aceito por parâmetro: valor fora disso deixa a regra sem suporte (inativa), em vez de contar errado. */
const PARAM_VALUE: Readonly<Record<string, (v: unknown) => boolean>> = {
  team: oneOf('any', 'favorite', 'opponent'),
  // `race.result` (#1742): lista de sessões que contam; sem o parâmetro, só a corrida
  session: (v) =>
    Array.isArray(v) && v.length > 0 && v.every((x) => (RACE_SESSIONS as readonly unknown[]).includes(x)),
  in_extra: isBool,
  // `fight.result` (#1703): terminou antes do limite; no último round programado; luta de 3 ou de 5 rounds
  finish: (v) => v === true,
  last_round: (v) => v === true,
  scheduled_rounds: (v) => v === 3 || v === 5,
  min_minute: isNum,
  max_minute: isNum,
  period: oneOf('1H', '2H', 'ET'),
  detail: oneOf('normal', 'penalty', 'own_goal'),
  decisive: isBool,
  equalizer: isBool,
  winner: isBool,
  min_goals: (v) => isNum(v) && Number.isInteger(v) && (v as number) >= 1,
  from_behind_by: (v) => isNum(v) && (v as number) >= 1,
  side: oneOf('home', 'away'),
  outcome: oneOf('win', 'draw', 'loss'),
  extra_time: isBool,
  penalties: isBool,
  clean_sheet: isBool,
  margin_min: isNum,
  total_min: isNum,
  scoreless: isBool,
  margin_max: isNum,
  overtime: isBool,
  shootout: isBool,
  shutout: isBool,
  sets: oneOf('3-0', '3-1', '3-2'),
  period_sweep: isBool,
  trailing_by_min: (v) => isNum(v) && (v as number) >= 1,
  at: oneOf('any', 'last_regular', 'before_last'),
  team_points_min: isNum,
  opponent_points_max: isNum,
  total_max: isNum,
  overtimes_min: (v) => isNum(v) && (v as number) >= 1,
  walk_off: isBool,
  stat: oneOf('hits', 'errors', 'goals', 'behinds'),
  min: (v) => isNum(v) && (v as number) >= 0,
  max: (v) => isNum(v) && (v as number) >= 0,
  round_min: isNum,
  min_minutes: (v) => Number.isInteger(v) && (v as number) >= 0,
  of: oneOf('team', 'opponent'),
  points_min: isNum,
  position_max: isNum,
  places_gained_min: isNum,
  pole_to_win: isBool,
  winner_from_grid_min: isNum,
  finishers_min: isNum,
  pits_max: isNum,
  won_type: oneOf('ko_tko', 'submission', 'decision'),
  round_max: isNum,
  minute_max: (v) => typeof v === 'string' && /^\d{1,2}:[0-5]\d$/.test(v),
  driver: oneOf('any', 'favorite'),
  fighter: oneOf('any', 'favorite'),
};
/** `period` muda de sentido por fato: tempo do futebol ou período do placar (`q4`, `p3`, `h2`, `i9`, `s5`...). */
const periodValue = (fact: string) =>
  fact.startsWith('football.')
    ? oneOf('1H', '2H', 'ET')
    : (v: unknown) => typeof v === 'string' && /^(any|last|[qphis]\d{1,2}|ot\d?|so|extra)$/.test(v);

/** `stat` muda de sentido por fato: parcial do placar (`score.breakdown`) ou estatística do futebol (#1284). */
const statValue = (fact: string) =>
  fact === 'football.team_stat'
    ? oneOf(...TEAM_STAT_CODES)
    : fact === 'football.player_stat'
      ? oneOf(...PLAYER_STAT_CODES)
      : PARAM_VALUE.stat!;

const paramValue = (fact: string, key: string) =>
  key === 'period' ? periodValue(fact) : key === 'stat' ? statValue(fact) : PARAM_VALUE[key];

/** A regra de momento é uma que o motor sabe avaliar (fato conhecido, só parâmetros conhecidos e válidos)? */
export function momentRuleSupported(rule: Record<string, unknown>): boolean {
  if (rule.input !== 'moment' || typeof rule.fact !== 'string') return false;
  if (!Object.keys(rule).every((k) => RULE_KEYS.has(k))) return false;
  if (rule.where !== undefined && !whereSupported(rule.where)) return false;
  const known = PARAMS[rule.fact as FootballMomentFact] ?? OTHER_MOMENT_PARAMS[rule.fact];
  if (!known) return false;
  if (rule.presence !== undefined && rule.presence !== 'at_moment' && rule.presence !== 'game') return false;
  const params = rule.params ?? {};
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return false;
  const p = params as Record<string, unknown>;
  // estatística do futebol: sem `stat` e sem limite, não há o que medir
  if (
    (rule.fact === 'football.team_stat' || rule.fact === 'football.player_stat') &&
    (p.stat === undefined || (p.min === undefined && p.max === undefined))
  )
    return false;
  return Object.entries(p).every(
    ([k, v]) => known.has(k) && (paramValue(rule.fact as string, k)?.(v) ?? false),
  );
}

const RED = new Set(['Red Card', 'Second Yellow card']);
/**
 * Cópia de `GOAL_CANCELLING_VAR_DETAIL` do `@galaxie/contracts` (o `@galaxie/game-rules` não depende dele): o mesmo
 * critério da linha do tempo e do core-writer, sem caixa, sem espaço nas pontas e com `canceled`/`cancelled`. O teste
 * de integração do jogo confere que as duas seguem iguais.
 */
export const GOAL_CANCELLING_VAR_DETAIL = /^goal (cancel+ed|disallowed)\b/i;
const isDisallow = (i: MatchIncident) =>
  i.type === 'var' && GOAL_CANCELLING_VAR_DETAIL.test((i.detail ?? '').trim());

/** VAR que tira um vermelho (`Red card cancelled`, 189 casos na base em 03/12, #1276). */
const isRedCancel = (i: MatchIncident) =>
  i.type === 'var' && /^red card cancel+ed\b/i.test((i.detail ?? '').trim());

/**
 * Expulsões que ficaram: sem as que o VAR cancelou. Cada VAR de vermelho cancelado tira um cartão vermelho do mesmo
 * time, de até 5 min antes ao minuto seguinte, preferindo o do mesmo jogador e, depois, o mais perto antes do VAR.
 */
export function validRedCards(incidents: readonly MatchIncident[]): MatchIncident[] {
  const reds = incidents
    .filter((i) => i.type === 'card' && RED.has(i.detail ?? '') && i.participantId)
    .sort((a, b) => a.sequence - b.sequence);
  const cancelled = new Set<MatchIncident>();
  for (const v of incidents.filter(isRedCancel).sort((a, b) => a.sequence - b.sequence)) {
    if (v.minute == null || !v.participantId) continue;
    const rank = (c: MatchIncident) =>
      (v.personId && c.personId === v.personId ? 0 : 1000) +
      (c.minute! <= v.minute! ? v.minute! - c.minute! : 100 + c.minute! - v.minute!);
    const target = reds
      .filter(
        (c) =>
          !cancelled.has(c) &&
          c.participantId === v.participantId &&
          c.minute != null &&
          c.minute <= v.minute! + 1 &&
          c.minute >= v.minute! - 5,
      )
      .sort((a, b) => rank(a) - rank(b) || b.sequence - a.sequence)[0];
    if (target) cancelled.add(target);
  }
  return reds.filter((c) => !cancelled.has(c));
}

/** Período do lance pelo minuto: 1º tempo até 45 (+acréscimo), 2º até 90, prorrogação depois. */
export function periodOf(minute: number): '1H' | '2H' | 'ET' {
  return minute <= 45 ? '1H' : minute <= 90 ? '2H' : 'ET';
}

/** Faixa de `sequence` dos lances que a Galaxie infere (gol retirado pela fonte vira VAR; ver `retracted-goals.ts`). */
export const INFERRED_SEQUENCE_BASE = 100_000;

/**
 * Gols válidos, na ordem da `sequence`: sem as cobranças da disputa de pênaltis e sem os anulados pelo VAR.
 *
 * O VAR só tira um gol da lista quando ela tem mais gols daquele time do que o placar final (`goalsBy`): quando o
 * fornecedor já retirou o gol anulado da timeline, o VAR não leva um gol bom junto. O VAR inferido pela Galaxie
 * (`sequence` ≥ 100000) nunca anula: ele marca justamente um gol que já saiu da lista. Entre os candidatos (mesmo
 * time, até 5 min antes do VAR ou no minuto seguinte), fica o do mesmo jogador e, depois, o mais perto antes do VAR.
 */
export function validGoals(
  incidents: readonly MatchIncident[],
  goalsBy?: ReadonlyMap<string, number> | null,
): MatchIncident[] {
  const goals = incidents
    .filter((i) => (i.type === 'goal' || i.type === 'own_goal') && i.participantId && !i.shootout)
    .sort((a, b) => a.sequence - b.sequence);
  const cancelled = new Set<MatchIncident>();
  const listed = (team: string) => goals.filter((g) => !cancelled.has(g) && g.participantId === team).length;
  for (const v of incidents.filter(isDisallow).sort((a, b) => a.sequence - b.sequence)) {
    if (v.minute == null || !v.participantId || v.sequence >= INFERRED_SEQUENCE_BASE) continue;
    const scored = goalsBy?.get(v.participantId);
    if (scored != null && listed(v.participantId) <= scored) continue;
    const candidates = goals.filter(
      (g) =>
        !cancelled.has(g) &&
        g.participantId === v.participantId &&
        g.minute != null &&
        g.minute <= v.minute! + 1 &&
        g.minute >= v.minute! - 5,
    );
    const rank = (g: MatchIncident) =>
      (v.personId && g.personId === v.personId ? 0 : 1000) +
      (g.minute! <= v.minute! ? v.minute! - g.minute! : 100 + g.minute! - v.minute!);
    const target = candidates.sort((a, b) => rank(a) - rank(b) || b.sequence - a.sequence)[0];
    if (target) cancelled.add(target);
  }
  return goals.filter((g) => !cancelled.has(g));
}

interface Timeline {
  home: string;
  away: string;
  /** Diferença casa − fora depois de cada gol válido, na ordem. */
  after: { goal: MatchIncident; diff: number }[];
  finalDiff: number;
  /** O placar reconstruído bate com o final (sem pênaltis). */
  consistent: boolean;
}

/**
 * Gols válidos com o gol contra já creditado ao time que o recebe. O `participant_id` do gol contra pode ser o time
 * beneficiado ou o do jogador que marcou contra (as duas convenções aparecem; ver `ownGoalCountsForOpponent` na
 * timeline da API): vale a que reproduz o placar final, e a de sempre quando as duas reproduzem. Se nenhuma
 * reproduz e há gol contra, o lado do gol contra fica ambíguo: ele sai da lista (null) e o placar não fecha.
 */
export function creditedGoals(match: FootballMatch): { goals: MatchIncident[]; consistent: boolean } | null {
  const home = match.participants.find((p) => p.side === 'home')?.participantId;
  const away = match.participants.find((p) => p.side === 'away')?.participantId;
  if (!home || !away || match.score?.home == null || match.score?.away == null) return null;
  const goalsBy = new Map([
    [home, match.score.home],
    [away, match.score.away],
  ]);
  const flip = (id: string | null) => (id === home ? away : id === away ? home : id);
  const attempt = (flipped: boolean) => {
    const incidents = flipped
      ? match.incidents.map((i) =>
          i.type === 'own_goal' ? { ...i, participantId: flip(i.participantId) } : i,
        )
      : match.incidents;
    const goals = validGoals(incidents, goalsBy);
    const h = goals.filter((g) => g.participantId === home).length;
    const a = goals.filter((g) => g.participantId === away).length;
    return { goals, exact: h === match.score!.home && a === match.score!.away };
  };
  const asIs = attempt(false);
  if (asIs.exact) return { goals: asIs.goals, consistent: true };
  const hasOwnGoal = match.incidents.some((i) => i.type === 'own_goal' && !i.shootout);
  if (!hasOwnGoal) return { goals: asIs.goals, consistent: false };
  const flipped = attempt(true);
  if (flipped.exact) return { goals: flipped.goals, consistent: true };
  return { goals: asIs.goals.filter((g) => g.type !== 'own_goal'), consistent: false };
}

function timeline(match: FootballMatch): Timeline | null {
  const credited = creditedGoals(match);
  if (!credited) return null;
  const home = match.participants.find((p) => p.side === 'home')!.participantId;
  const away = match.participants.find((p) => p.side === 'away')!.participantId;
  let diff = 0;
  const after: Timeline['after'] = [];
  for (const g of credited.goals) {
    if (g.participantId === home) diff++;
    else if (g.participantId === away) diff--;
    else continue;
    after.push({ goal: g, diff });
  }
  return {
    home,
    away,
    after,
    finalDiff: match.score!.home! - match.score!.away!,
    consistent: credited.consistent,
  };
}

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function occurrences(
  rule: MomentRule,
  match: FootballMatch,
  favoritePersonId: string | null = null,
): Occurrence[] {
  // os fatos comuns de time, no futebol, são os do futebol (a virada pela sequência dos gols, o resultado com AET/PEN)
  if (match.sport === 'football' && rule.fact === 'game.result') {
    const { overtime, shutout, ...rest } = rule.params ?? {};
    const params: Record<string, unknown> = { ...rest };
    if (overtime !== undefined) params.extra_time = overtime;
    if (shutout !== undefined) params.clean_sheet = shutout;
    return occurrences({ ...rule, fact: 'football.result', params }, match);
  }
  if (match.sport === 'football' && rule.fact === 'game.comeback') {
    const { trailing_by_min, ...rest } = rule.params ?? {};
    return occurrences(
      { ...rule, fact: 'football.comeback', params: { ...rest, from_behind_by: num(trailing_by_min, 1) } },
      match,
    );
  }
  if (!rule.fact.startsWith('football.')) return otherOccurrences(rule, match, favoritePersonId);
  const p = rule.params ?? {};
  const inc = match.incidents;
  const at = (i: MatchIncident): Occurrence => ({ team: i.participantId!, minute: i.minute, extra: i.extra });
  switch (rule.fact as FootballMomentFact) {
    case 'football.goal': {
      const tl = timeline(match);
      if (!tl) return [];
      const needsScore = p.decisive !== undefined || p.equalizer !== undefined || p.winner !== undefined;
      if (needsScore && !tl.consistent) return [];
      const out: Occurrence[] = [];
      tl.after.forEach(({ goal: g, diff }, idx) => {
        const minute = g.minute ?? -1;
        const extra = g.extra ?? 0;
        const detail = g.type === 'own_goal' ? 'own_goal' : g.detail === 'Penalty' ? 'penalty' : 'normal';
        if (p.detail !== undefined && p.detail !== detail) return;
        if (p.in_extra !== undefined) {
          const inExtra = extra > 0 && (minute === 45 || minute >= 90);
          if (p.in_extra !== inExtra) return;
        }
        if (p.min_minute !== undefined && minute < num(p.min_minute, 0)) return;
        if (p.max_minute !== undefined && minute > num(p.max_minute, 999)) return;
        if (p.period !== undefined && (g.minute == null || periodOf(minute) !== p.period)) return;
        // do ponto de vista do time do gol: +1 = casa
        const s = g.participantId === tl.home ? 1 : -1;
        const before = (diff - s) * s;
        const now = diff * s;
        const final = tl.finalDiff * s;
        const laterSigns = tl.after.slice(idx + 1).map((x) => sign(x.diff * s));
        if (p.equalizer !== undefined && p.equalizer !== (now === 0 && before < 0)) return;
        if (p.winner !== undefined) {
          const isWinner = before === 0 && now > 0 && final > 0 && laterSigns.every((x) => x > 0);
          if (p.winner !== isWinner) return;
        }
        if (p.decisive !== undefined) {
          const isDecisive =
            sign(now) !== sign(before) &&
            sign(now) === sign(final) &&
            final >= 0 &&
            laterSigns.every((x) => x === sign(final));
          if (p.decisive !== isDecisive) return;
        }
        out.push(at(g));
      });
      return out;
    }
    case 'football.hat_trick': {
      const min = num(p.min_goals, 3);
      const byPerson = new Map<string, MatchIncident[]>();
      for (const g of creditedGoals(match)?.goals ?? []) {
        if (g.type !== 'goal' || !g.personId) continue;
        byPerson.set(g.personId, [...(byPerson.get(g.personId) ?? []), g]);
      }
      return [...byPerson.values()].filter((gs) => gs.length >= min).map((gs) => at(gs[min - 1]!));
    }
    case 'football.penalty_missed':
      return inc.filter((i) => i.type === 'penalty_missed' && i.participantId && !i.shootout).map(at);
    case 'football.red_card':
      return validRedCards(inc).map(at);
    case 'football.var_goal_disallowed':
      return inc.filter((i) => isDisallow(i) && i.participantId).map(at);
    case 'football.comeback': {
      const tl = timeline(match);
      if (!tl || !tl.consistent) return [];
      const k = num(p.from_behind_by, 2);
      const out: Occurrence[] = [];
      for (const [team, s] of [
        [tl.home, 1],
        [tl.away, -1],
      ] as const) {
        if (tl.finalDiff * s <= 0) continue;
        const worst = Math.min(0, ...tl.after.map((x) => x.diff * s));
        if (worst > -k) continue;
        // o instante é o gol que pôs o time na frente pela última vez
        const lead = [...tl.after]
          .reverse()
          .find((x, i, arr) => x.diff * s > 0 && (arr[i + 1]?.diff ?? 0) * s <= 0);
        out.push({ team, minute: lead?.goal.minute ?? null, extra: lead?.goal.extra ?? null });
      }
      return out;
    }
    case 'football.result': {
      const tl = timeline(match);
      if (!tl) return [];
      const pens = match.statusDetail === 'PEN';
      const pen = match.score?.penalty;
      const out: Occurrence[] = [];
      for (const [team, side, s] of [
        [tl.home, 'home', 1],
        [tl.away, 'away', -1],
      ] as const) {
        const margin = tl.finalDiff * s;
        const own = s > 0 ? match.score!.home! : match.score!.away!;
        const against = s > 0 ? match.score!.away! : match.score!.home!;
        let outcome: 'win' | 'draw' | 'loss' = margin > 0 ? 'win' : margin < 0 ? 'loss' : 'draw';
        if (pens && margin === 0) {
          if (pen?.home == null || pen?.away == null) continue;
          const pm = (pen.home - pen.away) * s;
          outcome = pm > 0 ? 'win' : pm < 0 ? 'loss' : 'draw';
        }
        if (p.side !== undefined && p.side !== side) continue;
        if (p.outcome !== undefined && p.outcome !== outcome) continue;
        if (p.extra_time !== undefined && p.extra_time !== (match.statusDetail === 'AET' || pens)) continue;
        if (p.penalties !== undefined && p.penalties !== pens) continue;
        if (p.clean_sheet !== undefined && p.clean_sheet !== (against === 0)) continue;
        if (p.margin_min !== undefined && Math.abs(margin) < num(p.margin_min, 0)) continue;
        // `margin_max` só chega pelo `game.result` (jogo decidido por até N)
        if (p.margin_max !== undefined && Math.abs(margin) > num(p.margin_max, 999)) continue;
        if (p.total_min !== undefined && own + against < num(p.total_min, 0)) continue;
        if (p.scoreless !== undefined && p.scoreless !== (own + against === 0)) continue;
        out.push({ team, minute: null, extra: null });
      }
      return out;
    }
    case 'football.team_stat': {
      const stats = match.footballStats?.teams;
      if (!stats?.length) return [];
      const stat = String(p.stat);
      // resultado e gol zerado pelo mesmo cálculo do `football.result`
      const results =
        p.outcome !== undefined || p.clean_sheet !== undefined
          ? new Set(
              occurrences(
                {
                  ...rule,
                  fact: 'football.result',
                  params: {
                    ...(p.outcome !== undefined ? { outcome: p.outcome } : {}),
                    ...(p.clean_sheet !== undefined ? { clean_sheet: p.clean_sheet } : {}),
                  },
                },
                match,
              ).map((o) => o.team),
            )
          : null;
      const out: Occurrence[] = [];
      for (const t of stats) {
        const team = sideTeam(match, t.side);
        const v = t.stats[stat];
        if (!team || !inRange(v, p)) continue;
        if (results && !results.has(team)) continue;
        out.push({ team, minute: null, extra: null });
      }
      return out;
    }
    case 'football.player_stat': {
      const players = match.footballStats?.players;
      if (!players?.length) return [];
      const stat = String(p.stat);
      const minMinutes = num(p.min_minutes, 0);
      const out: Occurrence[] = [];
      for (const pl of players) {
        const team = sideTeam(match, pl.side);
        if (!team || !inRange(pl.stats[stat], p)) continue;
        if (minMinutes > 0 && num(pl.stats.minutes, 0) < minMinutes) continue;
        out.push({ team, minute: null, extra: null });
      }
      return out;
    }
  }
  return [];
}

/** Time do lado (`home`/`away`) pelos participantes do jogo. */
const sideTeam = (match: FootballMatch, side: string) =>
  match.participants.find((x) => x.side === side)?.participantId ?? null;

/** Valor medido dentro de `min`/`max` (estatística ausente nunca conta). */
const inRange = (v: number | undefined, p: Record<string, unknown>) =>
  typeof v === 'number' &&
  Number.isFinite(v) &&
  (p.min === undefined || v >= num(p.min, Infinity)) &&
  (p.max === undefined || v <= num(p.max, -Infinity));

/** Atraso máximo do apito para aceitar o `1H` observado como início do jogo (o mesmo da timeline da API). */
const FIRST_HALF_GRACE_MS = 30 * 60_000;

/**
 * Início de cada tempo pelo log de estados, como `periodAnchors` da timeline da API: só a transição que é de fato a
 * fronteira do período, confirmada pelo fornecedor (nunca a `temporal`) e com o `statusDetail` do tempo: `1H` saindo
 * de antes do jogo e perto do horário marcado, `2H` e `ET` saindo de um intervalo (a 2ª `ET` é o 2º tempo da
 * prorrogação). Se o Live Poller pegou o jogo já no meio, a primeira observação não é o início e o tempo fica sem âncora.
 */
export function periodStarts(match: Pick<FootballMatch, 'stateLog' | 'startsAt'>): {
  first: Date | null;
  second: Date | null;
  extraFirst: Date | null;
  extraSecond: Date | null;
} {
  const log = [...match.stateLog].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const observed = (detail: string, from: (string | null)[], nth = 0) =>
    log.filter(
      (l) =>
        l.toStatus === 'live' &&
        l.reason != null &&
        l.reason !== 'temporal' &&
        l.reason !== 'temporal_fallback' &&
        (l.statusDetail ?? '').toUpperCase() === detail &&
        from.includes(l.fromStatus ?? null) &&
        (detail !== '1H' ||
          !match.startsAt ||
          l.occurredAt.getTime() <= match.startsAt.getTime() + FIRST_HALF_GRACE_MS),
    )[nth]?.occurredAt ?? null;
  return {
    first: observed('1H', [null, 'scheduled', 'starting']),
    second: observed('2H', ['break']),
    extraFirst: observed('ET', ['break'], 0),
    extraSecond: observed('ET', ['break'], 1),
  };
}

/**
 * Instante (início do minuto) de um lance do futebol, pelo início real do tempo dele (`periodStarts`). Null quando
 * falta a âncora daquele tempo: a Conquista `at_moment` não conta sem saber quando foi o lance.
 */
export function minuteToInstant(
  match: Pick<FootballMatch, 'stateLog' | 'startsAt'>,
  minute: number,
  extra: number | null,
): Date | null {
  const starts = periodStarts(match);
  const [base, first] =
    minute <= 45
      ? [starts.first, 1]
      : minute <= 90
        ? [starts.second, 46]
        : minute <= 105
          ? [starts.extraFirst, 91]
          : [starts.extraSecond, 106];
  if (!base) return null;
  const offsetMin = minute - first + (extra ?? 0);
  return new Date(base.getTime() + Math.max(0, offsetMin) * 60_000);
}

/** Folga entre o relógio do jogo e o da presença (o minuto do fornecedor não é exato). */
const PRESENCE_SLACK_MS = 90_000;

function presentAt(fan: MomentFan, instant: Date): boolean {
  const t = instant.getTime() + 30_000; // meio do minuto
  return fan.presence.some(
    (w) => w.startedAt.getTime() <= t + PRESENCE_SLACK_MS && w.lastSeenAt.getTime() >= t - PRESENCE_SLACK_MS,
  );
}

/**
 * A regra de momento conta para este torcedor neste jogo? Uma vez por jogo, por mais que o fato se repita (a
 * idempotência por Perfil, Conquista e jogo fica no banco).
 */
export function momentMatches(
  rule: MomentRule,
  match: FootballMatch,
  fan: MomentFan,
  context?: WhereContext,
): boolean {
  if (!momentRuleSupported(rule as unknown as Record<string, unknown>)) return false;
  if (match.status !== 'finished' || !factSports(rule.fact).has(match.sport)) return false;
  if (!whereMatches(rule.where, context)) return false;
  const team = (rule.params?.team ?? 'any') as MomentTeam;
  const ids = match.participants.map((p) => p.participantId);
  let allowed: Set<string>;
  if (team === 'any') allowed = new Set(ids);
  else {
    if (!fan.favoriteTeamId || !ids.includes(fan.favoriteTeamId)) return false;
    allowed =
      team === 'favorite'
        ? new Set([fan.favoriteTeamId])
        : new Set(ids.filter((i) => i !== fan.favoriteTeamId));
  }
  const watched = watchedEnough(fan.presentMs, fan.eventMs);
  const presence = rule.presence ?? 'game';
  return occurrences(rule, match, fan.favoritePersonId ?? null).some((o) => {
    if (o.team === null ? team !== 'any' : !allowed.has(o.team)) return false;
    if (presence === 'game' || o.minute == null) return watched;
    const instant = minuteToInstant(match, o.minute, o.extra);
    return instant !== null && presentAt(fan, instant);
  });
}
