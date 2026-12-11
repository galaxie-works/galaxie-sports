import { describe, expect, it } from 'vitest';
import type { MatchResult } from '../standings/types.js';
import { markExtraTime } from './extra-time.js';

const jogo = (homeGoals: number, awayGoals: number): MatchResult => ({
  homeId: 'A',
  awayId: 'B',
  homeGoals,
  awayGoals,
});

describe('markExtraTime (#1988)', () => {
  it('vôlei: o quinto set (tie-break) marca o 3 a 2; 3 a 0 e 3 a 1 não', () => {
    const tieBreak = jogo(3, 2);
    markExtraTime(tieBreak, { periods: { s1: { home: 25, away: 20 }, s5: { home: 15, away: 12 } } });
    expect(tieBreak.overtime).toBe(true);
    const direto = jogo(3, 1);
    markExtraTime(direto, { periods: { s1: { home: 25, away: 20 }, s4: { home: 25, away: 22 } } });
    expect(direto.overtime).toBeUndefined();
    const vazio = jogo(3, 0);
    markExtraTime(vazio, { periods: { s5: { home: 0, away: 0 } } });
    expect(vazio.overtime).toBeUndefined();
  });

  it('hóquei: prorrogação marca; o shootout marca e desempata o placar', () => {
    const ot = jogo(3, 2);
    markExtraTime(ot, { periods: { p1: { home: 1, away: 1 }, ot: { home: 1, away: 0 } } });
    expect(ot).toMatchObject({ overtime: true, homeGoals: 3, awayGoals: 2 });
    const so = jogo(2, 2);
    markExtraTime(so, { periods: { so: { home: 1, away: 3 } } });
    expect(so).toMatchObject({ overtime: true, homeGoals: 2, awayGoals: 3 });
  });

  it('futebol (sem parciais de prorrogação) fica como está', () => {
    const m = jogo(3, 2);
    markExtraTime(m, { periods: null });
    expect(m.overtime).toBeUndefined();
  });
});
