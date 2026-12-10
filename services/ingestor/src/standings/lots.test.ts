import { describe, expect, it } from 'vitest';
import { loadCompetitionRules } from '@galaxie/rules/config';
import type { StandingRow, StandingsTable } from '@galaxie/rules';
import { rawStandingRows, settleLotsByCurrent, type CurrentStandingRow } from './lots.js';

const row = (teamId: string, rank: number, extra: Partial<StandingRow> = {}): StandingRow =>
  ({
    teamId,
    rank,
    played: 3,
    points: 4,
    goalDifference: -1,
    zone: rank <= 2 ? 'semi_finals' : 'elimination',
    unresolvedTieWith: [],
    decidedBy: 'goal_difference',
    ...extra,
  }) as StandingRow;

// Copa do Golfo 2026, grupo A: Omã e Iraque empatados em tudo; o motor põe o Iraque em 2º pela ordem do id, e o
// sorteio da organizadora pôs Omã
const groupA = (): StandingsTable => ({
  group: 'Group A',
  rows: [
    row('saudi', 1, { points: 9, goalDifference: 6, decidedBy: null }),
    row('iraq', 2, { unresolvedTieWith: ['oman'] }),
    row('oman', 3, { unresolvedTieWith: ['iraq'], decidedBy: 'drawing_of_lots' }),
    row('kuwait', 4, { points: 0, goalDifference: -4 }),
  ],
});

const published = (ranks: Record<string, number>, played = 3, group = 'Group A'): CurrentStandingRow[] =>
  Object.entries(ranks).map(([participantId, rank]) => ({ group, participantId, rank, played }));

describe('settleLotsByCurrent: empate de sorteio segue a tabela gravada (#1187)', () => {
  it('Omã em 2º, como no sorteio; posição, zona e critério ficam no lugar', () => {
    const [t] = settleLotsByCurrent([groupA()], published({ saudi: 1, oman: 2, iraq: 3, kuwait: 4 }));
    expect(t!.rows.map((r) => [r.teamId, r.rank, r.zone, r.decidedBy])).toEqual([
      ['saudi', 1, 'semi_finals', null],
      ['oman', 2, 'semi_finals', 'goal_difference'],
      ['iraq', 3, 'elimination', 'drawing_of_lots'],
      ['kuwait', 4, 'elimination', 'goal_difference'],
    ]);
    expect(t!.rows[1]!.unresolvedTieWith).toEqual(['iraq']);
  });

  it('tabela gravada de outro momento (menos jogos) ou de outro grupo não decide nada', () => {
    const before = groupA().rows.map((r) => r.teamId);
    const stale = settleLotsByCurrent([groupA()], published({ oman: 2, iraq: 3 }, 2));
    expect(stale[0]!.rows.map((r) => r.teamId)).toEqual(before);
    const other = settleLotsByCurrent([groupA()], published({ oman: 2, iraq: 3 }, 3, 'Group B'));
    expect(other[0]!.rows.map((r) => r.teamId)).toEqual(before);
  });

  it('sem linha gravada de um dos empatados, fica a ordem do motor', () => {
    const out = settleLotsByCurrent([groupA()], published({ oman: 2 }));
    expect(out[0]!.rows.map((r) => r.teamId)).toEqual(['saudi', 'iraq', 'oman', 'kuwait']);
  });

  it('empate triplo: os três na ordem gravada', () => {
    const t: StandingsTable = {
      group: '',
      rows: [
        row('a', 1, { unresolvedTieWith: ['b', 'c'] }),
        row('b', 2, { unresolvedTieWith: ['a', 'c'] }),
        row('c', 3, { unresolvedTieWith: ['a', 'b'] }),
        row('d', 4),
      ],
    };
    const [out] = settleLotsByCurrent([t], published({ c: 1, a: 2, b: 3, d: 4 }, 3, ''));
    expect(out!.rows.map((r) => [r.teamId, r.rank])).toEqual([
      ['c', 1],
      ['a', 2],
      ['b', 3],
      ['d', 4],
    ]);
  });

  it('tabela sem empate de sorteio volta igual', () => {
    const t: StandingsTable = { group: 'x', rows: [row('a', 1), row('b', 2)] };
    expect(settleLotsByCurrent([t], [])[0]).toBe(t);
  });
});

describe('rawStandingRows: linhas da /standings do raw', () => {
  it('lê os grupos de response[].league.standings e ignora linha sem time ou posição', () => {
    const body = {
      response: [
        {
          league: {
            standings: [
              [
                { rank: 1, group: 'Group A', team: { id: 23 }, all: { played: 3 } },
                { rank: 2, group: 'Group A', team: { id: 1548 }, all: { played: 3 } },
                { rank: 3, group: 'Group A', team: null },
              ],
              [{ rank: 1, group: 'Group B', team: { id: 7 }, all: { played: 3 } }],
            ],
          },
        },
      ],
    };
    expect(rawStandingRows(body).map((r) => [r.group, r.team?.id, r.rank])).toEqual([
      ['Group A', 23, 1],
      ['Group A', 1548, 2],
      ['Group B', 7, 1],
    ]);
    expect(rawStandingRows(null)).toEqual([]);
    expect(rawStandingRows({ response: [{ league: {} }] })).toEqual([]);
  });
});

describe('regulamento da Copa do Golfo', () => {
  it('confronto direto antes do saldo, fair play e sorteio; dois primeiros na semifinal', async () => {
    const rules = await loadCompetitionRules('world-gulf-cup-of-nations-25', { season: 2026 });
    expect(rules.standings.tieBreakers.map((c) => c.criterion)).toEqual([
      'h2h_points',
      'h2h_goal_difference',
      'h2h_goals_for',
      'goal_difference',
      'goals_for',
      'fair_play',
      'drawing_of_lots',
    ]);
    expect(rules.league?.zones[0]).toMatchObject({ id: 'semi_finals', from: 1, to: 2 });
    const old = await loadCompetitionRules('world-gulf-cup-of-nations-25', { season: 2019 });
    expect(old.standings.tieBreakers[0]!.criterion).toBe('goal_difference');
    expect(old.league?.zones).toEqual([]);
  });
});
