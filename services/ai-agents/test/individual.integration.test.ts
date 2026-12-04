import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiResponse,
  competition,
  event,
  eventParticipant,
  participant,
  season,
  sport,
  sportEventDetail,
  stage,
  standing,
  venue,
  type Database,
} from '@galaxie/db';
import { runIndividualAgent } from '../src/context/individual-run.js';
import { readEventContext } from '../src/context/store.js';
import { disposableDb } from './helpers.js';

/**
 * Cenário e resumo da F1 e do MMA (#1492) com dados reais: a temporada 2024 da F1 na véspera do GP de Las Vegas
 * (etapa 22 de 24; Verstappen 393, Norris 331, Leclerc 307; McLaren 608 nos construtores) e o UFC 300 (Alex Pereira x
 * Jamahal Hill, luta principal no meio-pesado; Pereira venceu por nocaute no 1º round).
 */

const env = disposableDb();
let db: Database;
const ids = {} as { brazil: string; vegas: string; vegasPractice: string; ufcNext: string; ufcDone: string };
const SPORTS = { 'formula-1': [1], mma: [1] };

const HOUR = 3_600_000;
const VEGAS = new Date('2024-11-23T06:00:00Z');

async function f1Event(opts: {
  seasonId: string;
  competitionId: string;
  gp: string;
  type: 'Race' | 'Sprint' | 'Practice 1';
  startsAt: Date;
  status: 'scheduled' | 'finished';
  stageId?: string;
  venueId?: string;
}) {
  const stageId =
    opts.stageId ??
    (
      await db
        .insert(stage)
        .values({
          seasonId: opts.seasonId,
          kind: 'race_weekend',
          name: { 'pt-BR': opts.gp, es: opts.gp, en: opts.gp },
          providerLabel: `gp-${opts.gp}`,
        })
        .returning()
    )[0]!.id;
  const [ev] = await db
    .insert(event)
    .values({
      sport: 'formula-1',
      competitionId: opts.competitionId,
      seasonId: opts.seasonId,
      stageId,
      venueId: opts.venueId ?? null,
      startsAt: opts.startsAt,
      endsAtExpected: new Date(+opts.startsAt + 2 * HOUR),
      status: opts.status,
    })
    .returning();
  await db.insert(sportEventDetail).values({
    eventId: ev!.id,
    sport: 'formula-1',
    provider: 'api-sports',
    providerEventId: ev!.id,
    kind: 'race',
    summary: { type: opts.type },
  });
  return { eventId: ev!.id, stageId };
}

async function person(kind: 'driver' | 'constructor' | 'fighter', name: string) {
  const [row] = await db
    .insert(participant)
    .values({ kind, name, sport: kind === 'fighter' ? 'mma' : 'formula-1' })
    .returning();
  return row!.id;
}

beforeAll(async () => {
  db = await env.setup();
  await db
    .insert(sport)
    .values([
      { slug: 'formula-1', name: { 'pt-BR': 'Fórmula 1' } },
      { slug: 'mma', name: { 'pt-BR': 'MMA' } },
    ])
    .onConflictDoNothing();

  // ─── F1 2024 ─────────────────────────────────────────────────────────────────────────────────
  const [f1] = await db
    .insert(competition)
    .values({
      sport: 'formula-1',
      slug: 'formula-1',
      name: 'Formula 1 World Championship',
      type: 'league',
      tier: 1,
    })
    .returning();
  const [s24] = await db
    .insert(season)
    .values({ competitionId: f1!.id, label: '2024', year: 2024 })
    .returning();
  const base = { seasonId: s24!.id, competitionId: f1!.id };
  // as 21 corridas já feitas (uma por semana para trás) e o GP de São Paulo, a 21ª, com o resultado
  for (let i = 1; i <= 20; i++)
    await f1Event({
      ...base,
      gp: `GP ${i}`,
      type: 'Race',
      startsAt: new Date(+VEGAS - (22 - i) * 7 * 24 * HOUR),
      status: 'finished',
    });
  const brazil = await f1Event({
    ...base,
    gp: 'São Paulo Grand Prix',
    type: 'Race',
    startsAt: new Date(+VEGAS - 14 * 24 * HOUR),
    status: 'finished',
  });
  ids.brazil = brazil.eventId;
  const [lv] = await db
    .insert(venue)
    .values({ name: 'Las Vegas Strip Circuit', city: 'Las Vegas' })
    .returning();
  const vegas = await f1Event({
    ...base,
    gp: 'Las Vegas Grand Prix',
    type: 'Race',
    startsAt: VEGAS,
    status: 'scheduled',
    venueId: lv!.id,
  });
  ids.vegas = vegas.eventId;
  ids.vegasPractice = (
    await f1Event({
      ...base,
      gp: 'Las Vegas Grand Prix',
      type: 'Practice 1',
      startsAt: new Date(+VEGAS - 48 * HOUR),
      status: 'scheduled',
      stageId: vegas.stageId,
    })
  ).eventId;
  // depois de Las Vegas: Catar (com sprint) e Abu Dhabi
  const qatar = await f1Event({
    ...base,
    gp: 'Qatar Grand Prix',
    type: 'Race',
    startsAt: new Date(+VEGAS + 7 * 24 * HOUR),
    status: 'scheduled',
  });
  await f1Event({
    ...base,
    gp: 'Qatar Grand Prix',
    type: 'Sprint',
    startsAt: new Date(+VEGAS + 6 * 24 * HOUR),
    status: 'scheduled',
    stageId: qatar.stageId,
  });
  await f1Event({
    ...base,
    gp: 'Abu Dhabi Grand Prix',
    type: 'Race',
    startsAt: new Date(+VEGAS + 14 * 24 * HOUR),
    status: 'scheduled',
  });

  const ver = await person('driver', 'Max Verstappen');
  const nor = await person('driver', 'Lando Norris');
  const lec = await person('driver', 'Charles Leclerc');
  const mcl = await person('constructor', 'McLaren');
  const rbr = await person('constructor', 'Red Bull Racing');
  await db.insert(standing).values([
    { seasonId: s24!.id, group: 'drivers', participantId: ver, rank: 1, points: 393, won: 8 },
    { seasonId: s24!.id, group: 'drivers', participantId: nor, rank: 2, points: 331, won: 3 },
    { seasonId: s24!.id, group: 'drivers', participantId: lec, rank: 3, points: 307, won: 3 },
    { seasonId: s24!.id, group: 'constructors', participantId: mcl, rank: 1, points: 608 },
  ]);
  // resultado do GP de São Paulo: Verstappen, Ocon e Gasly
  const oco = await person('driver', 'Esteban Ocon');
  const gas = await person('driver', 'Pierre Gasly');
  await db.insert(eventParticipant).values([
    {
      eventId: brazil.eventId,
      participantId: ver,
      side: 'grid',
      position: 1,
      result: { position: 1, team: { id: 1, name: 'Red Bull Racing' } },
    },
    {
      eventId: brazil.eventId,
      participantId: oco,
      side: 'grid',
      position: 2,
      result: { position: 2, team: { id: 13, name: 'Alpine' } },
    },
    {
      eventId: brazil.eventId,
      participantId: gas,
      side: 'grid',
      position: 3,
      result: { position: 3, team: { id: 13, name: 'Alpine' } },
    },
  ]);
  void rbr;

  // ─── MMA: UFC 300 ────────────────────────────────────────────────────────────────────────────
  const [mma] = await db
    .insert(competition)
    .values({ sport: 'mma', slug: 'mma', name: 'MMA', type: 'cup', tier: 1 })
    .returning();
  const [m24] = await db
    .insert(season)
    .values({ competitionId: mma!.id, label: '2024', year: 2024 })
    .returning();
  const [card] = await db
    .insert(stage)
    .values({
      seasonId: m24!.id,
      kind: 'fight_card',
      name: { 'pt-BR': 'UFC 300', es: 'UFC 300', en: 'UFC 300' },
      providerLabel: 'ufc-300',
    })
    .returning();
  const pereira = await person('fighter', 'Alex Pereira');
  const hill = await person('fighter', 'Jamahal Hill');
  const fight = async (
    status: 'scheduled' | 'finished',
    startsAt: Date,
    detail: Record<string, unknown> | null,
  ) => {
    const [ev] = await db
      .insert(event)
      .values({
        sport: 'mma',
        competitionId: mma!.id,
        seasonId: m24!.id,
        stageId: card!.id,
        startsAt,
        endsAtExpected: new Date(+startsAt + HOUR),
        status,
      })
      .returning();
    await db.insert(sportEventDetail).values({
      eventId: ev!.id,
      sport: 'mma',
      provider: 'api-sports',
      providerEventId: ev!.id,
      kind: 'fight',
      summary: {
        is_main: true,
        category: 'Light Heavyweight',
        fighters: { first: { id: 1001 }, second: { id: 1002 } },
      },
      detail,
    });
    await db.insert(eventParticipant).values([
      {
        eventId: ev!.id,
        participantId: pereira,
        side: 'corner_red',
        result: { winner: status === 'finished' ? true : null },
      },
      {
        eventId: ev!.id,
        participantId: hill,
        side: 'corner_blue',
        result: { winner: status === 'finished' ? false : null },
      },
    ]);
    return ev!.id;
  };
  ids.ufcNext = await fight('scheduled', new Date(+VEGAS + 24 * HOUR), null);
  ids.ufcDone = await fight('finished', new Date(+VEGAS - 12 * HOUR), {
    result: { won_type: 'KO', ko_type: 'Punches', round: 1, minute: '3:14' },
  });
  // cartel de cada um no espelho (`fighters/records?id=`)
  for (const [pid, win, loss] of [
    ['1001', 10, 2],
    ['1002', 12, 1],
  ] as const)
    await db.insert(apiResponse).values({
      sport: 'mma',
      apiVersion: 'v1',
      endpoint: '/fighters/records',
      params: { id: pid },
      requestHash: `records-${pid}`,
      statusCode: 200,
      body: { response: [{ fighter: { id: Number(pid) }, total: { win, loss, draw: 0 } }] },
      bodyHash: `hash-${pid}`,
    });
}, 120_000);

afterAll(async () => {
  await env.teardown();
});

const textOf = async (eventId: string, kind: 'scenario' | 'recap', locale: string) =>
  (await readEventContext(db, eventId, { kinds: [kind], locales: [locale] }))[0]?.content.text;

describe('cenário e resumo da F1 e do MMA (#1492)', () => {
  it('cenário: só a corrida de Las Vegas e a luta do UFC 300 entram (o treino fica de fora)', async () => {
    const now = new Date(+VEGAS - 50 * HOUR);
    const plan = await runIndividualAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      plan: true,
      now,
      hours: 96,
    });
    const planned = plan.items.map((i) => i.eventId).sort();
    expect(planned).toEqual([ids.vegas, ids.ufcNext].sort());
    expect(planned).not.toContain(ids.vegasPractice);
    // esporte desligado no painel não entra
    const onlyF1 = await runIndividualAgent(db, {
      kind: 'scenario',
      sports: { 'formula-1': [1] },
      llm: null,
      plan: true,
      now,
      hours: 96,
    });
    expect(onlyF1.items.map((i) => i.eventId)).toEqual([ids.vegas]);
  });

  it('cenário gravado: o título pode sair em Las Vegas; o cartel dos dois lutadores', async () => {
    const now = new Date(+VEGAS - 50 * HOUR);
    const report = await runIndividualAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      now,
      hours: 96,
    });
    expect(report.generated).toBe(2);
    expect(await textOf(ids.vegas, 'scenario', 'pt-BR')).toBe(
      'Las Vegas Grand Prix: etapa 22 de 24 do Mundial de Fórmula 1. Max Verstappen lidera o campeonato com 393 pontos, 62 pontos à frente de Lando Norris. Max Verstappen pode garantir o título neste fim de semana.',
    );
    expect(await textOf(ids.ufcNext, 'scenario', 'es-AR')).toBe(
      'Alex Pereira y Jamahal Hill protagonizan la pelea estelar de UFC 300, en la categoría Peso semipesado. Alex Pereira llega con 10 victorias y 2 derrotas; Jamahal Hill, con 12 victorias y 1 derrotas.',
    );
    // de novo com os mesmos fatos: nada a regerar
    const again = await runIndividualAgent(db, {
      kind: 'scenario',
      sports: SPORTS,
      llm: null,
      now,
      hours: 96,
    });
    expect(again.generated).toBe(0);
  });

  it('resumo: vencedor e pódio da F1; nocaute no 1º round no UFC 300', async () => {
    const report = await runIndividualAgent(db, {
      kind: 'recap',
      sports: SPORTS,
      llm: null,
      now: VEGAS,
      hours: 24 * 15,
    });
    expect(report.items.find((i) => i.eventId === ids.brazil)?.action).toBe('generated');
    expect(await textOf(ids.brazil, 'recap', 'en')).toBe(
      'Max Verstappen won the São Paulo Grand Prix for Red Bull Racing. Esteban Ocon and Pierre Gasly completed the podium. Max Verstappen still leads the championship on 393 points.',
    );
    expect(await textOf(ids.ufcDone, 'recap', 'pt-BR')).toBe(
      'Alex Pereira venceu Jamahal Hill por nocaute no round 1, no UFC 300.',
    );
  });
});
