import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, createPublishableKey, runMigrations, type Database } from '@galaxie/db';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';

import { FanTokenSigner } from '../src/engage/fan-token.js';

import { createApiKey } from '../src/auth/admin.js';
import { buildServer } from '../src/server.js';

const APP_KEY = `gs_app_${randomBytes(32).toString('base64url')}`;
const BASE = 'community.example.com';

/** App da Comunidade (#1029): site, código de entrada, sessão, escolha de Perfil e recusas. */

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
const ADMIN_KEY = generateAdminKey();

let pg: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let clock = new Date('2026-12-01T12:00:00Z');
const now = () => clock;

beforeAll(async () => {
  pg = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await pg.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  app = buildServer({
    db,
    redis,
    keyPrefix,
    now,
    usagePersist: false,
    moduleUsage: false,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
    communityApp: { baseDomain: BASE, keyHashes: [hashAdminKey(APP_KEY)], ipAllowlist: ['10.0.0.0/8'] },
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

async function tenantKey(slug: string, modules: string[]): Promise<{ id: string; key: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/internal/admin/tenants',
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload: { slug, name: slug, plan: 'enterprise', modules },
  });
  expect(res.statusCode).toBe(201);
  return { id: res.json().tenant.id, key: res.json().key.key };
}

let fanSeq = 0;
const fan = async (key: string, ageBand = '18plus', account?: string) => {
  fanSeq += 1;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: account ?? `acc_${fanSeq}`,
      externalProfileId: `prof_${fanSeq}`,
      nickname: `Torcedor${fanSeq}`,
      ageBand,
      country: 'br',
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      locale: 'pt-BR',
    },
  });
  expect(res.statusCode).toBe(201);
  return { token: res.json().data.token as string, profileId: res.json().data.profile_id as string };
};

const internal = (url: string, payload: Record<string, unknown>, key = APP_KEY) =>
  app.inject({
    method: 'POST',
    url: `/internal/community-app/${url}`,
    remoteAddress: '10.9.9.9',
    headers: { 'x-galaxie-app-key': key },
    payload,
  });

const site = (key: string, slug: string) =>
  app.inject({
    method: 'PUT',
    url: '/v1/community-app/site',
    headers: { 'x-galaxie-key': key },
    payload: {
      slug,
      brand_name: `Clube ${slug}`,
      primary_color: '#0b5fff',
      login_url: `https://${slug}.example.org/login`,
    },
  });

const handoff = (key: string, tokens: string[], returnTo?: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/community-app/handoffs',
    headers: { 'x-galaxie-key': key },
    payload: { tokens, ...(returnTo ? { return_to: returnTo } : {}) },
  });

describe('App da Comunidade', () => {
  it('configura o site, troca o código por sessão e emite o token do Perfil escolhido', async () => {
    const a = await tenantKey('app-a', ['communities', 'gamification']);
    const before = await app.inject({
      method: 'GET',
      url: '/v1/community-app/site',
      headers: { 'x-galaxie-key': a.key },
    });
    expect(before.json().data).toBeNull();
    const put = await site(a.key, 'clube-a');
    expect(put.statusCode).toBe(200);
    expect(put.json().data).toMatchObject({
      url: `https://clube-a.${BASE}`,
      primary_color: '#0B5FFF',
      default_locale: 'pt-BR',
    });
    expect(put.json().data).not.toHaveProperty('custom_host');

    // Conta com um adulto, um adolescente e uma criança: a criança fica de fora
    const adult = await fan(a.key, '18plus', 'familia');
    const teen = await fan(a.key, '13_17', 'familia');
    const child = await fan(a.key, 'under13', 'familia');
    const h = await handoff(a.key, [adult.token, teen.token, child.token], '/comunidades');
    expect(h.statusCode).toBe(201);
    const { code, url, profiles } = h.json().data;
    expect(profiles).toBe(2);
    expect(code).toMatch(/^gch_/);
    const u = new URL(url);
    expect(u.host).toBe(`clube-a.${BASE}`);
    expect(u.pathname).toBe('/entrar');
    expect(u.searchParams.get('code')).toBe(code);
    expect(u.searchParams.get('return_to')).toBe('/comunidades');
    // `/.//x` vira `//x` no navegador: fora do app
    for (const bad of ['/.//evil.test', '/%2e//evil.test', '/a/..//evil.test'])
      expect((await handoff(a.key, [adult.token], bad)).statusCode, bad).toBe(400);

    const resolved = await internal('sites/resolve', { host: `CLUBE-A.${BASE}` });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().data).toMatchObject({
      tenant_id: a.id,
      brand_name: 'Clube clube-a',
      modules: { gamification: true, shopping: false, live_chat: false },
    });

    // o código de outro site não serve; o do próprio serve uma vez só
    const b = await tenantKey('app-b', ['communities']);
    expect((await site(b.key, 'clube-b')).statusCode).toBe(200);
    expect((await internal('sessions', { host: `clube-b.${BASE}`, code })).statusCode).toBe(400);
    const s = await internal('sessions', { host: `clube-a.${BASE}`, code });
    expect(s.statusCode).toBe(201);
    const { session } = s.json().data;
    expect(session).toMatch(/^gcs_/);
    expect(s.json().data.profiles.map((p: { profile_id: string }) => p.profile_id)).toEqual([
      adult.profileId,
      teen.profileId,
    ]);
    // o idioma do Perfil vai junto: o app abre nele (#2092)
    expect(s.json().data.profiles[0].locale).toBe('pt-BR');
    expect((await internal('sessions', { host: `clube-a.${BASE}`, code })).statusCode).toBe(400);

    // a sessão de um cliente não vale no site do outro
    expect((await internal('sessions/profiles', { host: `clube-b.${BASE}`, session })).statusCode).toBe(401);

    const t = await internal('sessions/token', {
      host: `clube-a.${BASE}`,
      session,
      profile_id: teen.profileId,
    });
    expect(t.statusCode).toBe(201);
    const token = t.json().data.token as string;
    const me = await app.inject({
      method: 'GET',
      url: '/v1/fans/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.profile_id).toBe(teen.profileId);

    // Perfil fora da sessão (a criança, ou de outra Conta): não encontrado
    for (const profile_id of [child.profileId, (await fan(a.key)).profileId])
      expect(
        (await internal('sessions/token', { host: `clube-a.${BASE}`, session, profile_id })).statusCode,
      ).toBe(404);

    // sair encerra a sessão
    expect((await internal('sessions/revoke', { host: `clube-a.${BASE}`, session })).statusCode).toBe(204);
    expect((await internal('sessions/profiles', { host: `clube-a.${BASE}`, session })).statusCode).toBe(401);
  });

  it('a chave publicável do app tem de ser do cliente, sem widget e aceitar a origem do app', async () => {
    const k = await tenantKey('app-k', ['communities']);
    const other = await tenantKey('app-k2', ['communities']);
    const put = (publishable_key: string | null) =>
      app.inject({
        method: 'PUT',
        url: '/v1/community-app/site',
        headers: { 'x-galaxie-key': k.key },
        payload: {
          slug: 'clube-k',
          brand_name: 'K',
          primary_color: '#112233',
          login_url: 'https://k.example.org/login',
          publishable_key,
        },
      });
    const good = await createPublishableKey(db, {
      tenantId: k.id,
      name: 'app',
      allowedOrigins: [`https://*.${BASE}`],
    });
    const wrongOrigin = await createPublishableKey(db, {
      tenantId: k.id,
      name: 'site',
      allowedOrigins: ['https://k.example.org'],
    });
    const ofOther = await createPublishableKey(db, {
      tenantId: other.id,
      name: 'app',
      allowedOrigins: [`https://clube-k.${BASE}`],
    });
    for (const bad of [wrongOrigin.key, ofOther.key, 'gs_pk_live_nada']) {
      const res = await put(bad);
      expect(res.statusCode).toBe(400);
      expect(res.json().errors[0].path).toBe('publishable_key');
    }
    const noShop = await app.inject({
      method: 'PUT',
      url: '/v1/community-app/site',
      headers: { 'x-galaxie-key': k.key },
      payload: {
        slug: 'clube-k',
        brand_name: 'K',
        primary_color: '#112233',
        login_url: 'https://k.example.org/login',
        shop_widget_id: '00000000-0000-4000-8000-000000000000',
      },
    });
    expect(noShop.statusCode).toBe(400);
    expect(noShop.json().errors[0].path).toBe('shop_widget_id');
    const ok = await put(good.key);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.publishable_key).toBe(good.key);
    expect((await internal('sites/resolve', { host: `clube-k.${BASE}` })).json().data.publishable_key).toBe(
      good.key,
    );
  });

  it('chave de teste lê, mas não configura o site do app no ar (#2015)', async () => {
    const t = await tenantKey('app-teste', ['communities']);
    const testKey = (await createApiKey(db, t.id, { env: 'test' })).key;
    const put = await site(testKey, 'clube-teste');
    expect(put.statusCode).toBe(403);
    expect(put.json().code).toBe('LIVE_KEY_REQUIRED');
    const get = await app.inject({
      method: 'GET',
      url: '/v1/community-app/site',
      headers: { 'x-galaxie-key': testKey },
    });
    expect(get.statusCode).toBe(200);
  });

  it('login_url: https; http só no localhost do desenvolvimento (#1808)', async () => {
    const k = await tenantKey('app-login', ['communities']);
    const put = (login_url: string) =>
      app.inject({
        method: 'PUT',
        url: '/v1/community-app/site',
        headers: { 'x-galaxie-key': k.key },
        payload: { slug: 'clube-login', brand_name: 'L', primary_color: '#112233', login_url },
      });
    for (const good of ['http://localhost:3000/community-handoff', 'http://demo.localhost:3000/entrar']) {
      const res = await put(good);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.login_url).toBe(good);
    }
    for (const bad of ['http://l.example.org/login', 'http://localhost.evil.com/login']) {
      const res = await put(bad);
      expect(res.statusCode).toBe(400);
      expect(res.json().errors[0].path).toBe('login_url');
    }
  });

  it('código vence em 60 s e o subdomínio é de um cliente só', async () => {
    const c = await tenantKey('app-c', ['communities']);
    expect((await site(c.key, 'clube-c')).statusCode).toBe(200);
    const d = await tenantKey('app-d', ['communities']);
    const taken = await site(d.key, 'clube-c');
    expect(taken.statusCode).toBe(409);

    const h = await handoff(c.key, [(await fan(c.key)).token]);
    clock = new Date(clock.getTime() + 61_000);
    expect(
      (await internal('sessions', { host: `clube-c.${BASE}`, code: h.json().data.code })).statusCode,
    ).toBe(400);
  });

  it('recusa: só criança, token de outro cliente, sem módulo, site desligado, chave errada', async () => {
    const e = await tenantKey('app-e', ['communities']);
    const f = await tenantKey('app-f', ['communities']);
    // sem site configurado: 409
    expect((await handoff(e.key, [(await fan(e.key)).token])).statusCode).toBe(409);
    expect((await site(e.key, 'clube-e')).statusCode).toBe(200);
    expect((await handoff(e.key, [(await fan(e.key, 'under13')).token])).statusCode).toBe(400);
    expect((await handoff(e.key, [(await fan(f.key)).token])).statusCode).toBe(400);
    // Perfis de Contas diferentes no mesmo código: 400
    expect((await handoff(e.key, [(await fan(e.key)).token, (await fan(e.key)).token])).statusCode).toBe(400);

    const g = await tenantKey('app-g', ['live_chat']);
    const noModule = await app.inject({
      method: 'PUT',
      url: '/v1/community-app/site',
      headers: { 'x-galaxie-key': g.key },
      payload: {
        slug: 'clube-g',
        brand_name: 'G',
        primary_color: '#000000',
        login_url: 'https://g.example.org',
      },
    });
    expect(noModule.statusCode).toBe(403);

    // chave do app errada, ou fora da allowlist: não entra
    expect((await internal('sites/resolve', { host: `clube-e.${BASE}` }, ADMIN_KEY)).statusCode).toBe(401);
    const outside = await app.inject({
      method: 'POST',
      url: '/internal/community-app/sites/resolve',
      remoteAddress: '203.0.113.5',
      headers: { 'x-galaxie-app-key': APP_KEY },
      payload: { host: `clube-e.${BASE}` },
    });
    expect(outside.statusCode).toBe(404);

    // site desligado e host desconhecido: 404
    await app.inject({
      method: 'PUT',
      url: '/v1/community-app/site',
      headers: { 'x-galaxie-key': e.key },
      payload: {
        slug: 'clube-e',
        brand_name: 'E',
        primary_color: '#000000',
        login_url: 'https://e.example.org',
        enabled: false,
      },
    });
    expect((await internal('sites/resolve', { host: `clube-e.${BASE}` })).statusCode).toBe(404);
    expect((await internal('sites/resolve', { host: 'outro.example.net' })).statusCode).toBe(404);
  });
});
