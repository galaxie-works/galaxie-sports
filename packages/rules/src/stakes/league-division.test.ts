import { describe, expect, it } from 'vitest';
import { loadCompetitionRules } from '../config/loader.js';
import { analyzeLeague, leagueMatchStakes, type LeagueTeamInput } from './league.js';
import { crossTableStakes, pickLeagueTable } from './league-table.js';
import { salienceStanding, salientStakes } from './salience.js';

/**
 * Zona por divisão + wildcard (#1757): NHL (2 divisões × 3 vagas + 2 wildcards por conferência) e MLB (3 × 1 + 3
 * por liga). A posição na tabela da conferência não diz sozinha quem está nos playoffs.
 */
const team = (prefix: string, i: number) => `${prefix}${i + 1}`;
const range = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => team(prefix, i));

/** Conferência da NHL: divisão A (8) toda à frente da divisão B (8), pontos caindo de `step` em `step`. */
function conference(played: number, aTop: number, bTop: number, step = 2): LeagueTeamInput[] {
  return [
    ...range('A', 8).map((teamId, i) => ({ teamId, points: aTop - i * step, played })),
    ...range('B', 8).map((teamId, i) => ({ teamId, points: bTop - i * step, played })),
  ];
}
const divisions = [range('A', 8), range('B', 8)];

describe('NHL: vaga por divisão + wildcard', () => {
  it('temporada encerrada: o líder da divisão fraca (9º da conferência) entra; o 6º da divisão forte fica fora', async () => {
    const nhl = await loadCompetitionRules('nhl', { season: 2026 });
    const base = { table: conference(84, 120, 80), league: nhl.league!, points: nhl.standings.points };
    const status = (outlooks: ReturnType<typeof analyzeLeague>, id: string) =>
      outlooks.find((o) => o.teamId === id)!.zones.find((z) => z.zone === 'playoffs')!.status;
    const withDiv = analyzeLeague({ ...base, divisions });
    expect(['A5', 'B1', 'B3'].map((id) => status(withDiv, id))).toEqual(['clinched', 'clinched', 'clinched']);
    // A6, A7, A8: 3 vagas da divisão A + os 2 wildcards (A4, A5) à frente
    expect(['A6', 'A8', 'B4'].map((id) => status(withDiv, id))).toEqual([
      'impossible',
      'impossible',
      'impossible',
    ]);
    // sem as divisões, só o seguro: a faixa da tabela (8º) não garante nada além do 5º, e nada é impossível
    const plain = analyzeLeague(base);
    expect(['A5', 'A6', 'A8', 'B1'].map((id) => status(plain, id))).toEqual([
      'clinched',
      'possible',
      'possible',
      'possible',
    ]);
  });

  it('última rodada: o 3º da divisão fraca garante a vaga se vencer o 4º, mesmo em 11º na conferência', async () => {
    const nhl = await loadCompetitionRules('nhl', { season: 2026 });
    const input = {
      table: conference(83, 120, 80),
      league: nhl.league!,
      points: nhl.standings.points,
      homeId: 'B3',
      awayId: 'B4',
      nextRound: [],
    };
    const home = (stakes: ReturnType<typeof leagueMatchStakes>) =>
      stakes.filter((s) => s.team === 'home').map((s) => s.code);
    expect(home(leagueMatchStakes({ ...input, divisions }))).toContain('clinches_playoffs_with_win');
    // sem as divisões, o 11º da conferência não tem como garantir pela tabela
    expect(home(leagueMatchStakes(input))).not.toContain('clinches_playoffs_with_win');
    // o 8º da conferência (último da divisão forte) não "garante" nada só por estar na faixa
    const a8 = leagueMatchStakes({ ...input, homeId: 'A8', awayId: 'A7', divisions });
    expect(home(a8).filter((c) => c.includes('playoffs'))).toEqual([]);
  });

  it('pickLeagueTable devolve as divisões da conferência; o jogo entre conferências também', async () => {
    const nhl = await loadCompetitionRules('nhl', { season: 2026 });
    const rows = (group: string, ids: readonly string[], played = 70) =>
      ids.map((participantId, i) => ({ group, participantId, rank: i + 1, played, points: 100 - i }));
    const atlantic = range('E', 8);
    const metro = range('M', 8);
    const central = range('C', 8);
    const pacific = range('P', 8);
    const all = [
      ...rows('Eastern Conference', [...atlantic, ...metro]),
      ...rows('Western Conference', [...central, ...pacific]),
      ...rows('Atlantic Division', atlantic),
      ...rows('Metropolitan Division', metro),
      ...rows('Central Division', central),
      ...rows('Pacific Division', pacific),
      // rótulo velho com time de outra conferência: não é divisão desta tabela
      ...rows('Atlantic Division', ['C1'], 1),
    ];
    const same = pickLeagueTable(nhl, { kind: 'regular', label: 'NHL - Regular Season' }, all, 'E1', 'M2');
    expect(same.phase?.key).toBe('east');
    expect(same.divisions?.map((d) => [...d].sort())).toEqual([[...atlantic].sort(), [...metro].sort()]);
    const cross = pickLeagueTable(nhl, { kind: 'regular', label: 'NHL - Regular Season' }, all, 'E1', 'C1');
    expect(cross.sides?.home.divisions).toHaveLength(2);
    expect(cross.sides?.away.divisions?.flat()).toContain('C1');
  });

  it('jogo entre conferências: o líder da divisão fraca garante a vaga pela divisão', async () => {
    const nhl = await loadCompetitionRules('nhl', { season: 2026 });
    const conf = (group: string, prefixA: string, prefixB: string) =>
      [...conference(83, 120, 80)].map((r, i) => ({
        group,
        participantId: r.teamId.replace(/^A/, prefixA).replace(/^B/, prefixB),
        rank: i + 1,
        played: r.played,
        points: r.points,
      }));
    const east = conf('Eastern Conference', 'E', 'M');
    const west = conf('Western Conference', 'C', 'P');
    const div = (group: string, prefix: string, src: typeof east) =>
      src.filter((r) => r.participantId.startsWith(prefix)).map((r) => ({ ...r, group }));
    const all = [
      ...east,
      ...west,
      ...div('Atlantic Division', 'E', east),
      ...div('Metropolitan Division', 'M', east),
      ...div('Central Division', 'C', west),
      ...div('Pacific Division', 'P', west),
    ];
    const c = pickLeagueTable(nhl, { kind: 'regular', label: 'NHL - Regular Season' }, all, 'M1', 'C8');
    const codes = crossTableStakes(c.sides!, 'M1', 'C8').map((s) => [s.team, s.code]);
    expect(codes).toContainEqual(['home', 'qualifies_for_playoffs']);
    expect(codes.filter(([t]) => t === 'away').map(([, code]) => code)).not.toContain(
      'qualifies_for_playoffs',
    );
  });
});

describe('formato MLB (1 por divisão + 3 wildcards, três divisões)', () => {
  // o regulamento da MLB espera os grupos por liga e divisão no recálculo do beisebol (issue própria)
  const league = {
    teams: 15,
    matchesPerTeam: 162,
    meetingsPerPair: 13,
    title: false,
    zones: [
      { id: 'playoffs', kind: 'playoff' as const, from: 1, to: 6, division: { spots: 1, wildcards: 3 } },
    ],
  };

  it('fim da temporada: o campeão da divisão fraca entra; o 5º de uma divisão forte, não', () => {
    // East: 5 times bons (100…92). Central: 5 médios (86…78). West: 5 fracos (75…67)
    const div = (prefix: string, top: number) =>
      range(prefix, 5).map((teamId, i) => ({ teamId, points: top - i * 2, played: 162 }));
    const outlooks = analyzeLeague({
      table: [...div('E', 100), ...div('C', 86), ...div('W', 75)],
      league,
      points: { win: 1, draw: 0, loss: 0, draws: false },
      divisions: [range('E', 5), range('C', 5), range('W', 5)],
    });
    const status = (id: string) => outlooks.find((o) => o.teamId === id)!.zones[0]!.status;
    // vagas: E1, C1, W1 pela divisão; E2, E3, E4 de wildcard
    expect(['E1', 'E4', 'C1', 'W1'].map(status)).toEqual(['clinched', 'clinched', 'clinched', 'clinched']);
    expect(['E5', 'C2', 'W2'].map(status)).toEqual(['impossible', 'impossible', 'impossible']);
  });
});

describe('divisões incompletas', () => {
  it('time da conferência sem divisão: nenhuma divisão vale (limite seguro)', async () => {
    const nhl = await loadCompetitionRules('nhl', { season: 2026 });
    const rows = (group: string, ids: readonly string[]) =>
      ids.map((participantId, i) => ({ group, participantId, rank: i + 1, played: 70, points: 100 - i }));
    const atlantic = range('E', 8);
    const metro = range('M', 8);
    const all = [
      ...rows('Eastern Conference', [...atlantic, ...metro]),
      ...rows('Atlantic Division', atlantic),
      // só um time da Metropolitan veio: o 8º dela seria o "1º" da divisão
      ...rows('Metropolitan Division', ['M8']),
    ];
    const c = pickLeagueTable(nhl, { kind: 'regular', label: 'NHL - Regular Season' }, all, 'E1', 'M8');
    expect(c.phase?.key).toBe('east');
    expect(c.divisions).toBeUndefined();
  });
});

describe('saliência com zona por divisão', () => {
  it('o "garante com vitória" do 3º da divisão fraca não é cortado pela distância até o 8º da conferência', async () => {
    const nhl = await loadCompetitionRules('nhl', { season: 2026 });
    const table = conference(83, 120, 80);
    const stakes = leagueMatchStakes({
      table,
      league: nhl.league!,
      points: nhl.standings.points,
      homeId: 'B3',
      awayId: 'B4',
      nextRound: [],
      divisions,
    });
    const standing = salienceStanding(table, nhl.league!, 'B3', nhl.standings.points);
    expect(standing?.zones).toEqual([]);
    const kept = salientStakes(stakes, { home: standing }).filter((s) => s.team === 'home');
    expect(kept.map((s) => s.code)).toContain('clinches_playoffs_with_win');
  });
});

describe('NHL: jogos por temporada', () => {
  it('84 jogos desde 2026/27, 82 antes', async () => {
    expect((await loadCompetitionRules('nhl', { season: 2026 })).league?.matchesPerTeam).toBe(84);
    expect((await loadCompetitionRules('nhl', { season: 2025 })).league?.matchesPerTeam).toBe(82);
  });
});
