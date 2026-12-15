import { describe, expect, it } from 'vitest';
import { loadCompetitionRules } from '../config/loader.js';
import { salienceStanding, salientStakes } from './salience.js';
import {
  crossTableStakes,
  finishedTableBlocker,
  phaseResults,
  pickLeagueTable,
  roundWithin,
} from './league-table.js';

/** Linhas de `core.standing`: cada time com os jogos dados, em ordem. */
const rows = (group: string, teams: readonly string[], played: number) =>
  teams.map((participantId, i) => ({ group, participantId, rank: i + 1, played }));

const regular = (label: string) => ({ kind: 'regular', label });

describe('pickLeagueTable: a tabela da fase do jogo, não a de mais jogos', () => {
  it('Argentina: zona do Clausura, não a anual nem os promedios; matemática da zona', async () => {
    const ar = await loadCompetitionRules('argentina-liga-profesional', { season: 2026 });
    const all = [
      ...rows('Apertura - Group A', ['A', 'B'], 16),
      ...rows('Apertura - Group B', ['C', 'D'], 16),
      ...rows('Clausura - Group A', ['B', 'A'], 9),
      ...rows('Clausura - Group B', ['C', 'D'], 9),
      ...rows('Tabla Anual', ['C', 'A', 'B', 'D'], 25),
      ...rows('Promedios', ['D', 'C', 'B', 'A'], 78),
    ];
    const choice = pickLeagueTable(ar, regular('Clausura - 10'), all, 'A', 'B');
    expect(choice.reason).toBeUndefined();
    expect(choice.phase?.key).toBe('clausura');
    expect(choice.table?.map((r) => [r.group, r.participantId])).toEqual([
      ['Clausura - Group A', 'B'],
      ['Clausura - Group A', 'A'],
    ]);
    expect(choice.rules.league).toMatchObject({ teams: 15, matchesPerTeam: 16 });
    // interzonal: times em zonas diferentes
    expect(pickLeagueTable(ar, regular('Clausura - 10'), all, 'A', 'C').reason).toBe(
      'times em grupos diferentes',
    );
    // mata-mata rotulado como rodada: nenhuma fase
    expect(pickLeagueTable(ar, regular('Clausura - Round of 16'), all, 'A', 'B').reason).toBe(
      'rodada fora das fases do regulamento',
    );
  });

  it('Brasileirão com a tabela ainda no grupo sem nome (antes do recálculo pelo regulamento)', async () => {
    const br = await loadCompetitionRules('brasileirao-serie-a', { season: 2026 });
    const choice = pickLeagueTable(
      br,
      regular('Regular Season - 33'),
      rows('', ['A', 'B', 'C'], 32),
      'A',
      'B',
    );
    expect(choice.reason).toBeUndefined();
    expect(choice.phase?.key).toBe('regular');
    expect(choice.table?.map((r) => r.participantId)).toEqual(['A', 'B', 'C']);
  });

  it('Uruguai: Apertura, Intermedio (séries) e Clausura, cada um na sua tabela, nunca a anual', async () => {
    const uy = await loadCompetitionRules('uruguay-primera', { season: 2026 });
    const teams = ['P', 'N', 'D', 'W'];
    const all = [
      ...rows('Apertura', teams, 15),
      ...rows('Intermedio - Serie A', ['P', 'D'], 7),
      ...rows('Intermedio - Serie B', ['N', 'W'], 7),
      ...rows('Clausura', ['W', 'N', 'D', 'P'], 5),
      ...rows('Tabla Anual', teams, 27),
      ...rows('Promedios', teams, 90),
    ];
    const at = (label: string, home: string, away: string) => {
      const c = pickLeagueTable(uy, regular(label), all, home, away);
      return c.reason ?? `${c.phase?.key}:${c.table?.[0]?.group}`;
    };
    expect(at('Clausura - 6', 'P', 'N')).toBe('clausura:Clausura');
    expect(at('Apertura - 15', 'P', 'N')).toBe('apertura:Apertura');
    expect(at('Intermedio - 7', 'P', 'D')).toBe('intermedio:Intermedio - Serie A');
    expect(at('Intermedio - 7', 'P', 'N')).toBe('times em grupos diferentes');
  });

  it('Colômbia: Finalización, não a reclassificação; quadrangular não é pontos corridos do torneio', async () => {
    const co = await loadCompetitionRules('colombia-primera-a', { season: 2026 });
    const teams = ['M', 'N', 'S', 'T'];
    const all = [
      ...rows('Apertura', teams, 19),
      ...rows('Apertura - Group A', ['M', 'N'], 6),
      ...rows('Finalización', ['T', 'S', 'N', 'M'], 10),
      ...rows('Reclasificación', teams, 29),
    ];
    const c = pickLeagueTable(co, regular('Finalización - 11'), all, 'M', 'N');
    expect([c.phase?.key, c.table?.[0]?.group]).toEqual(['clausura', 'Finalización']);
    // quadrangular com rótulo de grupo: a fase não é inequívoca
    expect(pickLeagueTable(co, { kind: 'group', label: 'Group A - 2' }, all, 'M', 'N').reason).toBe(
      'rodada fora das fases do regulamento, sem fase inequívoca para os dois times',
    );
  });

  it('sem fases no regulamento: o grupo com os dois e mais jogos, como antes', async () => {
    const pl = await loadCompetitionRules('premier-league', { season: 2026 });
    const all = [...rows('Premier League', ['A', 'B'], 10), ...rows('Old label', ['A', 'B'], 9)];
    const c = pickLeagueTable(pl, regular('Regular Season - 11'), all, 'A', 'B');
    expect([c.phase, c.table?.[0]?.group]).toEqual([null, 'Premier League']);
  });

  it('NBA: a conferência dos dois times, sem divisão nem liga inteira; entre conferências, sem tabela', async () => {
    const nba = await loadCompetitionRules('nba', { season: 2026 });
    const east = Array.from({ length: 15 }, (_, i) => `E${i + 1}`);
    const west = Array.from({ length: 15 }, (_, i) => `W${i + 1}`);
    const all = [
      ...rows('Eastern Conference', east, 40),
      ...rows('Western Conference', west, 40),
      // grupos de fora das tabelas (divisão, liga inteira) somam mais jogos e não podem ganhar
      ...rows('Atlantic Division', ['E1', 'E2', 'E3', 'E4', 'E5'], 40),
      ...rows('NBA', [...east, ...west], 40),
    ];
    const c = pickLeagueTable(nba, regular('Regular Season'), all, 'E2', 'E5');
    expect([c.phase?.key, c.table?.length, c.rules.league?.teams]).toEqual(['east', 15, 15]);
    const cross = pickLeagueTable(nba, regular('Regular Season'), all, 'E2', 'W5');
    expect(cross.reason).toBe('times em grupos diferentes');
    expect([cross.sides?.home.phase.key, cross.sides?.away.phase.key]).toEqual(['east', 'west']);
    expect(cross.sides?.home.table.map((r) => r.participantId)).toEqual(east);
    expect(pickLeagueTable(nba, regular('Regular Season'), all, 'E2', 'X9').reason).toBe(
      'times fora da tabela da temporada',
    );
  });
});

describe('crossTableStakes: partida entre conferências, cada lado na sua tabela', () => {
  it('NBA a 3 jogos do fim: o 6º do Leste (6 de folga) garante os playoffs; o 11º do Oeste ainda pode o play-in', async () => {
    const nba = await loadCompetitionRules('nba', { season: 2026 });
    const conf = (prefix: string, wins: (i: number) => number) =>
      Array.from({ length: 15 }, (_, i) => ({
        group: `${prefix === 'E' ? 'Eastern' : 'Western'} Conference`,
        participantId: `${prefix}${i + 1}`,
        rank: i + 1,
        played: 79,
        points: wins(i),
      }));
    // Leste: o 7º a 6 vitórias do 6º. Oeste: o 11º a 2 do 10º.
    const all = [...conf('E', (i) => (i < 6 ? 60 - i : 48 - i)), ...conf('W', (i) => 55 - i * 2)];
    const c = pickLeagueTable(nba, regular('Regular Season'), all, 'E6', 'W11');
    const codes = crossTableStakes(c.sides!, 'E6', 'W11').map((s) => [s.team, s.code]);
    expect(codes).toContainEqual(['home', 'qualifies_for_playoffs']);
    expect(codes.filter(([t]) => t === 'away').map(([, code]) => code)).toContain('can_qualify_for_play_in');
  });

  it('a régua de distância de cada conferência corta a mera possibilidade de quem está longe', async () => {
    const nba = await loadCompetitionRules('nba', { season: 2026 });
    const conf = (prefix: 'E' | 'W', wins: (i: number) => number) =>
      Array.from({ length: 15 }, (_, i) => ({
        group: `${prefix === 'E' ? 'Eastern' : 'Western'} Conference`,
        participantId: `${prefix}${i + 1}`,
        rank: i + 1,
        played: 72,
        points: wins(i),
      }));
    // 10 jogos para o fim: o 11º do Leste a 10 vitórias do 6º
    const all = [...conf('E', (i) => 50 - i * 2), ...conf('W', (i) => 50 - i * 2)];
    const c = pickLeagueTable(nba, regular('Regular Season'), all, 'E11', 'W1');
    const stakes = crossTableStakes(c.sides!, 'E11', 'W1');
    const own = c.sides!.home;
    const input = own.table.map((r) => ({ teamId: r.participantId, points: r.points, played: r.played }));
    const salience = {
      home: salienceStanding(input, own.rules.league!, 'E11', own.rules.standings.points),
    };
    const far = (list: readonly { team: string; code: string }[]) =>
      list.filter((s) => s.team === 'home' && s.code === 'can_qualify_for_playoffs');
    expect(far(stakes)).toHaveLength(1);
    expect(far(salientStakes(stakes, salience))).toHaveLength(0);
  });

  it('tabela que não conta o jogo de fora (sem cross_group_matches): sem lados', async () => {
    const nba = await loadCompetitionRules('nba', { season: 2026 });
    const solo = {
      ...nba,
      tables: nba.tables.map((t) => ({ ...t, crossGroupMatches: false })),
    };
    const all = [
      ...rows('Eastern Conference', ['E1', 'E2'], 10),
      ...rows('Western Conference', ['W1', 'W2'], 10),
    ];
    expect(pickLeagueTable(solo, regular('Regular Season'), all, 'E1', 'W1').sides).toBeUndefined();
  });
});

describe('roundWithin', () => {
  it('só os jogos entre times da tabela; com interzonal na rodada e cross_group, rodada desconhecida', () => {
    const round = [
      { homeId: 'A', awayId: 'B' },
      { homeId: 'C', awayId: 'X' },
    ];
    const ids = new Set(['A', 'B', 'C']);
    expect(roundWithin(round, ids, false)).toEqual([{ homeId: 'A', awayId: 'B' }]);
    expect(roundWithin(round, ids, true)).toBeUndefined();
  });
});

describe('phaseResults: os jogos que o recálculo soma na fase', () => {
  it('Libertadores: rodadas da fase e a rodada desconhecida adotada no grupo; mata-mata e outro tipo, fora', async () => {
    const lib = await loadCompetitionRules('conmebol-libertadores', { season: 2026 });
    const phase = lib.tables.find((t) => t.key === 'group_stage')!;
    const table = [...rows('Group A', ['A', 'B', 'C', 'D'], 2), ...rows('Group B', ['E', 'F', 'G', 'H'], 2)];
    const r = (id: string, homeId: string, awayId: string, roundLabel: string, stageKind = 'group') => ({
      id,
      homeId,
      awayId,
      roundLabel,
      stageKind,
    });
    const results = [
      r('known', 'A', 'B', 'Group Stage - 1'),
      r('adopted', 'A', 'C', 'Group Stage - 2 (remarcado)'),
      r('cross', 'A', 'E', 'Group Stage - 2 (remarcado)'),
      r('regular-kind', 'B', 'C', 'Rodada extra', 'regular'),
      r('knockout', 'A', 'B', 'Round of 16', 'round_of_16'),
    ];
    expect(phaseResults(lib, phase, results, table).map((m) => m.id)).toEqual(['known', 'adopted']);
    // sem fase: todos
    expect(phaseResults(lib, null, results, table)).toHaveLength(5);
  });

  it('Argentina: o Clausura não leva o Apertura, nem rodada desconhecida ambígua entre as fases', async () => {
    const ar = await loadCompetitionRules('argentina-liga-profesional', { season: 2026 });
    const clausura = ar.tables.find((t) => t.key === 'clausura')!;
    const table = [
      ...rows('Apertura - Group A', ['A', 'B'], 16),
      ...rows('Apertura - Group B', ['C', 'D'], 16),
      ...rows('Clausura - Group A', ['A', 'B'], 9),
      ...rows('Clausura - Group B', ['C', 'D'], 9),
    ];
    const results = [
      { id: 'ap', homeId: 'A', awayId: 'B', roundLabel: 'Apertura - 3', stageKind: 'regular' },
      { id: 'cl', homeId: 'A', awayId: 'B', roundLabel: 'Clausura - 3', stageKind: 'regular' },
      { id: 'unk', homeId: 'A', awayId: 'B', roundLabel: 'Fecha 3', stageKind: 'group' },
    ];
    expect(phaseResults(ar, clausura, results, table).map((m) => m.id)).toEqual(['cl']);
  });
});

describe('finishedTableBlocker: quando a tabela de antes de um jogo encerrado não sai do placar', () => {
  it('futebol, hóquei e vôlei (prorrogação e tie-break) remontam; pênaltis, rugby (bônus) e NBA não', async () => {
    expect(finishedTableBlocker(await loadCompetitionRules('premier-league'))).toBeNull();
    // a prorrogação e o tie-break saem das parciais (#1988)
    expect(finishedTableBlocker(await loadCompetitionRules('shl'))).toBeNull();
    expect(finishedTableBlocker(await loadCompetitionRules('superliga-masculina'))).toBeNull();
    expect(finishedTableBlocker(await loadCompetitionRules('leagues-cup'))).toMatch(/pênaltis/);
    expect(finishedTableBlocker(await loadCompetitionRules('top-14'))).toMatch(/bônus/);
    for (const slug of ['nba'])
      expect(finishedTableBlocker(await loadCompetitionRules(slug))).toMatch(/aproveitamento/);
  });

  it('pontos da campanha (NFL) bloqueiam mesmo sem order: win_percentage', async () => {
    const nfl = await loadCompetitionRules('nfl', { season: 2026 });
    const semOrdem = { standings: { ...nfl.standings, order: 'points' as const } };
    expect(finishedTableBlocker(semOrdem)).toMatch(/campanha/);
  });
});
