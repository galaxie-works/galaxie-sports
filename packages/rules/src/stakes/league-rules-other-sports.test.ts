import { describe, expect, it } from 'vitest';

import { loadCompetitionRules } from '../config/loader.js';
import { leagueMatchStakes, pointsModel, type LeagueTeamInput } from './league.js';

/**
 * Regulamentos de liga fora do futebol (#1490, parte 2): cada YAML carrega com o modelo de pontos do esporte e
 * o motor tira dele o que está em jogo sem prometer o que a tabela ainda não garante.
 */
const ids = (n: number) => Array.from({ length: n }, (_, i) => `T${String(i + 1).padStart(2, '0')}`);

/** Tabela com todos os times em `played` jogos e pontos decrescentes de `top` em passos de `step`. */
function table(n: number, played: number, top: number, step: number): LeagueTeamInput[] {
  return ids(n).map((teamId, i) => ({ teamId, points: top - i * step, played }));
}

async function homeCodes(slug: string, rows: LeagueTeamInput[], homeId: string, awayId: string) {
  const r = await loadCompetitionRules(slug);
  return leagueMatchStakes({
    table: rows,
    league: r.league!,
    points: r.standings.points,
    homeId,
    awayId,
    nextRound: [],
  })
    .filter((s) => s.team === 'home')
    .map((s) => s.code);
}

describe('regulamentos de liga de outros esportes (#1490)', () => {
  it.each([
    ['shl', 14, 52, 3, false],
    ['del', 14, 52, 3, false],
    ['top-14', 14, 26, 5, true],
    ['handball-bundesliga', 18, 34, 2, true],
    ['nbb', 18, 34, 1, false],
    ['superliga-masculina', 12, 22, 3, false],
    ['superliga-feminina', 12, 22, 3, false],
  ] as const)('%s: %i times, %i jogos, até %i pontos por jogo', async (slug, teams, matches, max, draws) => {
    const r = await loadCompetitionRules(slug);
    expect(r.league).toMatchObject({ teams, matchesPerTeam: matches });
    const model = pointsModel(r.standings.points);
    expect(model.max).toBe(max);
    expect(model.results.includes('D')).toBe(draws);
    expect(r.standings.tieBreakers.at(-1)?.criterion).toBe('drawing_of_lots');
  });

  it('hóquei (SHL): sem empate, a prorrogação conta a vitória pelo mínimo e a derrota pelo máximo', async () => {
    const r = await loadCompetitionRules('shl');
    expect(pointsModel(r.standings.points).range).toMatchObject({
      W: { min: 2, max: 3 },
      L: { min: 0, max: 1 },
    });
  });

  it('vôlei (Superliga): o 3 a 2 vale 2 para quem vence e 1 para quem perde', async () => {
    const r = await loadCompetitionRules('superliga-masculina');
    expect(pointsModel(r.standings.points).range).toMatchObject({
      W: { min: 2, max: 3 },
      L: { min: 0, max: 1 },
    });
  });

  it('Superliga na última rodada: o 8º com 4 pontos de folga já está nos playoffs', async () => {
    // Um jogo vale no máximo 3: com 4 de folga o 9º não alcança mais o 8º.
    expect(await homeCodes('superliga-masculina', table(12, 21, 60, 4), 'T08', 'T12')).toContain(
      'qualifies_for_quarter_finals',
    );
  });

  it('SHL na última rodada: o 6º com 4 pontos de folga já tem a vaga direta, e o 7º ainda sonha com ela', async () => {
    // Um jogo vale no máximo 3: com 4 de folga o 7º não alcança mais o 6º.
    expect(await homeCodes('shl', table(14, 51, 120, 4), 'T06', 'T13')).toEqual([
      'qualifies_for_quarter_finals',
    ]);
    // Com duas rodadas e 2 pontos entre cada um, o 7º já está no play-in e ainda pode subir.
    expect(await homeCodes('shl', table(14, 50, 120, 2), 'T07', 'T13')).toEqual([
      'qualifies_for_play_in',
      'can_qualify_for_quarter_finals',
    ]);
  });

  it('Top 14 na última rodada: o 13º não ganha "permanência" por fugir só da queda direta (o barrage conta) e o líder já está na semifinal', async () => {
    const r = await loadCompetitionRules('top-14');
    const stakes = leagueMatchStakes({
      table: table(14, 25, 90, 5),
      league: r.league!,
      points: r.standings.points,
      homeId: 'T13',
      awayId: 'T01',
      nextRound: [],
    }).map((s) => [s.team, s.code]);
    expect(stakes).toEqual([
      ['home', 'at_risk_of_relegation'],
      ['away', 'qualifies_for_semi_finals'],
    ]);
  });

  it('Top 14: o bônus pesa no teto, então quem está a 5 pontos ainda alcança na última rodada', async () => {
    const r = await loadCompetitionRules('top-14');
    expect(pointsModel(r.standings.points).range.W).toEqual({ min: 4, max: 5 });
    expect(pointsModel(r.standings.points).range.L).toEqual({ min: 0, max: 1 });
  });

  it('NBB: a tabela é por vitórias; com 3 de folga a 3 jogos do fim, o 16º ainda não garante os playoffs', async () => {
    const rows = table(18, 31, 40, 1);
    rows[15]!.points = 18;
    rows[16]!.points = 15;
    rows[17]!.points = 10;
    const codes = await homeCodes('nbb', rows, 'T16', 'T18');
    expect(codes).not.toContain('qualifies_for_round_of_16');
    expect(codes.some((c) => c.includes('draw'))).toBe(false);
  });

  it('NBB 2025/26 (season 2025) ainda tinha 20 clubes e 38 jogos, sem zona de queda conferida', async () => {
    const old = await loadCompetitionRules('nbb', { season: 2025 });
    expect(old.league).toMatchObject({ teams: 20, matchesPerTeam: 38 });
    expect(old.league!.zones.map((z) => z.id)).toEqual(['round_of_16']);
    const now = await loadCompetitionRules('nbb', { season: 2026 });
    expect(now.league).toMatchObject({ teams: 18, matchesPerTeam: 34 });
  });

  it('NBA: conferência de 15, 82 jogos; com 6 de folga a 4 do fim, o 6º garante os playoffs diretos', async () => {
    for (const slug of ['nba']) {
      const r = await loadCompetitionRules(slug, { season: 2026 });
      expect(r.tables.map((t) => [t.key, t.crossGroupMatches])).toEqual([
        ['east', true],
        ['west', true],
      ]);
      expect(r.league).toMatchObject({ teams: 15, matchesPerTeam: 82, title: false });
    }
    const rows = table(15, 78, 60, 1);
    rows[6]!.points = 49; // 7º a 6 vitórias do 6º (55), com 4 jogos para cada um
    for (let i = 7; i < 15; i++) rows[i]!.points = 48 - i;
    expect(await homeCodes('nba', rows, 'T06', 'T07')).toContain('qualifies_for_playoffs');
  });

  it('Handball-Bundesliga: campeão pela tabela, com empate de 1 ponto', async () => {
    // Líder com 2 de folga para o 2º (64) a uma rodada do fim: o empate (1 ponto) fecha a conta.
    const rows = table(18, 33, 65, 1);
    rows[0]!.points = 66;
    const codes = await homeCodes('handball-bundesliga', rows, 'T01', 'T10');
    expect(codes).toContain('clinches_title_with_draw');
  });
});
