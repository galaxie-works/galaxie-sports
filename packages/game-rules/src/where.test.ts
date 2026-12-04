import { describe, expect, it } from 'vitest';
import {
  KNOCKOUT_STAGES,
  competitionFormat,
  competitionGender,
  inLocalWindow,
  raceSessionOf,
  localClock,
  momentMatches,
  ruleMatches,
  whereMatches,
  whereSupported,
  type FootballMatch,
  type WhereContext,
} from './index.js';

const FAV = 'f0000000-0000-0000-0000-000000000000';
const OPP = 'o0000000-0000-0000-0000-000000000000';
const ctx = (over: Partial<WhereContext> = {}): WhereContext => ({
  sport: 'football',
  competitionType: 'cup',
  stageKind: 'semi_final',
  derby: false,
  participants: [FAV, OPP],
  favoriteTeamId: FAV,
  // 23:30 em São Paulo (UTC-3) de sábado, 02:30 UTC de domingo
  startsAt: new Date('2026-11-01T02:30:00Z'),
  timeZone: 'America/Sao_Paulo',
  ...over,
});

describe('filtros where (#1279)', () => {
  it('valida chaves e formatos', () => {
    expect(whereSupported({ sport: ['football'], stage: ['knockout'], derby: true })).toBe(true);
    expect(whereSupported({ local_hour: { from: '22:00', to: '02:00' }, weekday: ['sat', 'sun'] })).toBe(
      true,
    );
    expect(whereSupported({ local_hour: { from: '25:00', to: '02:00' } })).toBe(false);
    expect(whereSupported({ weekday: ['sabado'] })).toBe(false);
    expect(whereSupported({ derby: false })).toBe(false);
    expect(whereSupported({ altitude: 3000 })).toBe(false);
    expect(whereSupported(['sport'])).toBe(false);
  });

  it('hora e dia locais no fuso do programa, não em UTC', () => {
    expect(localClock(ctx().startsAt, 'America/Sao_Paulo')).toEqual({
      minutes: 23 * 60 + 30,
      weekday: 'sat',
    });
    expect(localClock(ctx().startsAt, 'UTC')).toEqual({ minutes: 2 * 60 + 30, weekday: 'sun' });
    expect(whereMatches({ weekday: ['sat'] }, ctx())).toBe(true);
    expect(whereMatches({ weekday: ['sat'] }, ctx({ timeZone: 'UTC' }))).toBe(false);
    expect(whereMatches({ local_hour: { from: '23:00', to: '23:59' } }, ctx())).toBe(true);
    expect(
      whereMatches({ local_hour: { from: '23:00', to: '23:59' } }, ctx({ timeZone: 'Asia/Tokyo' })),
    ).toBe(false);
  });

  it('janela que cruza a meia-noite', () => {
    expect(inLocalWindow(23 * 60 + 30, '22:00', '02:00')).toBe(true);
    expect(inLocalWindow(60, '22:00', '02:00')).toBe(true);
    // meio aberta: 02:00 já está fora, e o jogo às 06:00 conta só na janela que começa às 06:00
    expect(inLocalWindow(2 * 60, '22:00', '02:00')).toBe(false);
    expect(inLocalWindow(6 * 60, '00:00', '06:00')).toBe(false);
    expect(inLocalWindow(6 * 60, '06:00', '12:00')).toBe(true);
    expect(inLocalWindow(12 * 60, '22:00', '02:00')).toBe(false);
    const late = { local_hour: { from: '22:00', to: '02:00' } };
    expect(whereMatches(late, ctx())).toBe(true);
    // 02:30 em UTC: meia hora depois do fim da janela
    expect(whereMatches(late, ctx({ timeZone: 'UTC' }))).toBe(false);
    // 01:30 em Bogotá (UTC-5) no jogo das 06:30 UTC
    expect(
      whereMatches(late, ctx({ timeZone: 'America/Bogota', startsAt: new Date('2026-11-01T06:30:00Z') })),
    ).toBe(true);
    expect(whereMatches(late, ctx({ timeZone: 'Asia/Tokyo' }))).toBe(false);
  });

  it('knockout cobre todas as fases eliminatórias do normalizador', () => {
    for (const stageKind of KNOCKOUT_STAGES)
      expect(whereMatches({ stage: ['knockout'] }, ctx({ stageKind }))).toBe(true);
    expect(whereMatches({ stage: ['knockout'] }, ctx({ stageKind: 'group' }))).toBe(false);
    expect(whereMatches({ stage: ['knockout'] }, ctx({ stageKind: null }))).toBe(false);
    expect(whereMatches({ stage: ['final'] }, ctx({ stageKind: 'final' }))).toBe(true);
    expect(whereMatches({ stage: ['final'] }, ctx())).toBe(false);
  });

  it('esporte, competição, clássico e time do coração em campo', () => {
    expect(whereMatches({ sport: ['football'], competition_type: ['cup'] }, ctx())).toBe(true);
    expect(whereMatches({ sport: ['basketball'] }, ctx())).toBe(false);
    expect(whereMatches({ competition_type: ['league'] }, ctx())).toBe(false);
    expect(whereMatches({ competition_type: ['cup'] }, ctx({ competitionType: null }))).toBe(false);
    // #1284: competição por id
    const C1 = '00000000-0000-4000-8000-0000000000c1';
    const C2 = '00000000-0000-4000-8000-0000000000c2';
    expect(whereMatches({ competition: [C1, C2] }, ctx({ competitionId: C2 }))).toBe(true);
    expect(whereMatches({ competition: [C1] }, ctx({ competitionId: C2 }))).toBe(false);
    expect(whereMatches({ competition: [C1] }, ctx())).toBe(false);
    // o id vai ao banco: só uuid
    expect(whereSupported({ competition: ['brasileirao'] })).toBe(false);
    expect(whereSupported({ competition: [] })).toBe(false);
    expect(whereSupported({ competition: 'c1' })).toBe(false);
    expect(whereMatches({ derby: true }, ctx())).toBe(false);
    expect(whereMatches({ derby: true }, ctx({ derby: true }))).toBe(true);
    expect(whereMatches({ favorite_playing: true }, ctx())).toBe(true);
    expect(whereMatches({ favorite_playing: true }, ctx({ favoriteTeamId: 'outro' }))).toBe(false);
    expect(whereMatches({ favorite_playing: true }, ctx({ favoriteTeamId: null }))).toBe(false);
  });

  it('sem where conta como antes; com where, só com contexto', () => {
    expect(whereMatches(undefined, undefined)).toBe(true);
    expect(whereMatches({}, undefined)).toBe(true);
    expect(whereMatches({ derby: true }, undefined)).toBe(false);
    const rule = { input: 'participation', action: 'watched', where: { favorite_playing: true } } as const;
    const watched = { type: 'participation', action: 'watched', sport: 'football' } as const;
    expect(ruleMatches(rule, watched)).toBe(false);
    expect(ruleMatches(rule, { ...watched, context: ctx() })).toBe(true);
    expect(ruleMatches(rule, { ...watched, context: ctx({ favoriteTeamId: 'outro' }) })).toBe(false);
  });

  it('momento respeita o where', () => {
    const match: FootballMatch = {
      sport: 'football',
      status: 'finished',
      statusDetail: 'FT',
      score: { home: 1, away: 0 },
      participants: [
        { participantId: FAV, side: 'home' },
        { participantId: OPP, side: 'away' },
      ],
      incidents: [
        {
          sequence: 1,
          minute: 10,
          extra: null,
          type: 'goal',
          detail: null,
          participantId: FAV,
          personId: null,
        },
      ],
      stateLog: [],
    };
    const fan = { favoriteTeamId: FAV, presence: [], presentMs: 100, eventMs: 100 };
    const r = {
      input: 'moment',
      fact: 'football.result',
      params: { team: 'favorite', outcome: 'win' },
    } as const;
    expect(momentMatches(r, match, fan)).toBe(true);
    expect(momentMatches({ ...r, where: { derby: true } }, match, fan)).toBe(false);
    expect(momentMatches({ ...r, where: { derby: true } }, match, fan, ctx({ derby: true }))).toBe(true);
  });

  it('session (#1679): só a sessão pedida da F1 conta; sem o dado, nada', () => {
    const races = { session: ['race', 'sprint'] };
    const f1 = (session: string | null) => ctx({ sport: 'formula-1', session });
    expect(whereSupported(races)).toBe(true);
    expect(whereSupported({ session: [] })).toBe(false);
    expect(whereSupported({ session: ['warmup'] })).toBe(false);
    expect(whereMatches(races, f1('Race'))).toBe(true);
    expect(whereMatches(races, f1('Sprint'))).toBe(true);
    for (const s of [
      '1st Practice',
      '2nd Practice',
      '3rd Practice',
      'Qualifying',
      '1st Qualifying',
      'Sprint Shootout',
    ])
      expect(whereMatches(races, f1(s))).toBe(false);
    expect(whereMatches(races, f1(null))).toBe(false);
    expect(whereMatches(races, ctx({ sport: 'football' }))).toBe(false);
    expect(raceSessionOf('1st Sprint Shootout')).toBe('sprint_qualifying');
    expect(raceSessionOf('Sprint Qualifying')).toBe('sprint_qualifying');
    expect(raceSessionOf('Warm Up')).toBeNull();
  });

  it('gender e format (#1703): pelo nome da competição no fornecedor', () => {
    for (const n of [
      'World Championship Women',
      'LBF W',
      'FA WSL',
      'Frauen Bundesliga',
      'Copa America Femenina',
      'Liga MX Femenil',
      'AFLW',
    ])
      expect(competitionGender(n)).toBe('women');
    for (const n of ['World Championship', 'NBA', 'Bundesliga', "Pan American Games 7's"])
      expect(competitionGender(n)).toBe('men');
    expect(competitionGender(null)).toBeNull();
    expect(competitionFormat('rugby', "Olympic Games 7's Women")).toBe('sevens');
    expect(competitionFormat('rugby', 'Sevens World Cup')).toBe('sevens');
    expect(competitionFormat('rugby', "Seven's World Series - USA")).toBe('sevens');
    expect(competitionFormat('rugby', 'SVNS - Dubai')).toBe('sevens');
    expect(competitionFormat('rugby', 'Top 14')).toBe('fifteens');
    expect(competitionFormat('football', 'Sevens Cup')).toBeNull();
    const women = { gender: ['women'] };
    expect(whereSupported(women)).toBe(true);
    expect(whereSupported({ gender: ['mixed'] })).toBe(false);
    expect(whereSupported({ format: ['sevens'] })).toBe(true);
    expect(whereSupported({ format: ['tens'] })).toBe(false);
    expect(whereMatches(women, ctx({ sport: 'handball', competitionName: 'World Championship Women' }))).toBe(
      true,
    );
    expect(whereMatches(women, ctx({ sport: 'handball', competitionName: 'World Championship' }))).toBe(
      false,
    );
    expect(whereMatches(women, ctx({ sport: 'handball', competitionName: null }))).toBe(false);
    const sevens = { sport: ['rugby'], format: ['sevens'] };
    expect(whereMatches(sevens, ctx({ sport: 'rugby', competitionName: 'Sevens World Cup' }))).toBe(true);
    expect(whereMatches(sevens, ctx({ sport: 'rugby', competitionName: 'Six Nations' }))).toBe(false);
  });
});
