import { describe, expect, it } from 'vitest';
import { boxScoreTeamTotals, nbaBoxScorePlayer, readBoxScore } from './box-score.js';
import { normalizeSportEnvelope } from './normalize.js';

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
  it('linha do fornecedor → códigos estáveis, titular pela posição, +/- e minutos como número', () => {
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

  it('vira complemento do jogo com os dois times, titulares primeiro', () => {
    const out = normalizeSportEnvelope('nba', '/players/statistics', { response: RESPONSE }, at, {
      game: '15465',
    });
    expect(out?.items).toBe(3);
    const [sup] = out!.batch.eventSupplements;
    expect(sup!.eventId).toBe('15465');
    const box = readBoxScore(sup!.detail);
    expect(box!.teams.map((t) => t.team.id)).toEqual([11, 17]);
    expect(box!.teams[0]!.players.map((p) => p.starter)).toEqual([true, false]);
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
