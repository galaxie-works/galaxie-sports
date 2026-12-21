import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveScreen,
  closeDb,
  createDb,
  createPublishableKey,
  createScreen,
  publishScreen,
  runMigrations,
  saveScreenDraft,
  saveWidget,
  saveWidgetTheme,
  sport,
  type Database,
  type ScreenDocumentJson,
  type WidgetTheme,
} from '@galaxie/db';
import { upsertTenant } from '../src/auth/admin.js';
import { buildServer } from '../src/server.js';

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
const ORIGIN = 'https://app.exemplo.test';

let pg: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let tenantA: string;
let tenantB: string;
let pkA: string;
let pkB: string;

const doc = (
  context: 'event' | 'competition',
  extra: Partial<ScreenDocumentJson> = {},
): ScreenDocumentJson => ({
  schema: 1,
  context,
  sport: 'football',
  locale: 'pt-BR',
  market: 'BR',
  blocks: [{ id: 'b1', type: 'widget', kind: context === 'event' ? 'match_card' : 'standings' }],
  ...extra,
});

const theme: WidgetTheme = {
  primary: '#0a84ff',
  background: '#ffffff',
  surface: '#f5f5f7',
  foreground: '#111111',
  mutedForeground: '#6b7280',
  border: '#e5e7eb',
  radius: 12,
  fontFamily: 'Inter, sans-serif',
  density: 'compact',
  mode: 'light',
};
const config = { theme, locale: 'pt-BR', market: 'BR', defaults: { sport: 'football' } };

const get = (url: string, key: string) =>
  app.inject({ method: 'GET', url, headers: { 'x-galaxie-publishable-key': key, origin: ORIGIN } });

async function published(tenantId: string, document: ScreenDocumentJson): Promise<string> {
  const s = await createScreen(db, { tenantId, name: 'Screen', draft: document, createdBy: 'u1' });
  await publishScreen(db, { tenantId, id: s.id, publishedBy: 'u1' });
  return s.id;
}

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  await db.insert(sport).values([{ slug: 'football', name: { 'pt-BR': 'Futebol', en: 'Football' } }]);
  const base = {
    plan: 'core_data',
    modules: ['core_data' as const],
    sports: ['football'],
    rateLimitPerMinute: 1000,
  };
  ({ id: tenantA } = await upsertTenant(db, { slug: 'operadora-a', name: 'Operadora A', ...base }));
  ({ id: tenantB } = await upsertTenant(db, { slug: 'operadora-b', name: 'Operadora B', ...base }));
  ({ key: pkA } = await createPublishableKey(db, { tenantId: tenantA, name: 'A', allowedOrigins: [ORIGIN] }));
  ({ key: pkB } = await createPublishableKey(db, { tenantId: tenantB, name: 'B', allowedOrigins: [ORIGIN] }));
  app = buildServer({
    db,
    redis,
    keyPrefix,
    usage: false,
    authenticator: { cacheTtlMs: 0 },
    publishableAuthenticator: { cacheTtlMs: 0, touchIntervalMs: 0 },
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
  await pg.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await pg.end();
});

describe('GET /v1/screens/{id} (#2540)', () => {
  it('devolve a versão publicada, não o rascunho, e só para o mesmo cliente', async () => {
    const id = await published(tenantA, doc('event'));
    // rascunho novo depois de publicar: não aparece até publicar de novo
    await saveScreenDraft(db, {
      tenantId: tenantA,
      id,
      revision: 1,
      name: 'Screen',
      draft: doc('event', { blocks: [{ id: 'b9', type: 'widget', kind: 'head_to_head' }] }),
    });

    const res = await get(`/v1/screens/${id}`, pkA);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ id, version: 1, theme: null, ref_kinds: {} });
    expect(body.screen.blocks).toEqual([{ id: 'b1', type: 'widget', kind: 'match_card' }]);
    expect(res.headers['cache-control']).toBe('private, max-age=60');

    // outro cliente: 404, sem dizer que existe
    expect((await get(`/v1/screens/${id}`, pkB)).statusCode).toBe(404);
  });

  it('Screen arquivada, inexistente ou nunca publicada: 404', async () => {
    const archived = await published(tenantA, doc('event'));
    await archiveScreen(db, tenantA, archived);
    const draftOnly = await createScreen(db, {
      tenantId: tenantA,
      name: 'Rascunho',
      draft: doc('event'),
      createdBy: 'u1',
    });
    for (const id of [archived, draftOnly.id, '01a17410-0000-7000-8000-00000000dead'])
      expect((await get(`/v1/screens/${id}`, pkA)).statusCode).toBe(404);
    expect((await get('/v1/screens/nao-e-uuid', pkA)).statusCode).toBe(400);
  });

  it('Screen de jogo de outro cliente sai do documento', async () => {
    const other = await published(tenantB, doc('event'));
    const own = await published(tenantA, doc('event'));
    const withOther = await published(tenantA, doc('competition', { eventScreenId: other }));
    const withOwn = await published(tenantA, doc('competition', { eventScreenId: own }));
    expect((await get(`/v1/screens/${withOther}`, pkA)).json().screen.eventScreenId).toBeUndefined();
    expect((await get(`/v1/screens/${withOwn}`, pkA)).json().screen.eventScreenId).toBe(own);
  });

  it('chave presa a uma Screen lê ela e a Screen de jogo que ela abre; nada mais', async () => {
    const event = await published(tenantA, doc('event'));
    const list = await published(tenantA, doc('competition', { eventScreenId: event }));
    const other = await published(tenantA, doc('event'));
    const { key } = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'Presa',
      allowedOrigins: [ORIGIN],
      screenId: list,
    });
    expect((await get(`/v1/screens/${list}`, key)).statusCode).toBe(200);
    expect((await get(`/v1/screens/${event}`, key)).statusCode).toBe(200);
    expect((await get(`/v1/screens/${other}`, key)).statusCode).toBe(404);
  });
  it('tema da marca e widget salvo de outro cliente ficam fora; os do mesmo cliente entram', async () => {
    const themeA = (await saveWidgetTheme(db, { tenantId: tenantA, name: 'Marca A', theme, createdBy: 'u1' }))
      .theme;
    const themeB = (await saveWidgetTheme(db, { tenantId: tenantB, name: 'Marca B', theme, createdBy: 'u1' }))
      .theme;
    const widgetA = await saveWidget(db, {
      tenantId: tenantA,
      kind: 'standings',
      name: 'A',
      config,
      createdBy: 'u1',
    });
    const widgetB = await saveWidget(db, {
      tenantId: tenantB,
      kind: 'standings',
      name: 'B',
      config,
      createdBy: 'u1',
    });
    const blocks: ScreenDocumentJson['blocks'] = [
      { id: 'r1', type: 'widget_ref', widgetId: widgetA.id },
      { id: 'r2', type: 'widget_ref', widgetId: widgetB.id },
    ];
    const own = await published(tenantA, doc('competition', { brandThemeId: themeA.id, blocks }));
    const foreign = await published(tenantA, doc('competition', { brandThemeId: themeB.id, blocks }));

    const ownBody = (await get(`/v1/screens/${own}`, pkA)).json();
    expect(ownBody.theme).toMatchObject({ primary: '#0a84ff' });
    expect(ownBody.ref_kinds).toEqual({ [widgetA.id]: 'standings' });
    const foreignBody = (await get(`/v1/screens/${foreign}`, pkA)).json();
    expect(foreignBody.theme).toBeNull();
    expect(foreignBody.ref_kinds).toEqual({ [widgetA.id]: 'standings' });
  });

  it('chave presa a um widget não lê Screen nenhuma', async () => {
    const id = await published(tenantA, doc('event'));
    const widget = await saveWidget(db, {
      tenantId: tenantA,
      kind: 'match_card',
      name: 'Card',
      config,
      createdBy: 'u1',
    });
    const { key } = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'Presa ao widget',
      allowedOrigins: [ORIGIN],
      widgetId: widget.id,
    });
    expect((await get(`/v1/screens/${id}`, key)).statusCode).toBe(404);
  });
});
