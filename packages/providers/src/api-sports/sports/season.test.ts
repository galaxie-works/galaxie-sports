import { describe, expect, it } from 'vitest';
import { loadSportFixture } from '../../../test/load-fixture.js';
import { normalizeSportEnvelope } from './normalize.js';
import { feetToCm, poundsToKg } from './season.js';
import type { ApiSportsOtherSport } from './status.js';

const at = new Date('2026-12-18T12:00:00Z');
const teamSeason = { competitionId: '1', year: 2024 };
const run = (sport: ApiSportsOtherSport, endpoint: string, file: string, params: Record<string, string>) =>
  normalizeSportEnvelope(sport, endpoint, loadSportFixture(sport, file), at, params, { teamSeason })!;

describe('campanha do time na temporada (respostas reais)', () => {
  it.each([
    ['basketball', '/statistics', '12', 107, 85, 0, 22],
    ['baseball', '/teams/statistics', '1', 196, 100, null, 93],
    ['handball', '/teams/statistics', '39', 34, 7, 3, 24],
    ['hockey', '/teams/statistics', '57', 112, 65, null, 47],
    ['rugby', '/teams/statistics', '16', 27, 13, 2, 12],
    ['volleyball', '/teams/statistics', '132', 38, 28, 0, 10],
  ] as const)('%s', (sport, endpoint, league, played, won, drawn, lost) => {
    const out = run(sport, endpoint, 'team-season.json', {});
    expect(out.items).toBe(1);
    const [s] = out.batch.teamSeasonStats;
    expect(s).toMatchObject({ season: { competitionId: league, year: 2024 }, played, won, drawn, lost });
    expect(s!.goalsFor).toBeGreaterThan(0);
    expect(s!.goalsAgainst).toBeGreaterThan(0);
    const { record, goals } = s!.stats;
    expect(record.played.home! + record.played.away!).toBe(played);
    expect(goals.scored.home! + goals.scored.away!).toBe(s!.goalsFor);
    expect(goals.scored_average.total).toBeCloseTo(s!.goalsFor! / played, 0);
    expect(s!.stats.totals).toBeUndefined();
  });

  it('NBA e AFL: totais e médias, sem campanha inventada', () => {
    const [nba] = run('nba', '/teams/statistics', 'team-season.json', { id: '15', season: '2024' }).batch
      .teamSeasonStats;
    expect(nba).toMatchObject({
      participantId: '15',
      season: { competitionId: 'standard', year: 2024 },
      played: 109,
      won: null,
      goalsFor: null,
    });
    expect(nba!.stats.totals!.points).toEqual({ total: 12744, average: 116.9 });
    expect(nba!.stats.totals).not.toHaveProperty('fast_break_points');
    const [afl] = run('afl', '/teams/statistics', 'team-season.json', { id: '14', season: '2024' }).batch
      .teamSeasonStats;
    expect(afl).toMatchObject({
      participantId: '14',
      season: { competitionId: '1', year: 2024 },
      played: 26,
    });
    expect(afl!.stats.totals!.disposals).toEqual({ total: 9257, average: 356 });
  });

  it('time sem jogo na temporada não vira linha', () => {
    const body = structuredClone(loadSportFixture('rugby', 'team-season.json')) as unknown as {
      response: { games: { played: unknown } };
    };
    body.response.games.played = { home: 0, away: 0, all: 0 };
    const out = normalizeSportEnvelope('rugby', '/teams/statistics', body, at, {});
    expect(out!.batch.teamSeasonStats).toEqual([]);
  });
});

describe('elencos (respostas reais)', () => {
  it('futebol americano: medidas, camisa e posição, na temporada do time', () => {
    const { batch } = run('american-football', '/players', 'players-12-2024.json', {
      team: '12',
      season: '2024',
    });
    expect(batch.persons).toHaveLength(86);
    expect(batch.persons[0]).toMatchObject({
      id: '219',
      name: 'Saquon Barkley',
      heightCm: 183,
      weightKg: 106,
    });
    expect(batch.rosters[0]).toMatchObject({
      participantId: '12',
      season: teamSeason,
      number: 26,
      position: 'RB',
    });
  });

  it('basquete e AFL: nome e elenco; sem a temporada do time, nada', () => {
    const basket = run('basketball', '/players', 'players-152-2024.json', {
      team: '152',
      season: '2024-2025',
    }).batch;
    expect([basket.persons.length, basket.rosters.length]).toEqual([20, 20]);
    const afl = run('afl', '/players', 'players-14-2024.json', { team: '14', season: '2024' }).batch;
    expect(afl.persons).toHaveLength(36);
    expect(afl.rosters[0]!.season).toEqual({ competitionId: '1', year: 2024 });
    const none = normalizeSportEnvelope(
      'basketball',
      '/players',
      loadSportFixture('basketball', 'players-152-2024.json'),
      at,
      { team: '152', season: '2024-2025' },
    );
    expect(none!.batch.rosters).toEqual([]);
  });

  it('medidas', () => {
    expect([feetToCm(`6' 2"`), feetToCm(`5' 7'`), feetToCm(`70'`), feetToCm(null)]).toEqual([
      188,
      170,
      2134,
      null,
    ]);
    expect([poundsToKg('233 lbs'), poundsToKg('-')]).toEqual([106, null]);
  });
});

describe('jogador na temporada (respostas reais)', () => {
  it('futebol americano: códigos por função, com separador de milhar', () => {
    const { batch } = run('american-football', '/players/statistics', 'players-statistics-12-2024.json', {
      team: '12',
      season: '2024',
    });
    const hurts = batch.personSeasonStats.find((s) => s.personId === '830')!;
    expect(hurts).toMatchObject({ participantId: '12', season: teamSeason, appearances: null });
    expect(hurts.stats.statistics).toMatchObject({
      passing_yards: 2903,
      passing_touchdowns: 18,
      rushing_touchdowns: 14,
      points: 84,
    });
  });

  it('NBA: soma os jogos em que o jogador entrou, sem repetir jogo', () => {
    const row = (game: number, points: number, min: string) => ({
      player: { id: 479, firstname: 'Pascal', lastname: 'Siakam' },
      team: { id: 15 },
      game: { id: game },
      points,
      min,
      totReb: 5,
    });
    const response = [row(1, 15, '16'), row(2, 20, '30'), row(2, 20, '30'), row(3, 0, '0')];
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response }, at, {
      team: '15',
      season: '2024',
    });
    expect(out!.batch.personSeasonStats).toHaveLength(1);
    expect(out!.batch.personSeasonStats[0]).toMatchObject({
      personId: '479',
      season: { competitionId: 'standard', year: 2024 },
      appearances: 2,
      minutes: 46,
      stats: { statistics: { points: 35, rebounds_total: 10 } },
    });
    expect(out!.batch.eventSupplements).toEqual([]);
  });
});

describe('lutador (respostas reais)', () => {
  it('ficha em medidas métricas; cartel vazio do fornecedor não vira zero', () => {
    const [p] = run('mma', '/fighters', 'fighters-769.json', { id: '769' }).batch.participants;
    expect(p).toMatchObject({ id: '769', kind: 'fighter', name: 'Adrian Yanez', birthDate: null });
    expect(p!.fighter).toEqual({
      gender: 'M',
      height_cm: 170,
      weight_kg: 62,
      reach_cm: 178,
      stance: 'Orthodox',
      category: 'Bantamweight',
      gym: 'Metro Fight Club',
    });
    expect(
      run('mma', '/fighters/records', 'fighters-records-769.json', { id: '769' }).batch.participants,
    ).toEqual([]);
  });

  it('cartel por método', () => {
    const response = [
      {
        fighter: { id: 1, name: 'X' },
        total: { win: 10, loss: 2, draw: 0 },
        ko: { win: 4, loss: 1 },
        sub: { win: 3, loss: null },
      },
    ];
    const out = normalizeSportEnvelope('mma', '/fighters/records', { response }, at);
    expect(out!.batch.participants[0]!.fighter).toEqual({
      record: {
        wins: 10,
        losses: 2,
        draws: 0,
        ko_wins: 4,
        ko_losses: 1,
        submission_wins: 3,
        submission_losses: null,
      },
    });
  });
});
