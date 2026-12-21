import { describe, expect, it } from 'vitest';
import { loadSportFixture } from '../../../test/load-fixture.js';
import { boxScoreTeamTotals, readBoxScore } from './box-score.js';
import { readGameTeamStats } from './game-stats.js';
import { normalizeSportEnvelope, SPORT_SUPPLEMENT_ENDPOINTS } from './normalize.js';
import type { ApiSportsOtherSport } from './status.js';

const at = new Date('2026-12-18T12:00:00Z');

/** Respostas reais de 18/12/2026; devolve o único complemento gerado. */
function detailOf(sport: ApiSportsOtherSport, endpoint: string, file: string, id: string) {
  const out = normalizeSportEnvelope(sport, endpoint, loadSportFixture(sport, file), at, { id });
  expect(SPORT_SUPPLEMENT_ENDPOINTS.has(endpoint)).toBe(true);
  expect(out!.batch.events).toEqual([]);
  expect(out!.batch.eventSupplements).toHaveLength(1);
  const [s] = out!.batch.eventSupplements!;
  expect(s!.eventId).toBe(id);
  return s!.detail;
}

describe('estatística por jogo fora do futebol (respostas reais)', () => {
  it('basquete: linha de time sem pontos derivados; a soma dos jogadores fecha com o placar', () => {
    const teams = readGameTeamStats(
      detailOf('basketball', '/games/statistics/teams', 'games-statistics-teams-451176.json', '451176'),
    )!.teams;
    const box = readBoxScore(
      detailOf('basketball', '/games/statistics/players', 'games-statistics-players-451176.json', '451176'),
    )!;
    expect(teams.map((t) => t.team.id)).toEqual([152, 143]);
    for (const t of teams) expect(t.stats).not.toHaveProperty('points');
    expect(box.teams.map((t) => [t.team.id, boxScoreTeamTotals(t.players).points])).toEqual([
      [152, 103],
      [143, 91],
    ]);
    expect(teams[0]!.stats).toMatchObject({
      field_goal_pct: 40.2,
      three_pointers_made: 11,
      rebounds_offensive: 13,
      rebounds_defensive: 27,
      rebounds_total: 40,
      steals: 14,
      fouls: 23,
    });
    for (const t of teams) {
      const players = box.teams.find((b) => b.team.id === t.team.id)!.players;
      expect(players.filter((p) => p.starter)).toHaveLength(5);
    }
  });

  it('NBA: linha de time pelo parâmetro `id`; o que vem nulo não vira zero', () => {
    const teams = readGameTeamStats(
      detailOf('nba', '/games/statistics', 'games-statistics-15463.json', '15463'),
    )!.teams;
    expect(teams.map((t) => t.stats.points)).toEqual([103, 91]);
    expect(teams[0]!.stats).toMatchObject({ field_goal_pct: 40.2, steals: 14, turnovers: 8 });
    expect(teams[0]!.stats).not.toHaveProperty('points_in_paint');
  });

  it('futebol americano: valores compostos abertos, posse em segundos, sem os campos trocados', () => {
    const [home] = readGameTeamStats(
      detailOf('american-football', '/games/statistics/teams', 'games-statistics-teams-13466.json', '13466'),
    )!.teams;
    expect(home!.team.name).toBe('Philadelphia Eagles');
    expect(home!.stats).toMatchObject({
      first_downs: 21,
      third_downs_made: 3,
      third_downs_attempted: 12,
      pass_completions: 17,
      pass_attempts: 23,
      penalties: 8,
      penalty_yards: 59,
      sacks: 6,
      possession_time: 36 * 60 + 58,
    });
    // passe e corrida somam o total de jardas
    expect(home!.stats.passing_yards! + home!.stats.rushing_yards!).toBe(home!.stats.yards_total);
    expect(home!.stats).not.toHaveProperty('yards_per_play');
  });

  it('futebol americano: os grupos de um jogador viram uma linha só', () => {
    const box = readBoxScore(
      detailOf(
        'american-football',
        '/games/statistics/players',
        'games-statistics-players-13466.json',
        '13466',
      ),
    )!;
    const eagles = box.teams.find((t) => t.team.id === 12)!.players;
    const hurts = eagles.filter((p) => p.player.name === 'Jalen Hurts');
    expect(hurts).toHaveLength(1);
    expect(hurts[0]!.stats).toMatchObject({
      pass_completions: 17,
      pass_attempts: 22,
      passing_yards: 221,
      passing_touchdowns: 2,
      times_sacked: 2,
      sack_yards_lost: 11,
      rushing_yards: 72,
      rushing_touchdowns: 1,
    });
    expect(eagles.some((p) => p.stats.field_goals_made === 4 && p.stats.kicking_points === 16)).toBe(true);
    expect(new Set(eagles.map((p) => p.player.id)).size).toBe(eagles.length);
  });

  it('AFL: gols e behinds dos jogadores fecham com os do time', () => {
    const teams = readGameTeamStats(
      detailOf('afl', '/games/statistics/teams', 'games-statistics-teams-3058.json', '3058'),
    )!.teams;
    const box = readBoxScore(
      detailOf('afl', '/games/statistics/players', 'games-statistics-players-3058.json', '3058'),
    )!;
    expect(teams[0]!.stats).toMatchObject({ goals: 18, behinds: 9, disposals: 385, tackles: 64 });
    const brisbane = box.teams.find((t) => t.team.id === teams[0]!.team.id)!.players;
    expect(brisbane).toHaveLength(23);
    expect(brisbane[0]!.number).toBe(35);
    expect(brisbane.reduce((a, p) => a + (p.stats.goals ?? 0), 0)).toBe(18);
    expect(brisbane.reduce((a, p) => a + (p.stats.disposals ?? 0), 0)).toBe(385);
  });

  it('MMA: os dois lutadores no bloco de times, com golpes somados e controle em segundos', () => {
    const teams = readGameTeamStats(
      detailOf('mma', '/fights/statistics/fighters', 'fights-statistics-fighters-1749.json', '1749'),
    )!.teams;
    expect(teams.map((t) => t.team.id)).toEqual([2543, 769]);
    expect(teams[0]!.stats).toMatchObject({
      strikes_total: 147,
      strikes_head: 111,
      strikes_power: 86,
      takedowns_landed: 2,
      takedowns_attempted: 4,
      control_time: 203,
      knockdowns: 0,
    });
  });

  it('resposta vazia não gera complemento', () => {
    const out = normalizeSportEnvelope('afl', '/games/statistics/teams', { response: [] }, at, { id: '1' });
    expect(out!.batch.eventSupplements).toEqual([]);
  });
});
