import { describe, expect, it } from 'vitest';
import {
  creditedGoals,
  footballStatsFromDetail,
  minuteToInstant,
  momentMatches,
  momentRuleSupported,
  ruleMatches,
  ruleSupported,
  validGoals,
  validRedCards,
  type FootballMatch,
  type FootballStats,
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

const st = (fromStatus: string | null, toStatus: string, min: number, statusDetail: string | null) => ({
  fromStatus,
  toStatus,
  reason: 'provider',
  statusDetail,
  occurredAt: at(min),
});
/** 1º tempo 19:00–19:47, 2º 20:02–20:52 (padrão), prorrogação 20:57–21:13 e 21:15–21:32. */
const STATE = [
  st('scheduled', 'live', 0, '1H'),
  st('live', 'break', 47, 'HT'),
  st('break', 'live', 62, '2H'),
  st('live', 'break', 112, 'BT'),
  st('break', 'live', 117, 'ET'),
  st('live', 'break', 133, 'BT'),
  st('break', 'live', 135, 'ET'),
  st('live', 'finished', 152, 'PEN'),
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
  stateLog: STATE.slice(0, 3).concat(st('live', 'finished', 112, 'FT')),
  startsAt: KICKOFF,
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
    expect(momentRuleSupported(rule('score.comeback', { team: 'any' }) as never)).toBe(true);
    expect(momentRuleSupported(rule('nope.fact', { team: 'any' }) as never)).toBe(false);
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

  it('anulação do VAR com o mesmo critério da linha do tempo: caixa, espaços e canceled', () => {
    for (const detail of [' goal canceled ', 'GOAL CANCELLED', 'Goal disallowed - foul'])
      expect(validGoals([inc('goal', HOME, 30), inc('var', HOME, 32, null, detail)]), detail).toHaveLength(0);
    expect(validGoals([inc('goal', HOME, 30), inc('var', HOME, 32, null, 'Goal confirmed')])).toHaveLength(1);
  });

  it('vermelho cancelado pelo VAR não conta como expulsão (#1276)', () => {
    const r = rule('football.red_card', { team: 'opponent' });
    const cancelled = match(
      [inc('card', AWAY, 70, null, 'Red Card'), inc('var', AWAY, 72, null, 'Red card cancelled')],
      0,
      0,
    );
    expect(momentMatches(r, cancelled, watchedAll)).toBe(false);
    const other = match(
      [
        inc('card', AWAY, 20, null, 'Red Card'),
        inc('card', AWAY, 70, null, 'Red Card'),
        inc('var', AWAY, 72, null, 'Red card cancelled'),
      ],
      0,
      0,
    );
    expect(validRedCards(other.incidents).map((c) => c.minute)).toEqual([20]);
    expect(momentMatches(r, other, watchedAll)).toBe(true);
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

  it('instante do lance pelo início real de cada tempo, confirmado pelo fornecedor', () => {
    const m = { stateLog: STATE, startsAt: KICKOFF };
    expect(minuteToInstant(m, 1, null)).toEqual(at(0));
    expect(minuteToInstant(m, 45, 2)).toEqual(at(46));
    expect(minuteToInstant(m, 46, null)).toEqual(at(62));
    expect(minuteToInstant(m, 90, 3)).toEqual(at(62 + 47));
    expect(minuteToInstant(m, 105, null)).toEqual(at(117 + 14));
    // 2º tempo da prorrogação tem âncora própria
    expect(minuteToInstant(m, 106, null)).toEqual(at(135));
    expect(minuteToInstant(m, 120, 1)).toEqual(at(135 + 15));
    expect(minuteToInstant({ stateLog: STATE.slice(0, 2) }, 60, null)).toBeNull();
    expect(minuteToInstant({ stateLog: [] }, 10, null)).toBeNull();
    // transição temporal não é início de tempo; Live Poller que pegou o jogo no meio (1H 40 min depois) também não
    const temporal = STATE.map((l, i) => (i === 2 ? { ...l, reason: 'temporal' } : l));
    expect(minuteToInstant({ stateLog: temporal }, 60, null)).toBeNull();
    const late = [st('scheduled', 'live', 40, '1H'), ...STATE.slice(1)];
    expect(minuteToInstant({ stateLog: late, startsAt: KICKOFF }, 10, null)).toBeNull();
    expect(minuteToInstant({ stateLog: late, startsAt: KICKOFF }, 50, null)).toEqual(at(62 + 4));
  });

  it('cobrança da disputa de pênaltis não é gol nem pênalti perdido do jogo', () => {
    const shoot = (type: string, team: string) => ({ ...inc(type, team, 120), shootout: true });
    const m = match([inc('goal', HOME, 30), shoot('goal', HOME), shoot('penalty_missed', AWAY)], 1, 0);
    expect(validGoals(m.incidents)).toHaveLength(1);
    expect(momentMatches(rule('football.goal', { min_minute: 100 }), m, watchedAll)).toBe(false);
    expect(momentMatches(rule('football.penalty_missed'), m, watchedAll)).toBe(false);
    // hat-trick com cobranças da disputa não sai
    const p = 'p1';
    const ht = match(
      [
        inc('goal', HOME, 10, null, null, p),
        { ...inc('goal', HOME, 120, null, null, p), shootout: true },
        { ...inc('goal', HOME, 120, null, null, p), shootout: true },
      ],
      1,
      0,
    );
    expect(momentMatches(rule('football.hat_trick'), ht, watchedAll)).toBe(false);
  });

  it('gol contra vai para quem recebe pela convenção que fecha o placar; ambíguo não conta', () => {
    // o participant_id do gol contra é o do jogador que marcou contra (AWAY), e o placar 1x0 diz que foi para HOME
    const m = match([inc('own_goal', AWAY, 80)], 1, 0);
    expect(creditedGoals(m)).toMatchObject({ consistent: true, goals: [{ participantId: HOME }] });
    expect(momentMatches(rule('football.goal', { team: 'favorite', winner: true }), m, watchedAll)).toBe(
      true,
    );
    expect(momentMatches(rule('football.goal', { team: 'opponent' }), m, watchedAll)).toBe(false);
    // a convenção de sempre (time beneficiado) continua valendo
    const asIs = match([inc('own_goal', HOME, 80)], 1, 0);
    expect(momentMatches(rule('football.goal', { team: 'favorite', winner: true }), asIs, watchedAll)).toBe(
      true,
    );
    // nenhuma convenção fecha (lance faltando): o gol contra não conta para time nenhum
    const amb = match([inc('own_goal', AWAY, 80)], 2, 0);
    expect(creditedGoals(amb)).toMatchObject({ consistent: false, goals: [] });
    expect(momentMatches(rule('football.goal', { team: 'any' }), amb, watchedAll)).toBe(false);
  });

  it('VAR: o inferido não anula, só anula com gol a mais que o placar, e prefere o mesmo jogador', () => {
    // fornecedor já tirou o gol anulado da lista: o VAR não leva o gol bom junto
    const kept = match(
      [inc('goal', HOME, 30), inc('var', HOME, 33, null, 'Goal Disallowed - offside')],
      1,
      0,
    );
    expect(validGoals(kept.incidents, new Map([[HOME, 1]]))).toHaveLength(1);
    expect(momentMatches(rule('football.goal', { team: 'favorite' }), kept, watchedAll)).toBe(true);
    // VAR inferido (sequence ≥ 100000) só marca o gol retirado
    const inferred = { ...inc('var', HOME, 31, null, 'Goal cancelled'), sequence: 100_001 };
    expect(validGoals([inc('goal', HOME, 30), inferred])).toHaveLength(1);
    // dois gols perto do VAR: sai o do mesmo jogador
    const a = inc('goal', HOME, 29, null, null, 'pa');
    const b = inc('goal', HOME, 31, null, null, 'pb');
    const v = { ...inc('var', HOME, 32, null, 'Goal Disallowed - handball'), personId: 'pa' };
    expect(validGoals([a, b, v], new Map([[HOME, 1]]))).toEqual([b]);
  });

  it('parâmetro com valor fora do aceito deixa a regra sem suporte', () => {
    expect(momentRuleSupported(rule('football.goal', { team: 'favourite' }) as never)).toBe(false);
    expect(momentRuleSupported(rule('football.goal', { min_minute: Number.NaN }) as never)).toBe(false);
    expect(momentRuleSupported(rule('football.goal', { min_minute: '80' }) as never)).toBe(false);
    expect(momentRuleSupported(rule('football.hat_trick', { min_goals: 0 }) as never)).toBe(false);
    expect(momentRuleSupported(rule('football.result', { outcome: 'won' }) as never)).toBe(false);
    expect(momentRuleSupported(rule('football.result', { outcome: 'win', margin_min: 2 }) as never)).toBe(
      true,
    );
  });
});

describe('estatística do futebol (#1284)', () => {
  const stats = (
    home: Record<string, number>,
    away: Record<string, number>,
    players: FootballStats['players'] = [],
  ) => ({
    footballStats: {
      teams: [
        { side: 'home', stats: home },
        { side: 'away', stats: away },
      ],
      players,
    },
  });

  it('valida stat por fato e exige um limite', () => {
    expect(momentRuleSupported({ ...rule('football.team_stat', { stat: 'saves', min: 5 }) })).toBe(true);
    expect(momentRuleSupported({ ...rule('football.team_stat', { stat: 'saves' }) })).toBe(false);
    expect(momentRuleSupported({ ...rule('football.team_stat', { stat: 'hits', min: 5 }) })).toBe(false);
    expect(momentRuleSupported({ ...rule('football.player_stat', { stat: 'rating', min: 9 }) })).toBe(true);
    expect(momentRuleSupported({ ...rule('football.player_stat', { stat: 'possession_pct', min: 9 }) })).toBe(
      false,
    );
    expect(momentRuleSupported({ ...rule('score.breakdown', { stat: 'hits', min: 20 }) })).toBe(true);
  });

  it('muralha: 5+ defesas do time do coração e gol zerado', () => {
    const r = rule('football.team_stat', { team: 'favorite', stat: 'saves', min: 5, clean_sheet: true });
    expect(momentMatches(r, match([], 0, 0, stats({ saves: 6 }, { saves: 1 })), watchedAll)).toBe(true);
    expect(momentMatches(r, match([], 0, 0, stats({ saves: 4 }, { saves: 1 })), watchedAll)).toBe(false);
    // sofreu gol
    expect(
      momentMatches(r, match([inc('goal', AWAY, 10)], 0, 1, stats({ saves: 7 }, { saves: 1 })), watchedAll),
    ).toBe(false);
    // sem estatística, nada
    expect(momentMatches(r, match([], 0, 0), watchedAll)).toBe(false);
  });

  it('posse de 70%+ com vitória; o adversário não serve', () => {
    const r = rule('football.team_stat', {
      team: 'favorite',
      stat: 'possession_pct',
      min: 70,
      outcome: 'win',
    });
    const g = [inc('goal', HOME, 30)];
    expect(
      momentMatches(r, match(g, 1, 0, stats({ possession_pct: 72 }, { possession_pct: 28 })), watchedAll),
    ).toBe(true);
    expect(
      momentMatches(r, match([], 0, 0, stats({ possession_pct: 72 }, { possession_pct: 28 })), watchedAll),
    ).toBe(false);
    expect(
      momentMatches(r, match(g, 1, 0, stats({ possession_pct: 28 }, { possession_pct: 72 })), watchedAll),
    ).toBe(false);
  });

  it('nota 9+ de um jogador do time do coração, com minutos mínimos', () => {
    const r = rule('football.player_stat', { team: 'favorite', stat: 'rating', min: 9 });
    const players = [
      { side: 'home', stats: { rating: 9.2, minutes: 90 } },
      { side: 'away', stats: { rating: 9.8, minutes: 90 } },
    ];
    expect(momentMatches(r, match([], 0, 0, stats({}, {}, players)), watchedAll)).toBe(true);
    expect(
      momentMatches(
        r,
        match([], 0, 0, stats({}, {}, [{ side: 'away', stats: { rating: 9.8 } }])),
        watchedAll,
      ),
    ).toBe(false);
    const long = rule('football.player_stat', { team: 'favorite', stat: 'rating', min: 9, min_minutes: 60 });
    expect(
      momentMatches(
        long,
        match([], 0, 0, stats({}, {}, [{ side: 'home', stats: { rating: 9.5, minutes: 20 } }])),
        watchedAll,
      ),
    ).toBe(false);
  });
});

describe('estatística do espelho do fornecedor (#1284)', () => {
  it('lê time e jogador pelo id do fornecedor; lado desconhecido fica de fora', () => {
    const detail = {
      statistics: [
        {
          team: { id: 10 },
          statistics: [
            { type: 'Ball Possession', value: '71%' },
            { type: 'Goalkeeper Saves', value: 6 },
          ],
        },
        {
          team: { id: 20 },
          statistics: [
            { type: 'Ball Possession', value: '29%' },
            { type: 'Goalkeeper Saves', value: null },
            { type: 'Red Cards', value: null },
          ],
        },
        { team: { id: 99 }, statistics: [{ type: 'Fouls', value: 3 }] },
      ],
      players: [
        {
          team: { id: 10 },
          players: [
            {
              player: { id: 1 },
              statistics: [{ games: { minutes: 90, rating: '9.4' }, goals: { total: 2, saves: null } }],
            },
          ],
        },
      ],
    };
    expect(footballStatsFromDetail(detail, { home: 10, away: 20 })).toEqual({
      teams: [
        { side: 'home', stats: { possession_pct: 71, saves: 6 } },
        { side: 'away', stats: { possession_pct: 29, red_cards: 0 } },
      ],
      players: [{ side: 'home', stats: { rating: 9.4, minutes: 90, goals: 2 } }],
    });
    expect(footballStatsFromDetail({}, { home: 10, away: 20 })).toBeNull();
    expect(footballStatsFromDetail(null, { home: 10, away: 20 })).toBeNull();
  });
});
