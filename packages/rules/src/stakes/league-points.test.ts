import { describe, expect, it } from 'vitest';

import { rulesFrom } from '../test-helpers.js';
import type { Stake } from './codes.js';
import { analyzeLeague, leagueMatchStakes, pointsModel, type LeagueTeamInput } from './league.js';

/**
 * Pontos fora do padrão do futebol (#1490): esporte sem empate, vitória e derrota na prorrogação (hóquei, 3 a 2 do
 * vôlei) e bônus (rúgbi). O mesmo motor, com limites que continuam seguros.
 */
const rules = (points: Record<string, unknown>) =>
  rulesFrom({
    standings: { points },
    league: { teams: 4, matches_per_team: 10, title: true, zones: [] },
  });

const FOOTBALL = { win: 3, draw: 1, loss: 0 };
const NO_DRAW = { win: 3, draw: 0, loss: 0, draws: false };
const VOLLEYBALL = { win: 3, draw: 0, loss: 0, draws: false, overtime: { win: 2, loss: 1 } };
const RUGBY = { win: 4, draw: 2, loss: 0, bonus: { win: 1, draw: 1, loss: 2 } };

const table = (rows: [string, number][]): LeagueTeamInput[] =>
  rows.map(([teamId, points]) => ({ teamId, points, played: 9 }));

function homeCodes(points: Record<string, unknown>, rows: [string, number][]): string[] {
  const r = rules(points);
  const stakes: Stake[] = leagueMatchStakes({
    table: table(rows),
    league: r.league!,
    points: r.standings.points,
    homeId: 'A',
    awayId: 'C',
    nextRound: [{ homeId: 'B', awayId: 'D' }],
  });
  return stakes.filter((s) => s.team === 'home').map((s) => s.code);
}

describe('pontos de outros esportes no motor de liga (#1490)', () => {
  it('o regulamento lê empate, prorrogação e bônus', () => {
    const p = rules({ ...VOLLEYBALL, bonus: { win: 1, draw: 0, loss: 1 } }).standings.points;
    expect(p).toMatchObject({
      draws: false,
      overtime: { win: 2, loss: 1 },
      bonus: { win: 1, draw: 0, loss: 1 },
    });
    expect(rules(FOOTBALL).standings.points).toEqual(FOOTBALL);
  });

  it('modelo de pontos: o futebol continua com um valor por resultado', () => {
    expect(pointsModel(FOOTBALL)).toEqual({
      results: ['W', 'D', 'L'],
      range: { W: { min: 3, max: 3 }, D: { min: 1, max: 1 }, L: { min: 0, max: 0 } },
      max: 3,
    });
    expect(pointsModel(VOLLEYBALL)).toMatchObject({
      results: ['W', 'L'],
      range: { W: { min: 2, max: 3 }, L: { min: 0, max: 1 } },
      max: 3,
    });
    expect(pointsModel(RUGBY).max).toBe(5);
    // Leagues Cup: o empate vai aos pênaltis e vale 1 ou 2, não o `draw`
    expect(pointsModel({ win: 3, draw: 1, loss: 0, shootout: { win: 2, loss: 1 } }).range.D).toEqual({
      min: 1,
      max: 2,
    });
  });

  it('sem empate no esporte, nada de "com o empate"', () => {
    // A 29, B 26: no futebol o empate já basta; sem empate, é a vitória que garante
    const rows: [string, number][] = [
      ['A', 29],
      ['B', 26],
      ['C', 10],
      ['D', 5],
    ];
    expect(homeCodes(FOOTBALL, rows)).toContain('clinches_title_with_draw');
    const codes = homeCodes(NO_DRAW, rows);
    expect(codes).toContain('clinches_title_with_win');
    expect(codes.some((c) => c.includes('draw'))).toBe(false);
  });

  it('vitória na prorrogação vale menos: a garantia conta o mínimo', () => {
    // A 27, B 26: vitória de 3 pontos leva A a 30, acima do teto de B (29); a de 2 (3 a 2) empata em 29
    const rows: [string, number][] = [
      ['A', 27],
      ['B', 26],
      ['C', 10],
      ['D', 5],
    ];
    expect(homeCodes(NO_DRAW, rows)).toContain('clinches_title_with_win');
    const codes = homeCodes(VOLLEYBALL, rows);
    expect(codes).not.toContain('clinches_title_with_win');
    // ainda dá: vencendo, com B perdendo (no máximo 1 ponto na derrota no 3 a 2)
    expect(codes).toContain('can_clinch_title');
  });

  it('bônus do rúgbi: o teto de cada time conta o bônus máximo do jogo', () => {
    const r = rules(RUGBY);
    const out = analyzeLeague({
      table: table([
        ['A', 40],
        ['B', 36],
        ['C', 20],
        ['D', 10],
      ]),
      league: r.league!,
      points: r.standings.points,
    });
    expect(out.find((t) => t.teamId === 'B')!.maxPoints).toBe(41);
    // um jogo vale até 5 (vitória com bônus): A também chega a 45 e ainda não é campeão
    expect(out.find((t) => t.teamId === 'A')!.maxPoints).toBe(45);
    expect(out.find((t) => t.teamId === 'A')!.champion).toBe(false);
  });
});
