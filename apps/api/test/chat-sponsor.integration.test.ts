import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, runMigrations, type Database } from '@galaxie/db';
import { sql } from 'drizzle-orm';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { ChatSponsorImpressions } from '../src/chat/sponsor-routes.js';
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
const ADMIN_KEY = generateAdminKey();
const MIN = 60_000;

let pg: postgres.Sql;
let db: Database;
let redis: Redis;
let app: FastifyInstance;
let clock = Date.now();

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
    usagePersist: false,
    moduleUsage: false,
    authenticator: { cacheTtlMs: 0 },
    fanTokens: new FanTokenSigner({ secret: 's'.repeat(48) }),
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
    now: () => new Date(clock),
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

const fan = async (key: string, n: number, ageBand = '18plus') => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${n}`,
      externalProfileId: `prof_${n}`,
      nickname: `Torcedor${n}`,
      ageBand,
      country: 'br',
      // adulto do Brasil escreve com a estimativa (ficha do país, portão de idade #1106)
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      locale: 'pt-BR',
    },
  });
  expect(res.statusCode).toBe(201);
  return {
    token: res.json().data.token as string,
    profileId: res.json().data.profile_id as string,
  };
};

/** Jogo que começa `startsInMin` minutos depois do relógio do teste. */
async function game(startsInMin: number, status = 'scheduled'): Promise<string> {
  const [sport] = await db.execute<{ slug: string }>(sql`select slug from core.sport limit 1`);
  const slug =
    sport?.slug ??
    (
      await db.execute(
        sql`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol"}') returning slug`,
      )
    )[0]!.slug;
  const starts = new Date(clock + startsInMin * MIN);
  const ends = new Date(starts.getTime() + 110 * MIN);
  const [row] = await db.execute<{ id: string }>(
    sql`insert into core.event (sport, starts_at, ends_at_expected, status)
        values (${slug}, ${starts.toISOString()}, ${ends.toISOString()}, ${status}) returning id`,
  );
  return row!.id;
}

async function sponsor(tenantId: string, name: string, category: string, archived = false): Promise<string> {
  const [row] = await db.execute<{ id: string }>(
    sql`insert into engage.sponsor (tenant_id, name, category, link_url, updated_by, archived_at)
        values (${tenantId}, ${name}, ${category}, 'https://exemplo.test', 'teste',
                ${archived ? new Date().toISOString() : null}) returning id`,
  );
  return row!.id;
}

async function sponsorship(
  tenantId: string,
  sponsorId: string,
  scope: 'room' | 'competition' | 'tenant',
  target: { eventId?: string; competitionId?: string; endsAt?: string } = {},
  extra: { pinned?: string; color?: string } = {},
) {
  await db.execute(
    sql`insert into chat.sponsorship (tenant_id, sponsor_id, scope, event_id, competition_id, ends_at, pinned_text,
          brand_color, created_by)
        values (${tenantId}, ${sponsorId}, ${scope}, ${target.eventId ?? null}, ${target.competitionId ?? null},
                ${target.endsAt ?? null}, ${extra.pinned ?? null}, ${extra.color ?? null}, 'teste')`,
  );
}

const anon = (key: string, fixtureId: string) =>
  app.inject({
    method: 'GET',
    url: `/v1/chat/rooms/${fixtureId}/sponsor`,
    headers: { 'x-galaxie-key': key },
  });
const mine = (token: string, fixtureId: string) =>
  app.inject({
    method: 'GET',
    url: `/v1/chat/rooms/${fixtureId}/sponsor/me`,
    headers: { authorization: `Bearer ${token}` },
  });
const minor = async (key: string, n: number, country = 'br') => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${n}`,
      externalProfileId: `prof_${n}`,
      nickname: `Jovem${n}`,
      ageBand: '13_17',
      country,
      guardian: { status: 'granted', linkedAccount: true },
      ageAssurance: { method: 'estimated', at: '2026-11-01' },
      locale: 'pt-BR',
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.token as string;
};

describe('Chat ao vivo: patrocínio da sala (#985)', () => {
  it('sala > competição > cliente; arquivado e vencido ficam de fora; outro cliente não vê', async () => {
    clock = Date.now();
    const a = await tenantKey('chat-sp-a', ['core_data', 'live_chat']);
    const b = await tenantKey('chat-sp-b', ['core_data', 'live_chat']);
    const g1 = await game(10);
    const g2 = await game(20);
    const [comp] = await db.execute<{ id: string }>(
      sql`insert into core.competition (sport, slug, name, type) select sport, 'copa-sp', '{"pt-BR":"Copa"}', 'cup' from core.event
          where id = ${g2} returning id`,
    );
    await db.execute(sql`update core.event set competition_id = ${comp!.id} where id = ${g2}`);

    const cerveja = await sponsor(a.id, 'Cerveja', 'alcohol');
    const tele = await sponsor(a.id, 'Tele', 'telecom');
    const banco = await sponsor(a.id, 'Banco', 'finance');
    const velho = await sponsor(a.id, 'Velho', 'retail', true);
    const vencido = await sponsor(a.id, 'Vencido', 'travel');
    await sponsorship(a.id, cerveja, 'tenant');
    await sponsorship(a.id, tele, 'room', { eventId: g1 }, { pinned: 'Tele no jogo', color: '#112233' });
    await sponsorship(a.id, banco, 'competition', { competitionId: comp!.id });
    await sponsorship(a.id, velho, 'room', { eventId: g2 });
    await sponsorship(a.id, vencido, 'room', { eventId: g2, endsAt: new Date(clock - MIN).toISOString() });

    const adult = await fan(a.key, 8501);
    const r1 = await mine(adult.token, g1);
    expect(r1.statusCode).toBe(200);
    expect(r1.json().data).toEqual({
      scope: 'room',
      sponsor: {
        id: tele,
        name: 'Tele',
        link_url: 'https://exemplo.test',
        logo_light_url: null,
        logo_dark_url: null,
      },
      pinned_text: 'Tele no jogo',
      brand_color: '#112233',
    });
    // jogo 2: o da sala está arquivado e o outro venceu; vale a competição
    expect((await mine(adult.token, g2)).json().data.sponsor.name).toBe('Banco');
    // jogo sem nada próprio: o do cliente inteiro
    const g3 = await game(30);
    expect((await mine(adult.token, g3)).json().data.sponsor.name).toBe('Cerveja');
    // outro cliente, mesmo jogo: nada
    const other = await fan(b.key, 8502);
    expect((await mine(other.token, g1)).json().data).toBeNull();
    expect((await anon(b.key, g1)).json().data).toBeNull();
  });

  it('menor e quem não entrou: bebida nunca; o resto só onde a ficha do país permite publicidade a menor', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-sp-minor', ['core_data', 'live_chat']);
    await db.execute(
      sql`insert into engage.tenant_country (tenant_id, country, is_primary, updated_by)
          values (${t.id}, 'BR', true, 'teste')`,
    );
    const g = await game(10);
    const g2 = await game(20);
    await sponsorship(t.id, await sponsor(t.id, 'Cerveja', 'alcohol'), 'tenant');
    await sponsorship(t.id, await sponsor(t.id, 'Loja', 'retail'), 'room', { eventId: g2 });
    const young = await minor(t.key, 8601);

    // ficha do Brasil sem publicidade a menor: nada para o menor nem para quem não entrou
    const y = await mine(young, g);
    expect(y.json(), y.body).toHaveProperty('data', null);
    expect((await anon(t.key, g)).json().data).toBeNull();
    expect((await anon(t.key, g2)).json().data).toBeNull();

    // ficha liberando publicidade a menor (país de teste ZZ, cópia da ficha do Brasil, para não mexer na ficha que
    // os outros testes leem): a loja aparece, a cerveja continua fora
    await db.execute(
      sql`insert into engage.country_policy (country, policy, updated_by)
          select 'ZZ', jsonb_set(policy, '{adsToMinors}', 'true'), 'teste' from engage.country_policy
          where country = 'BR' on conflict (country) do nothing`,
    );
    const fresh = await tenantKey('chat-sp-minor2', ['core_data', 'live_chat']);
    await db.execute(
      sql`insert into engage.tenant_country (tenant_id, country, is_primary, updated_by)
          values (${fresh.id}, 'ZZ', true, 'teste')`,
    );
    await sponsorship(fresh.id, await sponsor(fresh.id, 'Cerveja', 'alcohol'), 'tenant');
    await sponsorship(fresh.id, await sponsor(fresh.id, 'Loja', 'retail'), 'room', { eventId: g2 });
    expect((await anon(fresh.key, g)).json().data).toBeNull();
    expect((await anon(fresh.key, g2)).json().data.sponsor.name).toBe('Loja');
    const kid = await minor(fresh.key, 8602, 'zz');
    expect((await mine(kid, g2)).json().data.sponsor.name).toBe('Loja');
    expect((await mine(kid, g)).json().data).toBeNull();
    const grown = await fan(fresh.key, 8603);
    expect((await mine(grown.token, g)).json().data.sponsor.name).toBe('Cerveja');
  });

  it('sem live_chat: 403; jogo que não existe: 404', async () => {
    const t = await tenantKey('chat-sp-nomod', ['core_data']);
    const g = await game(10);
    expect((await anon(t.key, g)).statusCode).toBe(403);
    const ok = await tenantKey('chat-sp-404', ['core_data', 'live_chat']);
    expect((await anon(ok.key, '0190f000-0000-7000-8000-000000000000')).statusCode).toBe(404);
  });

  it('impressões somam por patrocinador, sala e dia, e um patrocinador apagado não trava o lote', async () => {
    const t = await tenantKey('chat-sp-imp', ['core_data', 'live_chat']);
    const s = await sponsor(t.id, 'Marca', 'retail');
    const g = await game(10);
    const imp = new ChatSponsorImpressions(db, () => new Date('2026-12-02T12:00:00Z'));
    imp.add(t.id, s, g);
    imp.add(t.id, s, g);
    await imp.flush();
    imp.add(t.id, s, g);
    await imp.flush();
    await imp.flush();
    const [row] = await db.execute<{ impressions: number; surface: string; day: string }>(
      sql`select impressions::int as impressions, surface, day::text as day from engage.sponsor_impression_daily
          where tenant_id = ${t.id} and sponsor_id = ${s} and surface_id = ${g}`,
    );
    expect(row).toEqual({ impressions: 3, surface: 'chat_room', day: '2026-12-02' });

    // patrocinador apagado entre a contagem e a gravação: só a linha dele sai, o resto do lote grava
    const gone = await sponsor(t.id, 'Some', 'retail');
    imp.add(t.id, gone, g);
    imp.add(t.id, s, g);
    await db.execute(sql`delete from engage.sponsor where id = ${gone}`);
    await imp.flush();
    const [after] = await db.execute<{ impressions: number }>(
      sql`select impressions::int as impressions from engage.sponsor_impression_daily
          where tenant_id = ${t.id} and sponsor_id = ${s} and surface_id = ${g}`,
    );
    expect(after!.impressions).toBe(4);
  });

  it('a mesma pessoa conta uma impressão por sala e patrocinador na janela', async () => {
    clock = Date.now();
    const t = await tenantKey('chat-sp-dedupe', ['core_data', 'live_chat']);
    const s = await sponsor(t.id, 'Marca', 'retail');
    await sponsorship(t.id, s, 'tenant');
    const g = await game(10);
    const adult = await fan(t.key, 8701);
    for (let i = 0; i < 5; i++) expect((await mine(adult.token, g)).json().data.sponsor.id).toBe(s);
    await app.close();
    const [row] = await db.execute<{ impressions: number }>(
      sql`select impressions::int as impressions from engage.sponsor_impression_daily
          where tenant_id = ${t.id} and sponsor_id = ${s} and surface_id = ${g}`,
    );
    expect(row!.impressions).toBe(1);
  });
});
