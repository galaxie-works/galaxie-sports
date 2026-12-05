import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExploreAgenda, ExploreSummary } from '@galaxie/contracts';
import {
  asset,
  closeDb,
  competition,
  country,
  createDb,
  event,
  eventParticipant,
  exploreSummary,
  participant,
  runMigrations,
  sport,
  teamProfile,
  type Database,
} from '@galaxie/db';
import { loadGeoConfig } from '@galaxie/geo';
import { refreshExploreSummary, seedGeo } from '@galaxie/ingestor';
import { buildServer, createApiKey, RecordingCdnPurger, upsertTenant } from '@galaxie/api';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const keyPrefix = `gs-test-${randomBytes(4).toString('hex')}:`;
const ASSETS = 'https://assets.test/galaxie';
const NOW = new Date('2026-10-22T12:00:00Z');
const hours = (h: number) => new Date(NOW.getTime() + h * 3600_000);

let admin: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let key: string;
let basketballKey: string;
const ids: Record<string, string> = {};

const get = (url: string, k = key) => app.inject({ method: 'GET', url, headers: { 'x-galaxie-key': k } });

async function seed() {
  await db.insert(sport).values([
    { slug: 'football', name: { 'pt-BR': 'Futebol', es: 'Fútbol', en: 'Football' } },
    { slug: 'basketball', name: { 'pt-BR': 'Basquete', es: 'Básquetbol', en: 'Basketball' } },
  ]);
  const [flagBr, logoBra, logoLib, crestPal] = await db
    .insert(asset)
    .values([
      { kind: 'flag', sourceUrl: 'https://media.api-sports.io/flags/br.svg', storageKey: 'flags/br.svg' },
      {
        kind: 'league_logo',
        sourceUrl: 'https://media.api-sports.io/football/leagues/71.png',
        storageKey: 'football/leagues/71.png',
      },
      {
        kind: 'league_logo',
        sourceUrl: 'https://media.api-sports.io/football/leagues/13.png',
        storageKey: 'football/leagues/13.png',
      },
      {
        kind: 'team_logo',
        sourceUrl: 'https://media.api-sports.io/football/teams/121.png',
        storageKey: 'football/teams/121.png',
        palette: { version: 1, dominant: '#006437', secondary: null, monochrome: false },
      },
    ])
    .returning();
  await db.insert(country).values([
    { code: 'BR', name: { en: 'Brazil' }, flagAssetId: flagBr!.id },
    { code: 'AR', name: { en: 'Argentina' } },
    { code: 'PT', name: { en: 'Portugal' } },
    { code: 'US', name: { en: 'USA' } },
    { code: 'NL', name: { en: 'Netherlands' } },
    // país do catálogo sem liga nacional: não entra na navegação
    { code: 'UY', name: { en: 'Uruguay' } },
    { code: 'WORLD', name: { en: 'World' } },
  ]);

  const comps = await db
    .insert(competition)
    .values([
      {
        sport: 'football',
        slug: 'brasileirao-serie-a',
        name: 'Serie A',
        labels: { 'pt-BR': 'Brasileirão Série A' },
        countryCode: 'BR',
        type: 'league',
        tier: 1,
        logoAssetId: logoBra!.id,
      },
      {
        sport: 'football',
        slug: 'copa-do-brasil',
        name: 'Copa Do Brasil',
        countryCode: 'BR',
        type: 'cup',
        tier: 1,
      },
      {
        sport: 'football',
        slug: 'paulista-a1',
        name: 'Paulista - A1',
        countryCode: 'BR',
        type: 'league',
        tier: 1,
      },
      {
        sport: 'football',
        slug: 'brazil-serie-d',
        name: 'Serie D',
        countryCode: 'BR',
        type: 'league',
        tier: 3,
      },
      {
        sport: 'football',
        slug: 'argentina-liga-profesional',
        name: 'Liga Profesional Argentina',
        countryCode: 'AR',
        type: 'league',
        tier: 1,
      },
      // Portugal: as duas divisões no tier 2, e a Liga Portugal 2 com mais jogos no ano (o caso que fazia dela a
      // "liga principal"); EUA e Holanda entram pela liga do catálogo, sem lista fixa
      {
        sport: 'football',
        slug: 'primeira-liga',
        name: 'Primeira Liga',
        countryCode: 'PT',
        type: 'league',
        tier: 2,
      },
      {
        sport: 'football',
        slug: 'liga-portugal-2',
        name: 'Segunda Liga',
        countryCode: 'PT',
        type: 'league',
        tier: 2,
      },
      {
        sport: 'football',
        slug: 'mls',
        name: 'Major League Soccer',
        countryCode: 'US',
        type: 'league',
        tier: 2,
      },
      {
        sport: 'football',
        slug: 'eredivisie',
        name: 'Eredivisie',
        countryCode: 'NL',
        type: 'league',
        tier: 2,
      },
      { sport: 'football', slug: 'copa-uruguay', name: 'Copa AUF', countryCode: 'UY', type: 'cup', tier: 2 },
      {
        sport: 'football',
        slug: 'conmebol-libertadores',
        name: 'CONMEBOL Libertadores',
        labels: { 'pt-BR': 'Libertadores' },
        countryCode: 'WORLD',
        type: 'cup',
        tier: 1,
        prestige: 10,
        logoAssetId: logoLib!.id,
      },
      {
        sport: 'football',
        slug: 'uefa-euro',
        name: 'Euro Championship',
        countryCode: 'WORLD',
        type: 'cup',
        tier: 1,
        prestige: 10,
      },
    ])
    .returning();
  for (const c of comps) ids[c.slug] = c.id;

  const teams = await db
    .insert(participant)
    .values([
      { sport: 'football', kind: 'club', name: 'Palmeiras', countryCode: 'BR', logoAssetId: crestPal!.id },
      { sport: 'football', kind: 'club', name: 'Corinthians', countryCode: 'BR' },
      { sport: 'football', kind: 'club', name: 'Mirassol', countryCode: 'BR' },
      { sport: 'football', kind: 'club', name: 'Boca Juniors', countryCode: 'AR' },
      { sport: 'football', kind: 'club', name: 'River Plate', countryCode: 'AR' },
      { sport: 'football', kind: 'national_team', name: 'Brazil', countryCode: 'BR' },
    ])
    .returning();
  for (const t of teams) ids[t.name] = t.id;
  // Palmeiras está na base semântica (clube grande): vem primeiro mesmo somando menos importância
  await db.insert(teamProfile).values({
    slug: 'palmeiras',
    participantId: ids.Palmeiras!,
    countryCode: 'BR',
    names: { official: 'Sociedade Esportiva Palmeiras' },
    sourceFile: 'football/teams/br.yaml',
  });

  const game = async (
    comp: string,
    home: string,
    away: string,
    startsAt: Date,
    extra: Partial<typeof event.$inferInsert> = {},
  ) => {
    const [e] = await db
      .insert(event)
      .values({
        sport: 'football',
        competitionId: ids[comp]!,
        startsAt,
        endsAtExpected: new Date(startsAt.getTime() + 2 * 3600_000),
        ...extra,
      })
      .returning();
    await db.insert(eventParticipant).values([
      { eventId: e!.id, participantId: ids[home]!, side: 'home' },
      { eventId: e!.id, participantId: ids[away]!, side: 'away' },
    ]);
    return e!.id;
  };

  // jogos passados de Portugal, sem participantes: a Liga Portugal 2 com mais jogos no ano que a Primeira Liga
  await db.insert(event).values(
    [
      ['liga-portugal-2', 40],
      ['liga-portugal-2', 41],
      ['primeira-liga', 42],
    ].map(([slug, days]) => ({
      sport: 'football',
      competitionId: ids[slug as string]!,
      startsAt: hours(-24 * (days as number)),
      endsAtExpected: hours(-24 * (days as number) + 2),
      status: 'finished' as const,
    })),
  );

  // passado (ranking dos clubes): Mirassol soma mais importância, mas não tem perfil semântico
  await game('brasileirao-serie-a', 'Mirassol', 'Corinthians', hours(-24 * 30), {
    status: 'finished',
    importance: 80,
  });
  await game('brasileirao-serie-a', 'Mirassol', 'Palmeiras', hours(-24 * 20), {
    status: 'finished',
    importance: 40,
  });
  await game('argentina-liga-profesional', 'Boca Juniors', 'River Plate', hours(-24 * 10), {
    status: 'finished',
    importance: 90,
  });
  // janela: dois do Brasileirão, a Libertadores (BR × AR), um adiado e um fora da janela
  ids.liga = await game('brasileirao-serie-a', 'Corinthians', 'Mirassol', hours(30), { importance: 70 });
  ids.classico = await game('brasileirao-serie-a', 'Palmeiras', 'Corinthians', hours(50), { importance: 70 });
  ids.lib = await game('conmebol-libertadores', 'Palmeiras', 'Boca Juniors', hours(72), { importance: 88 });
  await game('brasileirao-serie-a', 'Mirassol', 'Palmeiras', hours(20), {
    status: 'postponed',
    importance: 99,
  });
  await game('brasileirao-serie-a', 'Corinthians', 'Palmeiras', hours(24 * 9), { importance: 99 });
  // ao vivo agora (dado fresco) e um "ao vivo" velho que /v1/events/live também ignora
  await game('argentina-liga-profesional', 'River Plate', 'Boca Juniors', hours(-1), {
    status: 'live',
    lastValidAt: hours(0),
  });
  await game('paulista-a1', 'Corinthians', 'Mirassol', hours(-48), {
    status: 'live',
    lastValidAt: hours(-47),
  });
}

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  await seed();
  await seedGeo(db, loadGeoConfig());

  const t = await upsertTenant(db, {
    slug: 'explore',
    name: 'Explore',
    plan: 'core_data',
    rateLimitPerMinute: 1000,
  });
  key = (await createApiKey(db, t.id, { env: 'test', label: 'explorar' })).key;
  const b = await upsertTenant(db, {
    slug: 'explore-basket',
    name: 'Só basquete',
    plan: 'core_data',
    sports: ['basketball'],
    rateLimitPerMinute: 1000,
  });
  basketballKey = (await createApiKey(db, b.id, { env: 'test', label: 'basquete' })).key;

  app = buildServer({
    db,
    redis,
    keyPrefix,
    assetsBaseUrl: ASSETS,
    cdnPurger: new RecordingCdnPurger(),
    changeFeed: { pollIntervalMs: 250 },
    now: () => NOW,
  });
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
  if (redis) {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${keyPrefix}*`, 'COUNT', 500);
      if (keys.length) await redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
    redis.disconnect();
  }
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

describe('GET /v1/explore/summary', () => {
  it('resume os esportes: catálogo, participantes, próximos, ao vivo e competições em destaque', async () => {
    const res = await get('/v1/explore/summary?locale=pt-BR');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-language']).toBe('pt-BR');
    expect(res.headers['cache-control']).toContain('s-maxage=60');
    const body = res.json<ExploreSummary>();

    expect(body.window).toEqual({ from: NOW.toISOString(), to: hours(24 * 7).toISOString() });
    expect(body.sports).toHaveLength(12);
    const football = body.sports[0]!;
    expect(football).toMatchObject({
      slug: 'football',
      name: 'Futebol',
      competitions: 11, // tier 1–2 (a Série D, tier 3, fica de fora)
      participants: 6,
      upcoming: 3, // sem o adiado e sem o que está fora da janela
      live: 1, // o "ao vivo" sem dado fresco não conta
    });
    // Euro sem jogos recentes não ocupa a vitrine; Libertadores (prestígio) antes do Brasileirão
    expect(football.top_competitions.map((c) => c.slug)).toEqual([
      'conmebol-libertadores',
      'brasileirao-serie-a',
      'argentina-liga-profesional',
      'paulista-a1',
    ]);
    expect(football.top_competitions[0]).toMatchObject({
      name: 'Libertadores',
      type: 'cup',
      tier: 1,
      logo: `${ASSETS}/football/leagues/13.png`,
    });
    expect(body.sports.find((s) => s.slug === 'basketball')).toMatchObject({
      competitions: 0,
      participants: 0,
      upcoming: 0,
      live: 0,
      top_competitions: [],
    });
  });

  it('resume os países: liga principal, clubes em destaque, jogos e o jogo de maior relevância', async () => {
    const body = (await get('/v1/explore/summary?locale=pt-BR&tz=America/Sao_Paulo')).json<ExploreSummary>();
    // só os países com liga nacional no catálogo, por confederação e pelo peso da liga principal (tier, featured)
    expect(body.countries.map((c) => c.code)).toEqual(['BR', 'AR', 'US', 'PT', 'NL']);
    expect(body.confederations).toEqual([
      { code: 'CONMEBOL', name: 'CONMEBOL (América do Sul)', countries: ['BR', 'AR'] },
      { code: 'CONCACAF', name: 'CONCACAF (Américas do Norte e Central e Caribe)', countries: ['US'] },
      { code: 'UEFA', name: 'UEFA (Europa)', countries: ['PT', 'NL'] },
    ]);

    const br = body.countries.find((c) => c.code === 'BR')!;
    expect(br).toMatchObject({
      name: 'Brasil',
      flag: `${ASSETS}/flags/br.svg`,
      confederation: { code: 'CONMEBOL' },
      competitions: 3,
      main_competition: {
        slug: 'brasileirao-serie-a',
        name: 'Brasileirão Série A',
        logo: `${ASSETS}/football/leagues/71.png`,
      },
      upcoming: 3,
      live: 0,
    });
    // perfil semântico primeiro; seleção não entra
    expect(br.top_teams.map((t) => t.name)).toEqual(['Palmeiras', 'Mirassol', 'Corinthians']);
    expect(br.top_teams[0]).toMatchObject({
      logo: `${ASSETS}/football/teams/121.png`,
      colors: { primary: '#006437', monochrome: false },
    });
    // Libertadores: 88 + 10 de bônus do país + 8 de audiência (35 proporcional ao que falta até 100); o
    // clássico do Brasileirão (70) fica em 99: 70 + 10 + 19
    expect(br.highlight).toMatchObject({
      id: ids.lib,
      competition: { slug: 'conmebol-libertadores' },
      relevance: { market: 'BR', score: 100, bonus: 18 },
    });
    expect(br.highlight!.starts_at).toMatch(/-03:00$/);

    const ar = body.countries.find((c) => c.code === 'AR')!;
    expect(ar).toMatchObject({
      upcoming: 1,
      live: 1,
      main_competition: { slug: 'argentina-liga-profesional' },
    });
    expect(ar.highlight).toMatchObject({ id: ids.lib, relevance: { market: 'AR' } });
    expect(ar.top_teams.map((t) => t.name)).toEqual(['Boca Juniors', 'River Plate']);

    // Portugal mostra a Primeira Liga, não a Liga Portugal 2 (que tem mais jogos no ano)
    expect(body.countries.find((c) => c.code === 'PT')).toMatchObject({
      name: 'Portugal',
      confederation: { code: 'UEFA' },
      competitions: 2,
      main_competition: { slug: 'primeira-liga', tier: 2 },
    });
    expect(body.countries.find((c) => c.code === 'US')).toMatchObject({
      name: 'Estados Unidos',
      confederation: { code: 'CONCACAF' },
      main_competition: { slug: 'mls' },
    });
    expect(body.countries.find((c) => c.code === 'NL')).toMatchObject({
      name: 'Holanda',
      confederation: { code: 'UEFA' },
      main_competition: { slug: 'eredivisie' },
    });
    // Uruguai só com copa no catálogo: sem liga nacional, fora da navegação
    expect(body.countries.find((c) => c.code === 'UY')).toBeUndefined();
  });

  it('respeita os esportes do plano: fora dele, nenhum jogo nem destaque', async () => {
    const body = (await get('/v1/explore/summary', basketballKey)).json<ExploreSummary>();
    expect(body.sports[0]).toMatchObject({ slug: 'football', competitions: 11, upcoming: 0, live: 0 });
    const br = body.countries.find((c) => c.code === 'BR')!;
    expect(br).toMatchObject({ upcoming: 0, live: 0, highlight: null });
  });

  it('exige chave', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/explore/summary' });
    expect(res.statusCode).toBe(401);
  });
});

describe('GET /v1/explore/agenda', () => {
  it('conta o mesmo que o resumo: o total é a soma por esporte e, por país, o `upcoming` do país', async () => {
    const summary = (
      await get('/v1/explore/summary?locale=pt-BR&tz=America/Sao_Paulo')
    ).json<ExploreSummary>();
    const res = await get('/v1/explore/agenda?locale=pt-BR&tz=America/Sao_Paulo&market=BR');
    expect(res.statusCode).toBe(200);
    const agenda = res.json<ExploreAgenda>();
    expect(agenda.window).toEqual(summary.window);
    expect(agenda.total).toBe(summary.sports.reduce((n, s) => n + s.upcoming, 0));
    expect(agenda.days.reduce((n, d) => n + d.count, 0)).toBe(agenda.total);
    for (const c of summary.countries)
      expect(agenda.facets.countries.find((f) => f.code === c.code)?.count, c.code).toBe(c.upcoming);
    // o país filtrado dá o número do card do país
    const br = (
      await get('/v1/explore/agenda?locale=pt-BR&tz=America/Sao_Paulo&country=br')
    ).json<ExploreAgenda>();
    expect(br.total).toBe(summary.countries.find((c) => c.code === 'BR')!.upcoming);
  });

  it('jogos do dia por horário e destaques com a relevância do mercado', async () => {
    const agenda = (
      await get('/v1/explore/agenda?locale=pt-BR&tz=America/Sao_Paulo&market=BR')
    ).json<ExploreAgenda>();
    expect(agenda.day).toBe(agenda.days.find((d) => d.count > 0)?.date ?? null);
    const starts = agenda.data.map((e) => e.starts_at);
    expect([...starts].sort()).toEqual(starts);
    expect(agenda.highlights[0]).toMatchObject({ id: ids.lib, relevance: { market: 'BR', score: 100 } });
  });

  it('respeita os esportes do plano, como o resumo', async () => {
    const agenda = (await get('/v1/explore/agenda', basketballKey)).json<ExploreAgenda>();
    expect(agenda.total).toBe(0);
  });
});

// Os testes acima respondem sem pré-cálculo (a conta feita na requisição, o caminho da primeira subida). Estes gravam o
// resumo com o job do ingestor e conferem que a API passa a ler dele, com o mesmo corpo.
describe('resumo pré-calculado (job explore-summary, #596)', () => {
  const SUMMARY = '/v1/explore/summary?locale=pt-BR&tz=America/Sao_Paulo';
  const geo = loadGeoConfig();
  const clearCache = async () => {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${keyPrefix}*`, 'COUNT', 500);
      if (keys.length) await redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
  };
  const summary = async (k = key) => {
    await clearCache();
    const res = await get(SUMMARY, k);
    expect(res.statusCode).toBe(200);
    return res.json<ExploreSummary>();
  };
  const upcomingBr = (body: ExploreSummary) => body.countries.find((c) => c.code === 'BR')!.upcoming;

  afterAll(async () => {
    await db.delete(exploreSummary);
    if (ids.extra) await db.delete(event).where(eq(event.id, ids.extra));
    await clearCache();
  });

  it('o job grava o resumo uma vez e, sem mudança, não refaz a conta', async () => {
    // os jogos do seed são anteriores ao relógio fixo dos testes (o `created_at` nasce com o relógio do banco)
    await db.update(event).set({ createdAt: new Date(NOW.getTime() - 3_600_000) });
    // os testes da rota acima rodaram sem pré-calculado, e a API grava a conta que fez na hora (#1889): parte do zero
    await db.delete(exploreSummary);
    const first = await refreshExploreSummary(db, geo, { now: NOW });
    expect(first.reason).toBe('sem resumo gravado');
    // a linha de controle, as dos esportes e uma por país da navegação (BR, AR, US, PT, NL), no mínimo
    expect(first.rows).toBeGreaterThan(5);
    const countryRows = await db.select().from(exploreSummary).where(eq(exploreSummary.sport, '*'));
    expect(countryRows.map((r) => r.market).sort()).toEqual(['*', 'AR', 'BR', 'NL', 'PT', 'US']);
    const rows = await db.select().from(exploreSummary);
    expect(rows.find((r) => r.sport === '*' && r.market === '*')?.generatedAt).toEqual(NOW);
    expect(new Set(rows.map((r) => r.generatedAt.getTime()))).toEqual(new Set([NOW.getTime()]));
    // sem freio: o null vem de não haver mudança, não do freio
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBeNull();
    // uma rodada que começou antes (conta mais velha) e terminou depois não sobrescreve a mais nova
    const older = await refreshExploreSummary(db, geo, {
      now: new Date(NOW.getTime() - 60_000),
      force: true,
    });
    expect(older.rows).toBe(0);
    const [meta] = await db.select().from(exploreSummary).where(eq(exploreSummary.market, '*'));
    expect(meta?.generatedAt).toEqual(NOW);
  });

  it('a API responde do pré-calculado o mesmo corpo da conta feita na hora, com e sem recorte do plano', async () => {
    for (const k of [key, basketballKey]) {
      const precomputed = await summary(k);
      await db.delete(exploreSummary);
      const computed = await summary(k);
      expect(precomputed).toEqual(computed);
      await refreshExploreSummary(db, geo, { now: NOW });
    }
  });

  it('jogo novo só entra depois do job; resumo velho ainda serve, e só acima de 24 h volta à conta da hora', async () => {
    const before = upcomingBr(await summary());
    const [extra] = await db
      .insert(event)
      .values({
        sport: 'football',
        competitionId: ids['brasileirao-serie-a']!,
        startsAt: hours(40),
        endsAtExpected: hours(42),
        createdAt: new Date(NOW.getTime() - 3_600_000),
      })
      .returning();
    ids.extra = extra!.id;
    // a API lê o pré-calculado: o jogo novo ainda não aparece (prova de que não contou na requisição)
    expect(upcomingBr(await summary())).toBe(before);
    // velho (31 min): a API segue servindo o pré-calculado, com aviso (a conta na hora não cabe no statement_timeout
    // da API com a CPU limitada; medição de 17/11/2026)
    await db.update(exploreSummary).set({ generatedAt: new Date(NOW.getTime() - 31 * 60_000) });
    expect(upcomingBr(await summary())).toBe(before);
    // velho demais (25 h, acima de EXPLORE_STALE_MAX_AGE_MS): aí a API ignora o pré-calculado e conta na hora
    await db.update(exploreSummary).set({ generatedAt: new Date(NOW.getTime() - 25 * 3_600_000) });
    expect(upcomingBr(await summary())).toBe(before + 1);
    // e grava a conta como pré-calculado (#1889; sem esperar a resposta): com o job parado, a próxima cópia lê pronta
    await vi.waitFor(async () => {
      const [meta] = await db.select().from(exploreSummary).where(eq(exploreSummary.market, '*'));
      expect(meta?.generatedAt).toEqual(NOW);
    });
    // o job vê o resumo em dia e não refaz; a API serve o gravado, já com o jogo novo
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBeNull();
    expect(upcomingBr(await summary())).toBe(before + 1);
    // resumo velho de novo (job parado): o job, quando volta, vê e refaz
    await db.update(exploreSummary).set({ generatedAt: new Date(NOW.getTime() - 25 * 3_600_000) });
    const again = await refreshExploreSummary(db, geo, { now: NOW });
    expect(again.reason).toMatch(/^resumo com \d+ s$/);
    expect(upcomingBr(await summary())).toBe(before + 1);
  });

  it('jogo novo na janela faz o job refazer sem esperar os 10 min; fora da janela, não', async () => {
    await refreshExploreSummary(db, geo, { now: NOW, force: true });
    const values = { sport: 'football', competitionId: ids['brasileirao-serie-a']! };
    const [later] = await db
      .insert(event)
      .values({ ...values, startsAt: hours(24 * 30), endsAtExpected: hours(24 * 30 + 2) })
      .returning();
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBeNull();
    await db.delete(event).where(eq(event.id, later!.id));
    const [soon] = await db
      .insert(event)
      .values({ ...values, startsAt: hours(41), endsAtExpected: hours(43) })
      .returning();
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBe(
      '1 jogo(s) novo(s)',
    );
    await db.delete(event).where(eq(event.id, soon!.id));
    await refreshExploreSummary(db, geo, { now: NOW, force: true });
    // já entra ao vivo: começou antes da janela, mas a conta lê os jogos em andamento
    const [live] = await db
      .insert(event)
      .values({ ...values, startsAt: hours(-1), endsAtExpected: hours(1), status: 'live' })
      .returning();
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBe(
      '1 jogo(s) novo(s)',
    );
    await db.delete(event).where(eq(event.id, live!.id));
    await refreshExploreSummary(db, geo, { now: NOW, force: true });
  });

  it('mudança de status de jogo no change feed faz o job refazer no minuto seguinte', async () => {
    await refreshExploreSummary(db, geo, { now: NOW, force: true });
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBeNull();
    // o change feed grava com o relógio do banco (depois de NOW); o job olha o que veio depois da última conta.
    // Só o relógio (minuto do jogo) não muda o resumo
    await db
      .update(event)
      .set({ clock: { minute: 10, extra: null, period: '1H' } })
      .where(eq(event.id, ids.extra!));
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBeNull();
    await db.update(event).set({ status: 'postponed' }).where(eq(event.id, ids.extra!));
    expect((await refreshExploreSummary(db, geo, { now: NOW, minIntervalMs: 0 })).reason).toBe(
      '1 mudança(s) de jogo no change feed',
    );
  });

  it('freio: mudança dentro de EXPLORE_MIN_INTERVAL_SEC da última conta espera; passado o freio, refaz', async () => {
    await refreshExploreSummary(db, geo, { now: NOW, force: true });
    await db.update(event).set({ status: 'cancelled' }).where(eq(event.id, ids.extra!));
    // a conta é de NOW: 179 s depois a mudança ainda espera, 180 s depois entra (o change feed é lido desde a conta)
    const at = (s: number) => new Date(NOW.getTime() + s * 1000);
    expect(
      (await refreshExploreSummary(db, geo, { now: at(179), minIntervalMs: 180_000 })).reason,
    ).toBeNull();
    expect((await refreshExploreSummary(db, geo, { now: at(180), minIntervalMs: 180_000 })).reason).toMatch(
      /mudança\(s\) de jogo no change feed$/,
    );
    // a conta gravada agora é a de 180 s; o refreshMs (10 min depois dela) não depende do freio
    const stale = await refreshExploreSummary(db, geo, { now: at(780), minIntervalMs: 600_000 });
    expect(stale.reason).toMatch(/^resumo com \d+ s$/);
  });
});
