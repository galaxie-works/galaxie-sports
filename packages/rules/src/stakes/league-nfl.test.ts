import { describe, expect, it } from 'vitest';
import { loadCompetitionRules } from '../config/loader.js';
import { analyzeLeague } from './league.js';
import { crossTableStakes, pickLeagueTable } from './league-table.js';

/**
 * NFL (#1490): o fornecedor só manda as divisões; a conferência é a soma delas (`merge_groups`), os pontos saem
 * da campanha (empate = meia vitória) e a vaga é o 1º de cada divisão + 3 wildcards.
 */
type Division = 'East' | 'North' | 'South' | 'West';
type Row = {
  group: string;
  participantId: string;
  rank: number;
  played: number;
  points: number;
  won: number;
  drawn: number;
  lost: number;
};

/** Uma divisão da AFC/NFC: 4 times com as vitórias dadas (sem empate, salvo `ties`), em ordem. */
function division(conf: 'AFC' | 'NFC', div: Division, wins: number[], played: number, ties: number[] = []) {
  return wins.map((won, i): Row => ({
    group: `${conf} ${div}`,
    participantId: `${conf[0]}${div[0]}${i + 1}`,
    rank: i + 1,
    played,
    // o fornecedor guarda só as vitórias
    points: won,
    won,
    drawn: ties[i] ?? 0,
    lost: played - won - (ties[i] ?? 0),
  }));
}

const regular = { kind: 'regular', label: 'Regular Season - Week 18' };

describe('NFL: conferência pela soma das divisões', () => {
  it('jogo dentro da conferência usa a tabela somada, com pontos da campanha e as quatro divisões', async () => {
    const nfl = await loadCompetitionRules('nfl', { season: 2026 });
    const rows = [
      ...division('AFC', 'East', [12, 9, 6, 3], 16, [0, 1, 0, 0]),
      ...division('AFC', 'North', [11, 10, 7, 4], 16),
      ...division('AFC', 'South', [8, 7, 6, 5], 16),
      ...division('AFC', 'West', [13, 8, 5, 2], 16),
    ];
    const c = pickLeagueTable(nfl, regular, rows, 'AE1', 'AN2');
    expect([c.phase?.key, c.table?.length, c.tiesUnresolved]).toEqual(['afc', 16, true]);
    expect(c.table?.[0]).toMatchObject({ participantId: 'AW1', group: 'AFC', rank: 1, points: 26 });
    // AE2: 9 vitórias e 1 empate = 19 (o fornecedor guardaria 9)
    expect(c.table?.find((r) => r.participantId === 'AE2')?.points).toBe(19);
    expect(c.divisions).toHaveLength(4);
  });

  it('no meio da temporada, a tabela somada mostra a ordem pelo aproveitamento (folgas)', async () => {
    const nfl = await loadCompetitionRules('nfl', { season: 2026 });
    const div = (d: Division, wins: number[], played: number[]) =>
      division('AFC', d, wins, 0).map((r, i) => ({ ...r, played: played[i]!, lost: played[i]! - r.won }));
    const rows = [
      // AE1 6-1 (.857) com uma folga a mais que AN1 7-2 (.778)
      ...div('East', [6, 4, 3, 1], [7, 8, 8, 8]),
      ...div('North', [7, 5, 3, 2], [9, 8, 8, 8]),
      ...div('South', [5, 4, 3, 2], [8, 8, 8, 8]),
      ...div('West', [5, 4, 3, 2], [8, 8, 8, 8]),
    ];
    const c = pickLeagueTable(nfl, regular, rows, 'AE1', 'AN1');
    expect(c.table?.slice(0, 2).map((r) => [r.participantId, r.rank])).toEqual([
      ['AE1', 1],
      ['AN1', 2],
    ]);
  });

  it('fim da temporada: o campeão da divisão fraca entra; empatados sem desempate ficam em aberto', async () => {
    const nfl = await loadCompetitionRules('nfl', { season: 2026 });
    const rows = [
      ...division('AFC', 'East', [14, 13, 12, 11], 17),
      ...division('AFC', 'North', [10, 9, 8, 7], 17),
      ...division('AFC', 'South', [6, 5, 4, 3], 17),
      ...division('AFC', 'West', [10, 2, 1, 0], 17),
    ];
    const c = pickLeagueTable(nfl, regular, rows, 'AE1', 'AE2');
    const outlooks = analyzeLeague({
      table: c.table!.map((r) => ({ teamId: r.participantId, points: r.points, played: r.played })),
      league: c.rules.league!,
      points: c.rules.standings.points,
      divisions: c.divisions!,
      tiesUnresolved: c.tiesUnresolved!,
    });
    const status = (id: string) => outlooks.find((o) => o.teamId === id)!.zones[0]!.status;
    // vagas: AE1, AN1/AW1 (empatados com 10 vitórias, cada um na sua divisão), AS1 com 6; wildcards AE2, AE3, AE4
    expect(['AE1', 'AS1', 'AE4'].map(status)).toEqual(['clinched', 'clinched', 'clinched']);
    expect(['AN2', 'AW2'].map(status)).toEqual(['impossible', 'impossible']);
    // AN1 e AW1 empatados em pontos e sem desempate: a posição na tabela somada é a mesma
    const rank = (id: string) => outlooks.find((o) => o.teamId === id)!.rank;
    expect(rank('AN1')).toBe(rank('AW1'));
    const an1 = outlooks.find((o) => o.teamId === 'AN1')!;
    expect(an1.worstRank).toBeGreaterThan(an1.bestRank);
  });

  it('jogo entre conferências: cada lado na sua tabela somada', async () => {
    const nfl = await loadCompetitionRules('nfl', { season: 2026 });
    const conf = (c: 'AFC' | 'NFC') => [
      ...division(c, 'East', [12, 6, 5, 4], 16),
      ...division(c, 'North', [11, 6, 5, 4], 16),
      ...division(c, 'South', [10, 6, 5, 4], 16),
      ...division(c, 'West', [3, 2, 1, 0], 16),
    ];
    const rows = [...conf('AFC'), ...conf('NFC')];
    const c = pickLeagueTable(nfl, regular, rows, 'AW1', 'NE1');
    expect([c.sides?.home.phase.key, c.sides?.away.phase.key]).toEqual(['afc', 'nfc']);
    expect(c.sides?.home.table).toHaveLength(16);
    const codes = crossTableStakes(c.sides!, 'AW1', 'NE1').map((s) => [s.team, s.code]);
    // AW1 (3 vitórias = 6 pontos) a 1 vitória do 2º da divisão, com 1 jogo para o fim: o empate (meia vitória) já garante
    expect(codes).toContainEqual(['home', 'clinches_playoffs_with_draw']);
    expect(codes).toContainEqual(['away', 'qualifies_for_playoffs']);
  });
});
