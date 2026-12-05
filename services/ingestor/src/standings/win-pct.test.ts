import { describe, expect, it } from 'vitest';
import { regularSeasonCutoff, teamGroupTables, winPct, winPctTables } from './win-pct.js';

const game = (homeId: string, awayId: string, homeGoals: number, awayGoals: number, day: number) => ({
  homeId,
  awayId,
  homeGoals,
  awayGoals,
  playedAt: `2024-10-${String(day).padStart(2, '0')}T00:00:00Z`,
});

describe('winPctTables', () => {
  it('ordena por aproveitamento, não por vitórias, com pontos = vitórias', () => {
    // A: 2-0 em 2 jogos (1.000); B: 2-2 em 4 (.500); C: 1-3 em 4 (.250)
    const [table] = winPctTables([
      game('A', 'B', 5, 2, 1),
      game('B', 'C', 3, 1, 2),
      game('C', 'B', 4, 0, 3),
      game('A', 'C', 7, 6, 4),
      game('B', 'C', 2, 1, 5),
      game('C', 'B', 0, 9, 6),
    ]);
    expect(table!.group).toBe('');
    expect(table!.rows.map((r) => [r.teamId, r.rank, r.won, r.lost, r.points])).toEqual([
      ['A', 1, 2, 0, 2],
      ['B', 2, 3, 2, 3],
      ['C', 3, 1, 4, 1],
    ]);
    const b = table!.rows[1]!;
    expect([b.goalsFor, b.goalsAgainst, b.goalDifference]).toEqual([16, 11, 5]);
    expect(b.form).toEqual(['L', 'W', 'L', 'W', 'W']);
  });

  it('desempata pct igual por vitórias e depois saldo de corridas', () => {
    const [table] = winPctTables([
      game('A', 'B', 1, 0, 1),
      game('B', 'A', 10, 0, 2),
      game('C', 'D', 3, 2, 3),
      game('D', 'C', 2, 1, 4),
    ]);
    expect(table!.rows.map((r) => r.teamId)).toEqual(['B', 'C', 'D', 'A']);
  });

  it('pct ignora empates', () => {
    expect(winPct(3, 1)).toBe(0.75);
    expect(winPct(0, 0)).toBe(0);
  });
});

describe('regularSeasonCutoff', () => {
  const g = (homeId: string, awayId: string, date: string) => ({
    homeId,
    awayId,
    homeGoals: 1,
    awayGoals: 0,
    playedAt: `${date}T01:00:00.000Z`,
  });
  // fase regular de 4 times até 28/12; round robin dos 2 primeiros a partir de 02/01
  const regular = [
    ...['2024-12-10', '2024-12-15', '2024-12-20'].flatMap((d) => [g('A', 'B', d), g('C', 'D', d)]),
    g('A', 'C', '2024-12-28'),
    g('B', 'D', '2024-12-28'),
  ];

  it('corta no último jogo dos eliminados', () => {
    const cutoff = regularSeasonCutoff([...regular, g('A', 'B', '2025-01-02'), g('B', 'A', '2025-01-05')]);
    expect(cutoff).toBe('2024-12-28T19:00:00.000Z');
  });

  it('sem corte quando todos terminam juntos', () => {
    expect(regularSeasonCutoff(regular)).toBeNull();
  });

  it('time que desistiu cedo não vira corte', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      g('A', 'B', `2024-11-${String(10 + i).padStart(2, '0')}`),
    );
    expect(regularSeasonCutoff([g('C', 'A', '2024-11-01'), ...many])).toBeNull();
  });
});

describe('teamGroupTables (MLB, #1762)', () => {
  const names = new Map([
    ['A', 'New York Yankees'],
    ['B', 'Boston Red Sox'],
    ['C', 'Chicago White Sox'],
    ['D', 'Detroit Tigers'],
    ['AS', 'American League'],
    ['NS', 'National League'],
  ]);
  const groups = [
    { group: 'American League', teams: [/\byankees$/i, /\bred sox$/i, /\bwhite sox$/i, /\btigers$/i] },
    { group: 'American League East', teams: [/\byankees$/i, /\bred sox$/i] },
    { group: 'American League Central', teams: [/\bwhite sox$/i, /\btigers$/i] },
  ];
  // duas voltas iguais (cada time com mais de 3 jogos) e o All-Star entre as seleções
  const round = (d: number) => [
    game('A', 'C', 5, 2, d),
    game('B', 'D', 3, 1, d + 1),
    game('D', 'A', 4, 0, d + 2),
    game('C', 'B', 7, 6, d + 3),
    game('A', 'B', 2, 1, d + 4),
  ];
  const tables = () => winPctTables([...round(1), ...round(10), game('AS', 'NS', 1, 0, 20)]);

  it('grava a liga e as divisões com a campanha inteira de cada time', () => {
    const r = teamGroupTables(tables(), names, groups);
    if (!('tables' in r)) throw new Error(r.reason);
    const show = r.tables.map((t) => [
      t.group,
      t.rows.map((x) => `${x.teamId} ${x.rank}º ${x.won}-${x.lost}`),
    ]);
    // D à frente de C no saldo de corridas (+4 contra -4)
    expect(show).toEqual([
      ['American League', ['A 1º 4-2', 'D 2º 2-2', 'C 3º 2-2', 'B 4º 2-4']],
      ['American League East', ['A 1º 4-2', 'B 2º 2-4']],
      ['American League Central', ['D 1º 2-2', 'C 2º 2-2']],
    ]);
    expect(r.tables[1]!.rows[0]!.group).toBe('American League East');
  });

  it('time renomeado (com campanha) ou expressão que casa com dois: fica a tabela única, com o motivo', () => {
    const renamed = new Map(names).set('D', 'Detroit Motors');
    expect(teamGroupTables(tables(), renamed, groups)).toEqual({
      reason: 'times fora de team_groups: Detroit Motors',
    });
    const loose = [{ group: 'AL', teams: [/sox$/i, /\byankees$/i] }];
    expect(teamGroupTables(tables(), names, loose)).toMatchObject({
      reason: expect.stringMatching(/casa com 2 times/),
    });
  });

  it('abertura da temporada: time que ainda não jogou fica de fora, os grupos saem com os que jogaram', () => {
    const r = teamGroupTables(winPctTables([game('A', 'B', 3, 2, 1)]), names, groups);
    if (!('tables' in r)) throw new Error(r.reason);
    expect(r.tables.map((t) => [t.group, t.rows.map((x) => x.teamId)])).toEqual([
      ['American League', ['A', 'B']],
      ['American League East', ['A', 'B']],
    ]);
  });

  it('time com campanha fora dos grupos: fica a tabela única', () => {
    const r = teamGroupTables(tables(), names, groups.slice(1, 2));
    expect(r).toMatchObject({ reason: expect.stringMatching(/fora de team_groups: .*White Sox/) });
  });
});

describe('tabela pela campanha com o regulamento (#1891)', () => {
  it('NHL: 2 pela vitória (também na prorrogação), 1 pela derrota na prorrogação, ordem por pontos', () => {
    const nhl = {
      points: { win: 2, draw: 0, loss: 0, overtime: { win: 2, loss: 1 } },
      order: 'points',
    } as const;
    const [table] = winPctTables(
      [
        { ...game('A', 'B', 3, 2, 1), overtime: true },
        game('B', 'C', 4, 1, 2),
        game('C', 'A', 2, 1, 3),
        { ...game('C', 'B', 2, 3, 4), overtime: true },
      ],
      nhl,
    );
    // A: V na prorrogação + D = 2; B: D na prorrogação + V + V na prorrogação = 5; C: V + D + D na prorrogação = 3
    const show = table!.rows.map((r) => [
      r.teamId,
      r.rank,
      r.points,
      r.won,
      r.drawn,
      r.lost,
      r.shootoutWon ?? 0,
      r.shootoutLost ?? 0,
    ]);
    // o writer grava won = won + shootoutWon e lost = lost + shootoutLost, com ot_won/ot_lost à parte
    expect(show).toEqual([
      ['B', 1, 5, 1, 2, 0, 1, 1],
      ['C', 2, 3, 1, 1, 1, 0, 1],
      ['A', 3, 2, 0, 1, 1, 1, 0],
    ]);
    expect(table!.rows[2]!.form).toEqual(['W', 'L']);
  });

  it('NHL: com os mesmos pontos, na frente quem jogou menos', () => {
    const nhl = {
      points: { win: 2, draw: 0, loss: 0, overtime: { win: 2, loss: 1 } },
      order: 'points',
    } as const;
    // A: 2 pontos em 1 jogo; B: 2 pontos em 2 (V e D)
    const [table] = winPctTables(
      [game('A', 'C', 3, 1, 1), game('B', 'D', 2, 1, 1), game('D', 'B', 5, 0, 2)],
      nhl,
    );
    expect(table!.rows.map((r) => r.teamId).slice(0, 2)).toEqual(['A', 'D']);
    expect(table!.rows.findIndex((r) => r.teamId === 'A')).toBeLessThan(
      table!.rows.findIndex((r) => r.teamId === 'B'),
    );
  });

  it('NFL: empate vale meia vitória no aproveitamento e 1 ponto (2 pela vitória)', () => {
    const nfl = { points: { win: 2, draw: 1, loss: 0 }, order: 'win_percentage' } as const;
    // A: V + E (.750); B: V + D (.500); C: E + D (.250)
    const [table] = winPctTables(
      [game('A', 'C', 20, 20, 1), game('B', 'C', 24, 3, 2), game('A', 'B', 17, 10, 3)],
      nfl,
    );
    expect(table!.rows.map((r) => [r.teamId, r.points, r.won, r.drawn, r.lost])).toEqual([
      ['A', 3, 1, 1, 0],
      ['B', 2, 1, 0, 1],
      ['C', 1, 0, 1, 1],
    ]);
  });

  it('prorrogação sem pontos próprios no regulamento (NBA) conta como vitória e derrota comuns', () => {
    const nba = { points: { win: 1, draw: 0, loss: 0 }, order: 'win_percentage' } as const;
    const [table] = winPctTables([{ ...game('A', 'B', 120, 118, 1), overtime: true }], nba);
    expect(table!.rows.map((r) => [r.teamId, r.won, r.lost, r.points, r.shootoutWon ?? 0])).toEqual([
      ['A', 1, 0, 1, 0],
      ['B', 0, 1, 0, 0],
    ]);
  });

  it('NHL: divisões e conferências pelos nomes, com a ordem por pontos', () => {
    const nhl = {
      points: { win: 2, draw: 0, loss: 0, overtime: { win: 2, loss: 1 } },
      order: 'points',
    } as const;
    const names = new Map([
      ['A', 'Boston Bruins'],
      ['B', 'Toronto Maple Leafs'],
      ['C', 'Utah Mammoth'],
    ]);
    const groups = [
      { group: 'Atlantic Division', teams: [/\bbruins$/i, /\bmaple leafs$/i] },
      { group: 'Central Division', teams: [/^utah\b/i, /\bstars$/i] },
    ];
    const tables = winPctTables(
      [{ ...game('A', 'B', 2, 1, 1), overtime: true }, game('B', 'C', 3, 0, 2), game('C', 'A', 4, 2, 3)],
      nhl,
    );
    const r = teamGroupTables(tables, names, groups, nhl);
    if (!('tables' in r)) throw new Error(r.reason);
    expect(r.tables.map((t) => [t.group, t.rows.map((x) => `${x.teamId} ${x.points}`)])).toEqual([
      ['Atlantic Division', ['B 3', 'A 2']],
      ['Central Division', ['C 2']],
    ]);
  });
});
