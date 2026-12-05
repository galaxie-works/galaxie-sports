import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { coachPhotoUrl, MediaDenylist, playerPhotoUrl, publicAssetUrl } from '@galaxie/apisports-client';
import {
  apiResponse,
  asset,
  changeFeed,
  competition,
  country,
  event,
  eventIncident,
  footballFixture,
  jobRun,
  participant,
  person,
  providerMap,
  roster,
  sport,
  venue,
  type Database,
} from '@galaxie/db';
import {
  emptyBatch,
  normalizeFootballEnvelope,
  normalizePlayers,
  type ApiPlayerItem,
  type NormalizedParticipant,
} from '@galaxie/providers';
import { PLACEHOLDER_LOGO_SHA256, upsertBatch } from '@galaxie/core-writer';
import { runAssetMirror } from '../src/assets/asset-mirror.js';
import { PgAssetStore, runRawDiscovery, type RawDiscoveryReport } from '../src/assets/asset-store.js';
import { MediaFetcher } from '../src/assets/media-fetcher.js';
import { mirrorCursorStore } from '../src/assets/mirror-cursor.js';
import { PgCursorStore } from '../src/jobs/runtime/cursor-store.js';
import { InMemoryObjectStore, objectStoreFromEnv } from '../src/assets/object-store.js';
import {
  pendingPersonPhotoIds,
  previewPlayerPhotos,
  registerPlayerPhotos,
} from '../src/assets/person-photos.js';
import { upsertCatalog, type CatalogRows } from '../src/catalog/persist.js';
import { runPaletteBackfill } from '../src/assets/palette-backfill.js';
import { relinkRecoveredLogos } from '../src/assets/relink-logos.js';
import { disposableDb } from './db.js';
import { FakeClock, fakeMediaFetch, fakePng } from './helpers.js';
import { encodePng } from './png.js';

const testDb = disposableDb();
let db: Database;

beforeAll(async () => {
  db = await testDb.setup();
}, 60_000);
afterAll(() => testDb.teardown());

const BR = 'https://media.api-sports.io/flags/br.svg';
const PALMEIRAS = 'https://media.api-sports.io/football/teams/121.png';
const PAULISTAO = 'https://media.api-sports.io/football/leagues/475.png';
const NBB = 'https://media.api-sports.io/basketball/leagues/26.png';

async function saveRaw(sport: string, endpoint: string, body: unknown) {
  await db.insert(apiResponse).values({
    provider: 'api-sports',
    sport,
    apiVersion: 'v1',
    endpoint,
    params: {},
    requestHash: randomBytes(8).toString('hex'),
    statusCode: 200,
    body,
    bodyHash: randomBytes(8).toString('hex'),
  });
}

describe('PgAssetStore', () => {
  it('descobre URLs de mídia no raw (todas as APIs, hosts espelho) e registra sem duplicar', async () => {
    const store = new PgAssetStore(db);
    await db.insert(asset).values({ kind: 'flag', sourceUrl: BR });
    await saveRaw('football', '/teams', {
      response: [
        {
          team: { id: 121, logo: PALMEIRAS },
          venue: { image: 'https://media-2.api-sports.io/football/venues/1.png' },
        },
      ],
    });
    await saveRaw('basketball', '/leagues', {
      response: [
        { id: 26, logo: NBB, country: { flag: BR } },
        { id: 475, logo: PAULISTAO },
      ],
    });

    const urls = await store.discoverFromRaw();
    expect(urls).toEqual([
      NBB,
      BR,
      PAULISTAO,
      PALMEIRAS,
      'https://media.api-sports.io/football/venues/1.png',
    ]);
    expect(await store.register(urls)).toBe(4);
    expect(await store.register(urls)).toBe(0);
    const [venue] = await db
      .select()
      .from(asset)
      .where(eq(asset.sourceUrl, 'https://media.api-sports.io/football/venues/1.png'));
    expect(venue?.kind).toBe('venue');
    expect(await store.counts()).toEqual({ total: 5, stored: 0, missing: 0, pending: 5 });
  });

  it('espelha no storage, bloqueia o Paulistão e a segunda execução não baixa nada', async () => {
    await db.insert(asset).values({ kind: 'other', sourceUrl: 'https://upload.wikimedia.org/x.svg' });
    const store = new PgAssetStore(db);
    const objects = new InMemoryObjectStore();
    const clock = new FakeClock();
    const png = fakePng(200, 180, 64);
    const media = fakeMediaFetch({
      [BR]: [{ status: 200, body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="14"/>' }],
      [PALMEIRAS]: [{ status: 200, body: png, headers: { 'content-type': 'image/png' } }],
      [NBB]: [{ status: 200, body: fakePng(64, 64) }],
      'https://media.api-sports.io/football/venues/1.png': [{ status: 404 }],
    });
    const fetcher = new MediaFetcher({ fetch: media.fetch, clock });
    const denylist = new MediaDenylist([{ url: PAULISTAO, reason: 'escudo errado' }]);

    const first = await runAssetMirror({ assets: store, objects, fetcher, denylist, clock, concurrency: 2 });
    expect(first).toMatchObject({ pending: 5, stored: 3, notFound: 1, denied: 1, failed: 0 });
    expect(media.calls.map((c) => c.url)).not.toContain(PAULISTAO);

    const [row] = await db.select().from(asset).where(eq(asset.sourceUrl, PALMEIRAS));
    expect(row).toMatchObject({
      storageKey: 'api-sports/football/teams/121.png',
      sha256: createHash('sha256').update(png).digest('hex'),
      bytes: png.length,
      width: 200,
      height: 180,
    });
    expect(row!.fetchedAt).toBeInstanceOf(Date);
    expect(publicAssetUrl(row!.storageKey!, 'http://cdn.local/assets')).toBe(
      'http://cdn.local/assets/api-sports/football/teams/121.png',
    );
    const [paulistao] = await db.select().from(asset).where(eq(asset.sourceUrl, PAULISTAO));
    expect(paulistao?.storageKey).toBeNull();
    expect(paulistao?.fetchedAt).toBeInstanceOf(Date);
    expect(await store.counts()).toEqual({ total: 6, stored: 3, missing: 2, pending: 1 }); // a Wikimedia fica de fora

    const calls = media.calls.length;
    const second = await runAssetMirror({ assets: store, objects, fetcher, denylist, clock });
    expect(second).toMatchObject({ pending: 0, stored: 0 });
    expect(media.calls.length).toBe(calls);
  });
});

describe('fotos de pessoas', () => {
  const DAY = 86_400_000;
  let fixtureSeq = 0;

  async function player(providerId: string, photoUrl?: string): Promise<string> {
    const photo = photoUrl
      ? (await db.insert(asset).values({ kind: 'player', sourceUrl: photoUrl }).returning())[0]!.id
      : null;
    const [p] = await db
      .insert(person)
      .values({ name: `Jogador ${providerId}`, photoAssetId: photo })
      .returning();
    await db.insert(providerMap).values({
      entityType: 'person',
      entityId: p!.id,
      provider: 'api-sports',
      sport: 'football',
      providerId,
    });
    return p!.id;
  }

  async function fixture(daysAgo: number, players: number[], coach?: number): Promise<string> {
    const startsAt = new Date(Date.now() - daysAgo * DAY);
    const [e] = await db
      .insert(event)
      .values({ sport: 'football', startsAt, endsAtExpected: new Date(startsAt.getTime() + 2 * 3_600_000) })
      .returning();
    const lineup = {
      coach: coach ? { id: coach, name: 'Técnico' } : null,
      startXI: players.slice(0, 1).map((id) => ({ player: { id, name: `J${id}` } })),
      substitutes: players.slice(1).map((id) => ({ player: { id, name: `J${id}` } })),
    };
    await db.insert(footballFixture).values({
      eventId: e!.id,
      providerFixtureId: 900_000 + ++fixtureSeq,
      summary: {},
      detail: { lineups: [lineup], events: [], players: [], statistics: [] },
    });
    return e!.id;
  }

  const photoOf = async (id: string) =>
    (await db.select({ photo: person.photoAssetId }).from(person).where(eq(person.id, id)))[0]!.photo;

  it('liga pela URL do id: jogador (numérico) e técnico (coach:); pula as genéricas; prioriza os escalados recentes', async () => {
    await db
      .insert(sport)
      .values({ slug: 'football', name: { 'pt-BR': 'Futebol' } })
      .onConflictDoNothing();
    const recent = await player('10');
    const old = await player('11');
    const sameIdPlayer = await player('12');
    const coach = await player('coach:12');
    const withPhoto = await player('13', 'https://media.api-sports.io/football/players/13.png');
    const scorer = await player('14');
    const transferOnly = await player('15');
    const knownPlaceholder = await player('16');
    await db.insert(asset).values({ kind: 'player', sourceUrl: playerPhotoUrl('16'), fetchedAt: new Date() });
    await fixture(10, [10, 12, 16]);
    await fixture(3, [13], 12);
    await fixture(400, [11]);
    const goal = await fixture(400, []);
    await db.insert(eventIncident).values({ eventId: goal, type: 'Goal', sequence: 1, personId: scorer });

    const since = new Date(Date.now() - 365 * DAY);
    const first = await registerPlayerPhotos(db, { since });
    // escalados recentes: 10, 12 (jogador) e coach:12 (técnico da escalação de 3 dias atrás); resto: 11, 14, 15
    expect(first).toEqual({ linked: [3, 0, 3], registered: 6, skippedMissing: 1 });
    const recentPhoto = await photoOf(recent);
    const [row] = await db.select().from(asset).where(eq(asset.id, recentPhoto!));
    expect(row).toMatchObject({ kind: 'player', sourceUrl: playerPhotoUrl('10') });
    const [coachRow] = await db
      .select()
      .from(asset)
      .where(eq(asset.id, (await photoOf(coach))!));
    expect(coachRow).toMatchObject({ kind: 'coach', sourceUrl: coachPhotoUrl('12') });
    const [sameIdRow] = await db
      .select()
      .from(asset)
      .where(eq(asset.id, (await photoOf(sameIdPlayer))!));
    expect(sameIdRow).toMatchObject({ kind: 'player', sourceUrl: playerPhotoUrl('12') });
    // quem só aparece em transferências também é jogador
    expect(await photoOf(transferOnly)).not.toBeNull();
    expect(await photoOf(knownPlaceholder)).toBeNull();

    expect(await registerPlayerPhotos(db, { since })).toEqual({
      linked: [0, 0, 0],
      registered: 0,
      skippedMissing: 1,
    });

    // espelho: escalados recentes primeiro (o jogo mais novo antes), depois o resto (sem jogo por último)
    const order = await pendingPersonPhotoIds(db, { since });
    const ids = async (...people: string[]) => Promise.all(people.map(photoOf));
    expect(order).toHaveLength(7);
    expect(new Set(order.slice(0, 2))).toEqual(new Set(await ids(withPhoto, coach)));
    expect(new Set(order.slice(2, 4))).toEqual(new Set(await ids(recent, sameIdPlayer)));
    expect(order[4]).toBe(await photoOf(old));
    expect(new Set(order.slice(5))).toEqual(new Set(await ids(scorer, transferOnly)));

    // a foto genérica desliga a pessoa e o registro não a religa
    await new PgAssetStore(db).markMissing(recentPhoto!, new Date(), { detachPeople: true });
    expect(await photoOf(recent)).toBeNull();
    expect(await registerPlayerPhotos(db, { since })).toEqual({
      linked: [0, 0, 0],
      registered: 0,
      skippedMissing: 2,
    });
    expect(await pendingPersonPhotoIds(db, { since })).not.toContain(recentPhoto);
  });

  it('o normalizador não religa a foto de pessoa já sabidamente genérica, mas segue ligando as outras', async () => {
    const generic = playerPhotoUrl('20');
    await db.insert(asset).values({ kind: 'player', sourceUrl: generic, fetchedAt: new Date() });
    const profile = (id: number, photo: string) =>
      ({ player: { id, name: `Perfil ${id}`, photo }, statistics: [] }) as unknown as ApiPlayerItem;
    await upsertBatch(
      db,
      normalizePlayers([profile(20, generic), profile(21, playerPhotoUrl('21'))], new Date()),
    );
    const photoByProvider = async (providerId: string) => {
      const [m] = await db.select().from(providerMap).where(eq(providerMap.providerId, providerId));
      return photoOf(m!.entityId);
    };
    expect(await photoByProvider('20')).toBeNull();
    expect(await photoByProvider('21')).not.toBeNull();
  });
});

describe('cores dos times (core.asset.palette)', () => {
  it('backfill grava a paleta dos escudos PNG sem paleta; asset desvinculado perde a paleta', async () => {
    const store = new PgAssetStore(db);
    const objects = new InMemoryObjectStore();
    const crest = encodePng({
      width: 2,
      height: 1,
      colorType: 6,
      rows: [[0, 105, 55, 255, 255, 255, 255, 255]],
    });
    await objects.put('api-sports/football/teams/121.png', crest, 'image/png', 'x');

    // do teste anterior: só o escudo do Palmeiras é team_logo espelhado (o da NBB é logo de liga)
    expect(await store.paletteCandidates()).toHaveLength(1);
    expect(await runPaletteBackfill({ assets: store, objects })).toEqual({
      candidates: 1,
      saved: 1,
      monochrome: 0,
      skipped: 0,
    });
    const [row] = await db.select().from(asset).where(eq(asset.sourceUrl, PALMEIRAS));
    expect(row?.palette).toEqual({ version: 1, dominant: '#006937', secondary: null, monochrome: false });
    expect(await store.paletteCandidates()).toEqual([]);

    await store.markMissing(row!.id, new Date());
    const [gone] = await db.select().from(asset).where(eq(asset.sourceUrl, PALMEIRAS));
    expect(gone).toMatchObject({ storageKey: null, palette: null });
  });
});

describe('logos genéricos ("image not available")', () => {
  const media = (path: string) => `https://media.api-sports.io/volley/${path}.png`;
  const SUPERLIGA = media('leagues/97');
  const PRAIA = media('teams/1999');
  const GONE = media('teams/2001');
  const SESI = media('teams/2000');
  const [NOT_AVAILABLE] = PLACEHOLDER_LOGO_SHA256;

  const team = (providerId: string, name: string, logoUrl: string) =>
    ({ providerId, kind: 'club', name, shortName: null, code: null, countryCode: 'BR', logoUrl }) as const;
  const catalog: CatalogRows = {
    countries: [{ code: 'BR', name: { en: 'Brazil' }, flagUrl: null }],
    competitions: [
      {
        providerId: '97',
        slug: 'superliga-feminina',
        name: 'Superliga Women',
        labels: null,
        countryCode: 'BR',
        type: 'league',
        tier: 1,
        livePriority: 'none',
        logoUrl: SUPERLIGA,
        seasons: [],
      },
    ],
    participants: [
      team('1999', 'Praia Clube', PRAIA),
      team('2000', 'Sesi Bauru', SESI),
      team('2001', 'Sumido', GONE),
    ],
  };

  const logoOf = async (name: string) =>
    (
      await db.select({ logo: participant.logoAssetId }).from(participant).where(eq(participant.name, name))
    )[0]!.logo;
  const leagueLogo = async () =>
    (
      await db
        .select({ logo: competition.logoAssetId })
        .from(competition)
        .where(eq(competition.slug, 'superliga-feminina'))
    )[0]!.logo;
  const assetOf = async (url: string) => (await db.select().from(asset).where(eq(asset.sourceUrl, url)))[0]!;

  it('a limpeza desliga times e ligas dos genéricos já gravados e dos logos 404; a normalização não religa', async () => {
    await upsertCatalog(db, 'volleyball', catalog);
    expect(await logoOf('Praia Clube')).not.toBeNull();
    expect(await leagueLogo()).not.toBeNull();

    // estado deixado pelo espelho antigo: genéricos no storage e 404 ainda ligado ao time
    const store = new PgAssetStore(db);
    const markStored = (url: string, sha256: string) =>
      db
        .update(asset)
        .set({ storageKey: `api-sports${new URL(url).pathname}`, sha256, bytes: 1, fetchedAt: new Date(0) })
        .where(eq(asset.sourceUrl, url));
    await markStored(SUPERLIGA, NOT_AVAILABLE!);
    await markStored(PRAIA, NOT_AVAILABLE!);
    await markStored(SESI, 'escudo-de-verdade');
    await store.markMissing((await assetOf(GONE)).id, new Date(0));
    // foto de pessoa com o mesmo hash não é logo: não entra na limpeza
    await db.insert(asset).values({
      kind: 'player',
      sourceUrl: 'https://media.api-sports.io/volley/players/1.png',
      storageKey: 'api-sports/volley/players/1.png',
      sha256: NOT_AVAILABLE!,
    });

    const at = new Date('2026-10-23T12:00:00Z');
    const preview = { placeholders: 2, participants: 2, competitions: 1 };
    expect(await store.cleanupLogos(at, { dryRun: true })).toEqual(preview);
    expect((await assetOf(PRAIA)).storageKey).not.toBeNull();
    expect(await logoOf('Praia Clube')).not.toBeNull();

    expect(await store.cleanupLogos(at)).toEqual(preview);
    expect(await assetOf(PRAIA)).toMatchObject({ storageKey: null, sha256: null, fetchedAt: at });
    expect(await assetOf(SUPERLIGA)).toMatchObject({ storageKey: null, sha256: null, fetchedAt: at });
    expect(await logoOf('Praia Clube')).toBeNull();
    expect(await logoOf('Sumido')).toBeNull();
    expect(await leagueLogo()).toBeNull();
    expect(await logoOf('Sesi Bauru')).toBe((await assetOf(SESI)).id);
    expect((await assetOf('https://media.api-sports.io/volley/players/1.png')).storageKey).not.toBeNull();
    // idempotente
    expect(await store.cleanupLogos(at)).toEqual({ placeholders: 0, participants: 0, competitions: 0 });

    // o catálogo e a normalização não religam os logos ausentes, mas seguem ligando os outros
    await upsertCatalog(db, 'volleyball', catalog);
    const batch = emptyBatch('api-sports', 'volleyball', new Date());
    const club = (id: string, name: string, logoUrl: string): NormalizedParticipant => ({
      id,
      kind: 'club',
      name,
      shortName: null,
      code: null,
      countryName: null,
      countryCode: 'BR',
      founded: null,
      venueId: null,
      logoUrl,
    });
    batch.participants.push(
      club('1999', 'Praia Clube', PRAIA),
      club('3000', 'Novo', GONE),
      club('3001', 'Outro', SESI),
    );
    batch.competitions.push({
      id: '98',
      name: 'Superliga B',
      type: 'league',
      countryName: null,
      countryCode: 'BR',
      logoUrl: SUPERLIGA,
      seasons: [],
    });
    await upsertBatch(db, batch);
    expect(await logoOf('Praia Clube')).toBeNull();
    expect(await logoOf('Sumido')).toBeNull();
    expect(await logoOf('Novo')).toBeNull();
    expect(await logoOf('Outro')).toBe((await assetOf(SESI)).id);
    expect(await leagueLogo()).toBeNull();
    const [b] = await db.select().from(competition).where(eq(competition.name, 'Superliga B'));
    expect(b!.logoAssetId).toBeNull();

    // espelho: logo que vira 404 ou genérico desliga times e competições na hora
    await store.markMissing((await assetOf(SESI)).id, new Date(), { detachLogos: true });
    expect(await logoOf('Sesi Bauru')).toBeNull();
    expect(await logoOf('Outro')).toBeNull();
  });
});

/** Só roda com o RustFS/S3 local configurado (S3_ENDPOINT...); usa um prefixo descartável e apaga ao final. */
describe('auditoria do espelho (change feed, prévias, filtros)', () => {
  const DAY = 86_400_000;
  const PALETTE = { version: 1, dominant: '#006937', secondary: null, monochrome: false } as const;
  const handball = (path: string) => `https://media.api-sports.io/handball/${path}.png`;
  const stored = (url: string) => ({
    storageKey: `api-sports${new URL(url).pathname}`,
    sha256: createHash('sha256').update(url).digest('hex'),
    bytes: 1,
    width: 2,
    height: 2,
    fetchedAt: new Date(),
  });
  const newAsset = async (url: string, kind: 'team_logo' | 'player' = 'team_logo') =>
    (await db.insert(asset).values({ kind, sourceUrl: url }).returning())[0]!.id;
  const team = async (name: string, logo: { logoAssetId?: string; customLogoAssetId?: string }) =>
    (
      await db
        .insert(participant)
        .values({ sport: 'football', kind: 'club', name, ...logo })
        .returning()
    )[0]!.id;
  const feedFor = async (ids: string[]) =>
    db
      .select({ topic: changeFeed.topic, entityType: changeFeed.entityType, entityId: changeFeed.entityId })
      .from(changeFeed)
      .where(inArray(changeFeed.entityId, ids))
      .orderBy(asc(changeFeed.id));
  const byEntity = (a: { entityId: string }, b: { entityId: string }) => a.entityId.localeCompare(b.entityId);

  beforeAll(async () => {
    await db
      .insert(sport)
      .values({ slug: 'football', name: { 'pt-BR': 'Futebol' } })
      .onConflictDoNothing();
  });

  it('gravar ou limpar a paleta publica participant:<id> para os times que usam o escudo', async () => {
    const store = new PgAssetStore(db);
    const crest = await newAsset(handball('teams/1'));
    const other = await newAsset(handball('teams/2'));
    const lonely = await newAsset(handball('teams/3'));
    const provider = await team('Handebol A', { logoAssetId: crest });
    const custom = await team('Handebol B', { customLogoAssetId: crest });
    const third = await team('Handebol C', { logoAssetId: other });
    const ids = [provider, custom, third];
    const change = (entityId: string) => ({ topic: 'catalog', entityType: 'participant', entityId });
    const both = [change(provider), change(custom)].sort(byEntity);

    await store.markStored(crest, stored(handball('teams/1')));
    await store.markStored(lonely, { ...stored(handball('teams/3')), palette: PALETTE });
    expect(await feedFor(ids)).toEqual([]); // sem paleta, ou escudo sem time: nada a purgar

    await store.savePalette(crest, PALETTE);
    expect((await feedFor(ids)).sort(byEntity)).toEqual(both);

    // o espelho grava a paleta no mesmo update do download
    await store.markStored(other, { ...stored(handball('teams/2')), palette: PALETTE });
    expect((await feedFor(ids)).slice(2)).toEqual([change(third)]);
    // asset desvinculado (denylist) ou ausente perde a paleta: os times também
    await store.unlink([handball('teams/1')], new Date());
    expect((await feedFor(ids)).slice(3).sort(byEntity)).toEqual(both);
    await store.markMissing(other, new Date());
    expect((await feedFor(ids)).slice(5)).toEqual([change(third)]);

    // a mesma paleta gravada de novo não purga nada; o lote do backfill publica numa transação só
    await store.markStored(other, { ...stored(handball('teams/2')), palette: PALETTE });
    const count = (await feedFor(ids)).length;
    await store.markStored(other, { ...stored(handball('teams/2')), palette: PALETTE });
    await store.savePalettes([{ id: other, palette: PALETTE }]);
    expect(await feedFor(ids)).toHaveLength(count);
    await store.savePalettes([
      { id: crest, palette: PALETTE },
      { id: other, palette: { ...PALETTE, dominant: '#123456' } },
    ]);
    const batch = await db
      .select({ createdAt: changeFeed.createdAt })
      .from(changeFeed)
      .where(inArray(changeFeed.entityId, ids))
      .orderBy(asc(changeFeed.id));
    expect(batch.slice(count)).toHaveLength(3);
    expect(new Set(batch.slice(count).map((r) => r.createdAt.getTime())).size).toBe(1);
  });

  it('--plan conta no Postgres os times de logos espelhados que entraram na lista de bloqueio', async () => {
    const store = new PgAssetStore(db);
    const url = handball('teams/10');
    const crest = await newAsset(url);
    await store.markStored(crest, stored(url));
    await team('Handebol Bloqueado', { logoAssetId: crest });
    const at = new Date();
    const before = await store.cleanupLogos(at, { dryRun: true });
    const preview = await store.cleanupLogos(at, { dryRun: true, denylisted: [url] });
    expect(preview).toEqual({ ...before, participants: before.participants + 1 });

    expect(await store.unlink([url], at)).toBe(1);
    expect(await store.cleanupLogos(at)).toEqual(preview);
  });

  it('--fotos --caminho filtra a fila de fotos pelo caminho antes do limite', async () => {
    const store = new PgAssetStore(db);
    const volley = await newAsset('https://media.api-sports.io/volley/players/5.png', 'player');
    await newAsset(playerPhotoUrl('777'), 'player');
    const since = new Date(Date.now() - 365 * DAY);
    const all = await store.pending({ personPhotos: { since } });
    expect(all.some((a) => a.sourceUrl.includes('/football/'))).toBe(true);
    expect(
      (await store.pending({ personPhotos: { since }, pathPrefix: 'volley', limit: 1 })).map((a) => a.id),
    ).toEqual([volley]);
    const filtered = await store.pending({ personPhotos: { since }, pathPrefix: 'volley' });
    expect(filtered.every((a) => a.sourceUrl.includes('/volley/'))).toBe(true);
  });

  it('--origem-local limita a fila aos ids do pacote (num parâmetro só)', async () => {
    const store = new PgAssetStore(db);
    const a = await newAsset('https://media.api-sports.io/handball/teams/11.png', 'team_logo');
    await newAsset('https://media.api-sports.io/handball/teams/12.png', 'team_logo');
    const ids = [a, ...Array.from({ length: 70_000 }, () => randomUUID())];
    expect((await store.pending({ ids })).map((r) => r.id)).toEqual([a]);
    expect(await store.pending({ ids: [] })).toEqual([]);
  });

  it('elenco atual sem temporada é prioridade 1; --plan conta o registro pelo id sem gravar', async () => {
    const club = await team('Clube do Elenco', {});
    const [p] = await db.insert(person).values({ name: 'Jogador do Elenco' }).returning();
    await db.insert(providerMap).values({
      entityType: 'person',
      entityId: p!.id,
      provider: 'api-sports',
      sport: 'football',
      providerId: '4242',
    });
    await db.insert(roster).values({ participantId: club, personId: p!.id, seasonId: null, role: 'player' });
    const since = new Date(Date.now() - 365 * DAY);
    const photo = async () =>
      (await db.select({ id: person.photoAssetId }).from(person).where(eq(person.id, p!.id)))[0]!.id;

    const preview = await previewPlayerPhotos(db, { since });
    expect(preview).toMatchObject({
      linked: [0, 1, 0],
      registered: 1,
      registeredByKind: { player: 1, coach: 0 },
    });
    expect(
      await db
        .select()
        .from(asset)
        .where(eq(asset.sourceUrl, playerPhotoUrl('4242'))),
    ).toEqual([]);
    expect(await photo()).toBeNull();

    const { registeredByKind: _byKind, ...counts } = preview;
    expect(await registerPlayerPhotos(db, { since })).toEqual(counts);
    expect(await photo()).not.toBeNull();
  });

  it('o backfill com limite pagina depois dos escudos que não decodificam', async () => {
    const store = new PgAssetStore(db);
    const objects = new InMemoryObjectStore();
    const crest = encodePng({ width: 1, height: 1, colorType: 6, rows: [[0, 105, 55, 255]] });
    const urls = [20, 21, 22].map((i) => handball(`teams/${i}`));
    for (const [i, url] of urls.entries()) {
      const id = await newAsset(url);
      await store.markStored(id, stored(url));
      // os dois primeiros não são PNG de verdade: falham sempre
      await objects.put(stored(url).storageKey, i < 2 ? fakePng(2, 2, 8) : crest, 'image/png', 'x');
    }
    const all = await store.paletteCandidates();
    expect(all.map((c) => c.storageKey).slice(-3)).toEqual(urls.map((u) => stored(u).storageKey));
    expect(await store.paletteCandidates(1, all[0]!.id)).toEqual([all[1]]);

    // os de testes anteriores sem objeto no storage também falham: o lote de 1 passa por todos eles
    const report = await runPaletteBackfill({ assets: store, objects, limit: 1 });
    expect(report).toMatchObject({ saved: 1, skipped: all.length - 1 });
    const [last] = await db.select().from(asset).where(eq(asset.sourceUrl, urls[2]!));
    expect(last!.palette).not.toBeNull();
  });

  it('--descobrir-raw é incremental e não perde raw retroativo nem de transação que commitou depois', async () => {
    const store = new PgAssetStore(db);
    const denylist = new MediaDenylist();
    const first = await runRawDiscovery(db, store, { denylist });
    expect(first.after).toBeNull();
    expect(first.urls).toBe((await store.discoverFromRaw()).length);
    const team = (id: number) => `https://media.api-sports.io/handball/teams/${id}.png`;
    const raw = (id: number) => ({
      provider: 'api-sports',
      sport: 'handball',
      apiVersion: 'v1',
      endpoint: '/teams',
      params: {},
      requestHash: randomBytes(8).toString('hex'),
      statusCode: 200,
      body: { response: [{ team: { id, logo: team(id) } }] },
      bodyHash: randomBytes(8).toString('hex'),
      // raw:import e snapshot:import gravam com o fetched_at original
      fetchedAt: new Date('2024-01-01T00:00:00Z'),
    });
    const registered = async (id: number) =>
      (
        await db
          .select()
          .from(asset)
          .where(eq(asset.sourceUrl, team(id)))
      ).length;

    // 97 reserva o id antes de 98 e 99, mas só commita depois da segunda descoberta
    let second: RawDiscoveryReport | undefined;
    await db.transaction(async (tx) => {
      await tx.insert(apiResponse).values(raw(97));
      await db.insert(apiResponse).values([raw(98), raw(99)]);
      second = await runRawDiscovery(db, store, { denylist });
    });
    expect(second).toMatchObject({ after: first.watermark, added: 2 });
    expect(await registered(98)).toBe(1);
    expect(await registered(97)).toBe(0);

    // o id de 97 está abaixo da marca da segunda, mas a transação dele estava em andamento: entra agora
    const third = await runRawDiscovery(db, store, { denylist });
    expect(third).toMatchObject({ after: second!.watermark, added: 1 });
    expect(await registered(97)).toBe(1);

    const full = await runRawDiscovery(db, store, { denylist, full: true });
    expect(full).toMatchObject({ after: null, urls: first.urls + 3, added: 0 });
  });

  it('--descobrir-raw anda por faixas de id e, interrompida no meio, continua de onde parou (#1380)', async () => {
    const store = new PgAssetStore(db);
    const denylist = new MediaDenylist();
    // ponto de partida: tudo o que os testes anteriores gravaram já foi visto
    await runRawDiscovery(db, store, { denylist });
    const team = (id: number) => `https://media.api-sports.io/handball/teams/${id}.png`;
    const ids = [201, 202, 203, 204, 205];
    for (const id of ids)
      await db.insert(apiResponse).values({
        provider: 'api-sports',
        sport: 'handball',
        apiVersion: 'v1',
        endpoint: '/teams',
        params: {},
        requestHash: randomBytes(8).toString('hex'),
        statusCode: 200,
        body: { response: [{ team: { id, logo: team(id) } }] },
        bodyHash: randomBytes(8).toString('hex'),
        fetchedAt: new Date(),
      });
    const registered = async (id: number) =>
      (
        await db
          .select()
          .from(asset)
          .where(eq(asset.sourceUrl, team(id)))
      ).length;

    // a 3ª faixa falha (como o tempo esgotado na produção): as duas primeiras já ficaram registradas e com posição
    const range = store.discoverFromRawRange.bind(store);
    let calls = 0;
    store.discoverFromRawRange = async (from, to) => {
      if (++calls === 3) throw new Error('canceling statement due to statement timeout');
      return range(from, to);
    };
    await expect(runRawDiscovery(db, store, { denylist, chunk: 1 })).rejects.toThrow(/statement timeout/);
    expect(await registered(201)).toBe(1);
    expect(await registered(202)).toBe(1);
    expect(await registered(203)).toBe(0);

    // a próxima execução retoma da posição gravada, não do começo
    calls = 0;
    store.discoverFromRawRange = range;
    const resumed = await runRawDiscovery(db, store, { denylist, chunk: 1 });
    expect(resumed).toMatchObject({ resumed: true, chunks: 3, added: 3 });
    for (const id of ids) expect(await registered(id)).toBe(1);

    // e a seguinte já parte da marca concluída
    const next = await runRawDiscovery(db, store, { denylist, chunk: 1 });
    expect(next).toMatchObject({ resumed: false, chunks: 0, added: 0, after: resumed.watermark });
  });

  it('execução morta sem gravar o fim (linha em running) também é retomada da posição (#1825)', async () => {
    const store = new PgAssetStore(db);
    const denylist = new MediaDenylist();
    await runRawDiscovery(db, store, { denylist });
    const team = (id: number) => `https://media.api-sports.io/handball/teams/${id}.png`;
    const ids = [301, 302, 303, 304];
    for (const id of ids)
      await db.insert(apiResponse).values({
        provider: 'api-sports',
        sport: 'handball',
        apiVersion: 'v1',
        endpoint: '/teams',
        params: {},
        requestHash: randomBytes(8).toString('hex'),
        statusCode: 200,
        body: { response: [{ team: { id, logo: team(id) } }] },
        bodyHash: randomBytes(8).toString('hex'),
        fetchedAt: new Date(),
      });
    const range = store.discoverFromRawRange.bind(store);
    let calls = 0;
    store.discoverFromRawRange = async (from, to) => {
      if (++calls === 3) throw new Error('terminating connection due to administrator command');
      return range(from, to);
    };
    await expect(runRawDiscovery(db, store, { denylist, chunk: 1 })).rejects.toThrow(/administrator command/);
    // o processo morreu antes do catch: a linha fica como estava no meio da varredura, em running e sem fim
    const [cut] = await db
      .select()
      .from(jobRun)
      .where(eq(jobRun.job, 'assets:discover-raw'))
      .orderBy(desc(jobRun.startedAt))
      .limit(1);
    await db
      .update(jobRun)
      .set({ status: 'running', finishedAt: null, error: null })
      .where(eq(jobRun.id, cut!.id));
    // parou depois de duas faixas: a posição é o 2º dos ids novos
    const [second] = await db
      .select({ id: apiResponse.id })
      .from(apiResponse)
      .where(sql`${apiResponse.body}::text like ${'%teams/302.png%'}`);
    expect((cut!.stats as { resume: { maxRawId: number } }).resume.maxRawId).toBe(second!.id);

    store.discoverFromRawRange = range;
    const resumed = await runRawDiscovery(db, store, { denylist, chunk: 1 });
    expect(resumed).toMatchObject({ resumed: true, chunks: 2, added: 2 });
    for (const id of ids)
      expect(
        (
          await db
            .select()
            .from(asset)
            .where(eq(asset.sourceUrl, team(id)))
        ).length,
      ).toBe(1);
  });
});

describe('cursor do espelho no Postgres (ops.sync_cursor)', () => {
  it('a execução seguinte continua depois do último feito de cada tipo; a volta completa zera o cursor', async () => {
    const urls = [1, 2, 3].map((n) => `https://media.api-sports.io/rugby/teams/9${n}.png`);
    const flag = 'https://media.api-sports.io/flags/xk.svg';
    // um insert por asset: created_at em ordem (a fila anda por created_at, id)
    for (const sourceUrl of [...urls, flag])
      await db.insert(asset).values({ kind: mediaKind(sourceUrl), sourceUrl });
    const assets = new PgAssetStore(db);
    const clock = new FakeClock();
    const png = fakePng(10, 10, 3);
    const media = fakeMediaFetch({
      [urls[0]!]: [{ status: 500 }],
      [urls[1]!]: [{ status: 200, body: png, headers: { 'content-type': 'image/png' } }],
      [urls[2]!]: [{ status: 200, body: png, headers: { 'content-type': 'image/png' } }],
      [flag]: [
        {
          status: 200,
          body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
          headers: { 'content-type': 'image/svg+xml' },
        },
      ],
    });
    const cursor = mirrorCursorStore(new PgCursorStore(db), { pathPrefix: 'rugby' });
    const deps = {
      assets,
      objects: new InMemoryObjectStore(),
      fetcher: new MediaFetcher({ fetch: media.fetch, clock, maxRetries: 0 }),
      clock,
      delayMs: 0,
      concurrency: 1,
      pathPrefix: 'rugby',
      cursor,
    };
    const r1 = await runAssetMirror({ ...deps, limit: 1 });
    expect(r1).toMatchObject({ pending: 1, failed: 1 });
    const saved = await cursor.load();
    // o cursor guarda o instante com a precisão do banco (o texto do Postgres tira os zeros finais dos microssegundos,
    // então a comparação é no próprio banco, não pelo número de dígitos)
    const [exact] = await db.execute<{ same: boolean }>(
      sql`select created_at = ${saved.team_logo!.createdAt}::timestamptz as same from core.asset where id = ${saved.team_logo!.id}`,
    );
    expect(exact?.same).toBe(true);

    const r2 = await runAssetMirror({ ...deps, limit: 5 });
    // pulou o que falhou e foi até o fim: a bandeira é de outro caminho, fora deste escopo
    expect(r2).toMatchObject({ pending: 2, stored: 2, failed: 0 });
    expect(r2.cursor).toMatchObject({ retomou: true, fimDaVolta: true });
    expect(await cursor.load()).toEqual({});

    const r3 = await runAssetMirror({ ...deps, limit: 5 });
    expect(r3).toMatchObject({ pending: 1, failed: 1 });
    expect(media.calls.filter((c) => c.url === urls[0]).length).toBe(2);
  });
});

function mediaKind(url: string) {
  return url.includes('/flags/') ? ('flag' as const) : ('team_logo' as const);
}

describe('estádios, circuitos, bandeiras e lutadores com imagem genérica ou ausente', () => {
  const GENERIC_CIRCUIT = 'https://media.api-sports.io/formula-1/circuits/880001.png';
  const REAL_CIRCUIT = 'https://media.api-sports.io/formula-1/circuits/880002.png';
  const GONE_FLAG = 'https://media.api-sports.io/flags/zz.svg';
  const FIGHTER = 'https://media.api-sports.io/mma/fighters/880003.png';
  const catalog: CatalogRows = {
    countries: [{ code: 'ZZ', name: { en: 'Zedland' }, flagUrl: GONE_FLAG }],
    competitions: [],
    venues: [
      {
        providerId: '880001',
        name: 'Circuito Genérico',
        city: null,
        countryName: 'Zedland',
        capacity: null,
        imageUrl: GENERIC_CIRCUIT,
      },
      {
        providerId: '880002',
        name: 'Circuito de Verdade',
        city: null,
        countryName: 'Zedland',
        capacity: null,
        imageUrl: REAL_CIRCUIT,
      },
    ],
  };
  const assetOf = async (url: string) => (await db.select().from(asset).where(eq(asset.sourceUrl, url)))[0]!;
  const venueOf = async (name: string) => (await db.select().from(venue).where(eq(venue.name, name)))[0]!;
  const flagOf = async () =>
    (await db.select({ flag: country.flagAssetId }).from(country).where(eq(country.code, 'ZZ')))[0]!.flag;

  it('a limpeza desliga estádio, país e lutador da imagem genérica ou ausente; o catálogo não religa', async () => {
    await db
      .insert(sport)
      .values({ slug: 'football', name: { 'pt-BR': 'Futebol' } })
      .onConflictDoNothing();
    await upsertCatalog(db, 'football', catalog);
    const store = new PgAssetStore(db);
    const [notAvailable] = PLACEHOLDER_LOGO_SHA256;
    // estado deixado pelo espelho antigo: estádio genérico no storage, bandeira 404 e lutador 404 ainda ligados
    const markStored = (url: string, sha256: string) =>
      db
        .update(asset)
        .set({ storageKey: `api-sports${new URL(url).pathname}`, sha256, bytes: 1, fetchedAt: new Date(0) })
        .where(eq(asset.sourceUrl, url));
    await markStored(GENERIC_CIRCUIT, notAvailable!);
    await markStored(REAL_CIRCUIT, 'foto-de-verdade');
    await store.markMissing((await assetOf(GONE_FLAG)).id, new Date(0));
    const [fighterAsset] = await db.insert(asset).values({ kind: 'fighter', sourceUrl: FIGHTER }).returning();
    await store.markMissing(fighterAsset!.id, new Date(0));
    const [fighter] = await db
      .insert(participant)
      .values({ sport: 'football', kind: 'club', name: 'Lutador sem foto', logoAssetId: fighterAsset!.id })
      .returning();
    expect((await venueOf('Circuito Genérico')).imageAssetId).toBe((await assetOf(GENERIC_CIRCUIT)).id);
    expect(await flagOf()).toBe((await assetOf(GONE_FLAG)).id);

    const at = new Date('2026-11-06T12:00:00Z');
    const preview = await store.cleanupImages(at, { dryRun: true });
    expect(preview).toMatchObject({ placeholders: 1, venues: 1, countries: 1, participants: 1 });
    expect((await assetOf(GENERIC_CIRCUIT)).storageKey).not.toBeNull();
    expect((await venueOf('Circuito Genérico')).imageAssetId).not.toBeNull();

    expect(await store.cleanupImages(at)).toEqual(preview);
    expect(await assetOf(GENERIC_CIRCUIT)).toMatchObject({ storageKey: null, sha256: null, fetchedAt: at });
    const generic = await venueOf('Circuito Genérico');
    expect(generic.imageAssetId).toBeNull();
    expect((await venueOf('Circuito de Verdade')).imageAssetId).toBe((await assetOf(REAL_CIRCUIT)).id);
    expect(await flagOf()).toBeNull();
    expect(
      (await db.select().from(participant).where(eq(participant.id, fighter!.id)))[0]!.logoAssetId,
    ).toBeNull();
    // a API purga o estádio pelo change feed
    const feed = await db
      .select({ entityType: changeFeed.entityType })
      .from(changeFeed)
      .where(eq(changeFeed.entityId, generic.id));
    expect(feed).toContainEqual({ entityType: 'venue' });
    // e o país pela bandeira (country:ZZ)
    const countryFeed = await db
      .select({ entityType: changeFeed.entityType })
      .from(changeFeed)
      .where(eq(changeFeed.entityId, 'ZZ'));
    expect(countryFeed).toContainEqual({ entityType: 'country' });
    // idempotente
    expect(await store.cleanupImages(at)).toMatchObject({
      placeholders: 0,
      venues: 0,
      countries: 0,
      participants: 0,
    });

    // o catálogo não religa as imagens ausentes, mas segue ligando as outras
    await upsertCatalog(db, 'football', catalog);
    expect((await venueOf('Circuito Genérico')).imageAssetId).toBeNull();
    expect((await venueOf('Circuito de Verdade')).imageAssetId).toBe((await assetOf(REAL_CIRCUIT)).id);
    expect(await flagOf()).toBeNull();
  });
});

describe('logo 404 que volta no --retentar-ausentes', () => {
  // pasta só deste teste na CDN, para a fila (--caminho) não pegar os assets dos outros
  const media = (path: string) => `https://media.api-sports.io/cricket/${path}.png`;
  const TEAM = media('teams/5001');
  const LEAGUE = media('leagues/6001');
  const ORPHAN = media('teams/5999');

  it('religa time e competição pelo par id ↔ logo que o fornecedor já devolveu, sem chamar a API', async () => {
    await db
      .insert(sport)
      .values({ slug: 'football', name: { 'pt-BR': 'Futebol' } })
      .onConflictDoNothing();
    // o catálogo do fornecedor no raw: o time 5001 e a liga 6001 com os logos
    const teams = { response: [{ team: { id: 5001, name: 'Time que Volta', logo: TEAM }, venue: null }] };
    await saveRaw('football', '/teams', teams);
    await saveRaw('football', '/leagues', {
      response: [
        {
          league: { id: 6001, name: 'Liga que Volta', type: 'League', logo: LEAGUE },
          country: { name: 'Brazil', code: 'BR', flag: null },
          seasons: [],
        },
      ],
    });
    await upsertBatch(db, normalizeFootballEnvelope('/teams', teams, new Date())!.batch);
    const [leagueAsset] = await db
      .insert(asset)
      .values({ kind: 'league_logo', sourceUrl: LEAGUE })
      .returning();
    const [league] = await db
      .insert(competition)
      .values({
        sport: 'football',
        slug: 'liga-que-volta',
        name: 'Liga que Volta',
        type: 'league',
        logoAssetId: leagueAsset!.id,
      })
      .returning();
    await db.insert(providerMap).values({
      entityType: 'competition',
      entityId: league!.id,
      provider: 'api-sports',
      sport: 'football',
      providerId: '6001',
    });
    await db.insert(asset).values({ kind: 'team_logo', sourceUrl: ORPHAN });
    const [club] = await db.select().from(participant).where(eq(participant.name, 'Time que Volta'));
    expect(club!.logoAssetId).not.toBeNull();
    const logos = async () => ({
      team: (await db.select().from(participant).where(eq(participant.id, club!.id)))[0]!.logoAssetId,
      league: (await db.select().from(competition).where(eq(competition.id, league!.id)))[0]!.logoAssetId,
    });

    // 1ª execução: 404 desliga time e competição
    const store = new PgAssetStore(db);
    const objects = new InMemoryObjectStore();
    const clock = new FakeClock();
    const down = fakeMediaFetch({});
    const fetcher = (fetch: typeof globalThis.fetch) => new MediaFetcher({ fetch, clock });
    const first = await runAssetMirror({
      assets: store,
      objects,
      fetcher: fetcher(down.fetch),
      clock,
      pathPrefix: 'cricket',
    });
    expect(first).toMatchObject({ notFound: 3, recoveredLogos: [] });
    expect(await logos()).toEqual({ team: null, league: null });

    // --retentar-ausentes: os três voltam; o time e a liga religam, o órfão não tem de quem ser
    const up = fakeMediaFetch(
      Object.fromEntries([TEAM, LEAGUE, ORPHAN].map((u) => [u, [{ status: 200, body: fakePng(4, 4) }]])),
    );
    const retry = await runAssetMirror({
      assets: store,
      objects,
      fetcher: fetcher(up.fetch),
      clock,
      pathPrefix: 'cricket',
      includeMissing: true,
    });
    expect(retry).toMatchObject({ stored: 3 });
    expect(retry.recoveredLogos).toHaveLength(3);
    const published = await db.select().from(changeFeed).where(eq(changeFeed.entityId, club!.id));
    const report = await relinkRecoveredLogos(db, retry.recoveredLogos);
    expect(report).toEqual({ participants: 1, competitions: 1, unresolved: [ORPHAN] });
    const teamAsset = (await db.select().from(asset).where(eq(asset.sourceUrl, TEAM)))[0]!;
    expect(await logos()).toEqual({ team: teamAsset.id, league: leagueAsset!.id });
    // o time religado sai do cache da API
    expect(await db.select().from(changeFeed).where(eq(changeFeed.entityId, club!.id))).toHaveLength(
      published.length + 1,
    );
    // só a CDN de mídia foi chamada; idempotente: rodar de novo não troca nada
    expect(up.calls.every((c) => c.url.startsWith('https://media.api-sports.io/'))).toBe(true);
    expect(await relinkRecoveredLogos(db, retry.recoveredLogos)).toEqual({
      participants: 0,
      competitions: 0,
      unresolved: [ORPHAN],
    });
  });
});

describe.skipIf(!process.env.S3_ENDPOINT)('S3ObjectStore (RustFS local)', () => {
  it('grava, lê, consulta e apaga um objeto; a URL pública serve o arquivo', async () => {
    const objects = objectStoreFromEnv();
    const key = `test-${randomBytes(6).toString('hex')}/api-sports/flags/xx.svg`;
    const body = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"/>');
    const sha = createHash('sha256').update(body).digest('hex');
    try {
      await objects.put(key, body, 'image/svg+xml', sha);
      expect(await objects.head(key)).toEqual({
        bytes: body.length,
        contentType: 'image/svg+xml',
        sha256: sha,
      });
      expect(new TextDecoder().decode(await objects.get(key))).toContain('<svg');
      if (process.env.ASSETS_PUBLIC_BASE_URL) {
        const res = await fetch(publicAssetUrl(key, process.env.ASSETS_PUBLIC_BASE_URL));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('image/svg+xml');
      }
    } finally {
      await objects.delete(key);
      objects.close();
    }
    expect(await objectStoreFromEnv().head(key)).toBeUndefined();
  });
});
