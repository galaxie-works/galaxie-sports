import { describe, expect, it } from 'vitest';
import {
  fightWonType,
  mmaIsMainEvent,
  mmaScheduledRounds,
  momentMatches,
  momentRuleSupported,
  type FootballMatch,
  type MomentFan,
  type MomentRule,
} from './index.js';

const H = 'h0000000-0000-0000-0000-000000000000';
const A = 'a0000000-0000-0000-0000-000000000000';
const fan: MomentFan = { favoriteTeamId: H, presence: [], presentMs: 100, eventMs: 100 };
const away: MomentFan = { ...fan, favoriteTeamId: A };
const rule = (fact: string, params: Record<string, unknown> = {}): MomentRule => ({
  input: 'moment',
  fact,
  params,
  presence: 'game',
});
type P = Record<string, [number | null, number | null]>;
const game = (
  sport: string,
  home: number,
  awayScore: number,
  periods: P,
  extra: Partial<FootballMatch> = {},
) =>
  ({
    sport,
    status: 'finished',
    statusDetail: null,
    score: {
      home,
      away: awayScore,
      periods: Object.fromEntries(Object.entries(periods).map(([k, [h, a]]) => [k, { home: h, away: a }])),
    },
    participants: [
      { participantId: H, side: 'home' },
      { participantId: A, side: 'away' },
    ],
    incidents: [],
    stateLog: [],
    ...extra,
  }) as FootballMatch;

describe('fatos de placar por período, F1 e MMA (#1278)', () => {
  it('aceita só fato e parâmetro conhecidos; o fato só vale no esporte dele', () => {
    expect(momentRuleSupported(rule('score.result', { team: 'favorite', sets: '3-2' }) as never)).toBe(true);
    expect(momentRuleSupported(rule('race.result', { team: 'favorite' }) as never)).toBe(false);
    // o valor do parâmetro também é conferido, e `period` muda de sentido por fato
    expect(momentRuleSupported(rule('score.period', { period: 'q4' }) as never)).toBe(true);
    expect(momentRuleSupported(rule('score.period', { period: '1H' }) as never)).toBe(false);
    expect(momentRuleSupported(rule('fight.result', { won_type: 'KO/TKO' }) as never)).toBe(false);
    expect(momentRuleSupported(rule('fight.result', { minute_max: '1:00' }) as never)).toBe(true);
    expect(momentRuleSupported(rule('score.result', { foo: 1 }) as never)).toBe(false);
    const nba = game('nba', 100, 90, { q1: [25, 20], q2: [25, 20], q3: [25, 25], q4: [25, 25] });
    expect(momentMatches(rule('score.result', { team: 'favorite', outcome: 'win' }), nba, fan)).toBe(true);
    expect(momentMatches(rule('race.result', {}), nba, fan)).toBe(false);
    // assistiu menos de 2/3: não conta
    expect(
      momentMatches(rule('score.result', { team: 'favorite' }), nba, { ...fan, presentMs: 10, eventMs: 100 }),
    ).toBe(false);
  });

  it('basquete: prorrogação dupla, virada no último quarto e período varrido', () => {
    const ot = game('basketball', 120, 118, {
      q1: [20, 30],
      q2: [25, 30],
      q3: [25, 25],
      q4: [35, 20],
      ot: [8, 8],
      ot2: [7, 5],
    });
    expect(
      momentMatches(rule('score.result', { team: 'favorite', outcome: 'win', overtime: true }), ot, fan),
    ).toBe(true);
    expect(momentMatches(rule('score.period', { team: 'any', period: 'ot2', points_min: 1 }), ot, fan)).toBe(
      true,
    );
    // ao entrar no 4º quarto perdia por 15 (70 x 85) e venceu
    expect(
      momentMatches(
        rule('score.comeback', { team: 'favorite', trailing_by_min: 10, at: 'last_regular' }),
        ot,
        fan,
      ),
    ).toBe(true);
    expect(
      momentMatches(rule('score.comeback', { team: 'favorite', trailing_by_min: 16, at: 'any' }), ot, fan),
    ).toBe(false);
    // o adversário perdeu: virada não é dele
    expect(momentMatches(rule('score.comeback', { team: 'favorite', trailing_by_min: 1 }), ot, away)).toBe(
      false,
    );
    const sweep = game('basketball', 100, 80, { q1: [25, 20], q2: [25, 20], q3: [25, 20], q4: [25, 20] });
    expect(momentMatches(rule('score.result', { team: 'favorite', period_sweep: true }), sweep, fan)).toBe(
      true,
    );
    const tied = game('basketball', 95, 80, { q1: [25, 20], q2: [20, 20], q3: [25, 20], q4: [25, 20] });
    expect(momentMatches(rule('score.result', { team: 'favorite', period_sweep: true }), tied, fan)).toBe(
      false,
    );
  });

  it('placar dos períodos que não bate com o final não concede o que depende dele', () => {
    const bad = game('basketball', 100, 80, { q1: [25, 20], q2: [25, 20], q3: [25, 20], q4: [20, 20] });
    expect(momentMatches(rule('score.result', { team: 'favorite', period_sweep: true }), bad, fan)).toBe(
      false,
    );
    expect(momentMatches(rule('score.period', { team: 'favorite', points_min: 25 }), bad, fan)).toBe(false);
    // o resultado final não depende dos períodos
    expect(
      momentMatches(rule('score.result', { team: 'favorite', outcome: 'win', margin_min: 20 }), bad, fan),
    ).toBe(true);
  });

  it('vôlei: virada de 0-2 em sets e tie-break pelos sets', () => {
    const v = game('volleyball', 3, 2, {
      s1: [20, 25],
      s2: [22, 25],
      s3: [25, 18],
      s4: [27, 25],
      s5: [15, 12],
    });
    expect(momentMatches(rule('score.comeback', { team: 'favorite', trailing_by_min: 2 }), v, fan)).toBe(
      true,
    );
    expect(
      momentMatches(rule('score.result', { team: 'favorite', outcome: 'win', sets: '3-2' }), v, fan),
    ).toBe(true);
    expect(momentMatches(rule('score.result', { team: 'favorite', sets: '3-2' }), v, away)).toBe(false); // 2-3
    expect(momentMatches(rule('score.period', { team: 'favorite', period: 's5' }), v, fan)).toBe(true);
    expect(momentMatches(rule('score.period', { team: 'any', period: 'any', points_min: 27 }), v, fan)).toBe(
      true,
    );
    const sweep = game('volleyball', 3, 0, { s1: [25, 10], s2: [25, 20], s3: [25, 23] });
    expect(momentMatches(rule('score.result', { team: 'favorite', sets: '3-0' }), sweep, fan)).toBe(true);
    expect(momentMatches(rule('score.period', { team: 'favorite', period: 's5' }), sweep, fan)).toBe(false);
    expect(momentMatches(rule('score.period', { team: 'favorite', margin_min: 15 }), sweep, fan)).toBe(true);
  });

  it('hóquei: shootout soma 1 para quem venceu e o placar ainda bate', () => {
    const so = game('hockey', 3, 2, { p1: [1, 0], p2: [0, 1], p3: [1, 1], ot: [0, 0], so: [3, 2] });
    expect(
      momentMatches(rule('score.result', { team: 'favorite', outcome: 'win', shootout: true }), so, fan),
    ).toBe(true);
    expect(momentMatches(rule('score.comeback', { team: 'favorite', trailing_by_min: 1 }), so, fan)).toBe(
      false,
    );
    expect(
      momentMatches(rule('score.period', { team: 'favorite', period: 'p1', points_min: 1 }), so, fan),
    ).toBe(true);
  });

  it('beisebol: casa que não rebate a 9ª, no-hitter e entrada grande', () => {
    const b = game(
      'baseball',
      4,
      0,
      {
        i1: [0, 0],
        i2: [0, 0],
        i3: [3, 0],
        i4: [0, 0],
        i5: [0, 0],
        i6: [1, 0],
        i7: [0, 0],
        i8: [0, 0],
        i9: [null, 0],
      },
      {},
    );
    b.score!.breakdown = { home: { hits: 7, errors: 0 }, away: { hits: 0, errors: 1 } };
    expect(momentMatches(rule('baseball.no_hitter', { team: 'favorite' }), b, fan)).toBe(true);
    expect(momentMatches(rule('baseball.no_hitter', { team: 'favorite' }), b, away)).toBe(false);
    expect(momentMatches(rule('score.period', { team: 'favorite', points_min: 3 }), b, fan)).toBe(true);
    expect(
      momentMatches(rule('score.result', { team: 'favorite', shutout: true, outcome: 'win' }), b, fan),
    ).toBe(true);
  });

  it('game.result e game.comeback: futebol pelos lances e pelo AET/PEN; outros pelos períodos', () => {
    const pens: FootballMatch = {
      ...game('football', 1, 1, {}),
      statusDetail: 'PEN',
      score: { home: 1, away: 1, penalty: { home: 5, away: 4 } },
      incidents: [
        {
          sequence: 1,
          minute: 10,
          extra: null,
          type: 'goal',
          detail: 'Normal Goal',
          participantId: A,
          personId: null,
        },
        {
          sequence: 2,
          minute: 80,
          extra: null,
          type: 'goal',
          detail: 'Normal Goal',
          participantId: H,
          personId: null,
        },
      ],
    };
    expect(
      momentMatches(rule('game.result', { team: 'favorite', outcome: 'win', overtime: true }), pens, fan),
    ).toBe(true);
    expect(momentMatches(rule('game.comeback', { team: 'favorite', trailing_by_min: 1 }), pens, fan)).toBe(
      false,
    );
    const hockey = game('hockey', 4, 2, { p1: [0, 2], p2: [2, 0], p3: [2, 0] });
    expect(momentMatches(rule('game.comeback', { team: 'favorite', trailing_by_min: 2 }), hockey, fan)).toBe(
      true,
    );
    expect(
      momentMatches(rule('game.result', { team: 'favorite', outcome: 'win', margin_max: 2 }), hockey, fan),
    ).toBe(true);
    // handebol nos pênaltis: o fornecedor só manda os dois tempos; o status final `AP` diz que passou do tempo normal
    const ap: FootballMatch = {
      ...game('handball', 30, 29, { p1: [15, 14], p2: [14, 15] }),
      statusDetail: 'AP',
    };
    expect(momentMatches(rule('game.result', { team: 'favorite', overtime: true }), ap, fan)).toBe(true);
    expect(momentMatches(rule('game.result', { team: 'favorite', overtime: false }), ap, fan)).toBe(false);
  });

  it('F1: vencedor saindo de trás, pole para vitória, quem ganhou posições', () => {
    const f1 = {
      ...game('formula-1', 0, 0, {}),
      score: null,
      raceSession: 'Race',
      participants: [
        { participantId: 'd1', side: 'grid', position: 1, result: { grid: 12, pits: 1 } },
        { participantId: 'd2', side: 'grid', position: 2, result: { grid: 1, pits: 2 } },
        { participantId: 'd3', side: 'grid', position: 3, result: { grid: 15, pits: 2 } },
        { participantId: 'd4', side: 'grid', position: null, result: { grid: 2, pits: 3 } },
      ],
    } as FootballMatch;
    expect(momentMatches(rule('race.result', { winner_from_grid_min: 10 }), f1, fan)).toBe(true);
    expect(momentMatches(rule('race.result', { winner_from_grid_min: 15 }), f1, fan)).toBe(false);
    expect(momentMatches(rule('race.result', { pole_to_win: true }), f1, fan)).toBe(false);
    expect(momentMatches(rule('race.result', { pits_max: 1 }), f1, fan)).toBe(true);
    expect(momentMatches(rule('race.result', { position_max: 3, places_gained_min: 12 }), f1, fan)).toBe(
      true,
    );
    expect(momentMatches(rule('race.result', { finishers_min: 4 }), f1, fan)).toBe(false);
    // abandono com posição de exibição (F1DB) não terminou: não conta como classificado nem como posições ganhas
    const dnf = {
      ...f1,
      participants: [
        { participantId: 'd1', side: 'grid', position: 1, result: { grid: 1, pits: 1, position_text: '1' } },
        {
          participantId: 'd2',
          side: 'grid',
          position: 2,
          result: { grid: 20, pits: 0, position_text: 'DNF' },
        },
      ],
    } as FootballMatch;
    expect(momentMatches(rule('race.result', { finishers_min: 2 }), dnf, fan)).toBe(false);
    expect(momentMatches(rule('race.result', { places_gained_min: 18 }), dnf, fan)).toBe(false);
    expect(momentMatches(rule('race.result', { finishers_min: 1 }), dnf, fan)).toBe(true);
  });

  it('F1 (#1742): treino, classificação e sprint nunca contam em race.result sem pedido explícito', () => {
    const field = Array.from({ length: 20 }, (_, i) => ({
      participantId: `d${i + 1}`,
      side: 'grid',
      position: i + 1,
      result: { grid: i + 1, pits: 1 },
    }));
    const at = (raceSession: string | null) =>
      ({ ...game('formula-1', 0, 0, {}), score: null, raceSession, participants: field }) as FootballMatch;
    const full = rule('race.result', { finishers_min: 18 });
    expect(momentMatches(full, at('Race'), fan)).toBe(true);
    for (const s of [
      '1st Practice',
      '3rd Practice',
      'Qualifying',
      '2nd Qualifying',
      'Sprint Shootout',
      'Sprint',
    ])
      expect(momentMatches(full, at(s), fan)).toBe(false);
    // sem o tipo da sessão: na dúvida, nada
    expect(momentMatches(full, at(null), fan)).toBe(false);
    // a sprint só conta quando a regra pede
    const sprint = rule('race.result', { finishers_min: 18, session: ['sprint'] });
    expect(momentMatches(sprint, at('Sprint'), fan)).toBe(true);
    expect(momentMatches(sprint, at('Race'), fan)).toBe(false);
    expect(momentRuleSupported(rule('race.result', { session: ['race', 'sprint'] }) as never)).toBe(true);
    expect(momentRuleSupported(rule('race.result', { session: ['warmup'] }) as never)).toBe(false);
    expect(momentRuleSupported(rule('race.result', { session: 'race' }) as never)).toBe(false);
  });

  it('F1 e MMA do coração (#1286): o pódio e a vitória são do piloto ou do lutador do Perfil', () => {
    const f1 = {
      ...game('formula-1', 0, 0, {}),
      score: null,
      raceSession: 'Race',
      participants: [
        { participantId: 'd1', side: 'grid', position: 1, result: { grid: 1, pits: 1 } },
        { participantId: 'd2', side: 'grid', position: 3, result: { grid: 14, pits: 2 } },
        { participantId: 'd3', side: 'grid', position: 9, result: { grid: 4, pits: 2 } },
        {
          participantId: 'd4',
          side: 'grid',
          position: 2,
          result: { grid: 2, pits: 2, position_text: 'DSQ' },
        },
      ],
    } as FootballMatch;
    const podium = rule('race.result', { driver: 'favorite', position_max: 3 });
    expect(momentRuleSupported(podium as never)).toBe(true);
    expect(momentRuleSupported(rule('race.result', { driver: 'mine' }) as never)).toBe(false);
    const by = (favoritePersonId: string | null) => ({ ...fan, favoritePersonId });
    expect(momentMatches(podium, f1, by('d2'))).toBe(true);
    expect(momentMatches(podium, f1, by('d3'))).toBe(false);
    // desclassificado não sobe ao pódio; sem piloto do coração, ou piloto fora da corrida, não conta
    expect(momentMatches(podium, f1, by('d4'))).toBe(false);
    expect(momentMatches(podium, f1, by(null))).toBe(false);
    expect(momentMatches(podium, f1, by('d9'))).toBe(false);
    // ganhou posições: só as do piloto do coração
    expect(
      momentMatches(rule('race.result', { driver: 'favorite', places_gained_min: 10 }), f1, by('d2')),
    ).toBe(true);
    expect(
      momentMatches(rule('race.result', { driver: 'favorite', places_gained_min: 10 }), f1, by('d1')),
    ).toBe(false);
    // parâmetro do vencedor: o piloto do coração precisa ter vencido
    expect(momentMatches(rule('race.result', { driver: 'favorite', pole_to_win: true }), f1, by('d1'))).toBe(
      true,
    );
    expect(momentMatches(rule('race.result', { driver: 'favorite', pole_to_win: true }), f1, by('d2'))).toBe(
      false,
    );
    // `driver: any` é o comportamento de antes
    expect(momentMatches(rule('race.result', { driver: 'any', position_max: 3 }), f1, by(null))).toBe(true);

    const fight = {
      ...game('mma', 0, 0, {}),
      score: null,
      participants: [
        { participantId: 'f1', side: 'home', position: null, result: { winner: false } },
        { participantId: 'f2', side: 'away', position: null, result: { winner: true } },
      ],
      fight: { wonType: 'SUB', round: 2, minute: '3:10' },
    } as FootballMatch;
    const win = rule('fight.result', { fighter: 'favorite' });
    expect(momentRuleSupported(win as never)).toBe(true);
    expect(momentMatches(win, fight, by('f2'))).toBe(true);
    expect(momentMatches(win, fight, by('f1'))).toBe(false);
    expect(momentMatches(win, fight, by(null))).toBe(false);
    expect(
      momentMatches(rule('fight.result', { fighter: 'favorite', won_type: 'submission' }), fight, by('f2')),
    ).toBe(true);
    expect(
      momentMatches(rule('fight.result', { fighter: 'favorite', won_type: 'ko_tko' }), fight, by('f2')),
    ).toBe(false);
  });

  it('MMA: tipo de vitória normalizado, round e tempo', () => {
    expect(['KO', 'TKO', 'SUB', 'Points', 'S Dec', 'NC'].map(fightWonType)).toEqual([
      'ko_tko',
      'ko_tko',
      'submission',
      'decision',
      'decision',
      null,
    ]);
    // valores reais da produção (03/12, #1276)
    expect(['TKO - Dr', 'M Dec', 'KOMBAT'].map(fightWonType)).toEqual(['ko_tko', 'decision', null]);
    const fight = {
      ...game('mma', 0, 0, {}),
      score: null,
      fight: { wonType: 'KO', round: 1, minute: '0:45' },
    } as FootballMatch;
    expect(momentMatches(rule('fight.result', { won_type: 'ko_tko', round_max: 1 }), fight, fan)).toBe(true);
    expect(momentMatches(rule('fight.result', { round_max: 1, minute_max: '1:00' }), fight, fan)).toBe(true);
    expect(momentMatches(rule('fight.result', { round_max: 1, minute_max: '0:30' }), fight, fan)).toBe(false);
    expect(momentMatches(rule('fight.result', { won_type: 'submission' }), fight, fan)).toBe(false);
  });

  it('linguagem rodada 2 (#1284): pontos do time e do adversário, total máximo, prorrogações e walk-off', () => {
    const q = { q1: [30, 20], q2: [30, 20], q3: [30, 30], q4: [30, 30] } as P;
    const nba = game('nba', 120, 100, q);
    const favWin = (params: Record<string, unknown>) =>
      momentMatches(rule('score.result', { team: 'favorite', ...params }), nba, fan);
    expect(favWin({ team_points_min: 120 })).toBe(true);
    expect(favWin({ team_points_min: 121 })).toBe(false);
    expect(favWin({ opponent_points_max: 100 })).toBe(true);
    expect(favWin({ total_max: 219 })).toBe(false);
    const ot2 = game('nba', 130, 128, { ...q, q4: [20, 48], ot: [5, 5], ot2: [5, 3] } as P);
    expect(momentMatches(rule('score.result', { overtimes_min: 2 }), ot2, fan)).toBe(true);
    expect(momentMatches(rule('score.result', { overtimes_min: 3 }), ot2, fan)).toBe(false);
    // walk-off: a casa empatada entra na 9ª e vence; vencendo desde antes, não é walk-off
    const inn = (last: [number, number]) =>
      Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [`i${i + 1}`, i === 8 ? last : i === 0 ? [2, 2] : [0, 0]]),
      ) as P;
    const walk = game('baseball', 3, 2, inn([1, 0]));
    expect(momentMatches(rule('score.result', { team: 'favorite', walk_off: true }), walk, fan)).toBe(true);
    expect(momentMatches(rule('score.result', { team: 'opponent', walk_off: true }), walk, fan)).toBe(false);
    const ahead = game('baseball', 3, 2, { ...inn([0, 0]), i1: [3, 2] } as P);
    expect(momentMatches(rule('score.result', { walk_off: true }), ahead, fan)).toBe(false);
    // a casa vencia por 2 x 1, o visitante fez 2 no começo da 9ª e a casa virou com 2: walk-off de 4 x 3
    const lost = game('baseball', 4, 3, { ...inn([2, 2]), i1: [2, 1] } as P);
    expect(momentMatches(rule('score.result', { team: 'favorite', walk_off: true }), lost, fan)).toBe(true);
  });

  it('linguagem rodada 2 (#1284): virada na última entrada jogada, breakdown e round mínimo', () => {
    // a casa perdia por 1 ao fim da 9ª e virou na 10ª
    const ten = game('baseball', 3, 2, {
      i1: [0, 2],
      i2: [0, 0],
      i3: [0, 0],
      i4: [0, 0],
      i5: [0, 0],
      i6: [0, 0],
      i7: [0, 0],
      i8: [0, 0],
      i9: [1, 0],
      extra: [2, 0],
    } as P);
    expect(
      momentMatches(
        rule('score.comeback', { team: 'favorite', trailing_by_min: 1, at: 'before_last' }),
        ten,
        fan,
      ),
    ).toBe(true);
    // perdia por 1 (não por 2) ao entrar na 10ª
    expect(
      momentMatches(
        rule('score.comeback', { team: 'favorite', trailing_by_min: 2, at: 'before_last' }),
        ten,
        fan,
      ),
    ).toBe(false);
    const late = game('baseball', 3, 2, {
      i1: [0, 2],
      i2: [0, 0],
      i3: [0, 0],
      i4: [0, 0],
      i5: [0, 0],
      i6: [0, 0],
      i7: [0, 0],
      i8: [1, 0],
      i9: [2, 0],
    } as P);
    expect(
      momentMatches(
        rule('score.comeback', { team: 'favorite', trailing_by_min: 1, at: 'before_last' }),
        late,
        fan,
      ),
    ).toBe(true);
    const afl = game('afl', 100, 80, { q1: [25, 20], q2: [25, 20], q3: [25, 20], q4: [25, 20] } as P, {
      score: {
        home: 100,
        away: 80,
        periods: {
          q1: { home: 25, away: 20 },
          q2: { home: 25, away: 20 },
          q3: { home: 25, away: 20 },
          q4: { home: 25, away: 20 },
        },
        breakdown: { home: { goals: 15, behinds: 10 }, away: { goals: 12, behinds: 8 } },
      },
    });
    expect(
      momentMatches(rule('score.breakdown', { team: 'favorite', stat: 'goals', min: 15 }), afl, fan),
    ).toBe(true);
    expect(
      momentMatches(
        rule('score.breakdown', { team: 'favorite', stat: 'behinds', of: 'opponent', max: 7 }),
        afl,
        fan,
      ),
    ).toBe(false);
    expect(momentRuleSupported(rule('score.breakdown', { stat: 'rbi' }) as never)).toBe(false);
    const fight = {
      ...game('mma', 0, 0, {}),
      score: null,
      fight: { wonType: 'KO', round: 5, minute: '1:10' },
    };
    expect(momentMatches(rule('fight.result', { round_min: 5 }), fight as FootballMatch, fan)).toBe(true);
    expect(
      momentMatches(
        rule('fight.result', { round_min: 5 }),
        { ...fight, fight: { ...fight.fight, round: 3 } } as FootballMatch,
        fan,
      ),
    ).toBe(false);
  });

  it('MMA (#1703): finish, último round programado e luta de 5 rounds', () => {
    expect(mmaScheduledRounds(true, 'Lightweight')).toBe(5);
    expect(mmaScheduledRounds(false, 'Lightweight Title')).toBe(5);
    expect(mmaScheduledRounds(null, 'Lightweight Title')).toBe(5);
    expect(mmaScheduledRounds(false, 'Bantamweight')).toBe(3);
    expect(mmaScheduledRounds(null, 'Bantamweight')).toBeNull();
    const card = 'UFC 300: Pereira vs. Hill';
    // `is_main` é o card principal inteiro: a principal é a dos dois sobrenomes no nome do card
    expect(mmaIsMainEvent(true, card, ['Alex Pereira', 'Jamahal Hill'])).toBe(true);
    expect(mmaIsMainEvent(true, card, ['Zhang Weili', 'Yan Xiaonan'])).toBe(false);
    expect(mmaIsMainEvent(false, card, ['Alex Pereira', 'Jamahal Hill'])).toBe(false);
    expect(mmaIsMainEvent(true, null, ['Alex Pereira', 'Jamahal Hill'])).toBeNull();
    expect(mmaIsMainEvent(null, card, ['Alex Pereira', 'Jamahal Hill'])).toBeNull();
    const fight = (wonType: string, round: number, isMain: boolean | null, headliner = isMain === true) =>
      ({
        ...game('mma', 0, 0, {}),
        score: null,
        participants: [],
        fight: {
          wonType,
          round,
          minute: '2:00',
          isMain,
          category: 'Lightweight',
          cardName: card,
          fighters: headliner ? ['Alex Pereira', 'Jamahal Hill'] : ['Justin Gaethje', 'Max Holloway'],
        },
      }) as FootballMatch;
    const lastRound = rule('fight.result', { finish: true, last_round: true });
    expect(momentMatches(lastRound, fight('KO', 3, false), fan)).toBe(true);
    expect(momentMatches(lastRound, fight('SUB', 5, true), fan)).toBe(true);
    expect(momentMatches(lastRound, fight('KO', 3, true), fan)).toBe(false);
    expect(momentMatches(lastRound, fight('S Dec', 3, false), fan)).toBe(false);
    expect(momentMatches(lastRound, fight('KO', 3, null), fan)).toBe(false);
    // card principal, mas não a luta principal: 3 rounds
    expect(momentMatches(lastRound, fight('KO', 3, true, false), fan)).toBe(true);
    expect(momentMatches(lastRound, fight('KO', 5, true, false), fan)).toBe(false);
    const fifth = rule('fight.result', { finish: true, scheduled_rounds: 5, round_min: 5 });
    expect(momentMatches(fifth, fight('TKO', 5, true), fan)).toBe(true);
    expect(momentMatches(fifth, fight('TKO', 4, true), fan)).toBe(false);
    expect(momentMatches(fifth, fight('U Dec', 5, true), fan)).toBe(false);
    expect(momentRuleSupported(rule('fight.result', { scheduled_rounds: 4 }) as never)).toBe(false);
    expect(momentRuleSupported(rule('fight.result', { finish: false }) as never)).toBe(false);
  });
});
