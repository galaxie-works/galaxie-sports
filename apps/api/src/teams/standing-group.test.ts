import { loadCompetitionRules } from '@galaxie/rules/config';
import { describe, expect, it } from 'vitest';
import { pickStandingGroup, standingGroupLabel } from './standing-group.js';

const row = (group: string, played: number, rank: number) => ({ group, played, rank });

describe('linha do time em liga e divisão (#1787)', () => {
  it('MLB: a liga vem antes da divisão, qualquer que seja a ordem do banco', async () => {
    const rules = await loadCompetitionRules('mlb', { season: 2026 });
    const rows = [row('American League East', 150, 1), row('American League', 150, 4)];
    expect(pickStandingGroup(rows, rules)?.group).toBe('American League');
    expect(pickStandingGroup([...rows].reverse(), rules)?.group).toBe('American League');
    expect(standingGroupLabel('American League', rules, 'pt-BR')).toBe('Liga Americana');
    expect(standingGroupLabel('American League East', rules, 'es')).toBe('Liga Americana · Este');
  });

  it('NBA: a conferência, com nome localizado', async () => {
    const rules = await loadCompetitionRules('nba', { season: 2026 });
    const rows = [row('Atlantic', 20, 1), row('Eastern Conference', 20, 3)];
    expect(pickStandingGroup(rows, rules)?.group).toBe('Eastern Conference');
    expect(standingGroupLabel('Eastern Conference', rules, 'pt-BR')).toBe('Conferência Leste');
  });

  it('sem regulamento: fora a classificação geral, e a escolha não depende da ordem', () => {
    const rows = [row('Overall', 10, 2), row('Group B', 10, 1), row('Group A', 10, 3)];
    expect(pickStandingGroup(rows, null)?.group).toBe('Group A');
    expect(pickStandingGroup([...rows].reverse(), null)?.group).toBe('Group A');
    expect(pickStandingGroup([], null)).toBeNull();
    // anual e promedios têm mais jogos, mas não são a fase
    const latam = [
      row('annual', 22, 3),
      row('Promedios', 60, 9),
      row('Tabla Anual', 22, 3),
      row('Clausura', 5, 1),
    ];
    expect(pickStandingGroup(latam, null)?.group).toBe('Clausura');
  });
});
