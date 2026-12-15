/**
 * IDs permanentes de transmissão (#2392) ponta a ponta contra o Postgres e o Valkey de desenvolvimento:
 * listar as transmissões do jogo, resolver por `gsb_…` e pelo ID da grade do cliente, gravar o ID externo
 * (só a própria conta enxerga) e o 409 quando o mesmo ID já aponta para outra transmissão.
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDb,
  competition,
  createDb,
  createPublishableKey,
  event,
  matchChannel,
  runMigrations,
  sport,
  type Database,
} from '@galaxie/db';
import { createApiKey, upsertTenant } from '../src/auth/admin.js';
import { buildServer } from '../src/server.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração.');
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const keyPrefix = `gs-bcast-${randomBytes(4).toString('hex')}:`;

let admin: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let eventId: string;
const ids = { globo: '', sportv: '', retracted: '' };
const keys = { a: '', aTest: '', b: '', ar: '', pk: '' };
const ORIGIN = 'https://portal.exemplo.test';

const req = (method: 'GET' | 'PUT', url: string, key: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-galaxie-key': key }, ...(payload ? { payload } : {}) });
const gsb = (uuid: string) => `gsb_${uuid.replaceAll('-', '')}`;

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });

  await db.insert(sport).values({ slug: 'football', name: { 'pt-BR': 'Futebol' } });
  const [comp] = await db
    .insert(competition)
    .values({ sport: 'football', slug: 'liga-exemplo', name: 'Liga Exemplo', type: 'league', tier: 1 })
    .returning();
  const kickoff = new Date(Date.now() + 2 * 24 * 3_600_000);
  const [ev] = await db
    .insert(event)
    .values({
      sport: 'football',
      competitionId: comp!.id,
      startsAt: kickoff,
      endsAtExpected: new Date(kickoff.getTime() + 7_200_000),
    })
    .returning();
  eventId = ev!.id;

  const base = {
    eventId,
    countryCode: 'BR',
    confidence: '0.90',
    sourceKind: 'official' as const,
    sourceUrl: 'https://canal.exemplo.test/escala',
    sourcePublisher: 'canal.exemplo.test',
    sourceExcerpt: 'Time A x Time B no Canal Exemplo',
    evidence: [],
    phase: 'pre' as const,
    window: 'weekly',
  };
  const rows = await db
    .insert(matchChannel)
    .values([
      {
        ...base,
        broadcasterId: 'globo',
        channelName: 'TV Globo',
        firstConfirmedAt: new Date(Date.now() - 3_600_000),
      },
      { ...base, broadcasterId: 'sportv', channelName: 'SporTV' },
      {
        ...base,
        broadcasterId: 'premiere',
        status: 'retracted' as const,
        retractedAt: new Date(),
        retractedReason: 'teste',
      },
    ])
    .returning({ id: matchChannel.id, broadcasterId: matchChannel.broadcasterId });
  ids.globo = rows.find((r) => r.broadcasterId === 'globo')!.id;
  ids.sportv = rows.find((r) => r.broadcasterId === 'sportv')!.id;
  ids.retracted = rows.find((r) => r.broadcasterId === 'premiere')!.id;

  const tenant = async (slug: string) => {
    const t = await upsertTenant(db, { slug, name: slug, plan: 'fan_experience', markets: [] });
    return (await createApiKey(db, t.id, { env: 'live' })).key;
  };
  const ta = await upsertTenant(db, {
    slug: 'transmissoes-a',
    name: 'transmissoes-a',
    plan: 'fan_experience',
    markets: [],
  });
  keys.a = (await createApiKey(db, ta.id, { env: 'live' })).key;
  keys.aTest = (await createApiKey(db, ta.id, { env: 'test' })).key;
  keys.pk = (
    await createPublishableKey(db, { tenantId: ta.id, name: 'Portal', allowedOrigins: [ORIGIN] })
  ).key;
  const tar = await upsertTenant(db, {
    slug: 'transmissoes-ar',
    name: 'transmissoes-ar',
    plan: 'fan_experience',
    markets: ['AR'],
  });
  keys.ar = (await createApiKey(db, tar.id, { env: 'live' })).key;
  keys.b = await tenant('transmissoes-b');

  app = buildServer({ db, redis, keyPrefix, usage: false });
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  if (redis) {
    let cursor = '0';
    do {
      const [next, found] = await redis.scan(cursor, 'MATCH', `${keyPrefix}*`, 'COUNT', 500);
      if (found.length) await redis.del(...found);
      cursor = next;
    } while (cursor !== '0');
    redis.disconnect();
  }
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

describe('GET /v1/broadcasts', () => {
  it('lista as transmissões do jogo no país com o ID permanente, retratadas incluídas', async () => {
    const res = await req('GET', `/v1/broadcasts?event_id=${eventId}&country=br`, keys.a);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    expect(body).toMatchObject({ event_id: eventId, country: 'BR' });
    expect(body.data.map((b: { id: string; status: string }) => [b.id, b.status])).toEqual([
      [gsb(ids.globo), 'confirmed'],
      [gsb(ids.sportv), 'confirmed'],
      [gsb(ids.retracted), 'retracted'],
    ]);
    expect(body.data[0]).toMatchObject({ broadcaster_id: 'globo', channel: 'TV Globo', external_ids: [] });
  });

  it('outro país: lista vazia', async () => {
    const res = await req('GET', `/v1/broadcasts?event_id=${eventId}&country=AR`, keys.a);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
  });
});

describe('GET /v1/broadcasts/{id}', () => {
  it('resolve por gsb_ (retratada continua resolvendo) e recusa ID malformado', async () => {
    const ok = await req('GET', `/v1/broadcasts/${gsb(ids.retracted)}`, keys.a);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ id: gsb(ids.retracted), status: 'retracted' });
    expect(
      (await req('GET', `/v1/broadcasts/${gsb('00000000-0000-7000-8000-000000000000')}`, keys.a)).statusCode,
    ).toBe(404);
    expect((await req('GET', '/v1/broadcasts/abc', keys.a)).statusCode).toBe(400);
  });
});

describe('PUT /v1/broadcasts/{id}/external-ids', () => {
  it('grava o ID da grade do cliente, que só ele enxerga e usa para resolver', async () => {
    const put = await req('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, keys.a, {
      scheme: 'tenant',
      value: 'EP-123',
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().external_ids).toEqual([{ scheme: 'tenant', value: 'EP-123' }]);

    const mine = await req('GET', '/v1/broadcasts/tenant:EP-123', keys.a);
    expect(mine.statusCode).toBe(200);
    expect(mine.json().id).toBe(gsb(ids.globo));
    // a outra conta não vê nem resolve o ID do cliente
    expect((await req('GET', '/v1/broadcasts/tenant:EP-123', keys.b)).statusCode).toBe(404);
    const other = await req('GET', `/v1/broadcasts/${gsb(ids.globo)}`, keys.b);
    expect(other.json().external_ids).toEqual([]);
    // e pode usar o mesmo valor na grade dela sem conflito
    const b = await req('PUT', `/v1/broadcasts/${gsb(ids.sportv)}/external-ids`, keys.b, {
      scheme: 'tenant',
      value: 'EP-123',
    });
    expect(b.statusCode).toBe(200);
  });

  it('gravar de novo substitui; o mesmo ID em outra transmissão dá 409', async () => {
    const again = await req('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, keys.a, {
      scheme: 'tenant',
      value: 'EP-124',
    });
    expect(again.json().external_ids).toEqual([{ scheme: 'tenant', value: 'EP-124' }]);
    expect((await req('GET', '/v1/broadcasts/tenant:EP-123', keys.a)).statusCode).toBe(404);

    const clash = await req('PUT', `/v1/broadcasts/${gsb(ids.sportv)}/external-ids`, keys.a, {
      scheme: 'tenant',
      value: 'EP-124',
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().code).toBe('CONFLICT');
  });

  it('recusa esquema desconhecido e campo extra', async () => {
    const bad = await req('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, keys.a, {
      scheme: 'imdb',
      value: 'x',
    });
    expect(bad.statusCode).toBe(400);
    const extra = await req('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, keys.a, {
      scheme: 'eidr',
      value: '10.5240/ABCD',
      foo: 1,
    });
    expect(extra.statusCode).toBe(400);
  });
});

describe('chave publicável e mercados', () => {
  const pk = (method: 'GET' | 'PUT', url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      headers: { 'x-galaxie-publishable-key': keys.pk, origin: ORIGIN },
      ...(payload ? { payload } : {}),
    });

  it('a publicável lê o gsb_ mas nunca o ID da grade do cliente, e não grava', async () => {
    await req('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, keys.a, {
      scheme: 'tenant',
      value: 'EP-PK',
    });
    const list = await pk('GET', `/v1/broadcasts?event_id=${eventId}&country=BR`);
    expect(list.statusCode).toBe(200);
    expect(list.json().data[0]).toMatchObject({ id: gsb(ids.globo), external_ids: [] });
    expect((await pk('GET', '/v1/broadcasts/tenant:EP-PK')).statusCode).toBe(404);
    const put = await pk('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, {
      scheme: 'tenant',
      value: 'X',
    });
    expect(put.statusCode).toBe(403);
    expect(put.json().code).toBe('PUBLISHABLE_KEY_NOT_ALLOWED');
  });

  it('chave de teste lê, mas não grava ID externo (#2015)', async () => {
    const put = await req('PUT', `/v1/broadcasts/${gsb(ids.globo)}/external-ids`, keys.aTest, {
      scheme: 'tenant',
      value: 'EP-TESTE',
    });
    expect(put.statusCode).toBe(403);
    expect(put.json().code).toBe('LIVE_KEY_REQUIRED');
    expect((await req('GET', `/v1/broadcasts/${gsb(ids.globo)}`, keys.aTest)).statusCode).toBe(200);
  });

  it('país fora do plano: 403 na lista e 404 no ID', async () => {
    const list = await req('GET', `/v1/broadcasts?event_id=${eventId}&country=BR`, keys.ar);
    expect(list.statusCode).toBe(403);
    expect(list.json().code).toBe('MARKET_NOT_IN_PLAN');
    expect((await req('GET', `/v1/broadcasts/${gsb(ids.globo)}`, keys.ar)).statusCode).toBe(404);
  });
});
