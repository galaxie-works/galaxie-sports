/**
 * Leitura dos esportes além do futebol (#2704) contra um Postgres descartável, sem servidor nem Redis: lances na
 * timeline, lesões do futebol americano e números da pessoa na temporada.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiResponse,
  closeDb,
  competition,
  createDb,
  event,
  eventParticipant,
  participant,
  person,
  personSeasonStat,
  providerMap,
  roster,
  runMigrations,
  season,
  sport,
  sportEventDetail,
  type Database,
} from '@galaxie/db';
import { buildTimeline } from '../src/events/detail.js';
import { personSeasonRows } from '../src/people/queries.js';
import { loadEventSidelined, loadTeamSidelined, type SidelinedContext } from '../src/sidelined/load.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const url = new URL(adminUrl);
url.pathname = `/${dbName}`;

const NFL = 'american-football';
const NOW = new Date('2026-12-18T15:00:00Z');
const KICKOFF = new Date('2026-12-20T18:00:00Z');
let admin: postgres.Sql;
let db: Database;
const ids: Record<string, string> = {};

const context = (now = NOW): SidelinedContext => ({
  db,
  assetsBaseUrl: undefined,
  customLogos: false,
  names: { locale: 'pt-BR', minReview: 'approved' },
  now,
});

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(url.toString());
  db = createDb(url.toString(), { max: 5 });

  await db
    .insert(sport)
    .values({ slug: NFL, name: { en: 'American football' } })
    .onConflictDoNothing();
  const [comp] = await db
    .insert(competition)
    .values({ sport: NFL, slug: 'nfl-teste', name: 'NFL', type: 'league', tier: 2 })
    .returning();
  const [s] = await db
    .insert(season)
    .values({ competitionId: comp!.id, label: '2026', year: 2026, current: true })
    .returning();
  const [eagles, rival] = await db
    .insert(participant)
    .values([
      { sport: NFL, kind: 'club', name: 'Philadelphia Eagles' },
      { sport: NFL, kind: 'club', name: 'Rival' },
    ])
    .returning();
  const [elliott, hurts] = await db
    .insert(person)
    .values([{ name: 'Jake Elliott' }, { name: 'Jalen Hurts' }])
    .returning();
  const [ev] = await db
    .insert(event)
    .values({
      sport: NFL,
      competitionId: comp!.id,
      seasonId: s!.id,
      startsAt: KICKOFF,
      endsAtExpected: new Date(KICKOFF.getTime() + 3 * 3_600_000),
      status: 'scheduled',
    })
    .returning();
  Object.assign(ids, {
    eagles: eagles!.id,
    rival: rival!.id,
    elliott: elliott!.id,
    hurts: hurts!.id,
    event: ev!.id,
  });
  const link = (entityType: string, entityId: string, providerId: string) => ({
    entityType,
    entityId,
    provider: 'api-sports',
    sport: NFL,
    providerId,
  });
  await db
    .insert(providerMap)
    .values([
      link('participant', ids.eagles!, '12'),
      link('participant', ids.rival!, '99'),
      link('person', ids.elliott!, '500'),
      link('person', ids.hurts!, '830'),
    ]);
  await db.insert(eventParticipant).values([
    { eventId: ids.event!, participantId: ids.eagles!, side: 'home' },
    { eventId: ids.event!, participantId: ids.rival!, side: 'away' },
  ]);
  await db.insert(roster).values({
    participantId: ids.eagles!,
    personId: ids.hurts!,
    seasonId: s!.id,
    role: 'player',
    number: 1,
    position: 'QB',
  });
  await db.insert(personSeasonStat).values({
    personId: ids.hurts!,
    participantId: ids.eagles!,
    seasonId: s!.id,
    stats: { statistics: { passing_yards: 2903 } },
  });
  const team = { id: 12, name: 'Philadelphia Eagles' };
  await db.insert(sportEventDetail).values({
    eventId: ids.event!,
    provider: 'api-sports',
    sport: NFL,
    kind: 'game',
    providerEventId: '13466',
    summary: {},
    detail: {
      events: {
        items: [
          {
            kind: 'field_goal',
            period: 'q1',
            minute: null,
            clock: '6:15',
            team,
            player: { id: null, name: 'Jake Elliott' },
            assists: [],
            text: 'Jake Elliott 29 Yd Field Goal',
            score: { home: 3, away: 0 },
          },
        ],
      },
      box_score: {
        source: 'players',
        teams: [
          { team, players: [{ player: { id: 500, name: 'Jake Elliott' }, starter: false, stats: {} }] },
        ],
      },
    },
  });
  const body = JSON.parse(
    readFileSync(
      new URL(
        '../../../packages/providers/test/fixtures/api-sports/american-football/injuries-12.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as Record<string, unknown>;
  await db.insert(apiResponse).values({
    provider: 'api-sports',
    sport: NFL,
    apiVersion: 'v1',
    endpoint: '/injuries',
    params: { team: '12' },
    requestHash: createHash('sha256').update('injuries-12').digest('hex'),
    statusCode: 200,
    results: 16,
    errors: [],
    body,
    bodyHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
    fetchedAt: new Date('2026-12-17T12:00:00Z'),
    jobId: 'teste',
  });
}, 120_000);

afterAll(async () => {
  if (db) await closeDb(db);
  if (admin) {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  }
});

describe('esportes além do futebol: leitura', () => {
  it('timeline: lance do espelho com time do core e chutador achado pelo box score', async () => {
    const t = await buildTimeline(db, { id: ids.event!, sport: NFL }, undefined, NOW);
    expect(t.incidents).toHaveLength(1);
    expect(t.incidents[0]).toMatchObject({
      kind: 'field_goal',
      game_period: 'q1',
      score_after: { home: 3, away: 0 },
      team: { id: ids.eagles, side: 'home' },
      player: { id: ids.elliott, name: 'Jake Elliott' },
    });
  });

  it('lesões do time: lista atual inteira, com camisa do elenco da temporada', async () => {
    const t = await loadTeamSidelined(context(), ids.eagles!);
    expect(t).toMatchObject({ available: true, next_event_id: ids.event });
    expect(t.players).toHaveLength(16);
    expect(t.players.find((p) => p.person.id === ids.hurts)).toMatchObject({
      number: 1,
      position: 'QB',
      status: 'out',
      category: 'injury',
      reason: 'Calf injury',
      reason_label: 'Lesão na panturrilha',
    });
  });

  it('lesões do jogo: só antes do início e com lista recente; o time sem lista fica desconhecido', async () => {
    const head = { id: ids.event!, sport: NFL, startsAt: KICKOFF };
    const before = await loadEventSidelined(context(), head);
    expect(before.available).toBe(true);
    expect(before.teams.map((t) => [t.available, t.players.length])).toEqual([
      [true, 16],
      [false, 0],
    ]);
    const after = await loadEventSidelined(context(new Date('2026-12-21T12:00:00Z')), head);
    expect(after.available).toBe(false);
    // dez dias depois da coleta a lista não vale mais
    const stale = await loadTeamSidelined(context(new Date('2026-12-27T12:00:00Z')), ids.eagles!);
    expect(stale).toMatchObject({ available: false, players: [] });
  });

  it('pessoa: totais da temporada por código', async () => {
    const [row] = await personSeasonRows(db, ids.hurts!);
    expect(row).toMatchObject({ year: 2026, appearances: null, statistics: { passing_yards: 2903 } });
  });
});
