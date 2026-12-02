/**
 * Entrada `moment` do motor de Conquistas, fatos do futebol (#1277, épico #1273). Parte pura: recebe o jogo encerrado
 * (placar, lances, participantes, registro de estado) e o torcedor (time do coração, janelas de presença) e diz se a
 * regra de momento conta. A linguagem está em `docs/gamificacao/catalogo/regras/linguagem.md` (seção 3.3).
 *
 * - **Gol válido**: `goal` ou `own_goal` (no `own_goal` o `participant_id` é o time beneficiado, que recebe o gol). Gol
 *   anulado pelo VAR não conta: cada lance `var` que anula gol (`Goal cancelled`, `Goal Disallowed - *`, inclusive o
 *   inferido pelo core-writer) dispensa um gol do mesmo time, no máximo 5 min antes. O gol que o fornecedor já tirou
 *   da timeline nem chega aqui.
 * - **Placar reconstruído** pela `sequence` dos gols válidos. Se não bater com o placar final, os fatos que dependem
 *   dele (`decisive`, `equalizer`, `winner`, virada) não contam: na dúvida, nada é concedido.
 * - **Presença**: `game` = assistiu pelo menos 2/3 do jogo (`watchedEnough`); `at_moment` = alguma janela cobre o
 *   instante do lance, calculado pelo início real de cada tempo no registro de estado. Sem esse início, o lance não é
 *   verificável e não conta. Fato sem minuto (resultado) usa a presença `game`.
 * - **Time**: `any` (padrão), `favorite` (o time do coração está no jogo e é ele) ou `opponent` (o adversário dele).
 */
import { watchedEnough } from './achievements.js';
import { OTHER_MOMENT_FACTS, OTHER_MOMENT_PARAMS, factSports, otherOccurrences } from './score-moments.js';
import { whereMatches, whereSupported, type WhereContext } from './where.js';

export const FOOTBALL_MOMENT_FACTS = [
  'football.goal',
  'football.hat_trick',
  'football.penalty_missed',
  'football.red_card',
  'football.var_goal_disallowed',
  'football.comeback',
  'football.result',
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
}

export interface MatchStateChange {
  toStatus: string;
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
  /** MMA: `sport_event_detail.detail.result` (`won_type`, `round`, `minute`). */
  fight?: { wonType: string | null; round: number | null; minute: string | null } | null;
}

/** O jogo encerrado como o motor de momento lê, em qualquer esporte (#1278). */
export type MomentMatch = FootballMatch;

export interface MomentFan {
  favoriteTeamId: string | null;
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
};

/** A regra de momento é uma que o motor sabe avaliar (fato conhecido, só parâmetros conhecidos)? */
export function momentRuleSupported(rule: Record<string, unknown>): boolean {
  if (rule.input !== 'moment' || typeof rule.fact !== 'string') return false;
  if (!Object.keys(rule).every((k) => RULE_KEYS.has(k))) return false;
  if (rule.where !== undefined && !whereSupported(rule.where)) return false;
  const known = PARAMS[rule.fact as FootballMomentFact] ?? OTHER_MOMENT_PARAMS[rule.fact];
  if (!known) return false;
  if (rule.presence !== undefined && rule.presence !== 'at_moment' && rule.presence !== 'game') return false;
  const params = rule.params ?? {};
  if (typeof params !== 'object' || Array.isArray(params)) return false;
  return Object.keys(params as object).every((k) => known.has(k));
}

const RED = new Set(['Red Card', 'Second Yellow card']);
const isDisallow = (i: MatchIncident) =>
  i.type === 'var' && !!i.detail && (i.detail === 'Goal cancelled' || i.detail.startsWith('Goal Disallowed'));

/** Período do lance pelo minuto: 1º tempo até 45 (+acréscimo), 2º até 90, prorrogação depois. */
export function periodOf(minute: number): '1H' | '2H' | 'ET' {
  return minute <= 45 ? '1H' : minute <= 90 ? '2H' : 'ET';
}

/** Gols válidos, na ordem da `sequence`, sem os anulados pelo VAR. */
export function validGoals(incidents: readonly MatchIncident[]): MatchIncident[] {
  const goals = incidents
    .filter((i) => (i.type === 'goal' || i.type === 'own_goal') && i.participantId)
    .sort((a, b) => a.sequence - b.sequence);
  const cancelled = new Set<MatchIncident>();
  for (const v of incidents.filter(isDisallow)) {
    if (v.minute == null || !v.participantId) continue;
    // o gol anulado é do mesmo time, até 5 min antes do VAR (ou no mesmo minuto); cada VAR dispensa um gol só
    const candidates = goals.filter(
      (g) =>
        !cancelled.has(g) &&
        g.participantId === v.participantId &&
        g.minute != null &&
        g.minute <= v.minute! + 1 &&
        g.minute >= v.minute! - 5,
    );
    const target = candidates.sort(
      (a, b) => Math.abs(a.minute! - v.minute!) - Math.abs(b.minute! - v.minute!),
    )[0];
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

function timeline(match: FootballMatch): Timeline | null {
  const home = match.participants.find((p) => p.side === 'home')?.participantId;
  const away = match.participants.find((p) => p.side === 'away')?.participantId;
  if (!home || !away || match.score?.home == null || match.score?.away == null) return null;
  let diff = 0;
  let h = 0;
  let a = 0;
  const after: Timeline['after'] = [];
  for (const g of validGoals(match.incidents)) {
    if (g.participantId === home) {
      diff++;
      h++;
    } else if (g.participantId === away) {
      diff--;
      a++;
    } else continue;
    after.push({ goal: g, diff });
  }
  return {
    home,
    away,
    after,
    finalDiff: match.score.home - match.score.away,
    consistent: h === match.score.home && a === match.score.away,
  };
}

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function occurrences(rule: MomentRule, match: FootballMatch): Occurrence[] {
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
  if (!rule.fact.startsWith('football.')) return otherOccurrences(rule, match);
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
      for (const g of validGoals(inc)) {
        if (g.type !== 'goal' || !g.personId) continue;
        byPerson.set(g.personId, [...(byPerson.get(g.personId) ?? []), g]);
      }
      return [...byPerson.values()].filter((gs) => gs.length >= min).map((gs) => at(gs[min - 1]!));
    }
    case 'football.penalty_missed':
      return inc.filter((i) => i.type === 'penalty_missed' && i.participantId).map(at);
    case 'football.red_card':
      return inc.filter((i) => i.type === 'card' && RED.has(i.detail ?? '') && i.participantId).map(at);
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
  }
  return [];
}

/**
 * Instante (início do minuto) de um lance do futebol, pelo início real de cada tempo: o 1º `live`, o `live` depois
 * do 1º intervalo e o `live` depois do 2º (prorrogação). Null quando falta o início daquele tempo.
 */
export function minuteToInstant(
  stateLog: readonly MatchStateChange[],
  minute: number,
  extra: number | null,
): Date | null {
  const log = [...stateLog].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const starts: Date[] = [];
  let sawBreak = true;
  for (const s of log) {
    if (s.toStatus === 'live' && sawBreak) {
      starts.push(s.occurredAt);
      sawBreak = false;
    } else if (s.toStatus === 'break') sawBreak = true;
  }
  const period = minute <= 45 ? 0 : minute <= 90 ? 1 : 2;
  const base = starts[period];
  if (!base) return null;
  const offsetMin = minute - [1, 46, 91][period]! + (extra ?? 0);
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
  return occurrences(rule, match).some((o) => {
    if (o.team === null ? team !== 'any' : !allowed.has(o.team)) return false;
    if (presence === 'game' || o.minute == null) return watched;
    const instant = minuteToInstant(match.stateLog, o.minute, o.extra);
    return instant !== null && presentAt(fan, instant);
  });
}
