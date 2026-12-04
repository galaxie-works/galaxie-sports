import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  competition,
  event,
  eventParticipant,
  participant,
  season,
  sport,
  stage,
  standing,
  type Database,
  type EventScore,
} from '@galaxie/db';
import { orderedPeriods, runLeagueAgent } from '../src/context/league-run.js';
import { readEventContext } from '../src/context/store.js';
import { disposableDb } from './helpers.js';

/**
 * Cenário e resumo dos esportes de liga (#1491) com dados reais: a NBA 2023-24 na véspera de Celtics x Bucks
 * (Boston 1º com 52-14, Milwaukee 2º com 43-24) e uma partida da Superliga de vôlei decidida em quatro sets.
 */

const env = disposableDb();
let db: Database;
const ids = {} as {
  nbaNext: string;
  nbaDone: string;
  volleyDone: string;
  football: string;
  crossConf: string;
  nbaSeason: string;
};
const SPORTS = { nba: [1], volleyball: [1] };

const HOUR = 3_600_000;
const GAME = new Date('2024-03-20T23:30:00Z');

async function team(sportSlug: string, name: string, shortName: string | null) {
  const [row] = await db
    .insert(participant)
    .values({ kind: 'club', name, shortName, sport: sportSlug })
    .returning();
  return row!.id;
}

async function game(opts: {
  sport: string;
  competitionId: string;
  seasonId: string;
  home: string;
  away: string;
  startsAt: Date;
  status: 'scheduled' | 'finished';
  score?: EventScore;
}) {
  const [ev] = await db
    .insert(event)
    .values({
      sport: opts.sport,
      competitionId: opts.competitionId,
      seasonId: opts.seasonId,
      startsAt: opts.startsAt,
      endsAtExpected: new Date(+opts.startsAt + 3 * HOUR),
      status: opts.status,
      score: opts.score ?? null,
    })
    .returning();
  await db.insert(eventParticipant).values([
    { eventId: ev!.id, participantId: opts.home, side: 'home' },
    { eventId: ev!.id, participantId: opts.away, side: 'away' },
  ]);
  return ev!.id;
}

beforeAll(async () => {
  db = await env.setup();
  await db
    .insert(sport)
    .values([
      { slug: 'nba', name: { 'pt-BR': 'NBA' } },
      { slug: 'volleyball', name: { 'pt-BR': 'Vôlei' } },
      { slug: 'football', name: { 'pt-BR': 'Futebol' } },
    ])
    .onConflictDoNothing();

  // ─── NBA 2023-24 ─────────────────────────────────────────────────────────────────────────────
  const [nba] = await db
    .insert(competition)
    .values({ sport: 'nba', slug: 'nba', name: 'NBA', type: 'league', tier: 1 })
    .returning();
  const [s24] = await db
    .insert(season)
    .values({ competitionId: nba!.id, label: '2023-2024', year: 2023 })
    .returning();
  ids.nbaSeason = s24!.id;
  const boston = await team('nba', 'Boston Celtics', 'Celtics');
  const milwaukee = await team('nba', 'Milwaukee Bucks', 'Bucks');
  const others = [await team('nba', 'Miami Heat', 'Heat'), await team('nba', 'Denver Nuggets', 'Nuggets')];
  await db.insert(standing).values([
    {
      seasonId: s24!.id,
      group: 'Eastern Conference',
      participantId: boston,
      rank: 1,
      points: 52,
      played: 66,
      won: 52,
      lost: 14,
    },
    {
      seasonId: s24!.id,
      group: 'Eastern Conference',
      participantId: milwaukee,
      rank: 2,
      points: 43,
      played: 67,
      won: 43,
      lost: 24,
    },
    // a liga inteira também aparece (outro grupo): vale o grupo dos dois
    {
      seasonId: s24!.id,
      group: 'League',
      participantId: boston,
      rank: 1,
      points: 52,
      played: 66,
      won: 52,
      lost: 14,
    },
    // Denver no Oeste: com Boston não há grupo em comum
    {
      seasonId: s24!.id,
      group: 'Western Conference',
      participantId: others[1]!,
      rank: 1,
      points: 46,
      played: 66,
      won: 46,
      lost: 20,
    },
  ]);
  const base = { sport: 'nba', competitionId: nba!.id, seasonId: s24!.id };
  // forma: com o Bucks x Celtics da véspera (vitória de Boston), Boston venceu 4 dos últimos 5 e Milwaukee, 2
  const bostonForm = [true, true, false, true, true];
  const milwaukeeForm = [false, true, true, false, true];
  for (let i = 0; i < 5; i++) {
    const at = new Date(+GAME - (i + 1) * 48 * HOUR);
    await game({
      ...base,
      home: boston,
      away: others[0]!,
      startsAt: at,
      status: 'finished',
      score: bostonForm[i] ? { home: 110, away: 100 } : { home: 99, away: 104 },
    });
    await game({
      ...base,
      home: others[1]!,
      away: milwaukee,
      startsAt: new Date(+at + HOUR),
      status: 'finished',
      score: milwaukeeForm[i] ? { home: 101, away: 112 } : { home: 115, away: 108 },
    });
  }
  // pré-temporada (estágio `friendly`) não entra na forma: uma derrota de Boston que mudaria o 4 de 5
  const [pre] = await db
    .insert(stage)
    .values({
      seasonId: s24!.id,
      kind: 'friendly',
      name: { 'pt-BR': 'Pré-temporada' },
      providerLabel: 'stage-1',
    })
    .returning();
  const preId = await game({
    ...base,
    home: boston,
    away: others[0]!,
    startsAt: new Date(+GAME - 40 * HOUR), // fora da janela do resumo
    status: 'finished',
    score: { home: 90, away: 120 },
  });
  await db.update(event).set({ stageId: pre!.id }).where(eq(event.id, preId));
  ids.crossConf = await game({
    ...base,
    home: boston,
    away: others[1]!,
    startsAt: new Date(+GAME + 24 * HOUR),
    status: 'scheduled',
  });
  ids.nbaNext = await game({ ...base, home: boston, away: milwaukee, startsAt: GAME, status: 'scheduled' });
  ids.nbaDone = await game({
    ...base,
    home: milwaukee,
    away: boston,
    startsAt: new Date(+GAME - 20 * HOUR),
    status: 'finished',
    score: {
      home: 118,
      away: 122,
      periods: {
        q1: { home: 30, away: 28 },
        q2: { home: 25, away: 27 },
        q3: { home: 29, away: 31 },
        q4: { home: 26, away: 24 },
        ot: { home: 8, away: 12 },
      },
    },
  });

  // ─── Superliga de vôlei ──────────────────────────────────────────────────────────────────────
  const [sl] = await db
    .insert(competition)
    .values({ sport: 'volleyball', slug: 'superliga', name: 'Superliga', type: 'league', tier: 1 })
    .returning();
  const [s25] = await db
    .insert(season)
    .values({ competitionId: sl!.id, label: '2023-2024', year: 2023 })
    .returning();
  const sada = await team('volleyball', 'Sada Cruzeiro', null);
  const minas = await team('volleyball', 'Minas', null);
  ids.volleyDone = await game({
    sport: 'volleyball',
    competitionId: sl!.id,
    seasonId: s25!.id,
    home: sada,
    away: minas,
    startsAt: new Date(+GAME - 10 * HOUR),
    status: 'finished',
    score: {
      home: 3,
      away: 1,
      periods: {
        s1: { home: 25, away: 20 },
        s2: { home: 23, away: 25 },
        s3: { home: 25, away: 18 },
        s4: { home: 25, away: 22 },
      },
    },
  });

  // futebol: fica de fora (tem agente próprio)
  const [br] = await db
    .insert(competition)
    .values({ sport: 'football', slug: 'brasileirao', name: 'Brasileirão', type: 'league', tier: 1 })
    .returning();
  const [s3] = await db
    .insert(season)
    .values({ competitionId: br!.id, label: '2024', year: 2024 })
    .returning();
  ids.football = await game({
    sport: 'football',
    competitionId: br!.id,
    seasonId: s3!.id,
    home: await team('football', 'Clube A', null),
    away: await team('football', 'Clube B', null),
    startsAt: new Date(+GAME + 2 * HOUR),
    status: 'scheduled',
  });
});

afterAll(async () => {
  await env.teardown();
});

const textOf = async (eventId: string, kind: 'scenario' | 'recap', locale: 'pt-BR' | 'es-AR' | 'en') =>
  (await readEventContext(db, eventId, { kinds: [kind], locales: [locale] }))[0]?.content.text;

describe('cenário e resumo dos esportes de liga (#1491)', () => {
  it('cenário: o jogo da NBA com a tabela do grupo dos dois e a forma recente; o futebol fica de fora', async () => {
    const now = new Date(+GAME - 10 * HOUR);
    const plan = await runLeagueAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      plan: true,
      now,
      hours: 72,
    });
    expect(plan.items.map((i) => i.eventId)).toEqual([ids.nbaNext, ids.crossConf]);
    expect(plan.items[0]?.summary).toBe('Boston Celtics (1º) x Milwaukee Bucks (2º)');
    // conferências diferentes: sem as posições, que pareceriam uma tabela só
    expect(plan.items[1]?.summary).toBe('Boston Celtics x Denver Nuggets');

    const report = await runLeagueAgent(db, { kind: 'scenario', sports: SPORTS, llm: null, now, hours: 72 });
    expect(report.generated).toBe(2);
    expect(await textOf(ids.nbaNext, 'scenario', 'pt-BR')).toBe(
      'NBA: Boston Celtics recebe Milwaukee Bucks. Na tabela, Boston Celtics é 1º, com 52 vitórias e 14 derrotas; ' +
        'Milwaukee Bucks é 2º, com 43 vitórias e 24 derrotas. Nos últimos 5 jogos, Boston Celtics venceu 4 e ' +
        'Milwaukee Bucks, 2.',
    );
    const again = await runLeagueAgent(db, { kind: 'scenario', sports: SPORTS, llm: null, now, hours: 72 });
    expect(again.generated).toBe(0);
  });

  it('resumo: NBA na prorrogação e vôlei em sets, com as parciais', async () => {
    const report = await runLeagueAgent(db, {
      kind: 'recap',
      sports: SPORTS,
      llm: null,
      now: GAME,
      hours: 36,
    });
    expect(report.items.map((i) => i.eventId).sort()).toEqual([ids.nbaDone, ids.volleyDone].sort());
    expect(report.generated).toBe(2);
    expect(await textOf(ids.nbaDone, 'recap', 'en')).toBe(
      'Boston Celtics beat Milwaukee Bucks 122-118 in overtime (NBA). ' +
        'By quarter (Milwaukee Bucks x Boston Celtics): 30-28, 25-27, 29-31 and 26-24.',
    );
    expect(await textOf(ids.volleyDone, 'recap', 'pt-BR')).toBe(
      'Sada Cruzeiro venceu Minas por 3 sets a 1 (Superliga). Sets (Sada Cruzeiro x Minas): 25-20, 23-25, 25-18 e 25-22.',
    );
  });

  it('com o regulamento da liga (#1490): o motor de regras calcula o que está em jogo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rules-nba-'));
    writeFileSync(
      join(dir, 'nba.yaml'),
      [
        'slug: nba',
        'name: NBA',
        'format: league',
        'standings:',
        '  points: { win: 1, draw: 0, loss: 0, draws: false }',
        '  tie_breakers: [wins, drawing_of_lots]',
        'league:',
        '  teams: 2',
        '  matches_per_team: 82',
        '  meetings_per_pair: 4',
        '  title: true',
        '  zones: []',
        'knockout: null',
        'sources: []',
      ].join('\n'),
    );
    const now = new Date(+GAME - 10 * HOUR);
    const plan = await runLeagueAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      plan: true,
      now,
      hours: 72,
      eventId: ids.nbaNext,
      rulesDir: dir,
    });
    // 52-14 contra 43-24, 82 jogos: Boston ainda não fechou o título (Milwaukee chega a 58 vitórias)
    expect(plan.items[0]?.summary).toBe('Boston Celtics (1º) x Milwaukee Bucks (2º) · home:in_title_race');
    const report = await runLeagueAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      now,
      hours: 72,
      eventId: ids.nbaNext,
      rulesDir: dir,
      force: true,
    });
    expect(report.generated).toBe(1);
    expect(await textOf(ids.nbaNext, 'scenario', 'pt-BR')).toBe(
      'NBA: Boston Celtics recebe Milwaukee Bucks. Na tabela, Boston Celtics é 1º, com 52 vitórias e 14 derrotas; ' +
        'Milwaukee Bucks é 2º, com 43 vitórias e 24 derrotas. Boston Celtics: ainda briga pelo título.',
    );

    // série de playoff com `knockout: null`: nada de ida e volta, gols ou pênaltis do padrão do futebol
    const [po] = await db
      .insert(stage)
      .values({
        seasonId: ids.nbaSeason,
        kind: 'playoff',
        name: { 'pt-BR': 'Playoffs' },
        providerLabel: 'playoffs',
      })
      .returning();
    // o jogo de ontem (Milwaukee x Boston, 118 a 122) vira o "jogo 1" da série
    await db
      .update(event)
      .set({ stageId: po!.id })
      .where(inArray(event.id, [ids.nbaNext, ids.nbaDone]));
    try {
      const playoff = await runLeagueAgent(db, {
        kind: 'scenario',
        sports: SPORTS,
        llm: null,
        plan: true,
        now,
        hours: 72,
        eventId: ids.nbaNext,
        rulesDir: dir,
      });
      expect(playoff.items[0]?.summary).not.toContain('·');
    } finally {
      await db
        .update(event)
        .set({ stageId: null })
        .where(inArray(event.id, [ids.nbaNext, ids.nbaDone]));
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('parciais em ordem: os quatro quartos e depois as prorrogações', () => {
    const p = orderedPeriods({
      home: 130,
      away: 127,
      periods: {
        ot: { home: 12, away: 12 },
        q1: { home: 28, away: 20 },
        q2: { home: 30, away: 25 },
        q3: { home: 25, away: 22 },
        q4: { home: 20, away: 36 },
        ot2: { home: 15, away: 12 },
      },
    });
    expect(p.map((x) => x.code)).toEqual(['q1', 'q2', 'q3', 'q4', 'ot', 'ot2']);
  });

  it('--evento: jogo de futebol não é deste agente', async () => {
    const report = await runLeagueAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      plan: true,
      eventId: ids.football,
    });
    expect(report.items[0]).toMatchObject({ action: 'skipped', reason: 'jogo sem gerador' });
  });
});
