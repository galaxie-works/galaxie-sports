import { describe, expect, it } from 'vitest';
import { bracketHits, bracketRoundsFor, validateBracketPicks } from '@galaxie/db';
import { bracketOrderKnown, decidedRounds, firstRoundStart } from './community-bracket-sweep.js';

const tie = (home: string, away: string, winner: string | null) => ({
  home: { id: home },
  away: { id: away },
  status: winner ? 'decided' : 'scheduled',
  winner_id: winner,
});
type Rounds = Parameters<typeof decidedRounds>[1]['rounds'];
const round = (kind: string, ties: ReturnType<typeof tie>[]) => ({ kind, ties }) as unknown as Rounds[number];

describe('Palpite de chaveamento (#961): regras', () => {
  const slots: [string, string][] = [
    ['a', 'b'],
    ['c', 'd'],
    ['e', 'f'],
    ['g', 'h'],
  ];

  it('fases pela 1ª fase em potência de 2', () => {
    expect([1, 2, 4, 8, 64].map(bracketRoundsFor)).toEqual([1, 2, 3, 4, 7]);
    expect([0, 3, 6, 128].map(bracketRoundsFor)).toEqual([null, null, null, null]);
  });

  it('confere o chaveamento fase a fase', () => {
    expect(validateBracketPicks(slots, [['a', 'c', 'e', 'g'], ['a', 'e'], ['e']])).toBeNull();
    expect(
      validateBracketPicks(slots, [
        ['a', 'c', 'e', 'g'],
        ['a', 'e'],
      ]),
    ).toBe('bad_shape');
    expect(validateBracketPicks(slots, [['a', 'c', 'e', 'x'], ['a', 'e'], ['e']])).toBe('bad_pick');
    // o vencedor da fase seguinte tem de vir dos dois confrontos que a alimentam
    expect(validateBracketPicks(slots, [['a', 'c', 'e', 'g'], ['e', 'a'], ['e']])).toBe('bad_pick');
    expect(validateBracketPicks(slots, [['a', 'c', 'e', 'g'], ['a', 'e'], ['c']])).toBe('bad_pick');
  });

  it('acerto conta pelo time, não pela posição', () => {
    expect(bracketHits(['a', 'e'], ['e', 'a'])).toBe(2);
    expect(bracketHits(['a', 'e'], ['c', 'e'])).toBe(1);
  });

  it('só devolve fases decididas por inteiro, a partir da fase do bolão (preliminar e 3º lugar fora)', () => {
    const rounds = [
      round('playoff', [tie('x', 'a', 'a')]),
      round('quarter_final', [
        tie('a', 'b', 'a'),
        tie('c', 'd', 'd'),
        tie('e', 'f', 'e'),
        tie('h', 'g', 'g'),
      ]),
      round('semi_final', [tie('a', 'd', 'a'), tie('e', 'g', null)]),
      round('third_place', [tie('d', 'g', null)]),
    ];
    expect(decidedRounds({ slots, rounds: 3 }, { rounds }, 0)).toEqual([['a', 'd', 'e', 'g']]);
    expect(decidedRounds({ slots, rounds: 3 }, { rounds }, 1)).toEqual([]);
    rounds[2] = round('semi_final', [tie('a', 'd', 'a'), tie('e', 'g', 'g')]);
    rounds.push(round('final', [tie('a', 'g', 'g')]));
    expect(decidedRounds({ slots, rounds: 3 }, { rounds }, 1)).toEqual([['a', 'g'], ['g']]);
    // chaveamento de outra fase: nada
    expect(decidedRounds({ slots: [['a', 'z']], rounds: 1 }, { rounds }, 0)).toEqual([]);
  });

  it('a trava acompanha o primeiro jogo da 1ª fase (remarcado ou já começado)', () => {
    const now = new Date('2026-08-10T12:00:00Z');
    const two: [string, string][] = [
      ['a', 'b'],
      ['c', 'd'],
    ];
    const withLegs = (t: ReturnType<typeof tie>, starts: string) => ({ ...t, legs: [{ starts_at: starts }] });
    const first = round('quarterfinal', [
      withLegs(tie('a', 'b', null), '2026-08-12T22:00:00Z'),
      withLegs(tie('d', 'c', null), '2026-08-11T20:00:00Z'),
    ] as never);
    expect(firstRoundStart({ slots: two }, { rounds: [first] }, now)).toEqual(
      new Date('2026-08-11T20:00:00Z'),
    );
    const started = round('quarterfinal', [
      withLegs(tie('a', 'b', null), '2026-08-12T22:00:00Z'),
      { ...withLegs(tie('c', 'd', null), '2026-08-10T11:00:00Z'), status: 'live' },
    ] as never);
    expect(firstRoundStart({ slots: two }, { rounds: [started] }, now)).toEqual(now);
    expect(firstRoundStart({ slots: [['x', 'y']] }, { rounds: [first] }, now)).toBeNull();
  });
});

describe('bracketOrderKnown (#1803)', () => {
  const tie = (home: string | null, away: string | null) =>
    ({
      home: home ? { id: home } : null,
      away: away ? { id: away } : null,
    }) as unknown as Parameters<typeof bracketOrderKnown>[0][number];
  const first = [tie('a', 'b'), tie('c', 'd'), tie('e', 'f'), tie('g', 'h')];
  it('sem a fase seguinte, a ordem é por data', () => {
    expect(bracketOrderKnown(first, undefined)).toBe(false);
    expect(bracketOrderKnown(first, [])).toBe(false);
  });
  it('com um time de cada par no confronto certo da fase seguinte, segue o chaveamento', () => {
    expect(bracketOrderKnown(first, [tie('a', 'd'), tie('f', 'g')])).toBe(true);
    // a e e no mesmo confronto: os confrontos 0 e 2 se cruzam, não 0 e 1 (ordem por data)
    expect(bracketOrderKnown(first, [tie('a', 'e'), tie('c', 'g')])).toBe(false);
    // só parte da fase seguinte conhecida
    expect(bracketOrderKnown(first, [tie('a', null), tie(null, null)])).toBe(false);
  });
  it('com um confronto só, não há ordem a seguir', () => {
    expect(bracketOrderKnown([tie('a', 'b')], undefined)).toBe(true);
  });
});
