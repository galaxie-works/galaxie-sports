/**
 * Fatos de momento fora do futebol (#1278, épico #1273; linguagem, seção 3.3): placar por período dos esportes de
 * time (`score.*`, `game.*`, `baseball.no_hitter`), Fórmula 1 (`race.result`) e MMA (`fight.result`). Todos são de fim
 * de jogo: a presença é sempre `game` (2/3 do jogo).
 *
 * - **Períodos**: as chaves do contrato por esporte. Os regulares vêm na ordem (`q1`..`q4`, `p1`..`p3`, `h1`/`h2`,
 *   `i1`..`i9`, `s1`..`s5`), depois a prorrogação (`ot`, `ot2`...; `extra` no beisebol). O `so` (shootout) não é
 *   período de placar.
 * - **Placar acumulado**: a soma dos períodos até ali; no vôlei, os sets vencidos até ali. Se a soma não bater com o
 *   placar final (aceitando o +1 do shootout para quem venceu), os fatos de período não contam: na dúvida, nada.
 * - **Virada `at: last_regular`**: estava atrás ao entrar no último período regular (o 4º quarto, o 3º período, o 2º
 *   tempo, a 9ª entrada) e venceu. É o sentido das Conquistas do Catálogo ("virada no último quarto").
 * - **`period_sweep`**: venceu cada período regular; período empatado não é varrido.
 */
import type { FootballMatch, MomentRule, Occurrence } from './moments.js';
import { raceSessionOf } from './where.js';

/** Esportes de placar por período e os períodos regulares de cada um, na ordem. */
const REGULAR: Readonly<Record<string, readonly string[]>> = {
  basketball: ['q1', 'q2', 'q3', 'q4'],
  nba: ['q1', 'q2', 'q3', 'q4'],
  'american-football': ['q1', 'q2', 'q3', 'q4'],
  afl: ['q1', 'q2', 'q3', 'q4'],
  hockey: ['p1', 'p2', 'p3'],
  handball: ['h1', 'h2'],
  rugby: ['h1', 'h2'],
  baseball: ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8', 'i9'],
  volleyball: ['s1', 's2', 's3', 's4', 's5'],
};
export const PERIOD_SPORTS: ReadonlySet<string> = new Set(Object.keys(REGULAR));
/** Esportes com `score.breakdown`: beisebol (`hits`, `errors`) e AFL (`goals`, `behinds`). */
const BREAKDOWN_SPORTS: ReadonlySet<string> = new Set(['baseball', 'afl']);
const TEAM_SPORTS: ReadonlySet<string> = new Set(['football', ...PERIOD_SPORTS]);
/** Esportes com algum fato de momento: a varredura de momento só olha jogos deles. */
export const MOMENT_SPORTS: readonly string[] = [...TEAM_SPORTS, 'formula-1', 'mma'].sort();

export const OTHER_MOMENT_FACTS = [
  'score.result',
  'score.comeback',
  'score.period',
  'game.result',
  'game.comeback',
  'baseball.no_hitter',
  'race.result',
  'fight.result',
] as const;

export const OTHER_MOMENT_PARAMS: Readonly<Record<string, ReadonlySet<string>>> = {
  'score.result': new Set([
    'team',
    'side',
    'outcome',
    'overtime',
    'shootout',
    'margin_min',
    'margin_max',
    'total_min',
    'shutout',
    'sets',
    'period_sweep',
    // #1284
    'team_points_min',
    'opponent_points_max',
    'total_max',
    'overtimes_min',
    'walk_off',
  ]),
  'score.breakdown': new Set(['team', 'stat', 'min', 'max', 'of']),
  'score.comeback': new Set(['team', 'trailing_by_min', 'at']),
  'score.period': new Set(['team', 'period', 'points_min', 'margin_min', 'shutout']),
  'game.result': new Set([
    'team',
    'side',
    'outcome',
    'overtime',
    'margin_min',
    'margin_max',
    'shutout',
    'total_min',
  ]),
  'game.comeback': new Set(['team', 'trailing_by_min']),
  'baseball.no_hitter': new Set(['team']),
  'race.result': new Set([
    'position_max',
    'places_gained_min',
    'pole_to_win',
    'winner_from_grid_min',
    'finishers_min',
    'pits_max',
    'driver',
    'session',
  ]),
  'fight.result': new Set([
    'won_type',
    'round_max',
    'minute_max',
    'round_min',
    'fighter',
    'finish',
    'last_round',
    'scheduled_rounds',
  ]),
};

/** Esportes em que o fato existe. */
export function factSports(fact: string): ReadonlySet<string> {
  if (fact.startsWith('football.')) return new Set(['football']);
  if (fact === 'score.breakdown') return BREAKDOWN_SPORTS;
  if (fact.startsWith('score.')) return PERIOD_SPORTS;
  if (fact.startsWith('game.')) return TEAM_SPORTS;
  if (fact === 'baseball.no_hitter') return new Set(['baseball']);
  if (fact === 'race.result') return new Set(['formula-1']);
  if (fact === 'fight.result') return new Set(['mma']);
  return new Set();
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

interface Period {
  key: string;
  home: number;
  away: number;
  regular: boolean;
}

interface Board {
  sport: string;
  home: string;
  away: string;
  final: { home: number; away: number };
  /** Regulares na ordem, depois a prorrogação; sem o `so`. */
  periods: Period[];
  /** O placar dos períodos bate com o final? */
  consistent: boolean;
  overtime: boolean;
  shootout: boolean;
}

const OT_RE = /^ot(\d*)$/;

/** `statusDetail` final de jogo que passou do tempo normal (prorrogação, pênaltis, shootout), fora do futebol. */
const EXTRA_TIME_STATUS: ReadonlySet<string> = new Set(['OT', 'AOT', 'ET', 'AET', 'PT', 'AP', 'PEN']);

function board(match: FootballMatch): Board | null {
  const regular = REGULAR[match.sport];
  const s = match.score;
  const home = match.participants.find((p) => p.side === 'home')?.participantId;
  const away = match.participants.find((p) => p.side === 'away')?.participantId;
  if (!regular || !s || !isNum(s.home) || !isNum(s.away) || !home || !away) return null;
  const raw = s.periods ?? {};
  const val = (k: string) => {
    const v = raw[k];
    if (!v) return null;
    if (isNum(v.home) && isNum(v.away)) return { home: v.home, away: v.away };
    // beisebol: a casa que já vence não rebate a 9ª ("X" no placar): 0 corridas
    if (match.sport === 'baseball' && k === 'i9' && isNum(v.away) && v.home == null)
      return { home: 0, away: v.away };
    return null;
  };
  const periods: Period[] = [];
  for (const k of regular) {
    const v = val(k);
    if (v) periods.push({ key: k, ...v, regular: true });
  }
  const ots = Object.keys(raw)
    .filter((k) => OT_RE.test(k))
    .sort((a, b) => Number(a.slice(2) || 1) - Number(b.slice(2) || 1));
  for (const k of [...ots, 'extra']) {
    const v = val(k);
    if (v) periods.push({ key: k, ...v, regular: false });
  }
  const so = val('so');
  const final = { home: s.home, away: s.away };
  let consistent: boolean;
  if (match.sport === 'volleyball') {
    const sets = periods.reduce(
      (acc, p) => ({
        home: acc.home + (p.home > p.away ? 1 : 0),
        away: acc.away + (p.away > p.home ? 1 : 0),
      }),
      { home: 0, away: 0 },
    );
    consistent = sets.home === final.home && sets.away === final.away;
  } else {
    const sum = periods.reduce((acc, p) => ({ home: acc.home + p.home, away: acc.away + p.away }), {
      home: 0,
      away: 0,
    });
    const exact = sum.home === final.home && sum.away === final.away;
    // shootout: o vencedor leva +1 no placar final
    const shootoutWin =
      !!so &&
      sum.home === sum.away &&
      ((final.home === sum.home + 1 && final.away === sum.away) ||
        (final.away === sum.away + 1 && final.home === sum.home));
    const allRegular = periods.filter((p) => p.regular).length === regular.length;
    consistent = allRegular && (exact || shootoutWin);
  }
  if (match.sport === 'volleyball') consistent = consistent && periods.length >= 3;
  return {
    sport: match.sport,
    home,
    away,
    final,
    periods,
    consistent,
    overtime: periods.some((p) => !p.regular) || !!so,
    shootout: !!so,
  };
}

/** Placar acumulado ao fim de cada período (no vôlei, sets vencidos), do ponto de vista da casa. */
function cumulative(b: Board): { key: string; regular: boolean; diff: number }[] {
  let h = 0;
  let a = 0;
  return b.periods.map((p) => {
    if (b.sport === 'volleyball') {
      if (p.home > p.away) h += 1;
      else if (p.away > p.home) a += 1;
    } else {
      h += p.home;
      a += p.away;
    }
    return { key: p.key, regular: p.regular, diff: h - a };
  });
}

const sides = (b: Board) =>
  [
    [b.home, 'home', 1],
    [b.away, 'away', -1],
  ] as const;

function scoreResult(p: Record<string, unknown>, b: Board, overtime: boolean): Occurrence[] {
  const out: Occurrence[] = [];
  const needsPeriods = p.period_sweep !== undefined;
  if (needsPeriods && !b.consistent) return [];
  for (const [team, side, s] of sides(b)) {
    const own = s > 0 ? b.final.home : b.final.away;
    const against = s > 0 ? b.final.away : b.final.home;
    const margin = own - against;
    const outcome = margin > 0 ? 'win' : margin < 0 ? 'loss' : 'draw';
    if (p.side !== undefined && p.side !== side) continue;
    if (p.outcome !== undefined && p.outcome !== outcome) continue;
    if (p.overtime !== undefined && p.overtime !== overtime) continue;
    if (p.shootout !== undefined && p.shootout !== b.shootout) continue;
    if (p.margin_min !== undefined && Math.abs(margin) < num(p.margin_min, 0)) continue;
    if (p.margin_max !== undefined && Math.abs(margin) > num(p.margin_max, Infinity)) continue;
    if (p.total_min !== undefined && own + against < num(p.total_min, 0)) continue;
    if (p.shutout !== undefined && p.shutout !== (against === 0)) continue;
    if (p.sets !== undefined && (b.sport !== 'volleyball' || p.sets !== `${own}-${against}`)) continue;
    if (p.period_sweep !== undefined) {
      const regular = b.periods.filter((x) => x.regular);
      const swept = regular.length > 0 && regular.every((x) => (x.home - x.away) * s > 0);
      if (p.period_sweep !== swept) continue;
    }
    if (p.team_points_min !== undefined && own < num(p.team_points_min, 0)) continue;
    if (p.opponent_points_max !== undefined && against > num(p.opponent_points_max, Infinity)) continue;
    if (p.total_max !== undefined && own + against > num(p.total_max, Infinity)) continue;
    if (p.overtimes_min !== undefined) {
      const overtimes = b.periods.filter((x) => !x.regular).length;
      if (overtimes < num(p.overtimes_min, 0)) continue;
    }
    if (p.walk_off !== undefined && p.walk_off !== walkOff(b, side)) continue;
    out.push({ team, minute: null, extra: null });
  }
  return out;
}

/**
 * Walk-off (beisebol): o mandante venceu marcando na última entrada jogada sem estar na frente quando entrou para rebater. Só com o
 * placar por entrada consistente; o visitante nunca tem walk-off.
 */
function walkOff(b: Board, side: 'home' | 'away'): boolean {
  if (b.sport !== 'baseball' || side !== 'home' || !b.consistent) return false;
  if (b.final.home <= b.final.away) return false;
  const last = b.periods[b.periods.length - 1];
  if (!last || last.home <= 0 || b.periods.length < 2) return false;
  // a casa rebate depois do visitante: o que conta é o placar quando ela entra para rebater na última entrada (o dela
  // até a anterior contra o final do visitante, que já pode ter virado ou empatado no começo da entrada)
  return b.final.home - last.home <= b.final.away;
}

/** `score.breakdown`: estatística do time no `breakdown` do placar (beisebol `hits`/`errors`, AFL `goals`/`behinds`). */
function scoreBreakdown(p: Record<string, unknown>, match: FootballMatch, b: Board): Occurrence[] {
  const bd = match.score?.breakdown;
  if (!bd || typeof p.stat !== 'string') return [];
  const out: Occurrence[] = [];
  for (const [team, side, s] of sides(b)) {
    // `of`: de quem é a estatística, do time (`team`, padrão) ou do adversário (`opponent`)
    const whose = p.of === 'opponent' ? (s > 0 ? 'away' : 'home') : side;
    const v = bd[whose]?.[p.stat];
    if (!isNum(v)) continue;
    if (p.min !== undefined && v < num(p.min, 0)) continue;
    if (p.max !== undefined && v > num(p.max, Infinity)) continue;
    out.push({ team, minute: null, extra: null });
  }
  return out;
}

function scoreComeback(p: Record<string, unknown>, b: Board): Occurrence[] {
  if (!b.consistent) return [];
  const k = num(p.trailing_by_min, 1);
  const cum = cumulative(b);
  const regular = cum.filter((c) => c.regular);
  const out: Occurrence[] = [];
  for (const [team, , s] of sides(b)) {
    const finalMargin = (b.final.home - b.final.away) * s;
    if (finalMargin <= 0) continue;
    let deficits: number[];
    if (p.at === 'last_regular') {
      // ao entrar no último período regular: o fim do penúltimo
      const before = regular[regular.length - 2];
      deficits = before ? [before.diff * s] : [];
    } else if (p.at === 'before_last') {
      // ao entrar no último período jogado (a 10ª entrada, a prorrogação...): o fim do anterior
      const before = cum[cum.length - 2];
      deficits = before ? [before.diff * s] : [];
    } else {
      // ao fim de qualquer período antes do último
      deficits = cum.slice(0, -1).map((c) => c.diff * s);
    }
    if (deficits.some((d) => d <= -k)) out.push({ team, minute: null, extra: null });
  }
  return out;
}

function scorePeriod(p: Record<string, unknown>, b: Board): Occurrence[] {
  const regular = b.periods.filter((x) => x.regular);
  const want = (p.period ?? 'any') as string;
  const candidates =
    want === 'any'
      ? b.periods
      : want === 'last'
        ? regular.slice(-1)
        : b.periods.filter((x) => x.key === want);
  const out: Occurrence[] = [];
  for (const [team, , s] of sides(b)) {
    const hit = candidates.some((x) => {
      const own = s > 0 ? x.home : x.away;
      const against = s > 0 ? x.away : x.home;
      if (p.points_min !== undefined && own < num(p.points_min, 0)) return false;
      if (p.margin_min !== undefined && own - against < num(p.margin_min, 0)) return false;
      if (p.shutout !== undefined && p.shutout !== (against === 0)) return false;
      return true;
    });
    if (hit) out.push({ team, minute: null, extra: null });
  }
  return out;
}

function noHitter(match: FootballMatch, b: Board): Occurrence[] {
  const bd = match.score?.breakdown;
  if (!bd) return [];
  const out: Occurrence[] = [];
  for (const [team, , s] of sides(b)) {
    const opponentHits = (s > 0 ? bd.away : bd.home)?.hits;
    if (opponentHits === 0) out.push({ team, minute: null, extra: null });
  }
  return out;
}

const UNCLASSIFIED: ReadonlySet<string> = new Set(['DNF', 'NC', 'DSQ', 'EX']);

interface Driver {
  id: string;
  position: number | null;
  grid: number | null;
  pits: number | null;
}

function raceResult(
  p: Record<string, unknown>,
  match: FootballMatch,
  favoritePersonId: string | null,
): Occurrence[] {
  // só a sessão pedida conta (padrão: a corrida); treino, classificação e sprint têm classificação própria (#1742)
  const sessions = Array.isArray(p.session) ? p.session : [p.session ?? 'race'];
  const session = raceSessionOf(match.raceSession);
  if (!session || !sessions.includes(session)) return [];
  // DNF, NC, DSQ e EX chegam com posição (a ordem de exibição do F1DB), mas não terminaram classificados
  const drivers: Driver[] = match.participants.map((x) => ({
    id: x.participantId,
    position:
      isNum(x.position) && !UNCLASSIFIED.has(String(x.result?.position_text ?? '').toUpperCase())
        ? x.position
        : null,
    grid: isNum(x.result?.grid) && (x.result!.grid as number) > 0 ? (x.result!.grid as number) : null,
    pits: isNum(x.result?.pits) ? (x.result!.pits as number) : null,
  }));
  const winners = drivers.filter((d) => d.position === 1);
  if (winners.length !== 1) return [];
  const winner = winners[0]!;
  // `driver: favorite` (#1286): o piloto do coração correu e é dele a posição; os parâmetros do vencedor pedem que ele
  // tenha vencido
  const favorite = p.driver === 'favorite' ? drivers.find((d) => d.id === favoritePersonId) : undefined;
  if (p.driver === 'favorite') {
    if (!favorite || favorite.position === null) return [];
    const winnerParams =
      p.pole_to_win !== undefined || p.winner_from_grid_min !== undefined || p.pits_max !== undefined;
    if (winnerParams && favorite !== winner) return [];
  }
  if (p.pole_to_win !== undefined && p.pole_to_win !== (winner.grid === 1)) return [];
  if (
    p.winner_from_grid_min !== undefined &&
    (winner.grid === null || winner.grid < num(p.winner_from_grid_min, 0))
  )
    return [];
  if (p.pits_max !== undefined && (winner.pits === null || winner.pits > num(p.pits_max, 0))) return [];
  if (
    p.finishers_min !== undefined &&
    drivers.filter((d) => d.position !== null).length < num(p.finishers_min, 0)
  )
    return [];
  if (p.position_max !== undefined || p.places_gained_min !== undefined) {
    const someone = (favorite ? [favorite] : drivers).some(
      (d) =>
        d.position !== null &&
        (p.position_max === undefined || d.position <= num(p.position_max, 0)) &&
        (p.places_gained_min === undefined ||
          (d.grid !== null && d.grid - d.position >= num(p.places_gained_min, 0))),
    );
    if (!someone) return [];
  }
  return [{ team: null, minute: null, extra: null }];
}

/**
 * `won_type` do fornecedor na regra. Valores reais da base (03/12, #1276): `KO`, `TKO - Dr` (interrupção médica),
 * `SUB`, `S Dec`, `M Dec`, `Points`.
 */
export function fightWonType(raw: string | null): 'ko_tko' | 'submission' | 'decision' | null {
  const t = (raw ?? '').trim().toLowerCase();
  if (['ko', 'tko', 'ko/tko'].includes(t) || /^t?ko\b/.test(t)) return 'ko_tko';
  if (['sub', 'submission'].includes(t)) return 'submission';
  if (['points', 'dec', 'u dec', 's dec', 'm dec', 'decision'].includes(t) || t.includes('decision'))
    return 'decision';
  return null;
}

const clock = (mss: string): number | null => {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(mss.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const foldName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Luta principal da noite (#1703): `is_main` só diz que a luta está no card principal; a principal é a dele cujos
 * dois sobrenomes estão no nome do card ("UFC Fight Night: Ankalaev vs. Walker"), a mesma regra de
 * `mmaCardPlacement` nos provedores. Sem o nome do card ou dos lutadores, null.
 */
export function mmaIsMainEvent(
  isMain: boolean | null | undefined,
  cardName: string | null | undefined,
  fighters: readonly (string | null | undefined)[] | null | undefined,
): boolean | null {
  if (isMain == null) return null;
  if (!isMain) return false;
  const card = foldName((cardName ?? '').split(':').slice(1).join(':'));
  const surnames = (fighters ?? []).map((n) =>
    foldName(n ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .at(-1),
  );
  if (!card || surnames.length !== 2 || surnames.some((s) => !s)) return null;
  return surnames.every((s) => card.includes(s!));
}

/**
 * Rounds programados de uma luta de MMA (#1703). O fornecedor não manda o número: no UFC, a luta principal da noite
 * e a de cinturão têm 5 rounds; as outras, 3. Sem saber se é a principal (e sem cinturão na categoria), null.
 */
export function mmaScheduledRounds(
  mainEvent: boolean | null | undefined,
  category: string | null | undefined,
): number | null {
  if (/\btitle\b/i.test(category ?? '')) return 5;
  if (mainEvent == null) return null;
  return mainEvent ? 5 : 3;
}

function fightResult(
  p: Record<string, unknown>,
  match: FootballMatch,
  favoritePersonId: string | null,
): Occurrence[] {
  const f = match.fight;
  if (!f) return [];
  // `fighter: favorite` (#1286): o lutador do coração venceu a luta (`result.winner` do participante)
  if (
    p.fighter === 'favorite' &&
    !match.participants.some((x) => x.participantId === favoritePersonId && x.result?.winner === true)
  )
    return [];
  const type = fightWonType(f.wonType);
  if (!type) return [];
  if (p.won_type !== undefined && p.won_type !== type) return [];
  if (p.round_max !== undefined && (f.round === null || f.round > num(p.round_max, 0))) return [];
  if (p.round_min !== undefined && (f.round === null || f.round < num(p.round_min, 0))) return [];
  // `finish` (#1703): terminou antes do limite (KO/TKO ou finalização), não na decisão dos juízes
  if (p.finish === true && type === 'decision') return [];
  if (p.scheduled_rounds !== undefined || p.last_round === true) {
    const scheduled = mmaScheduledRounds(mmaIsMainEvent(f.isMain, f.cardName, f.fighters), f.category);
    if (scheduled === null) return [];
    if (p.scheduled_rounds !== undefined && scheduled !== num(p.scheduled_rounds, 0)) return [];
    if (p.last_round === true && f.round !== scheduled) return [];
  }
  if (p.minute_max !== undefined) {
    const limit = typeof p.minute_max === 'string' ? clock(p.minute_max) : null;
    const at = f.minute ? clock(f.minute) : null;
    if (limit === null || at === null || at > limit) return [];
  }
  return [{ team: null, minute: null, extra: null }];
}

/** Ocorrências dos fatos fora do futebol. O `game.*` do futebol é resolvido em `moments.ts`. */
export function otherOccurrences(
  rule: MomentRule,
  match: FootballMatch,
  favoritePersonId: string | null = null,
): Occurrence[] {
  const p = rule.params ?? {};
  if (rule.fact === 'race.result') return raceResult(p, match, favoritePersonId);
  if (rule.fact === 'fight.result') return fightResult(p, match, favoritePersonId);
  const b = board(match);
  if (!b) return [];
  switch (rule.fact) {
    case 'score.result':
      return scoreResult(p, b, b.overtime);
    case 'game.result':
      // o fato comum inclui os pênaltis e o shootout pelo status final: no handebol decidido nos pênaltis (`AP`) o
      // fornecedor só manda os dois tempos regulares
      return scoreResult(p, b, b.overtime || EXTRA_TIME_STATUS.has((match.statusDetail ?? '').toUpperCase()));
    case 'score.comeback':
      return scoreComeback(p, b);
    case 'game.comeback':
      return scoreComeback({ ...p, at: 'any' }, b);
    case 'score.period':
      return b.consistent ? scorePeriod(p, b) : [];
    case 'score.breakdown':
      return scoreBreakdown(p, match, b);
    case 'baseball.no_hitter':
      return noHitter(match, b);
  }
  return [];
}
