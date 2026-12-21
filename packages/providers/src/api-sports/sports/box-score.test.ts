import { describe, expect, it } from 'vitest';
import { boxScoreTeamTotals, nbaBoxScorePlayer, readBoxScore, startersKnown } from './box-score.js';
import { normalizeSportEnvelope } from './normalize.js';
import { loadSportFixture } from '../../../test/load-fixture.js';

const at = new Date('2026-12-16T12:00:00Z');

const row = (o: Record<string, unknown>) => ({
  player: { id: 124, firstname: 'Stephen', lastname: 'Curry' },
  team: { id: 11, name: 'Golden State Warriors' },
  game: { id: 15465 },
  points: 28,
  pos: 'PG',
  min: '34',
  fgm: 9,
  fga: 19,
  fgp: '47.4',
  ftm: 4,
  fta: 4,
  tpm: 6,
  tpa: 12,
  offReb: 0,
  defReb: 4,
  totReb: 4,
  assists: 7,
  pFouls: 2,
  steals: 1,
  turnovers: 3,
  blocks: 0,
  plusMinus: '+5',
  comment: null,
  ...o,
});

const RESPONSE = [
  row({}),
  row({
    player: { id: 200, firstname: 'Bench', lastname: 'Guy' },
    pos: null,
    points: 6,
    min: '12:30',
    plusMinus: '-3',
  }),
  row({
    player: { id: 300, firstname: 'Luka', lastname: 'Doncic' },
    team: { id: 17, name: 'Los Angeles Lakers' },
    points: 40,
    pos: 'G',
  }),
];

describe('box score da NBA (players/statistics?game=)', () => {
  it('linha do fornecedor → códigos estáveis, +/- e minutos como número', () => {
    const p = nbaBoxScorePlayer(RESPONSE[1]);
    expect(p).toMatchObject({ player: { id: 200, name: 'Bench Guy' }, starter: false, position: null });
    expect(p!.stats).toMatchObject({
      points: 6,
      minutes: 12.5,
      plus_minus: -3,
      steals: 1,
      blocks: 0,
      turnovers: 3,
    });
    expect(nbaBoxScorePlayer(RESPONSE[0])!.stats).toMatchObject({
      minutes: 34,
      plus_minus: 5,
      rebounds_total: 4,
    });
  });

  it('vira complemento do jogo com os dois times; com menos de cinco por time, ninguém é titular', () => {
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response: RESPONSE }, at, {
      game: '15465',
    });
    expect(out?.items).toBe(3);
    const [sup] = out!.batch.eventSupplements;
    expect(sup!.eventId).toBe('15465');
    const box = readBoxScore(sup!.detail);
    expect(box!.teams.map((t) => t.team.id)).toEqual([11, 17]);
    expect(box!.teams[0]!.players.map((p) => p.starter)).toEqual([false, false]);
  });

  it('resposta real (final de 2025, jogo 7): os cinco primeiros de cada time são os titulares, sem `pos`', () => {
    const { response } = loadSportFixture('nba', 'players-statistics-game-15463.json');
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response }, at, { game: '15463' });
    const box = readBoxScore(out!.batch.eventSupplements![0]!.detail)!;
    const starters = (id: number) =>
      box.teams.find((t) => t.team.id === id)!.players.flatMap((p) => (p.starter ? [p.player.name] : []));
    expect(starters(25)).toEqual([
      'Chet Holmgren',
      'Jalen Williams',
      'Isaiah Hartenstein',
      'Shai Gilgeous-Alexander',
      'Luguentz Dort',
    ]);
    expect(starters(15)).toEqual([
      'Pascal Siakam',
      'Aaron Nesmith',
      'Myles Turner',
      'Andrew Nembhard',
      'Tyrese Haliburton',
    ]);
    // a soma dos jogadores bate com o placar do jogo
    expect(box.teams.map((t) => boxScoreTeamTotals(t.players).points)).toEqual([103, 91]);
  });

  it('posição preenchida não faz titular, e um dos cinco primeiros sem minutos anula a escalação do time', () => {
    const { response } = loadSportFixture('nba', 'players-statistics-game-15463.json');
    const items = (response as Record<string, unknown>[]).map((r, i) => ({
      ...r,
      pos: 'G',
      ...(i === 1 ? { min: '0' } : {}),
    }));
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response: items }, at, {
      game: '15463',
    });
    const box = readBoxScore(out!.batch.eventSupplements![0]!.detail)!;
    expect(box.teams.map((t) => t.players.filter((p) => p.starter).length)).toEqual([0, 5]);
    expect(box.teams.map(startersKnown)).toEqual([false, true]);
  });

  it('linha repetida não toma vaga de titular nem soma duas vezes', () => {
    const { response } = loadSportFixture('nba', 'players-statistics-game-15463.json');
    const items = [(response as unknown[])[0], ...(response as unknown[])];
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response: items }, at, {
      game: '15463',
    });
    const box = readBoxScore(out!.batch.eventSupplements![0]!.detail)!;
    expect(box.teams.map((t) => boxScoreTeamTotals(t.players).points)).toEqual([103, 91]);
    expect(new Set(box.teams[0]!.players.filter((p) => p.starter).map((p) => p.player.id)).size).toBe(5);
  });

  it('temporada de um time (sem game) não gera box score', () => {
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response: RESPONSE }, at, {
      team: '11',
      season: '2025',
    });
    expect(out!.batch.eventSupplements).toEqual([]);
  });

  it('outro esporte no mesmo caminho não gera box score', () => {
    expect(
      normalizeSportEnvelope('basketball', '/players/statistics', { response: RESPONSE }, at, {}),
    ).toBeNull();
  });

  it('total do time soma os jogadores, sem minutos nem +/-', () => {
    const players = RESPONSE.slice(0, 2).map((r) => nbaBoxScorePlayer(r)!);
    const t = boxScoreTeamTotals(players);
    expect(t).toMatchObject({ points: 34, steals: 2, assists: 14 });
    expect(t).not.toHaveProperty('minutes');
    expect(t).not.toHaveProperty('plus_minus');
  });
});
