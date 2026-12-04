import { describe, expect, it } from 'vitest';
import { loadCompetitionRules } from '../config/loader.js';
import { analyzeLeague } from './league.js';
import { pickLeagueTable } from './league-table.js';

/**
 * MLB (#1762): o recálculo grava as ligas e as divisões (`team_groups`); a vaga é o 1º de cada divisão + 3
 * wildcards, pela tabela da liga.
 */
const DIVS = ['East', 'Central', 'West'] as const;

function league(name: 'American League' | 'National League', wins: number[][], played: number) {
  const rows = DIVS.flatMap((d, di) =>
    wins[di]!.map((won, i) => ({
      participantId: `${name[0]}${d[0]}${i + 1}`,
      division: `${name} ${d}`,
      played,
      won,
    })),
  );
  const ranked = (list: typeof rows, group: string) =>
    [...list]
      .sort((a, b) => b.won - a.won)
      .map((r, i) => ({ group, participantId: r.participantId, rank: i + 1, played, points: r.won }));
  return [
    ...ranked(rows, name),
    ...DIVS.flatMap((d) =>
      ranked(
        rows.filter((r) => r.division === `${name} ${d}`),
        `${name} ${d}`,
      ),
    ),
  ];
}

const regular = { kind: 'regular', label: 'Regular Season' };

describe('MLB: liga com divisões e wildcards', () => {
  it('regulamento: team_groups com 15 times por liga e 5 por divisão', async () => {
    const mlb = await loadCompetitionRules('mlb', { season: 2026 });
    expect(mlb.teamGroups?.map((g) => [g.group, g.teams.length])).toEqual([
      ['American League', 15],
      ['American League East', 5],
      ['American League Central', 5],
      ['American League West', 5],
      ['National League', 15],
      ['National League East', 5],
      ['National League Central', 5],
      ['National League West', 5],
    ]);
    const al = mlb.teamGroups!.find((g) => g.group === 'American League')!;
    const divs = mlb.teamGroups!.filter((g) => g.group.startsWith('American League '));
    expect(divs.flatMap((g) => g.teams.map((t) => t.source)).sort()).toEqual(
      al.teams.map((t) => t.source).sort(),
    );
    const names = [
      'Cleveland Guardians',
      'Athletics',
      'Oakland Athletics',
      'St.Louis Cardinals',
      'Boston Red Sox',
    ];
    const all = mlb.teamGroups!.filter((g) => / League$/.test(g.group)).flatMap((g) => g.teams);
    for (const n of names) expect(all.filter((t) => t.test(n))).toHaveLength(1);
    expect(all.filter((t) => t.test('Chicago White Sox'))).toHaveLength(1);
  });

  it('fim da temporada: campeão da divisão fraca entra, o 2º de uma divisão forte vai de wildcard', async () => {
    const mlb = await loadCompetitionRules('mlb', { season: 2026 });
    const rows = league(
      'American League',
      [
        [100, 95, 90, 88, 60],
        [80, 70, 65, 60, 55],
        [92, 85, 75, 70, 50],
      ],
      162,
    );
    const c = pickLeagueTable(mlb, regular, rows, 'AE1', 'AE2');
    expect([c.phase?.key, c.table?.length, c.divisions?.length]).toEqual(['al', 15, 3]);
    const outlooks = analyzeLeague({
      table: c.table!.map((r) => ({ teamId: r.participantId, points: r.points, played: r.played })),
      league: c.rules.league!,
      points: c.rules.standings.points,
      divisions: c.divisions!,
    });
    const status = (id: string) => outlooks.find((o) => o.teamId === id)!.zones[0]!.status;
    // campeões AE1, AC1 (80, 7º na liga) e AW1; wildcards AE2 e AE3 (até o 4º da liga, sempre dentro)
    expect(['AE1', 'AC1', 'AW1', 'AE2', 'AE3'].map(status)).toEqual(Array(5).fill('clinched'));
    // AE4 (5º) também entra, mas a garantia pela posição na liga só vai até spots + wildcards: limite seguro
    expect(status('AE4')).toBe('possible');
    // AC2: 8º na liga e 2º da divisão, fora de tudo
    expect(status('AC2')).toBe('impossible');
  });
});
