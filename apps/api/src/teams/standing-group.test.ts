import { loadCompetitionRules } from '@galaxie/rules/config';
import { describe, expect, it } from 'vitest';
import {
  bonusPointsReader,
  pickStandingGroup,
  standingGroupLabel,
  standingGroupMeta,
} from './standing-group.js';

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

describe('pontos bônus do rúgbi (#786)', () => {
  it('Top 14: o que sobra depois de 4 pela vitória e 2 pelo empate', async () => {
    const read = bonusPointsReader(await loadCompetitionRules('top-14', { season: 2026 }))!;
    expect(read({ points: 50, won: 10, drawn: 1, lost: 3 })).toBe(8);
    expect(read({ points: 30, won: 10, drawn: 0, lost: 0 })).toBeNull();
  });

  it('sem bônus no regulamento, sem leitor', async () => {
    expect(bonusPointsReader(await loadCompetitionRules('nba', { season: 2026 }))).toBeNull();
    expect(bonusPointsReader(null)).toBeNull();
  });
});

describe('divisões com a tabela a que pertencem (#1891)', () => {
  it('NHL: a divisão leva division_of e o current da conferência; a conferência não', async () => {
    const rules = await loadCompetitionRules('nhl', { season: 2026 });
    expect(standingGroupMeta('Eastern Conference', rules, 'east')).toEqual({
      table: 'phase',
      table_key: 'east',
      current: true,
    });
    expect(standingGroupMeta('Atlantic Division', rules, 'east')).toEqual({
      table: null,
      table_key: null,
      current: true,
      division_of: 'east',
    });
    expect(standingGroupMeta('Pacific Division', rules, 'east')).toMatchObject({
      division_of: 'west',
      current: true,
    });
    expect(standingGroupMeta('Atlantic Division', rules, null)).toMatchObject({ current: false });
  });

  it('MLB: a divisão aponta para a liga; sem regulamento, tudo nulo', async () => {
    const rules = await loadCompetitionRules('mlb', { season: 2026 });
    expect(standingGroupMeta('National League West', rules, 'al')).toMatchObject({
      division_of: 'nl',
      current: true,
    });
    expect(standingGroupMeta('Group A', null, null)).toEqual({ table: null, table_key: null, current: null });
  });
});
