/**
 * Lances do futebol americano, do hóquei e da AFL (`core.sport_event_detail.detail.events`) no formato da timeline
 * (#2709, #2704). Lógica pura: quem lê o banco e resolve os IDs é o detail.ts.
 */
import type { TimelineIncident, TimelineKind, TimelinePerson } from '@galaxie/contracts';
import type { GameEvent, GameEventKind } from '@galaxie/providers';
import type { TeamRef } from './timeline.js';

/** Esportes cujos lances vêm do espelho do jogo. */
export const GAME_EVENTS_SPORTS: ReadonlySet<string> = new Set(['american-football', 'hockey', 'afl']);

/** Momento-chave a partir de 60: na AFL saem dezenas de gols por jogo, então nenhum é. */
const WEIGHT: Record<GameEventKind, number> = {
  touchdown: 60,
  safety: 60,
  goal: 60,
  field_goal: 45,
  penalty: 30,
  behind: 10,
  other: 20,
};
const AFL_GOAL_WEIGHT = 30;
const KEY_MOMENT_MIN_WEIGHT = 60;

/** Pontos de cada lance, onde o fornecedor não manda o placar parcial. */
const POINTS: Readonly<Record<string, Partial<Record<GameEventKind, number>>>> = {
  hockey: { goal: 1 },
  afl: { goal: 6, behind: 1 },
};
const SCORING: ReadonlySet<GameEventKind> = new Set(['touchdown', 'field_goal', 'safety', 'goal', 'behind']);

export interface GameEventsInput {
  sport: string;
  events: readonly GameEvent[];
  finished: boolean;
  score: { home: number | null; away: number | null };
  team: (ref: GameEvent['team']) => TeamRef;
  person: (ref: NonNullable<GameEvent['player']>, team: GameEvent['team']) => TimelinePerson | null;
}

/** "Q1 6:15" (faltando), "P2 17'"; sem relógio, só o período. */
export function gameClockDisplay(e: Pick<GameEvent, 'period' | 'clock' | 'minute'>): string | null {
  const clock = e.minute == null ? e.clock : `${e.minute}'`;
  return [e.period?.toUpperCase(), clock].filter(Boolean).join(' ') || null;
}

/**
 * Placar depois de cada lance somado dos próprios lances. Com o jogo encerrado, só vale se a soma fecha com o placar:
 * na AFL o behind forçado pela defesa não tem autor e fica fora da lista, e o parcial sairia errado.
 */
function runningScores(input: GameEventsInput): ({ home: number; away: number } | null)[] {
  const points = POINTS[input.sport];
  if (!points) return input.events.map((e) => e.score);
  let home = 0;
  let away = 0;
  let known = true;
  const out = input.events.map((e) => {
    const value = points[e.kind];
    if (!value) return null;
    const side = input.team(e.team).side;
    if (side === 'home') home += value;
    else if (side === 'away') away += value;
    else known = false;
    return known ? { home, away } : null;
  });
  const closes = home === input.score.home && away === input.score.away;
  // na AFL a falta de behinds é a regra, então ao vivo o parcial também não é confiável
  return closes || (!input.finished && input.sport !== 'afl') ? out : out.map(() => null);
}

export function gameTimelineIncidents(input: GameEventsInput): TimelineIncident[] {
  const scores = runningScores(input);
  return input.events.map((e, idx) => {
    const team = input.team(e.team);
    const weight = e.kind === 'goal' && input.sport === 'afl' ? AFL_GOAL_WEIGHT : WEIGHT[e.kind];
    const people = (refs: GameEvent['assists']) =>
      refs.map((r) => input.person(r, e.team)).filter((p): p is TimelinePerson => p != null);
    const assists = people(e.assists);
    return {
      sequence: idx,
      minute: e.minute,
      extra: null,
      type: e.kind,
      detail: e.text,
      comments: null,
      team,
      player: e.player ? input.person(e.player, e.team) : null,
      assist: assists[0] ?? null,
      ...(assists.length > 1 ? { assists } : {}),
      kind: e.kind satisfies TimelineKind,
      game_period: e.period,
      clock: { period: null, minute: e.minute, extra_minute: null, display: gameClockDisplay(e) },
      occurred_at: null,
      occurred_at_source: null,
      weight,
      key_moment: weight >= KEY_MOMENT_MIN_WEIGHT,
      flags: [],
      score_after: scores[idx] ?? null,
      scoring_team: SCORING.has(e.kind) ? team : null,
      var_outcome: null,
      disallowed: false,
      cancelled_by: null,
      narration: null,
      player_in: null,
      player_out: null,
    };
  });
}
