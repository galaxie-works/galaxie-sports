import { describe, expect, it } from 'vitest';
import {
  distinctKeys,
  localDate,
  parseCount,
  ruleSupported,
  streakAdvance,
  streakMark,
  streakScopeMatches,
  type CountContext,
} from './index.js';

const ctx = (over: Partial<CountContext> = {}): CountContext => ({
  sport: 'football',
  competitionType: 'league',
  derby: false,
  favoriteTeamId: null,
  competitionId: 'comp-1',
  competitionCountry: 'BR',
  seasonId: 'season-1',
  stageKind: 'regular',
  stageOrder: 2005,
  participants: ['t1', 't2'],
  startsAt: new Date('2026-11-01T02:30:00Z'), // sábado 31/10 23:30 em São Paulo
  timeZone: 'America/Sao_Paulo',
  ...over,
});

describe('contagem distinct e streak (#1280)', () => {
  it('lê só o count conhecido', () => {
    expect(parseCount(undefined)).toEqual({ mode: 'each' });
    expect(parseCount({ mode: 'distinct', key: 'competition' })).toEqual({
      mode: 'distinct',
      key: 'competition',
    });
    expect(parseCount({ mode: 'streak', unit: 'day' })).toEqual({ mode: 'streak', unit: 'day' });
    expect(parseCount({ mode: 'distinct', key: 'planet' })).toBeNull();
    expect(parseCount({ mode: 'streak', unit: 'day', extra: 1 })).toBeNull();
    expect(ruleSupported({ input: 'prediction', count: { mode: 'distinct', key: 'competition' } })).toBe(
      true,
    );
    expect(ruleSupported({ input: 'prediction', count: { mode: 'sum' } })).toBe(false);
  });

  it('chaves do distinct; mês e dia no fuso do programa', () => {
    expect(distinctKeys('competition', ctx())).toEqual(['comp-1']);
    expect(distinctKeys('competition', ctx({ competitionId: null }))).toEqual([]);
    expect(distinctKeys('country', ctx({ competitionCountry: null }))).toEqual([]);
    expect(distinctKeys('team', ctx())).toEqual(['t1', 't2']);
    expect(distinctKeys('month', ctx())).toEqual(['2026-10']);
    expect(distinctKeys('month', ctx({ timeZone: 'UTC' }))).toEqual(['2026-11']);
    expect(distinctKeys('weekday', ctx())).toEqual(['sat']);
    expect(localDate(ctx().startsAt, 'America/Sao_Paulo')).toBe('2026-10-31');
  });

  it('sequência de 5 rodadas com uma falha no meio volta a 1', () => {
    let s: { len: number; last: string | null } = { len: 0, last: null };
    const play = (order: number) => {
      const next = streakAdvance('round', s, streakMark('round', ctx({ stageOrder: order }))!);
      if (next) s = next;
      return s.len;
    };
    expect([2001, 2002, 2003].map(play)).toEqual([1, 2, 3]);
    expect(play(2003)).toBe(3); // outro Palpite na mesma rodada não muda
    expect(play(2005)).toBe(1); // pulou a rodada 4
    expect(play(2006)).toBe(2);
    // fase sem rodada numerada não conta nem zera
    expect(streakMark('round', ctx({ stageKind: 'final' }))).toBeNull();
    // outra liga começa a sua sequência sem zerar a da primeira (formato antigo `temporada:rodada` ainda é lido)
    expect(streakAdvance('round', { len: 4, last: 'season-1:2010' }, 'season-2:2011')).toEqual({
      len: 4,
      last: 'season-1:2010:4|season-2:2011:1',
    });
  });

  it('rodadas seguidas por liga: Palpites alternados em duas ligas não zeram nenhuma', () => {
    let s: { len: number; last: string | null } = { len: 0, last: null };
    const play = (season: string, order: number) => {
      const next = streakAdvance('round', s, `${season}:${order}`);
      if (next) s = next;
      return s.len;
    };
    // A1, B1, A2, B2, A3: a liga A chega a 3
    expect([play('A', 1), play('B', 1), play('A', 2), play('B', 2), play('A', 3)]).toEqual([1, 1, 2, 2, 3]);
    // B pula a rodada 3: B volta a 1, o progresso segue a maior em curso (A)
    expect(play('B', 4)).toBe(3);
    expect(s.last).toBe('A:3:3|B:4:1');
  });

  it('Palpites certos fechados na mesma varredura somam os dois; marca mais antiga não soma', () => {
    let s = streakAdvance('prediction', { len: 0, last: null }, '2026-11-01T12:00:00.000Z')!;
    s = streakAdvance('prediction', s, '2026-11-01T12:00:00.000Z')!;
    expect(s.len).toBe(2);
    expect(streakAdvance('prediction', s, '2026-11-01T11:00:00.000Z')).toBeNull();
  });

  it('dias seguidos pelo dia local; mesmo dia não soma', () => {
    let s = streakAdvance('day', { len: 0, last: null }, '2026-10-30')!;
    s = streakAdvance('day', s, '2026-10-31')!;
    expect(s.len).toBe(2);
    expect(streakAdvance('day', s, '2026-10-31')).toBeNull();
    expect(streakAdvance('day', s, '2026-11-02')).toEqual({ len: 1, last: '2026-11-02' });
    expect(streakAdvance('day', { len: 2, last: '2026-12-31' }, '2027-01-01')?.len).toBe(3);
  });

  it('jogos seguidos do time do coração: jogo que ficou no meio zera', () => {
    const a = streakAdvance('game', { len: 0, last: null }, '2026-11-01T19:00:00.000Z')!;
    const b = streakAdvance('game', a, '2026-11-08T19:00:00.000Z')!;
    expect(b.len).toBe(2);
    expect(streakAdvance('game', b, '2026-11-15T19:00:00.000Z', true)?.len).toBe(1);
    expect(streakAdvance('game', b, '2026-11-01T19:00:00.000Z')).toBeNull(); // fora de ordem
  });

  it('eventos seguidos (#1284): marca pelo início; evento do alcance que ficou no meio zera', () => {
    expect(parseCount({ mode: 'streak', unit: 'event' })).toEqual({ mode: 'streak', unit: 'event' });
    // a marca leva o id: dois eventos no mesmo horário são marcas diferentes; sem id, não conta
    const base = {
      sport: 'formula-1',
      competitionType: null,
      stageKind: null,
      derby: false,
      participants: [],
      favoriteTeamId: null,
      startsAt: new Date('2026-11-01T17:00:00Z'),
      timeZone: 'UTC',
      competitionId: null,
      competitionCountry: null,
      seasonId: null,
      stageOrder: null,
    };
    expect(streakMark('event', { ...base, eventId: 'e1' })).toBe('2026-11-01T17:00:00.000Z|e1');
    expect(streakMark('event', base)).toBeNull();
    const a = streakAdvance('event', { len: 0, last: null }, '2026-11-01T17:00:00.000Z')!;
    const b = streakAdvance('event', a, '2026-11-15T17:00:00.000Z')!;
    expect(b.len).toBe(2);
    expect(streakAdvance('event', b, '2026-11-29T17:00:00.000Z', true)?.len).toBe(1);
    expect(streakAdvance('event', b, '2026-11-15T17:00:00.000Z')).toBeNull();
  });

  it('Palpite errado do mesmo esporte zera; o de outro esporte não está no alcance', () => {
    const rule = {
      input: 'prediction',
      kind: 'winner',
      correct: true,
      count: { mode: 'streak', unit: 'prediction' },
    } as const;
    const wrong = {
      type: 'prediction',
      kind: 'winner',
      correct: false,
      fullHit: false,
      sport: 'nba',
    } as const;
    expect(streakScopeMatches(rule, wrong)).toBe(true);
    expect(streakScopeMatches(rule, { ...wrong, kind: 'exact_score' as const })).toBe(false);
    const nbaOnly = { ...rule, where: { sport: ['nba'] } };
    const football = {
      ...wrong,
      sport: 'football',
      context: { ...ctx(), derby: false, favoriteTeamId: null },
    };
    expect(streakScopeMatches(nbaOnly, football)).toBe(false);
  });
});
