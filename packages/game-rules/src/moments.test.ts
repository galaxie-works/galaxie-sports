import { describe, expect, it } from 'vitest';
import {
  minuteToInstant,
  momentMatches,
  momentRuleSupported,
  ruleMatches,
  ruleSupported,
  validGoals,
  type FootballMatch,
  type MatchIncident,
  type MomentFan,
  type MomentRule,
} from './index.js';

const HOME = 'h0000000-0000-0000-0000-000000000000';
const AWAY = 'a0000000-0000-0000-0000-000000000000';
const KICKOFF = new Date('2026-11-01T19:00:00Z');
const at = (min: number) => new Date(KICKOFF.getTime() + min * 60_000);

let seq = 0;
const inc = (
  type: string,
  team: string,
  minute: number,
  extra: number | null = null,
  detail: string | null = null,
  person: string | null = null,
): MatchIncident => ({ sequence: ++seq, minute, extra, type, detail, participantId: team, personId: person });

/** 1º tempo 19:00–19:47, 2º 20:02–20:52 (padrão), prorrogação 20:57–21:30. */
const STATE = [
  { toStatus: 'live', occurredAt: at(0) },
  { toStatus: 'break', occurredAt: at(47) },
  { toStatus: 'live', occurredAt: at(62) },
  { toStatus: 'break', occurredAt: at(112) },
  { toStatus: 'live', occurredAt: at(117) },
  { toStatus: 'finished', occurredAt: at(150) },
];

const match = (
  incidents: MatchIncident[],
  home: number,
  away: number,
  extra: Partial<FootballMatch> = {},
): FootballMatch => ({
  sport: 'football',
  status: 'finished',
  statusDetail: 'FT',
  score: { home, away },
  participants: [
    { participantId: HOME, side: 'home' },
    { participantId: AWAY, side: 'away' },
  ],
  incidents,
  stateLog: STATE.slice(0, 4).concat({ toStatus: 'finished', occurredAt: at(112) }),
  ...extra,
});

const watchedAll: MomentFan = {
  favoriteTeamId: HOME,
  presence: [{ startedAt: at(-5), lastSeenAt: at(115) }],
  presentMs: 112 * 60_000,
  eventMs: 112 * 60_000,
};
const rule = (
  fact: string,
  params: Record<string, unknown> = {},
  presence?: 'at_moment' | 'game',
): MomentRule => ({
  input: 'moment',
  fact,
  params,
  ...(presence ? { presence } : {}),
});

describe('entrada moment, futebol (#1277)', () => {
  it('só aceita fato e parâmetro conhecidos; ruleMatches nunca conta momento', () => {
    expect(
      momentRuleSupported(rule('football.goal', { team: 'favorite', in_extra: true }, 'at_moment') as never),
    ).toBe(true);
    expect(momentRuleSupported(rule('football.goal', { foo: 1 }) as never)).toBe(false);
    expect(momentRuleSupported(rule('score.comeback', { team: 'any' }) as never)).toBe(false);
    expect(ruleSupported(rule('football.red_card') as never)).toBe(true);
    expect(
      ruleMatches(rule('football.red_card') as never, {
        type: 'participation',
        action: 'watched',
        sport: 'football',
      }),
    ).toBe(false);
  });

  it('gol nos acréscimos do time do coração, estando lá no instante', () => {
    const m = match([inc('goal', HOME, 10), inc('goal', HOME, 90, 3)], 2, 0);
    const r = rule('football.goal', { team: 'favorite', in_extra: true, period: '2H' }, 'at_moment');
    expect(momentMatches(r, m, watchedAll)).toBe(true);
    // saiu no intervalo e voltou só no fim: não estava lá no 90+3 (20:02 + 47 min = 20:49)
    const away: MomentFan = {
      ...watchedAll,
      presence: [
        { startedAt: at(0), lastSeenAt: at(47) },
        { startedAt: at(112), lastSeenAt: at(113) },
      ],
    };
    expect(momentMatches(r, m, away)).toBe(false);
    // time do coração fora do jogo: não conta
    expect(momentMatches(r, m, { ...watchedAll, favoriteTeamId: 'outro' })).toBe(false);
    // adversário marcou: conta com team opponent, não com favorite
    const m2 = match([inc('goal', AWAY, 90, 2)], 0, 1);
    expect(momentMatches(r, m2, watchedAll)).toBe(false);
    expect(momentMatches({ ...r, params: { ...r.params, team: 'opponent' } }, m2, watchedAll)).toBe(true);
  });

  it('gol anulado pelo VAR (do fornecedor ou inferido) não conta', () => {
    const goals = [inc('goal', HOME, 30), inc('var', HOME, 32, null, 'Goal Disallowed - offside')];
    expect(validGoals(goals)).toHaveLength(0);
    const m = match([inc('goal', HOME, 90, 4), inc('var', HOME, 90, null, 'Goal cancelled')], 0, 0);
    expect(momentMatches(rule('football.goal', { in_extra: true }), m, watchedAll)).toBe(false);
    expect(momentMatches(rule('football.var_goal_disallowed', { team: 'favorite' }), m, watchedAll)).toBe(
      true,
    );
  });

  it('presença game: só com pelo menos 2/3 do jogo', () => {
    const m = match([inc('card', AWAY, 70, null, 'Red Card')], 0, 0);
    const r = rule('football.red_card', { team: 'opponent' });
    expect(momentMatches(r, m, watchedAll)).toBe(true);
    expect(momentMatches(r, m, { ...watchedAll, presentMs: 30 * 60_000 })).toBe(false);
    expect(
      momentMatches(
        rule('football.red_card'),
        match([inc('card', AWAY, 70, null, 'Yellow Card')], 0, 0),
        watchedAll,
      ),
    ).toBe(false);
  });

  it('hat-trick, pênalti perdido; gol contra não conta no hat-trick', () => {
    const m = match(
      [
        inc('goal', HOME, 5, null, 'Normal Goal', 'p1'),
        inc('own_goal', HOME, 20, null, 'Own Goal', 'p1'),
        inc('goal', HOME, 40, null, 'Penalty', 'p1'),
        inc('penalty_missed', AWAY, 50),
      ],
      3,
      0,
    );
    expect(momentMatches(rule('football.hat_trick', { team: 'favorite' }), m, watchedAll)).toBe(false);
    expect(momentMatches(rule('football.hat_trick', { team: 'favorite', min_goals: 2 }), m, watchedAll)).toBe(
      true,
    );
    expect(momentMatches(rule('football.penalty_missed', { team: 'opponent' }), m, watchedAll)).toBe(true);
    expect(
      momentMatches(rule('football.goal', { detail: 'own_goal', team: 'favorite' }), m, watchedAll),
    ).toBe(true);
    expect(momentMatches(rule('football.goal', { detail: 'penalty' }), m, watchedAll)).toBe(true);
  });

  it('virada de 2 e gol da vitória pelo placar reconstruído; placar que não bate não concede', () => {
    const goals = [
      inc('goal', AWAY, 10),
      inc('goal', AWAY, 20),
      inc('goal', HOME, 50),
      inc('goal', HOME, 60),
      inc('goal', HOME, 89),
    ];
    const m = match(goals, 3, 2);
    expect(
      momentMatches(rule('football.comeback', { team: 'favorite', from_behind_by: 2 }), m, watchedAll),
    ).toBe(true);
    expect(
      momentMatches(rule('football.comeback', { team: 'favorite', from_behind_by: 3 }), m, watchedAll),
    ).toBe(false);
    expect(momentMatches(rule('football.goal', { team: 'favorite', winner: true }), m, watchedAll)).toBe(
      true,
    );
    expect(momentMatches(rule('football.goal', { team: 'favorite', equalizer: true }), m, watchedAll)).toBe(
      true,
    );
    // o fornecedor tem um gol a mais no placar do que na timeline: na dúvida, não concede
    expect(
      momentMatches(rule('football.comeback', { team: 'favorite' }), match(goals, 4, 2), watchedAll),
    ).toBe(false);
    // gol que empata mas o time perde depois não é decisivo
    const lost = match([inc('goal', AWAY, 10), inc('goal', HOME, 20), inc('goal', AWAY, 80)], 1, 2);
    expect(momentMatches(rule('football.goal', { team: 'favorite', decisive: true }), lost, watchedAll)).toBe(
      false,
    );
    expect(momentMatches(rule('football.goal', { team: 'opponent', decisive: true }), lost, watchedAll)).toBe(
      true,
    );
  });

  it('resultado: vitória nos pênaltis, sem sofrer gol, margem', () => {
    const pens = match([inc('goal', HOME, 30), inc('goal', AWAY, 100)], 1, 1, {
      statusDetail: 'PEN',
      score: { home: 1, away: 1, penalty: { home: 3, away: 4 } },
    });
    expect(
      momentMatches(
        rule('football.result', { team: 'opponent', outcome: 'win', penalties: true }),
        pens,
        watchedAll,
      ),
    ).toBe(true);
    expect(
      momentMatches(rule('football.result', { team: 'favorite', outcome: 'win' }), pens, watchedAll),
    ).toBe(false);
    const big = match([inc('goal', HOME, 1), inc('goal', HOME, 2), inc('goal', HOME, 3)], 3, 0);
    expect(
      momentMatches(
        rule('football.result', { team: 'favorite', clean_sheet: true, outcome: 'win' }),
        big,
        watchedAll,
      ),
    ).toBe(true);
    expect(
      momentMatches(
        rule('football.result', { team: 'favorite', margin_min: 3, outcome: 'win' }),
        big,
        watchedAll,
      ),
    ).toBe(true);
    expect(momentMatches(rule('football.result', { team: 'favorite', margin_min: 4 }), big, watchedAll)).toBe(
      false,
    );
    // jogo não encerrado nunca conta
    expect(momentMatches(rule('football.result'), { ...big, status: 'live' }, watchedAll)).toBe(false);
  });

  it('instante do lance pelo início real de cada tempo', () => {
    expect(minuteToInstant(STATE, 1, null)).toEqual(at(0));
    expect(minuteToInstant(STATE, 45, 2)).toEqual(at(46));
    expect(minuteToInstant(STATE, 46, null)).toEqual(at(62));
    expect(minuteToInstant(STATE, 90, 3)).toEqual(at(62 + 47));
    expect(minuteToInstant(STATE, 105, null)).toEqual(at(117 + 14));
    expect(minuteToInstant(STATE.slice(0, 2), 60, null)).toBeNull();
    expect(minuteToInstant([], 10, null)).toBeNull();
  });
});
