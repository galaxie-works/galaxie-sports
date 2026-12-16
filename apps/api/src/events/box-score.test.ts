import { describe, expect, it } from 'vitest';
import { BOX_SCORE_SPORTS, boxScoreTeamStatistics } from './detail.js';

const player = (stats: Record<string, number>) => ({
  player: { id: 1, name: 'X' },
  starter: true,
  position: 'G',
  comment: null,
  stats,
});

describe('box score no /stats (#2705)', () => {
  it('só a NBA lê o box score por enquanto', () => {
    expect([...BOX_SCORE_SPORTS]).toEqual(['nba']);
  });

  it('total do time somado dos jogadores, com aproveitamento e rótulo no locale', () => {
    const s = boxScoreTeamStatistics(
      [
        player({ points: 20, field_goals_made: 8, field_goals_attempted: 16, steals: 2, minutes: 30 }),
        player({ points: 10, field_goals_made: 4, field_goals_attempted: 9, steals: 1, plus_minus: 4 }),
      ],
      'pt-BR',
    );
    const by = Object.fromEntries(s.map((x) => [x.code, x]));
    expect(by.points).toMatchObject({ numeric: 30, label: 'Pontos', source: 'derived' });
    expect(by.field_goal_pct!.numeric).toBe(48);
    expect(by.steals!.label).toBe('Roubos de bola');
    expect(by).not.toHaveProperty('three_point_pct');
  });
});
