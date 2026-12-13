/**
 * Lista de canais do cliente ponta a ponta contra o Postgres e o Valkey de desenvolvimento: envio
 * (`PUT /v1/channel-list`), casamento por código, confirmação e os `client_channels` no onde assistir,
 * com o exemplo de referência (Palmeiras × Fluminense) e o caso Globo SP + Globo RJ. Os nomes de
 * canais são de emissoras, não de clientes.
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  broadcastOption,
  closeDb,
  competition,
  createDb,
  event,
  getChannelList,
  runMigrations,
  sport,
  type BroadcastMedium,
  type Database,
} from '@galaxie/db';
import { FIXTURE_CHANNELS, FIXTURE_EXPECTED, FIXTURE_RIGHTS, loadWtwConfig } from '@galaxie/where-to-watch';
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
const keyPrefix = `gs-chlist-${randomBytes(4).toString('hex')}:`;
const config = loadWtwConfig({ env: {} });

let admin: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let eventId: string;
const keys = { main: '', mainTest: '', praca: '', none: '', big: '' };
const tenants = { main: '' };

const req = (method: 'GET' | 'PUT' | 'POST', url: string, key: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-galaxie-key': key }, ...(payload ? { payload } : {}) });
const wtw = async (country: string, key: string) => {
  const res = await req('GET', `/v1/events/${eventId}/where-to-watch?country=${country}`, key);
  expect(res.statusCode).toBe(200);
  return res.json() as {
    options: {
      provider_id: string;
      client_channels?: { index: number; name: string; match: string }[];
      operator_channel?: { id: string | null; number: string | null } | null;
    }[];
  };
};
const channelsOf = async (country: string, provider: string, key: string) =>
  (await wtw(country, key)).options.find((o) => o.provider_id === provider)?.client_channels;
/** Canal em `client_channels`, com o id e o número na operadora (#702; null quando a lista não traz). */
const ref = (
  index: number,
  name: string,
  match: string,
  id: string | null = null,
  number: string | null = null,
) => ({
  index,
  name,
  match,
  operator_channel_id: id,
  operator_channel_number: number,
});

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

  // as opções do jogo nos cinco países são os direitos do exemplo de referência
  await db.insert(broadcastOption).values(
    FIXTURE_RIGHTS.map((r) => {
      const b = config.directory(r.country).byIdOrNull(r.broadcasterId)!;
      return {
        eventId,
        countryCode: r.country,
        providerName: b.name,
        broadcasterId: b.id,
        medium: b.medium as BroadcastMedium,
        accessModel: b.accessModel,
        status: 'confirmed' as const,
        confidence: '0.95',
        evidence: [],
        producedBy: 'editorial:teste',
      };
    }),
  );

  const tenant = async (slug: string) => {
    const t = await upsertTenant(db, { slug, name: slug, plan: 'fan_experience', markets: [] });
    return { id: t.id, key: (await createApiKey(db, t.id, { env: 'live' })).key };
  };
  const main = await tenant('lista-canais-principal');
  const praca = await tenant('lista-canais-pracas');
  const none = await tenant('lista-canais-sem-lista');
  const big = await tenant('lista-canais-grande');
  Object.assign(keys, { main: main.key, praca: praca.key, none: none.key, big: big.key });
  tenants.main = main.id;
  keys.mainTest = (await createApiKey(db, main.id, { env: 'test' })).key;

  app = buildServer({ db, redis, keyPrefix, usage: false, wtwConfig: config });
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

describe('PUT /v1/channel-list', () => {
  it('recusa lista vazia e país fora do onde assistir', async () => {
    expect((await req('PUT', '/v1/channel-list', keys.main, { content: '  \n ' })).statusCode).toBe(400);
    const bad = await req('PUT', '/v1/channel-list', keys.main, { content: 'GLOBO', default_country: 'US' });
    expect(bad.statusCode).toBe(400);
    expect((await req('GET', '/v1/channel-list', keys.main)).statusCode).toBe(404);
  });

  it('chave de teste lê, mas não envia, reprocessa nem confirma: a lista vale para os widgets no ar (#2015)', async () => {
    for (const [method, url] of [
      ['PUT', '/v1/channel-list'],
      ['POST', '/v1/channel-list/reprocess'],
      ['POST', '/v1/channel-list/confirm'],
    ] as const) {
      const res = await req(method, url, keys.mainTest, method === 'PUT' ? { content: 'GLOBO' } : undefined);
      expect(res.statusCode, url).toBe(403);
      expect(res.json().code).toBe('LIVE_KEY_REQUIRED');
    }
    expect((await req('GET', '/v1/channel-list', keys.mainTest)).statusCode).toBe(404);
  });

  it('lista acima de 5.000 canais: grava até o limite e informa o corte e os repetidos', async () => {
    const names = Array.from({ length: 5003 }, (_, i) => `CANAL ${i}`);
    const res = await req('PUT', '/v1/channel-list', keys.big, { content: [...names, 'CANAL 1'].join('\n') });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ duplicates: 1, truncated: 3 });
    expect(body.channels).toHaveLength(5000);
    // o GET mostra a lista gravada, sem os números do envio
    const get = (await req('GET', '/v1/channel-list', keys.big)).json();
    expect(get.channels).toHaveLength(5000);
    expect(get).not.toHaveProperty('truncated');
    // 5.000 canais no casamento por código: folga para a máquina de CI carregada
  }, 120_000);

  it('grava os nomes e o tvg-id (sem as URLs) e propõe o casamento do exemplo de referência', async () => {
    const m3u = [
      '#EXTM3U',
      ...FIXTURE_CHANNELS.flatMap((n, i) => [
        `#EXTINF:-1 tvg-id="x${i}",${n}`,
        `http://stream.example/${i}.ts`,
      ]),
    ].join('\n');
    const res = await req('PUT', '/v1/channel-list', keys.main, { content: m3u });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json();
    expect(body).toMatchObject({
      status: 'review',
      source: 'm3u',
      confirmed_matches: null,
      // nenhuma sobra com candidato: SBT, Telefe, TNT, Caracol, Win Sports+ e Azteca casam com as
      // próprias emissoras; os streamings não têm canal na lista. A IA nem é chamada.
      ai_status: 'not_needed',
    });
    expect(body.channels.map((c: { name: string }) => c.name)).toEqual(FIXTURE_CHANNELS);
    expect(JSON.stringify(body)).not.toMatch(/stream\.example/);
    // o tvg-id do M3U é o id do canal na operadora (#702)
    expect(body.channels[0]).toMatchObject({
      index: 0,
      operator_channel_id: 'x0',
      operator_channel_number: null,
    });
    // o universo é o dicionário dos mercados; os direitos do jogo estão nele com o casamento esperado
    const by = new Map(
      body.matches.map((m: { country: string; provider_id: string }) => [`${m.country}:${m.provider_id}`, m]),
    );
    for (const [key, exp] of Object.entries(FIXTURE_EXPECTED)) {
      const m = by.get(key) as { match: string; channels: { index: number }[] };
      expect({ key, match: m.match, channels: m.channels.map((c) => c.index) }).toEqual({ key, ...exp });
    }
    // fora do jogo, cada canal casa com a própria emissora do país (Premiere, ViX)
    expect((by.get('BR:premiere') as { channels: { index: number }[] }).channels).toEqual([
      { index: 8, name: 'BR: PREMIERE 4K', operator_channel_id: 'x8', operator_channel_number: null },
    ]);
    expect((by.get('CO:win_sports') as { channels: { index: number }[] }).channels).toEqual([
      { index: 9, name: 'COL: WIN SPORTS+', operator_channel_id: 'x9', operator_channel_number: null },
    ]);
    const row = await getChannelList(db, tenants.main);
    expect(row!.channels[0]).toEqual({ idx: 0, name: 'BR: |SP| GLOBO HD', group: null, operatorId: 'x0' });
  });

  it('antes da confirmação o onde assistir não muda', async () => {
    expect(await channelsOf('BR', 'globo', keys.main)).toBeUndefined();
  });
});

describe('POST /v1/channel-list/confirm → client_channels no onde assistir', () => {
  it('cada emissora com os canais da lista e o tipo de casamento, por país', async () => {
    const res = await req('POST', '/v1/channel-list/confirm', keys.main);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('confirmed');

    expect(await channelsOf('BR', 'globo', keys.main)).toEqual([ref(0, 'BR: |SP| GLOBO HD', 'exato', 'x0')]);
    expect(await channelsOf('AR', 'fox_sports', keys.main)).toEqual([
      ref(3, 'AR: FOX SPORTS 1 HD', 'exato', 'x3'),
    ]);
    expect(await channelsOf('CL', 'chilevision', keys.main)).toEqual([
      ref(4, 'CL: CHILEVISION SPORTS', 'nome_divergente', 'x4'),
    ]);
    for (const country of ['CL', 'CO'])
      expect(await channelsOf(country, 'espn', keys.main)).toEqual([
        ref(5, 'ESPN 2 LATAM', 'feed_generico', 'x5'),
      ]);
    expect(await channelsOf('BR', 'paramount_plus', keys.main)).toEqual([]);
    expect(await channelsOf('CL', 'disney_plus', keys.main)).toEqual([]);
    expect(await channelsOf('CO', 'disney_plus', keys.main)).toEqual([]);
    expect(await channelsOf('MX', 'hbo_max', keys.main)).toEqual([]);
  });

  it('tenant sem lista: a resposta segue sem client_channels', async () => {
    expect(await channelsOf('BR', 'globo', keys.none)).toBeUndefined();
  });

  it('praça não é modelada: Globo SP e Globo RJ entram as duas como exato', async () => {
    await req('PUT', '/v1/channel-list', keys.praca, { content: 'BR: |SP| GLOBO HD\nGLOBO RJ\nESPN HD' });
    await req('POST', '/v1/channel-list/confirm', keys.praca);
    expect(await channelsOf('BR', 'globo', keys.praca)).toEqual([
      ref(0, 'BR: |SP| GLOBO HD', 'exato'),
      ref(1, 'GLOBO RJ', 'exato'),
    ]);
  });

  it('reprocessar sem mudança mantém a confirmação; lista nova volta para revisão', async () => {
    const same = await req('POST', '/v1/channel-list/reprocess', keys.main);
    expect(same.statusCode).toBe(200);
    expect(same.json()).toMatchObject({ status: 'confirmed' });

    const changed = await req('PUT', '/v1/channel-list', keys.main, { content: 'GLOBO RJ\nESPN HD' });
    expect(changed.json()).toMatchObject({ status: 'review' });
    expect(changed.json().confirmed_matches).not.toBeNull();
    // a API segue com a versão confirmada até a próxima confirmação
    expect(await channelsOf('BR', 'globo', keys.main)).toEqual([ref(0, 'BR: |SP| GLOBO HD', 'exato', 'x0')]);
  });

  it('CSV com id e número: só mudar o número já volta para revisão; confirmado, vai no onde assistir (#702)', async () => {
    const csv = (n: string) => `nome;id;numero\nBR: |SP| GLOBO HD;globo.sp;${n}\nESPN HD;espn.br;70\n`;
    const put = await req('PUT', '/v1/channel-list', keys.praca, { content: csv('5') });
    expect(put.json()).toMatchObject({ source: 'text', status: 'review' });
    await req('POST', '/v1/channel-list/confirm', keys.praca);
    expect(await channelsOf('BR', 'globo', keys.praca)).toEqual([
      ref(0, 'BR: |SP| GLOBO HD', 'exato', 'globo.sp', '5'),
    ]);
    // mesmos nomes, número novo: a confirmação não se mantém sozinha
    const moved = await req('PUT', '/v1/channel-list', keys.praca, { content: csv('505') });
    expect(moved.json()).toMatchObject({ status: 'review' });
    expect(await channelsOf('BR', 'globo', keys.praca)).toEqual([
      ref(0, 'BR: |SP| GLOBO HD', 'exato', 'globo.sp', '5'),
    ]);
    await req('POST', '/v1/channel-list/confirm', keys.praca);
    expect(await channelsOf('BR', 'globo', keys.praca)).toEqual([
      ref(0, 'BR: |SP| GLOBO HD', 'exato', 'globo.sp', '505'),
    ]);
    // e o canal da operadora que passa a opção, para o app sintonizar
    const globo = (await wtw('BR', keys.praca)).options.find((o) => o.provider_id === 'globo');
    expect(globo?.operator_channel).toEqual({ id: 'globo.sp', number: '505' });
  });
});
