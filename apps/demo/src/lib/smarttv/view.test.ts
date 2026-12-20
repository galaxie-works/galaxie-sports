import type { GsTimeline, GsEvent, GsHeadToHead, GsStandings } from '@galaxie/widgets';
import { describe, expect, it } from 'vitest';

import {
  currentChampion,
  backdropOf,
  competitionsOf,
  duelOf,
  hasStakes,
  byWins,
  headToHeadFact,
  keyMoments,
  ordinal,
  railOrder,
  rankOf,
  scorersOf,
  topMoments,
  standingsAround,
  teamColor,
  titleSize,
} from './view';

const event = (id: string, status: string, competition = 'c1') =>
  ({
    id,
    status,
    sport: 'football',
    competition: { id: competition, name: competition },
    participants: [
      { side: 'home', id: 'a', name: 'A' },
      { side: 'away', id: 'b', name: 'B' },
    ],
  }) as unknown as GsEvent;

const h2h = (winsA: number, winsB: number, played: number, since: number | null = 2010) =>
  ({
    participants: [
      { id: 'a', name: 'Time A' },
      { id: 'b', name: 'Time B' },
    ],
    summary: {
      since,
      played,
      draws: played - winsA - winsB,
      teams: [
        { id: 'a', wins: winsA, goals: 0 },
        { id: 'b', wins: winsB, goals: 0 },
      ],
    },
  }) as unknown as GsHeadToHead;

const table = (...groups: string[][]) =>
  ({
    groups: groups.map((ids) => ({
      rows: ids.map((id, i) => ({ rank: i + 1, participant: { id, name: id } })),
    })),
  }) as unknown as GsStandings;

const ids = (rows: { participant: { id: string } }[]) => rows.map((r) => r.participant.id);

describe('telas do app de smart TV', () => {
  it('faixa: ao vivo primeiro, depois por jogar e encerrados, sem mexer na ordem de relevância', () => {
    const list = [
      event('1', 'scheduled'),
      event('2', 'finished'),
      event('3', 'live'),
      event('4', 'postponed'),
      event('5', 'scheduled'),
      event('6', 'break'),
    ];
    expect(railOrder(list).map((e) => e.id)).toEqual(['3', '6', '1', '5', '2', '4']);
  });

  it('fundo: maquete do esporte, e a mesa com todas quando não há', () => {
    expect(backdropOf('formula-1')).toBe('/smarttv/racing.jpg');
    expect(backdropOf('volleyball')).toBe('/smarttv/arena.jpg');
    expect(backdropOf(null)).toBe('/smarttv/arena.jpg');
  });

  it('corrida não vira confronto entre os dois primeiros do grid', () => {
    const race = event('r', 'scheduled');
    race.participants = ['x', 'y', 'z'].map((id) => ({ side: 'grid', id, name: id })) as never;
    expect(duelOf(race)).toBeNull();
    expect(duelOf(event('1', 'live'))?.home.id).toBe('a');
  });

  it('campeonatos dos jogos, sem repetir', () => {
    const list = [event('1', 'live', 'x'), event('2', 'live', 'y'), event('3', 'live', 'x')];
    expect(competitionsOf(list).map((c) => c.id)).toEqual(['x', 'y']);
  });

  it('tabela: primeiros colocados e os dois times, no grupo deles', () => {
    expect(ids(standingsAround(table(['1', '2', '3', '4', '5', 'a', '7', 'b']), ['a', 'b'], 5))).toEqual([
      '1',
      '2',
      '3',
      'a',
      'b',
    ]);
    expect(ids(standingsAround(table(['1', '2'], ['a', 'b']), ['a', 'b']))).toEqual(['a', 'b']);
    expect(standingsAround(table(['1', '2']), ['a', 'b'])).toEqual([]);
  });

  it('fato do confronto: quem venceu mais, empate em vitórias e histórico curto', () => {
    expect(headToHeadFact(h2h(7, 22, 37))).toEqual({
      kind: 'wins',
      team: 'Time B',
      wins: 22,
      played: 37,
      since: 2010,
    });
    expect(headToHeadFact(h2h(4, 4, 10))).toMatchObject({ kind: 'even', wins: 4 });
    expect(headToHeadFact(h2h(2, 1, 3))).toBeNull();
    expect(headToHeadFact(h2h(7, 2, 10, null))).toBeNull();
    expect(headToHeadFact(null)).toBeNull();
  });

  it('título comprido diminui', () => {
    expect(titleSize('Liverpool x Tottenham')).toBe('lg');
    expect(titleSize('Borussia Mönchengladbach x Eintracht Frankfurt')).toBe('sm');
  });

  it('contexto: só com clássico, algo em jogo ou torcida', () => {
    const plain = event('1', 'scheduled');
    expect(hasStakes(plain)).toBe(false);
    expect(hasStakes({ ...plain, stakes: [] })).toBe(false);
    expect(hasStakes({ ...plain, derby: { name: 'Clássico', intensity: 4 } } as unknown as GsEvent)).toBe(
      true,
    );
  });

  it('cartão: posição no grupo do time, ordinal por idioma e cor só em hexadecimal', () => {
    const groups = table(['x', 'a'], ['y', 'z', 'b']);
    expect([rankOf(groups, 'a'), rankOf(groups, 'b'), rankOf(groups, 'fora'), rankOf(null, 'a')]).toEqual([
      2,
      3,
      null,
      null,
    ]);
    expect([1, 2, 3, 4, 11, 21].map((n) => ordinal(n, 'en'))).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '21st',
    ]);
    expect([ordinal(4, 'pt-BR'), ordinal(4, 'es')]).toEqual(['4º', '4.º']);
    const team = (primary: unknown) => teamColor({ colors: { primary } } as never);
    expect([team('#e51c25'), team('red;}'), team(null), teamColor({} as never)]).toEqual([
      '#e51c25',
      null,
      null,
      null,
    ]);
  });

  it('momentos: gols e expulsões do lado certo, cartões também, sem gol anulado', () => {
    const at = (sequence: number, kind: string, team: string, name: string, more = {}) => ({
      sequence,
      kind,
      minute: sequence,
      extra: null,
      team: { id: team, name: team },
      player: { name },
      ...more,
    });
    const timeline = {
      event_id: '1',
      incidents: [
        at(5, 'goal', 'a', 'Silva', { score_after: { home: 1, away: 0 } }),
        at(9, 'yellow_card', 'a', 'Souza'),
        at(20, 'own_goal', 'a', 'Lima', { scoring_team: { id: 'b', name: 'b' } }),
        at(30, 'goal', 'b', 'Reis', { disallowed: true }),
        at(45, 'penalty_goal', 'a', 'Silva', { extra: 2 }),
        at(80, 'red_card', 'b', 'Reis'),
      ],
    } as unknown as GsTimeline;
    const moments = keyMoments(timeline, event('1', 'finished'));
    expect(moments.map((m) => [m.kind, m.side, m.minute])).toEqual([
      ['goal', 'home', "5'"],
      ['yellow_card', 'home', "9'"],
      ['own_goal', 'away', "20'"],
      ['penalty_goal', 'home', "45+2'"],
      ['red_card', 'away', "80'"],
    ]);
    expect(moments[0]!.score).toBe('1 – 0');
    // sem lugar para todos, o amarelo sai primeiro e não conta no aviso
    const kinds = (room: number) => topMoments(moments, room).shown.map((m) => m.kind);
    expect(kinds(4)).toEqual(['goal', 'own_goal', 'penalty_goal', 'red_card']);
    expect(topMoments(moments, 4).hidden).toBe(0);
    expect(kinds(3)).toEqual(['penalty_goal', 'red_card']);
    expect(topMoments(moments, 3).hidden).toBe(2);
    expect([scorersOf(moments, 'home'), scorersOf(moments, 'away')]).toEqual(["Silva 5', 45+2'", "Lima 20'"]);
  });

  it('basquete e beisebol contam vitórias, não pontos', () => {
    expect(['basketball', 'baseball', 'american-football'].every(byWins)).toBe(true);
    expect([byWins('football'), byWins(undefined)]).toEqual([false, false]);
  });

  it('último campeão: só quando a edição mais nova da lista é a última disputada', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const edition = (season_year: number, decided_on: string) => ({ season_year, decided_on });
    const year = (list: ReturnType<typeof edition>[]) => currentChampion(list, now)?.season_year ?? null;
    expect(year([edition(2025, '2025-12-21'), edition(2024, '2024-11-10')])).toBe(2025);
    // anual com lacuna no fim: 2020 não é a última
    expect(year([edition(2020, '2021-03-07'), edition(2019, '2019-09-19')])).toBeNull();
    // anual com lacuna no meio: o campeão de 2023 não vale em 2026
    expect(year([2023, 2020, 2019, 2018].map((season) => edition(season, `${season}-12-10`)))).toBeNull();
    expect(year([2025, 2018, 2017, 2016].map((season) => edition(season, `${season}-12-10`)))).toBe(2025);
    // de quatro em quatro anos
    expect(year([edition(2024, '2024-07-14'), edition(2020, '2021-07-10')])).toBe(2024);
    expect(year([])).toBeNull();
  });
});
