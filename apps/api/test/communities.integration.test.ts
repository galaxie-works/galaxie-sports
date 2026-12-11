import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addScopeRule,
  demoteVolunteer,
  listCommunityMembers,
  promoteVolunteer,
  applySanction,
  closeDb,
  createDb,
  createInvite,
  decideJoinRequest,
  insertPost,
  listStaffFeed,
  listCommunities,
  listJoinRequests,
  flagChildSafety,
  pinPost,
  purgeCommunityContent,
  publishTerms,
  removeMember,
  removeScopeRule,
  runMigrations,
  setCommunitySuspended,
  setContentVisibility,
  readCommunity,
  ROOM_POLL_CHANNEL,
  updateCommunityConfig,
  type Database,
} from '@galaxie/db';
import { sql } from 'drizzle-orm';
import { addEntry, ensureWallet, getWallet, type TaskDeps } from '@galaxie/cosmos';
import { generateAdminKey, hashAdminKey } from '../src/admin/guard.js';
import { loadPlans } from '../src/admin/plans.js';
import { loadCatalog, moduleLimitDefs } from '@galaxie/billing';
import { FanTokenSigner } from '../src/engage/fan-token.js';
import { clocksFor } from '../src/engage/moderation-routes.js';
import { CommunityAutoPosts } from '../src/engage/community-auto-posts.js';
import { buildServer } from '../src/server.js';
import { checkPostPhoto, type PostPhotoCheckInput } from '../src/engage/community-post-photo.js';
import { CommunityCosmos } from '../src/engage/community-cosmos.js';
import {
  DEFAULT_MODERATION_CONFIG,
  readModerationCeiling,
  saveModerationConfig,
  type ModerationItem,
  type ModerationOutcome,
} from '@galaxie/cosmos';

/** Faixa do catálogo (`modules.yaml`, #1446): o teto de Comunidades de verdade, não um número do teste. */
const limitDef = moduleLimitDefs(loadCatalog())['communities.max_communities'];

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
const photoChecks: PostPhotoCheckInput[] = [];
/** Resposta do modelo de mentira das perguntas sugeridas pela Cosmos (#956) e os pedidos que ele recebeu. */
let triviaAnswer = '{}';
const triviaAsks: string[] = [];
const triviaClient: NonNullable<TaskDeps['client']> = {
  provider: 'fake',
  async complete(req) {
    triviaAsks.push(req.messages.map((m) => JSON.stringify(m.content)).join('\n'));
    return {
      text: triviaAnswer,
      usage: { inputTokens: 800, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 300 },
      final: true,
      finishReason: 'stop',
      provider: 'fake',
      model: req.model,
    };
  },
  stream() {
    throw new Error('não usado');
  },
};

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
    // a foto do post de membro: o teste roda a moderação na mão, com fetch e decisão falsos
    communityPhotoCheck: async (_db, input) => {
      photoChecks.push(input);
    },
    triviaCosmos: { env: { COSMOS_ANTHROPIC_API_KEY: 'k' }, client: triviaClient },
    admin: { keyHashes: [hashAdminKey(ADMIN_KEY)], ipAllowlist: ['10.0.0.0/8'], plans: loadPlans() },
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

/** Muda o tenant pelo painel, que renova os direitos e a memória do cliente (mesmo sem mudar nada). */
async function patchTenant(id: string, payload: Record<string, unknown>): Promise<void> {
  const res = await app.inject({
    method: 'PATCH',
    url: `/internal/admin/tenants/${id}`,
    remoteAddress: '10.1.2.3',
    headers: { 'x-galaxie-admin-key': ADMIN_KEY },
    payload,
  });
  expect(res.statusCode).toBe(200);
}

let fanSeq = 0;
const fan = async (key: string, ageBand = '18plus') => {
  fanSeq += 1;
  const res = await app.inject({
    method: 'POST',
    url: '/v1/fans/tokens',
    headers: { 'x-galaxie-key': key },
    payload: {
      externalAccountId: `acc_${fanSeq}`,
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

async function sportSlug(): Promise<string> {
  const [row] = await db.execute<{ slug: string }>(
    sql`insert into core.sport (slug, name) values ('football', '{"pt-BR":"Futebol","en":"Football"}')
        on conflict (slug) do update set slug = excluded.slug returning slug`,
  );
  return row!.slug;
}

/** Campeonato com temporada atual e `teams` times jogando nela. */
async function league(slug: string, teams: string[]): Promise<{ id: string; teamIds: string[] }> {
  const sport = await sportSlug();
  const [c] = await db.execute<{ id: string }>(
    sql`insert into core.competition (sport, slug, name, type) values (${sport}, ${slug}, ${slug}, 'league') returning id`,
  );
  const [s] = await db.execute<{ id: string }>(
    sql`insert into core.season (competition_id, label, year, current) values (${c!.id}, '2026', 2026, true) returning id`,
  );
  const teamIds: string[] = [];
  for (const name of teams) {
    const [p] = await db.execute<{ id: string }>(
      sql`insert into core.participant (sport, kind, name) values (${sport}, 'club', ${name}) returning id`,
    );
    teamIds.push(p!.id);
  }
  for (let i = 0; i + 1 < teamIds.length; i += 2) {
    const [e] = await db.execute<{ id: string }>(
      sql`insert into core.event (sport, competition_id, season_id, starts_at, ends_at_expected, status)
          values (${sport}, ${c!.id}, ${s!.id}, now(), now() + interval '2 hours', 'scheduled') returning id`,
    );
    await db.execute(
      sql`insert into core.event_participant (event_id, participant_id, side)
          values (${e!.id}, ${teamIds[i]}, 'home'), (${e!.id}, ${teamIds[i + 1]}, 'away')`,
    );
  }
  return { id: c!.id, teamIds };
}

const get = (token: string, url: string) =>
  app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
const post = (token: string, url: string, payload?: object) =>
  app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload: payload ?? {} });

describe('Comunidades por escopo (#939)', () => {
  it('ligar "todos os times do campeonato" cria uma Comunidade por time, em ordem alfabética, sem duplicar', async () => {
    const t = await tenantKey('com-a', ['core_data', 'communities']);
    const lg = await league('liga-a', ['Zeta FC', 'Alfa FC', 'Meio FC', 'Beta FC']);
    const first = await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition_participants',
      target: lg.id,
      actor: 'tenant:ops@cliente',
    });
    expect(first.created).toBe(4);
    // repetir a regra não cria nada
    const again = await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition_participants',
      target: lg.id,
      actor: 'tenant:ops@cliente',
    });
    expect(again).toMatchObject({ created: 0, archived: 0, reactivated: 0 });
    // o time sozinho, por outra regra, cai na mesma Comunidade (uma por Âncora)
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'participant',
      target: lg.teamIds[0]!,
      actor: 'tenant:x',
    });
    const all = await listCommunities(db, t.id);
    expect(all.map((c) => c.name)).toEqual(['Alfa FC', 'Beta FC', 'Meio FC', 'Zeta FC']);

    const f = await fan(t.key);
    const res = await get(f.token, '/v1/communities');
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-robots-tag']).toContain('noindex');
    expect(res.json().data.map((c: { name: string }) => c.name)).toEqual([
      'Alfa FC',
      'Beta FC',
      'Meio FC',
      'Zeta FC',
    ]);
  });

  it('o banco recusa a segunda Comunidade da mesma Âncora', async () => {
    const t = await tenantKey('com-b', ['core_data', 'communities']);
    const sport = await sportSlug();
    await db.execute(
      sql`insert into community.community (tenant_id, anchor_type, anchor_id) values (${t.id}, 'sport', ${sport})`,
    );
    await expect(
      db.execute(
        sql`insert into community.community (tenant_id, anchor_type, anchor_id) values (${t.id}, 'sport', ${sport})`,
      ),
    ).rejects.toThrow();
  });

  it('respeita o teto do tenant e arquiva ao sair do escopo, sem apagar', async () => {
    const t = await tenantKey('com-c', ['core_data', 'communities']);
    await db.execute(
      sql`insert into api.tenant_module_limit (tenant_id, key, value, updated_by)
          values (${t.id}, 'communities.max_communities', 2, 'admin')`,
    );
    const lg = await league('liga-c', ['A', 'B', 'C', 'D']);
    const r = await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition_participants',
      target: lg.id,
      actor: 'tenant:x',
    });
    expect(r.created).toBe(2);
    expect(r.overLimit).toHaveLength(2);
    const [rule] = await db.execute<{ id: string }>(
      sql`select id from community.scope_rule where tenant_id = ${t.id}`,
    );
    const out = await removeScopeRule(db, { limitDef, tenantId: t.id, ruleId: rule!.id, actor: 'tenant:x' });
    expect(out.archived).toBe(2);
    const rows = await listCommunities(db, t.id);
    expect(rows.map((c) => c.state)).toEqual(['archived', 'archived']);
  });

  it('alvo que não existe é recusado', async () => {
    const t = await tenantKey('com-d', ['core_data', 'communities']);
    await expect(
      addScopeRule(db, {
        limitDef,
        tenantId: t.id,
        kind: 'competition',
        target: '00000000-0000-7000-8000-000000000000',
        actor: 'tenant:x',
      }),
    ).rejects.toMatchObject({ code: 'invalid_target' });
  });
});

describe('Entrada do torcedor (#939)', () => {
  async function setup(slug: string) {
    const t = await tenantKey(slug, ['core_data', 'communities']);
    const lg = await league(`liga-${slug}`, ['Time 1', 'Time 2']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [c] = await listCommunities(db, t.id);
    return { t, c: c! };
  }

  it('aberta: entra, aparece como membro e sai', async () => {
    const { t, c } = await setup('com-open');
    const f = await fan(t.key);
    const join = await post(f.token, `/v1/communities/${c.id}/join`);
    expect(join.statusCode).toBe(200);
    expect(join.json().data.result).toBe('joined');
    const again = await post(f.token, `/v1/communities/${c.id}/join`);
    expect(again.json().data.result).toBe('already_member');
    const detail = await get(f.token, `/v1/communities/${c.id}`);
    expect(detail.json().data).toMatchObject({ members: 1, me: { membership: 'active' } });
    expect((await post(f.token, `/v1/communities/${c.id}/leave`)).statusCode).toBe(204);
    const after = await get(f.token, `/v1/communities/${c.id}`);
    expect(after.json().data).toMatchObject({ members: 0, me: { membership: 'left' } });
  });

  it('lista de membros (#1029): só para membros, só adultos, foto só pública e liberada, em páginas', async () => {
    const { t, c } = await setup('com-members');
    const adults = [await fan(t.key), await fan(t.key), await fan(t.key)];
    const teen = await fan(t.key, '13_17');
    const outsider = await fan(t.key);
    for (const f of adults)
      expect((await post(f.token, `/v1/communities/${c.id}/join`)).statusCode).toBe(200);
    // o menor entra direto no banco: a ficha do país pode barrar a entrada pela rota, e a lista é o que importa aqui
    await db.execute(
      sql`insert into community.membership (tenant_id, community_id, profile_id) values (${t.id}, ${c.id}, ${teen.profileId})`,
    );
    await db.execute(
      sql`update fan.profile set avatar_url = 'https://img.example.com/a.png', avatar_status = 'visible', visibility = '{"avatar":"public"}' where id = ${adults[0]!.profileId}`,
    );
    await db.execute(
      sql`update fan.profile set avatar_url = 'https://img.example.com/b.png', avatar_status = 'visible' where id = ${adults[1]!.profileId}`,
    );
    const denied = await get(outsider.token, `/v1/communities/${c.id}/members`);
    expect(denied.statusCode).toBe(409);
    const first = await get(adults[0]!.token, `/v1/communities/${c.id}/members?limit=2`);
    expect(first.statusCode).toBe(200);
    const body = first.json();
    expect(body.total).toBe(4);
    expect(body.data).toHaveLength(2);
    expect(body.next).not.toBeNull();
    const second = await get(adults[0]!.token, `/v1/communities/${c.id}/members?limit=2&cursor=${body.next}`);
    const all = [...body.data, ...second.json().data] as { profile_id: string; avatar_url: string | null }[];
    expect(second.json().next).toBeNull();
    expect(all.map((m) => m.profile_id).sort()).toEqual(adults.map((a) => a.profileId).sort());
    expect(all.find((m) => m.profile_id === adults[0]!.profileId)!.avatar_url).toBe(
      'https://img.example.com/a.png',
    );
    // foto liberada, mas não pública: não sai
    expect(all.find((m) => m.profile_id === adults[1]!.profileId)!.avatar_url).toBeNull();
    expect((await get(adults[0]!.token, `/v1/communities/${c.id}/members?cursor=xx`)).statusCode).toBe(400);
  });

  it('13 a 17 entra (lê e reage, sem escrever)', async () => {
    const { t, c } = await setup('com-teen');
    const f = await fan(t.key, '13_17');
    const join = await post(f.token, `/v1/communities/${c.id}/join`);
    expect([200, 403]).toContain(join.statusCode);
    // na ficha padrão do Brasil, 13 a 17 com estimativa lê; se a ficha pedir autorização, o portão responde 403
    if (join.statusCode === 200) expect(join.json().data.result).toBe('joined');
  });

  it('com termos: exige o Aceite da versão em vigor e pede de novo na versão nova', async () => {
    const { t, c } = await setup('com-terms');
    const v1 = await publishTerms(db, {
      tenantId: t.id,
      communityId: c.id,
      body: { pt: 'Regras v1', es: 'Reglas v1', en: 'Rules v1' },
      actor: 'tenant:x',
    });
    const f = await fan(t.key);
    const refused = await post(f.token, `/v1/communities/${c.id}/join`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().errors[0].message).toBe('terms_required');
    const terms = await get(f.token, `/v1/communities/${c.id}/terms/${v1}`);
    expect(terms.json().data.text).toBe('Regras v1');
    const ok = await post(f.token, `/v1/communities/${c.id}/join`, { accepted_terms_version: v1 });
    expect(ok.json().data.result).toBe('joined');

    const v2 = await publishTerms(db, {
      tenantId: t.id,
      communityId: c.id,
      body: { pt: 'Regras v2', es: 'Reglas v2', en: 'Rules v2' },
      actor: 'tenant:x',
    });
    const before = await get(f.token, `/v1/communities/${c.id}`);
    expect(before.json().data.me).toMatchObject({ membership: 'active', needs_acceptance: true });
    expect((await post(f.token, `/v1/communities/${c.id}/accept`, { version: v1 })).statusCode).toBe(404);
    expect((await post(f.token, `/v1/communities/${c.id}/accept`, { version: v2 })).statusCode).toBe(204);
    const after = await get(f.token, `/v1/communities/${c.id}`);
    expect(after.json().data.me).toMatchObject({ accepted_terms_version: v2, needs_acceptance: false });
  });

  it('com aprovação: abre pedido, e a equipe aprova', async () => {
    const { t, c } = await setup('com-approval');
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: c.version,
      patch: { joinMode: 'approval' },
    });
    const f = await fan(t.key);
    expect((await post(f.token, `/v1/communities/${c.id}/join`)).json().data.result).toBe('requested');
    expect((await post(f.token, `/v1/communities/${c.id}/join`)).json().data.result).toBe(
      'already_requested',
    );
    // termos publicados com o pedido aberto: o Aceite novo fica gravado mesmo sem mudar o pedido
    const v1 = await publishTerms(db, {
      tenantId: t.id,
      communityId: c.id,
      body: { pt: 'Regras', es: 'Reglas', en: 'Rules' },
      actor: 'tenant:x',
    });
    expect(
      (await post(f.token, `/v1/communities/${c.id}/join`, { accepted_terms_version: v1 })).json().data
        .result,
    ).toBe('already_requested');
    const [req] = await listJoinRequests(db, t.id, c.id);
    expect(req?.profileId).toBe(f.profileId);
    expect(
      await decideJoinRequest(db, {
        tenantId: t.id,
        requestId: req!.id,
        approve: true,
        actor: 'tenant:x',
        now: new Date(),
      }),
    ).toBe(true);
    expect((await get(f.token, `/v1/communities/${c.id}`)).json().data.me).toMatchObject({
      membership: 'active',
      needs_acceptance: false,
    });
  });

  it('fechada: só com convite; quem foi tirado volta só com convite', async () => {
    const { t, c } = await setup('com-closed');
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: c.version,
      patch: { joinMode: 'closed' },
    });
    const f = await fan(t.key);
    const no = await post(f.token, `/v1/communities/${c.id}/join`);
    expect(no.json().errors[0].message).toBe('invite_required');
    const bad = await post(f.token, `/v1/communities/${c.id}/join`, { invite_code: 'codigo-errado-123' });
    expect(bad.json().errors[0].message).toBe('invite_invalid');
    const inv = await createInvite(db, { tenantId: t.id, communityId: c.id, actor: 'tenant:x', maxUses: 2 });
    expect(
      (await post(f.token, `/v1/communities/${c.id}/join`, { invite_code: inv.code })).json().data.result,
    ).toBe('joined');

    expect(
      await removeMember(db, {
        tenantId: t.id,
        communityId: c.id,
        profileId: f.profileId,
        actor: 'tenant:x',
        now: new Date(),
      }),
    ).toBe(true);
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: c.version + 1,
      patch: { joinMode: 'open' },
    });
    const removed = await post(f.token, `/v1/communities/${c.id}/join`);
    expect(removed.json().errors[0].message).toBe('removed');
    expect(
      (await post(f.token, `/v1/communities/${c.id}/join`, { invite_code: inv.code })).json().data.result,
    ).toBe('joined');
    // o convite esgotou (2 usos)
    const g = await fan(t.key);
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: c.version + 2,
      patch: { joinMode: 'closed' },
    });
    expect(
      (await post(g.token, `/v1/communities/${c.id}/join`, { invite_code: inv.code })).json().errors[0]
        .message,
    ).toBe('invite_invalid');
  });

  it('suspensa pela Galaxie some para o torcedor', async () => {
    const { t, c } = await setup('com-susp');
    const f = await fan(t.key);
    expect(
      await setCommunitySuspended(db, { tenantId: t.id, id: c.id, suspended: true, actor: 'galaxie:1' }),
    ).toBe('suspended');
    expect((await get(f.token, `/v1/communities/${c.id}`)).statusCode).toBe(404);
    expect((await get(f.token, '/v1/communities')).json().data).toEqual([]);
    expect(
      await setCommunitySuspended(db, { tenantId: t.id, id: c.id, suspended: false, actor: 'galaxie:1' }),
    ).toBe('active');
  });

  it('outro cliente não vê nem entra na Comunidade', async () => {
    const { c } = await setup('com-own');
    const other = await tenantKey('com-other', ['core_data', 'communities']);
    const f = await fan(other.key);
    expect((await get(f.token, `/v1/communities/${c.id}`)).statusCode).toBe(404);
    expect((await post(f.token, `/v1/communities/${c.id}/join`)).statusCode).toBe(404);
  });

  it('sem o módulo, 403', async () => {
    const t = await tenantKey('com-nomod', ['core_data', 'live_chat']);
    const f = await fan(t.key);
    const res = await get(f.token, '/v1/communities');
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('MODULE_NOT_IN_PLAN');
  });

  it('sem token, nada aparece', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/communities' });
    expect(res.statusCode).toBe(401);
  });
});

describe('Feed da Comunidade (#946)', () => {
  async function member(slug: string) {
    const t = await tenantKey(slug, ['core_data', 'communities']);
    const lg = await league(`liga-${slug}`, ['Time A', 'Time B']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [c] = await listCommunities(db, t.id);
    const adult = await fan(t.key);
    expect((await post(adult.token, `/v1/communities/${c!.id}/join`)).statusCode).toBe(200);
    return { t, c: c!, adult, teamId: lg.teamIds[0]! };
  }
  const wait = () => new Promise((r) => setTimeout(r, 0));

  it('membro publica com card anexado, comenta e curte; quem não é membro não vê', async () => {
    const { t, c, adult, teamId } = await member('feed-a');
    const created = await post(adult.token, `/v1/communities/${c.id}/posts`, {
      body: 'Que jogo ontem!',
      attachment: { type: 'participant', id: teamId },
    });
    expect(created.statusCode).toBe(201);
    const p = created.json().data;
    expect(p).toMatchObject({
      status: 'published',
      author: { kind: 'member' },
      attachment: { type: 'participant' },
    });

    const reader = await fan(t.key);
    expect((await get(reader.token, `/v1/communities/${c.id}/posts`)).json().errors[0].message).toBe(
      'not_member',
    );
    await post(reader.token, `/v1/communities/${c.id}/join`);
    const feed = await get(reader.token, `/v1/communities/${c.id}/posts`);
    expect(feed.statusCode).toBe(200);
    expect(feed.json().data.posts.map((x: { id: string }) => x.id)).toEqual([p.id]);

    const liked = await app.inject({
      method: 'PUT',
      url: `/v1/posts/${p.id}/like`,
      headers: { authorization: `Bearer ${reader.token}` },
    });
    expect(liked.json().data).toEqual({ liked: true, likes: 1 });
    const again = await app.inject({
      method: 'PUT',
      url: `/v1/posts/${p.id}/like`,
      headers: { authorization: `Bearer ${reader.token}` },
    });
    expect(again.json().data.likes).toBe(1);

    const cm = await post(reader.token, `/v1/posts/${p.id}/comments`, { body: 'Demais' });
    expect(cm.statusCode).toBe(201);
    const list = await get(adult.token, `/v1/posts/${p.id}/comments`);
    expect(list.json().data.map((x: { body: string }) => x.body)).toEqual(['Demais']);
    const after = (await get(adult.token, `/v1/communities/${c.id}/posts`)).json().data.posts[0];
    expect(after).toMatchObject({ likes: 1, comments: 1, liked_by_me: false });
  });

  it('13 a 17 lê e curte, mas não escreve', async () => {
    const { t, c, adult } = await member('feed-teen');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Olá' })).json().data;
    const teen = await fan(t.key, '13_17');
    const join = await post(teen.token, `/v1/communities/${c.id}/join`);
    if (join.statusCode !== 200) return; // ficha do país pede autorização: o portão já barra a leitura
    expect((await get(teen.token, `/v1/communities/${c.id}/posts`)).statusCode).toBe(200);
    const write = await post(teen.token, `/v1/communities/${c.id}/posts`, { body: 'Oi' });
    expect(write.statusCode).toBe(403);
    const like = await app.inject({
      method: 'PUT',
      url: `/v1/posts/${p.id}/like`,
      headers: { authorization: `Bearer ${teen.token}` },
    });
    expect(like.statusCode).toBe(200);
  });

  it('post de membro desligado e termos novos barram a escrita', async () => {
    const { t, c, adult } = await member('feed-off');
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: c.version,
      patch: { memberPosts: false },
    });
    const off = await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Oi' });
    expect(off.json().errors[0].message).toBe('member_posts_off');
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: c.version + 1,
      patch: { memberPosts: true },
    });
    await publishTerms(db, {
      tenantId: t.id,
      communityId: c.id,
      body: { pt: 'R', es: 'R', en: 'R' },
      actor: 'tenant:x',
    });
    const terms = await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Oi' });
    expect(terms.json().errors[0].message).toBe('terms_required');
  });

  it('console: a equipe vê todas as visibilidades, fixados primeiro, e o tirado do ar some para o torcedor', async () => {
    const { t, c, adult: a } = await member('feed-console');
    const pa = (await post(a.token, `/v1/communities/${c.id}/posts`, { body: 'Post do membro' })).json().data;
    const staff = await insertPost(db, {
      tenantId: t.id,
      communityId: c.id,
      author: 'staff',
      profileId: null,
      staffBy: 'panel:1',
      body: 'Aviso com foto',
      attachment: null,
      photoUrl: 'https://assets.example/community/x.webp',
      visibility: 'public',
      flags: [],
      purgeAt: new Date(Date.now() + 86_400_000),
    });
    expect(await pinPost(db, { tenantId: t.id, postId: staff.id, pinned: true, actor: 'panel:1' })).toBe(
      true,
    );
    expect(
      await setContentVisibility(db, {
        tenantId: t.id,
        kind: 'post',
        id: pa.id,
        visibility: 'hidden',
        actor: 'panel:1',
      }),
    ).toBe(true);
    const rows = await listStaffFeed(db, { tenantId: t.id, communityId: c.id, limit: 10, now: new Date() });
    expect(rows.map((r) => [r.id, r.visibility, r.pinned])).toEqual([
      [staff.id, 'public', true],
      [pa.id, 'hidden', false],
    ]);
    expect(rows[0]!.photoUrl).toBe('https://assets.example/community/x.webp');
    // outro cliente não vê nada desta Comunidade
    const other = await tenantKey('feed-console-b', ['core_data', 'communities']);
    expect(
      await listStaffFeed(db, { tenantId: other.id, communityId: c.id, limit: 10, now: new Date() }),
    ).toEqual([]);
    const fanView = (await get(a.token, `/v1/communities/${c.id}/posts`)).json().data;
    expect(fanView.pinned.map((x: { id: string }) => x.id)).toEqual([staff.id]);
    expect(fanView.posts).toEqual([]);
  });

  it('foto de membro: só com a Comunidade ligada; pendente só o autor vê; liberada aparece para todos', async () => {
    const { t, c, adult: a } = await member('feed-photo');
    const b = await fan(t.key);
    await post(b.token, `/v1/communities/${c.id}/join`);
    const url = 'https://cdn.cliente.example/fotos/1.jpg';
    // desligada por padrão
    const off = await post(a.token, `/v1/communities/${c.id}/posts`, { body: 'Com foto', photo_url: url });
    expect(off.statusCode).toBe(400);
    expect((await get(a.token, `/v1/communities/${c.id}`)).json().data.features.member_photos).toBe(false);
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: (await readCommunity(db, t.id, c.id))!.version,
      patch: { memberPhotos: true },
    });
    expect((await get(a.token, `/v1/communities/${c.id}`)).json().data.features.member_photos).toBe(true);
    // só HTTPS
    expect(
      (
        await post(a.token, `/v1/communities/${c.id}/posts`, {
          body: 'x',
          photo_url: 'http://a.example/1.jpg',
        })
      ).statusCode,
    ).toBe(400);
    photoChecks.length = 0;
    const created = await post(a.token, `/v1/communities/${c.id}/posts`, {
      body: 'Com foto',
      photo_url: url,
    });
    expect(created.statusCode).toBe(201);
    const p = created.json().data;
    expect(p.photo_url).toBe(url); // o autor vê a pendente
    expect(photoChecks).toHaveLength(1);
    const photoOf = async (token: string) =>
      (await get(token, `/v1/communities/${c.id}/posts`))
        .json()
        .data.posts.find((x: { id: string }) => x.id === p.id).photo_url;
    expect(await photoOf(b.token)).toBeNull();
    // a moderação segura sem caso: fica pendente (a varredura tenta de novo)
    const fetchOk = (async () => new Response(new Uint8Array([1, 2, 3]))) as never;
    expect(
      await checkPostPhoto(db, photoChecks[0]!, {
        fetch: fetchOk,
        screen: null,
        moderate: async () => ({ visible: false, caseId: null }) as never,
      }),
    ).toBeNull();
    expect(await photoOf(b.token)).toBeNull();
    // liberada: aparece para todos, e uma segunda decisão não muda nada
    expect(
      await checkPostPhoto(db, photoChecks[0]!, {
        fetch: fetchOk,
        screen: null,
        moderate: async () => ({ visible: true, caseId: null }) as never,
      }),
    ).toBe('visible');
    expect(await photoOf(b.token)).toBe(url);
    expect(await checkPostPhoto(db, photoChecks[0]!, { fetch: fetchOk, screen: null })).toBeNull();
    // na visão da equipe, a foto e o estado
    const staffRows = await listStaffFeed(db, {
      tenantId: t.id,
      communityId: c.id,
      limit: 10,
      now: new Date(),
    });
    expect(staffRows.find((r) => r.id === p.id)!.memberPhoto).toEqual({ url, status: 'visible' });
  });

  it('punição com escopo de Comunidade: vale nesta e não na outra; Expulsão também barra (#951)', async () => {
    const { t, c, adult: a } = await member('feed-sanction');
    const sanction = (level: 'mute' | 'expulsion', scope: 'place' | 'community', scopeId: string) =>
      applySanction(db, {
        tenantId: t.id,
        profileId: a.profileId,
        accountId: null,
        level,
        hidden: false,
        scope,
        scopeId,
        reason: 'teste',
        caseId: null,
        actor: { id: 'user:mod1', kind: 'person' },
        endsAt: level === 'mute' ? new Date(Date.now() + 3_600_000) : null,
        clocks: {
          contentPurgeAt: new Date(Date.now() + 86_400_000),
          decisionPurgeAt: new Date(Date.now() + 86_400_000),
        },
      });
    const write = (body: string) => post(a.token, `/v1/communities/${c.id}/posts`, { body });
    // silêncio no lugar de outra Comunidade (ou de uma sala) não vale aqui
    const other = await sanction('mute', 'place', '00000000-0000-7000-8000-00000000abcd');
    expect((await write('Pode')).statusCode).toBe(201);
    // o silêncio que a fila grava no lugar desta Comunidade barra
    const muted = await sanction('mute', 'place', c.id);
    const refused = await write('Não pode');
    expect(refused.statusCode).toBe(409);
    expect(refused.json().errors[0].message).toBe('sanctioned');
    await db.execute(
      sql`update engage.moderation_sanction set revoked_at = now() where id in (${other.id}, ${muted.id})`,
    );
    await new Promise((r) => setTimeout(r, 10_100)); // intervalo entre envios
    expect((await write('Pode de novo')).statusCode).toBe(201);
    await sanction('expulsion', 'community', c.id);
    expect((await write('Expulso')).json().errors[0].message).toBe('sanctioned');
  });

  it('Voluntário: só membro adulto, escopo por Comunidade, rebaixar tira a Comunidade e depois o cargo (#951)', async () => {
    const { t, c, adult: a } = await member('feed-volunteer');
    const teen = await fan(t.key, '13_17');
    // direto no banco: a ficha do país pode pedir autorização e o portão barrar a entrada pela rota
    await db.execute(
      sql`insert into community.membership (tenant_id, community_id, profile_id) values (${t.id}, ${c.id}, ${teen.profileId})
          on conflict do nothing`,
    );
    const outsider = await fan(t.key);
    const args = (profileId: string) => ({ tenantId: t.id, communityId: c.id, profileId, actor: 'panel:1' });
    await expect(promoteVolunteer(db, args(outsider.profileId))).rejects.toMatchObject({
      code: 'not_member',
    });
    await expect(promoteVolunteer(db, args(teen.profileId))).rejects.toMatchObject({ code: 'not_adult' });
    await promoteVolunteer(db, args(a.profileId));
    await promoteVolunteer(db, args(a.profileId)); // de novo não muda nada
    const scopeOf = async () =>
      (
        await db.execute<{ role: string; scope: { communities: string[] } }>(
          sql`select role, scope from api.tenant_member where tenant_id = ${t.id} and profile_id = ${a.profileId}`,
        )
      )[0];
    expect(await scopeOf()).toEqual({ role: 'volunteer', scope: { communities: [c.id] } });
    const rows = await listCommunityMembers(db, { tenantId: t.id, communityId: c.id, limit: 10 });
    expect(rows.find((r) => r.profileId === a.profileId)!.volunteer).toBe(true);
    expect(rows.find((r) => r.profileId === teen.profileId)!.volunteer).toBe(false);
    expect(
      (await listCommunityMembers(db, { tenantId: t.id, communityId: c.id, search: 'zzz-nada', limit: 10 }))
        .length,
    ).toBe(0);
    await demoteVolunteer(db, args(a.profileId));
    expect(await scopeOf()).toBeUndefined();
    await expect(demoteVolunteer(db, args(a.profileId))).rejects.toMatchObject({ code: 'not_volunteer' });
    const events = await db.execute<{ action: string }>(
      sql`select action from api.tenant_member_event where tenant_id = ${t.id} order by id`,
    );
    expect(events.map((e) => e.action)).toEqual(['invited', 'removed']);
  });

  it('Voluntário no widget: esconde post e comentário, silencia até 1 h, só na Comunidade do escopo (#951)', async () => {
    const { t, c, adult: a } = await member('feed-vol-widget');
    const v = await fan(t.key);
    const b = await fan(t.key);
    await post(v.token, `/v1/communities/${c.id}/join`);
    await post(b.token, `/v1/communities/${c.id}/join`);
    // sem cargo: nada a moderar
    const before = await get(v.token, `/v1/communities/${c.id}/moderation/me`);
    expect(before.json().data).toEqual({ role: null, hide: false, mute_max_minutes: null });
    const pb = (await post(b.token, `/v1/communities/${c.id}/posts`, { body: 'Post de B' })).json().data;
    const denied = await post(v.token, `/v1/posts/${pb.id}/hide`);
    expect(denied.statusCode).toBe(409);
    expect(denied.json().errors[0].path).toBe('refusal');
    expect(denied.json().errors[0].message).toBe('not_moderator');
    await promoteVolunteer(db, {
      tenantId: t.id,
      communityId: c.id,
      profileId: v.profileId,
      actor: 'panel:1',
    });
    expect((await get(v.token, `/v1/communities/${c.id}/moderation/me`)).json().data).toEqual({
      role: 'volunteer',
      hide: true,
      mute_max_minutes: 60,
    });
    // esconder o post de B: some do Feed de A e fica na auditoria
    expect((await post(v.token, `/v1/posts/${pb.id}/hide`)).statusCode).toBe(200);
    const feedA = (await get(a.token, `/v1/communities/${c.id}/posts`)).json().data.posts;
    expect(feedA.map((x: { id: string }) => x.id)).not.toContain(pb.id);
    // comentário de A num post de V
    const pv = (await post(v.token, `/v1/communities/${c.id}/posts`, { body: 'Post do Voluntário' })).json()
      .data;
    const ca = (await post(a.token, `/v1/posts/${pv.id}/comments`, { body: 'Comentário de A' })).json().data;
    expect((await post(v.token, `/v1/comments/${ca.id}/hide`)).statusCode).toBe(200);
    const comments = (await get(b.token, `/v1/posts/${pv.id}/comments`)).json().data;
    expect(comments.map((x: { id: string }) => x.id)).not.toContain(ca.id);
    const audits = await db.execute<{ action: string; actor: string; subject_profile_id: string }>(
      sql`select action, actor, subject_profile_id from engage.moderation_audit where tenant_id = ${t.id} and action = 'hide'`,
    );
    expect(audits.map((x) => x.subject_profile_id).sort()).toEqual([a.profileId, b.profileId].sort());
    expect(audits.every((x) => x.actor === `fan:${v.profileId}`)).toBe(true);
    // post da equipe fica com o console
    const staff = await insertPost(db, {
      tenantId: t.id,
      communityId: c.id,
      author: 'staff',
      profileId: null,
      staffBy: 'panel:1',
      body: 'Aviso da equipe',
      attachment: null,
      visibility: 'public',
      flags: [],
      purgeAt: new Date(Date.now() + 86_400_000),
    });
    expect((await post(v.token, `/v1/posts/${staff.id}/hide`)).json().errors[0].message).toBe('staff_target');
    // silêncio: 2 h passa do teto; 60 min vale e barra o texto de B nesta Comunidade
    expect(
      (await post(v.token, `/v1/communities/${c.id}/members/${b.profileId}/mute`, { minutes: 120 }))
        .statusCode,
    ).toBe(400);
    const muted = await post(v.token, `/v1/communities/${c.id}/members/${b.profileId}/mute`, { minutes: 60 });
    expect(muted.statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 10_100)); // intervalo entre envios do mesmo torcedor
    const blocked = await post(b.token, `/v1/communities/${c.id}/posts`, { body: 'B tenta de novo' });
    expect(blocked.json().errors[0].message).toBe('sanctioned');
    const [s] = await db.execute<{ scope: string; scope_id: string; decided_by: string; minutes: number }>(
      sql`select scope, scope_id, decided_by, extract(epoch from ends_at - starts_at)::int / 60 as minutes
          from engage.moderation_sanction where tenant_id = ${t.id} and profile_id = ${b.profileId}`,
    );
    expect(s).toMatchObject({
      scope: 'place',
      scope_id: c.id,
      decided_by: `fan:${v.profileId}`,
      minutes: 60,
    });
    // não silencia a si mesmo nem quem tem cargo
    expect(
      (await post(v.token, `/v1/communities/${c.id}/members/${v.profileId}/mute`, { minutes: 5 })).json()
        .errors[0].message,
    ).toBe('staff_target');
    // outra Comunidade, fora do escopo: nada
    await db.execute(
      sql`update api.tenant_member set scope = ${JSON.stringify({ communities: [randomUUID()] })}::jsonb
          where tenant_id = ${t.id} and profile_id = ${v.profileId}`,
    );
    expect((await get(v.token, `/v1/communities/${c.id}/moderation/me`)).json().data).toMatchObject({
      hide: false,
      mute_max_minutes: null,
    });
    expect((await post(v.token, `/v1/posts/${pv.id}/hide`)).json().errors[0].message).toBe('not_moderator');
  });

  it('bloqueio vale nos dois sentidos: Feed, comentários, contadores e acesso pelo id', async () => {
    const { t, c, adult: a } = await member('feed-block');
    const b = await fan(t.key);
    await post(b.token, `/v1/communities/${c.id}/join`);
    const pa = (await post(a.token, `/v1/communities/${c.id}/posts`, { body: 'Post de A' })).json().data;
    const pb = (await post(b.token, `/v1/communities/${c.id}/posts`, { body: 'Post de B' })).json().data;
    const staff = await insertPost(db, {
      tenantId: t.id,
      communityId: c.id,
      author: 'staff',
      profileId: null,
      staffBy: 'panel:1',
      body: 'Aviso da equipe',
      attachment: null,
      visibility: 'public',
      flags: [],
      purgeAt: new Date(Date.now() + 86_400_000),
    });
    await new Promise((r) => setTimeout(r, 10_100)); // intervalo entre envios do mesmo torcedor
    expect((await post(b.token, `/v1/posts/${pa.id}/comments`, { body: 'B comenta em A' })).statusCode).toBe(
      201,
    );
    expect((await post(a.token, `/v1/posts/${pb.id}/comments`, { body: 'A comenta em B' })).statusCode).toBe(
      201,
    );
    const ids = async (token: string) =>
      (await get(token, `/v1/communities/${c.id}/posts`))
        .json()
        .data.posts.map((x: { id: string }) => x.id)
        .sort();
    // antes do bloqueio, cada um vê tudo
    expect(await ids(a.token)).toEqual([pa.id, pb.id, staff.id].sort());
    expect((await get(a.token, `/v1/posts/${pa.id}/comments`)).json().data).toHaveLength(1);

    const blocked = await app.inject({
      method: 'PUT',
      url: `/v1/fans/me/blocks/${b.profileId}`,
      headers: { authorization: `Bearer ${a.token}` },
    });
    expect(blocked.statusCode).toBe(204);

    // quem bloqueou (A) e quem foi bloqueado (B) não se veem; o post da equipe continua para os dois
    expect(await ids(a.token)).toEqual([pa.id, staff.id].sort());
    expect(await ids(b.token)).toEqual([pb.id, staff.id].sort());
    expect((await get(a.token, `/v1/posts/${pa.id}/comments`)).json().data).toEqual([]);
    const mineForA = (await get(a.token, `/v1/communities/${c.id}/posts`))
      .json()
      .data.posts.find((x: { id: string }) => x.id === pa.id);
    expect(mineForA.comments).toBe(0);
    // pelo id, o post do outro não abre comentário nem curtida
    expect((await get(b.token, `/v1/posts/${pa.id}/comments`)).statusCode).toBe(404);
    expect((await post(b.token, `/v1/posts/${pa.id}/comments`, { body: 'oi' })).statusCode).toBe(404);
    const like = await app.inject({
      method: 'PUT',
      url: `/v1/posts/${pa.id}/like`,
      headers: { authorization: `Bearer ${b.token}` },
    });
    expect(like.statusCode).toBe(404);
  }, 30_000);

  it('suspeita de abuso infantil tira o post do ar e o expurgo não apaga durante a guarda (#1289)', async () => {
    const { t, c, adult } = await member('feed-hold');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Post denunciado' })).json()
      .data;
    const reporter = await fan(t.key);
    await post(reporter.token, `/v1/communities/${c.id}/join`);
    const report = await post(reporter.token, '/v1/moderation/reports', {
      targetType: 'post',
      targetId: p.id,
      targetProfileId: adult.profileId,
      module: 'communities',
      community: c.id,
      reason: 'sexual',
    });
    expect(report.statusCode).toBe(201);
    const now = new Date();
    const until = new Date(now.getTime() + 365 * 86_400_000);
    const flagged = await db.transaction(async (tx) =>
      flagChildSafety(tx as unknown as Database, {
        tenantId: t.id,
        caseId: report.json().data.case_id,
        actor: { id: 'galaxie:1', kind: 'galaxie' },
        holdUntil: until,
        clocks: await clocksFor(db, t.id, 'BR', now),
        now,
      }),
    );
    expect(flagged).toBe(true);
    expect((await get(adult.token, `/v1/communities/${c.id}/posts`)).json().data.posts).toEqual([]);
    // o relógio da ficha venceu, mas a guarda segura o post
    await db.execute(sql`update community.post set purge_at = now() - interval '1 day' where id = ${p.id}`);
    await purgeCommunityContent(db, new Date());
    const [row] = await db.execute<{ visibility: string }>(
      sql`select visibility from community.post where id = ${p.id}`,
    );
    expect(row?.visibility).toBe('hidden');
  });

  it('denúncia de post e comentário: só o membro denuncia, e autor e Comunidade vêm do conteúdo (#1817)', async () => {
    const { t, c, adult } = await member('feed-report-target');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Post' })).json().data;
    const commenter = await fan(t.key);
    await post(commenter.token, `/v1/communities/${c.id}/join`);
    const cm = (await post(commenter.token, `/v1/posts/${p.id}/comments`, { body: 'Comentário' })).json()
      .data;
    const outsider = await fan(t.key);
    const reporter = await fan(t.key);
    await post(reporter.token, `/v1/communities/${c.id}/join`);
    const report = (token: string, targetType: 'post' | 'comment', targetId: string) =>
      post(token, '/v1/moderation/reports', {
        targetType,
        targetId,
        // autor e Comunidade informados não valem
        targetProfileId: outsider.profileId,
        module: 'communities',
        community: randomUUID(),
        reason: 'spam',
      });
    // quem não é membro não vê o Feed: 404
    expect((await report(outsider.token, 'post', p.id)).statusCode).toBe(404);
    expect((await report(outsider.token, 'comment', cm.id)).statusCode).toBe(404);
    // o autor não denuncia o próprio comentário
    expect((await report(commenter.token, 'comment', cm.id)).statusCode).toBe(409);
    const rp = await report(reporter.token, 'post', p.id);
    const rc = await report(reporter.token, 'comment', cm.id);
    expect([rp.statusCode, rc.statusCode]).toEqual([201, 201]);
    const cases = await db.execute<{ target_type: string; target_profile_id: string; community: string }>(
      sql`select target_type, target_profile_id, community from engage.moderation_case
           where tenant_id = ${t.id} order by target_type`,
    );
    expect(cases.map((x) => ({ ...x }))).toEqual([
      { target_type: 'comment', target_profile_id: commenter.profileId, community: c.id },
      { target_type: 'post', target_profile_id: adult.profileId, community: c.id },
    ]);
    // post que não existe: 404
    expect((await report(reporter.token, 'post', randomUUID())).statusCode).toBe(404);
    // comentário público num post em silêncio invisível: quem denuncia nunca viu o post, então 404
    await db.execute(sql`update community.post set visibility = 'shadow' where id = ${p.id}`);
    const [cm2] = await db.execute<{ id: string }>(sql`
      insert into community.comment (tenant_id, post_id, profile_id, body, purge_at)
      values (${t.id}, ${p.id}, ${commenter.profileId}, 'Outro', now() + interval '30 days') returning id`);
    expect((await report(reporter.token, 'comment', cm2!.id)).statusCode).toBe(404);
  });

  it('comentário sob guarda segura o post pai no expurgo (on delete cascade)', async () => {
    const { t, c, adult } = await member('feed-hold-comment');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Post pai' })).json().data;
    const other = await fan(t.key);
    await post(other.token, `/v1/communities/${c.id}/join`);
    const cm = (
      await post(other.token, `/v1/posts/${p.id}/comments`, { body: 'Comentário preservado' })
    ).json().data;
    await db.execute(sql`update community.post set purge_at = now() - interval '1 day' where id = ${p.id}`);
    await db.execute(sql`update community.comment set purge_at = now() - interval '1 day',
      legal_hold_until = now() + interval '365 days' where id = ${cm.id}`);
    await purgeCommunityContent(db, new Date());
    const [left] = await db.execute<{ posts: number; comments: number }>(sql`
      select (select count(*)::int from community.post where id = ${p.id}) as posts,
             (select count(*)::int from community.comment where id = ${cm.id}) as comments`);
    expect(left).toEqual({ posts: 1, comments: 1 });
  });

  it('o fixado sai só em pinned, sem repetir em posts', async () => {
    const { t, c, adult } = await member('feed-pin');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Regras da casa' })).json()
      .data;
    expect(await pinPost(db, { tenantId: t.id, postId: p.id, pinned: true, actor: 'panel:1' })).toBe(true);
    const feed = (await get(adult.token, `/v1/communities/${c.id}/posts`)).json().data;
    expect(feed.pinned.map((x: { id: string }) => x.id)).toEqual([p.id]);
    expect(feed.posts).toEqual([]);
  });

  it('post tirado do ar some do Feed; o intervalo entre envios vale', async () => {
    const { t, c, adult } = await member('feed-mod');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Primeiro' })).json().data;
    const fast = await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Segundo' });
    expect(fast.statusCode).toBe(429);
    await wait();
    expect(
      await setContentVisibility(db, {
        tenantId: t.id,
        kind: 'post',
        id: p.id,
        visibility: 'hidden',
        actor: 'panel:1',
      }),
    ).toBe(true);
    expect((await get(adult.token, `/v1/communities/${c.id}/posts`)).json().data.posts).toEqual([]);
  });

  it('Cosmos (#1665): a denúncia leva o texto do autor ao motor e o que ela esconde sai do ar, sem desfazer a equipe', async () => {
    const { t, c, adult } = await member('feed-cosmos');
    const p = (await post(adult.token, `/v1/communities/${c.id}/posts`, { body: 'Texto do autor' })).json()
      .data;
    // outro membro comenta (o intervalo entre textos vale por autor)
    const other = await fan(t.key);
    expect((await post(other.token, `/v1/communities/${c.id}/join`)).statusCode).toBe(200);
    const k = (await post(other.token, `/v1/posts/${p.id}/comments`, { body: 'Comentário do autor' })).json()
      .data;
    const submitted: ModerationItem[] = [];
    const cosmos = new CommunityCosmos(db, {
      batcher: { submit: (i) => void submitted.push(i), drain: async () => {} },
      clocksFor: (tenantId, country, at) => clocksFor(db, tenantId, country, at),
    });
    // sem a função ligada no cliente, nada vai
    expect(await cosmos.submitReport({ tenantId: t.id, kind: 'comment', contentId: k.id })).toBe(false);
    const ceiling = await readModerationCeiling(db);
    await saveModerationConfig(db, {
      tenantId: t.id,
      scope: { kind: 'tenant', id: '' },
      config: {
        ...DEFAULT_MODERATION_CONFIG,
        features: { ...DEFAULT_MODERATION_CONFIG.features, communities: true },
      },
      ceiling,
      expectedVersion: 0,
      userId: 'teste',
    });
    const on = new CommunityCosmos(db, {
      batcher: { submit: (i) => void submitted.push(i), drain: async () => {} },
      clocksFor: (tenantId, country, at) => clocksFor(db, tenantId, country, at),
    });
    expect(await on.submitReport({ tenantId: t.id, kind: 'comment', contentId: k.id })).toBe(true);
    expect(submitted[0]).toMatchObject({
      module: 'communities',
      targetType: 'comment',
      community: c.id,
      text: 'Comentário do autor',
      targetProfileId: other.profileId,
    });
    const hide = (kind: 'post' | 'comment', id: string): ModerationOutcome => ({
      item: { module: 'communities', targetType: kind, tenantId: t.id, targetId: id } as ModerationItem,
      by: 'cosmos',
      verdict: null,
      plan: {
        allow: false,
        queue: false,
        actions: [{ action: 'hide', step: 'auto' }],
        level: 2,
        threshold: 2,
      },
    });
    await cosmos.applyDecision(hide('comment', k.id));
    expect((await get(adult.token, `/v1/posts/${p.id}/comments`)).json().data).toEqual([]);
    // a equipe devolveu o post ao ar: uma decisão atrasada da Cosmos não esconde de novo
    await setContentVisibility(db, {
      tenantId: t.id,
      kind: 'post',
      id: p.id,
      visibility: 'public',
      actor: 'staff:1',
    });
    await cosmos.applyDecision(hide('post', p.id));
    const feed = (await get(adult.token, `/v1/communities/${c.id}/posts`)).json().data.posts;
    expect(feed.map((x: { id: string }) => x.id)).toEqual([p.id]);
  });
});

describe('Enquetes (#947)', () => {
  const secret = (key: string, method: 'POST' | 'PATCH', url: string, payload: object) =>
    app.inject({ method, url, headers: { 'x-galaxie-key': key }, payload });

  async function setup(slug: string, modules = ['core_data', 'communities']) {
    const t = await tenantKey(slug, modules);
    const lg = await league(`liga-${slug}`, ['Time X', 'Time Y']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [c] = await listCommunities(db, t.id);
    return { t, c: c! };
  }

  it('enquete da Comunidade: membro vota uma vez, resultado ao vivo, não membro não vota', async () => {
    const { t, c } = await setup('poll-a');
    const created = await secret(t.key, 'POST', '/v1/polls', {
      community_id: c.id,
      question: 'Quem vence o clássico?',
      options: ['Time X', 'Time Y', 'Empate'],
    });
    expect(created.statusCode).toBe(201);
    const poll = created.json().data;
    expect(poll).toMatchObject({ scope: 'community', open: true, total_votes: 0 });

    const member = await fan(t.key);
    await post(member.token, `/v1/communities/${c.id}/join`);
    const voted = await post(member.token, `/v1/polls/${poll.id}/votes`, { option_id: poll.options[2].id });
    expect(voted.statusCode).toBe(201);
    expect(voted.json().data).toMatchObject({ total_votes: 1, my_option_id: poll.options[2].id });
    expect(voted.json().data.options[2]).toMatchObject({ votes: 1, share: 1 });
    const again = await post(member.token, `/v1/polls/${poll.id}/votes`, { option_id: poll.options[0].id });
    expect(again.json().errors[0].message).toBe('already_voted');

    const outsider = await fan(t.key);
    const no = await post(outsider.token, `/v1/polls/${poll.id}/votes`, { option_id: poll.options[0].id });
    expect(no.json().errors[0].message).toBe('not_member');

    const list = await get(member.token, `/v1/communities/${c.id}/polls`);
    expect(list.json().data.map((p: { id: string }) => p.id)).toEqual([poll.id]);
  });

  it('13 a 17 vota; enquete fechada não aceita voto; opção de outra enquete é recusada', async () => {
    const { t, c } = await setup('poll-b');
    const mk = async (q: string) =>
      (
        await secret(t.key, 'POST', '/v1/polls', { community_id: c.id, question: q, options: ['Sim', 'Não'] })
      ).json().data;
    const p1 = await mk('Primeira?');
    const p2 = await mk('Segunda?');
    const teen = await fan(t.key, '13_17');
    const join = await post(teen.token, `/v1/communities/${c.id}/join`);
    if (join.statusCode === 200) {
      expect(
        (await post(teen.token, `/v1/polls/${p1.id}/votes`, { option_id: p1.options[0].id })).statusCode,
      ).toBe(201);
    }
    const adult = await fan(t.key);
    await post(adult.token, `/v1/communities/${c.id}/join`);
    const bad = await post(adult.token, `/v1/polls/${p1.id}/votes`, { option_id: p2.options[0].id });
    expect(bad.json().errors[0].message).toBe('bad_option');
    expect((await secret(t.key, 'PATCH', `/v1/polls/${p2.id}`, { closed: true })).json().data.open).toBe(
      false,
    );
    const closed = await post(adult.token, `/v1/polls/${p2.id}/votes`, { option_id: p2.options[0].id });
    expect(closed.json().errors[0].message).toBe('closed');
  });

  it('enquete da Sala do Jogo exige o Chat ao vivo e lista pela chave; craque sem escalação é recusado', async () => {
    const { t } = await setup('poll-room', ['core_data', 'communities', 'live_chat']);
    const [ev] = await db.execute<{ id: string }>(
      sql`select id from core.event order by created_at desc limit 1`,
    );
    const room = await secret(t.key, 'POST', '/v1/polls', {
      fixture_id: ev!.id,
      question: 'Quem marca primeiro?',
      options: ['Time X', 'Time Y'],
    });
    expect(room.statusCode).toBe(201);
    expect(room.json().data).toMatchObject({ scope: 'room', community_id: null, fixture_id: ev!.id });
    const listed = await app.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${ev!.id}/polls`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(listed.json().data.map((p: { id: string }) => p.id)).toEqual([room.json().data.id]);
    const fanInRoom = await fan(t.key);
    const v = await post(fanInRoom.token, `/v1/polls/${room.json().data.id}/votes`, {
      option_id: room.json().data.options[0].id,
    });
    expect(v.statusCode).toBe(201);
    const mom = await secret(t.key, 'POST', '/v1/polls', { fixture_id: ev!.id, kind: 'man_of_match' });
    expect(mom.statusCode).toBe(400);

    const noChat = await setup('poll-nochat');
    const refused = await secret(noChat.t.key, 'POST', '/v1/polls', {
      fixture_id: ev!.id,
      question: 'Quem marca?',
      options: ['A', 'B'],
    });
    expect(refused.statusCode).toBe(403);
  });

  it('prazo no passado é recusado', async () => {
    const { t, c } = await setup('poll-past');
    const res = await secret(t.key, 'POST', '/v1/polls', {
      community_id: c.id,
      question: 'Já fechou?',
      options: ['Sim', 'Não'],
      closes_at: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(res.statusCode).toBe(400);
  });

  it('pergunta com aposta é recusada pela base de regras', async () => {
    const { t, c } = await setup('poll-bet');
    const res = await secret(t.key, 'POST', '/v1/polls', {
      community_id: c.id,
      question: 'Qual a melhor bet para apostar no jogo?',
      options: ['bet365', 'Outra'],
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('Trivia (#960)', () => {
  const secret = (key: string, method: 'POST' | 'PATCH' | 'GET', url: string, payload?: object) =>
    app.inject({ method, url, headers: { 'x-galaxie-key': key }, ...(payload ? { payload } : {}) });

  async function setup(slug: string, modules = ['core_data', 'communities']) {
    const t = await tenantKey(slug, modules);
    const lg = await league(`liga-${slug}`, ['Time X', 'Time Y']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [c] = await listCommunities(db, t.id);
    return { t, c: c! };
  }

  it('membro responde uma vez; a certa só aparece depois da resposta; não membro não joga', async () => {
    const { t, c } = await setup('trivia-a');
    const created = await secret(t.key, 'POST', '/v1/trivia', {
      community_id: c.id,
      question: 'Quem foi o artilheiro do último campeonato?',
      options: ['Fulano', 'Beltrano', 'Ciclano'],
      correct_index: 1,
      explanation: 'Beltrano fez 21 gols.',
    });
    expect(created.statusCode).toBe(201);
    const q = created.json().data;
    expect(q).toMatchObject({ scope: 'community', status: 'published', open: true, correct_index: 1 });

    const member = await fan(t.key);
    await post(member.token, `/v1/communities/${c.id}/join`);
    const listed = await get(member.token, `/v1/communities/${c.id}/trivia`);
    expect(listed.json().data).toHaveLength(1);
    expect(listed.json().data[0]).toMatchObject({ id: q.id, correct_index: null, explanation: null });

    const wrong = await post(member.token, `/v1/trivia/${q.id}/answers`, { option_index: 0 });
    expect(wrong.statusCode).toBe(201);
    expect(wrong.json().data).toMatchObject({
      correct: false,
      correct_index: 1,
      explanation: 'Beltrano fez 21 gols.',
    });
    expect(wrong.json().data.question).toMatchObject({
      my_option_index: 0,
      total_answers: 1,
      correct_answers: 0,
    });
    const again = await post(member.token, `/v1/trivia/${q.id}/answers`, { option_index: 1 });
    expect(again.json().errors[0].message).toBe('already_answered');
    const bad = await post((await fan(t.key)).token, `/v1/trivia/${q.id}/answers`, { option_index: 3 });
    expect(bad.json().errors[0].message).toBe('not_member');

    const teen = await fan(t.key, '13_17');
    const join = await post(teen.token, `/v1/communities/${c.id}/join`);
    if (join.statusCode === 200) {
      const right = await post(teen.token, `/v1/trivia/${q.id}/answers`, { option_index: 1 });
      expect(right.json().data.correct).toBe(true);
      const out = await post(teen.token, `/v1/trivia/${q.id}/answers`, { option_index: 9 });
      expect(out.statusCode).toBe(400);
    }
  });

  it('rascunho não aparece até aprovar; fechada não aceita resposta e mostra a certa para todos', async () => {
    const { t, c } = await setup('trivia-b');
    const draft = (
      await secret(t.key, 'POST', '/v1/trivia', {
        community_id: c.id,
        question: 'Em que ano o clube foi fundado?',
        options: ['1900', '1910'],
        correct_index: 0,
        draft: true,
      })
    ).json().data;
    expect(draft.status).toBe('draft');
    const member = await fan(t.key);
    await post(member.token, `/v1/communities/${c.id}/join`);
    expect((await get(member.token, `/v1/communities/${c.id}/trivia`)).json().data).toHaveLength(0);
    expect((await get(member.token, `/v1/trivia/${draft.id}`)).statusCode).toBe(404);
    const bank = await secret(t.key, 'GET', `/v1/trivia?community_id=${c.id}`);
    expect(bank.json().data[0]).toMatchObject({ id: draft.id, status: 'draft', correct_index: 0 });

    expect(
      (await secret(t.key, 'PATCH', `/v1/trivia/${draft.id}`, { published: true })).json().data.status,
    ).toBe('published');
    expect((await secret(t.key, 'PATCH', `/v1/trivia/${draft.id}`, { published: true })).statusCode).toBe(
      409,
    );
    expect((await get(member.token, `/v1/trivia/${draft.id}`)).json().data.correct_index).toBeNull();
    const closed = await secret(t.key, 'PATCH', `/v1/trivia/${draft.id}`, { closed: true });
    expect(closed.json().data).toMatchObject({ status: 'closed', open: false });
    const late = await post(member.token, `/v1/trivia/${draft.id}/answers`, { option_index: 0 });
    expect(late.json().errors[0].message).toBe('closed');
    expect((await get(member.token, `/v1/trivia/${draft.id}`)).json().data.correct_index).toBe(0);

    // rascunho descartado nunca vai ao ar
    const dropped = (
      await secret(t.key, 'POST', '/v1/trivia', {
        community_id: c.id,
        question: 'Pergunta descartada?',
        options: ['Sim', 'Não'],
        correct_index: 0,
        draft: true,
      })
    ).json().data;
    await secret(t.key, 'PATCH', `/v1/trivia/${dropped.id}`, { closed: true });
    expect((await get(member.token, `/v1/trivia/${dropped.id}`)).statusCode).toBe(404);
  });

  it('a Cosmos sugere perguntas da Âncora como rascunho, cobra na cota da Comunidade e recusa o que não confere (#956)', async () => {
    const { t, c } = await setup('trivia-cosmos');
    const [x] = await db.execute<{ id: string; sport: string; competition_id: string; season_id: string }>(
      sql`select e.sport, e.competition_id, e.season_id, ep.participant_id as id
            from core.event e join core.event_participant ep on ep.event_id = e.id and ep.side = 'home'
           where e.competition_id = ${c.anchorId}::uuid limit 1`,
    );
    const [y] = await db.execute<{ id: string }>(
      sql`select ep.participant_id as id from core.event e
            join core.event_participant ep on ep.event_id = e.id and ep.side = 'away'
           where e.competition_id = ${c.anchorId}::uuid limit 1`,
    );
    // sem jogo encerrado, o campeonato ainda tem nome e tipo: dá para perguntar; o jogo de ontem entra nos fatos
    const [done] = await db.execute<{ id: string }>(
      sql`insert into core.event (sport, competition_id, season_id, starts_at, ends_at_expected, status, score)
          values (${x!.sport}, ${x!.competition_id}, ${x!.season_id}, now() - interval '1 day',
                  now() - interval '22 hours', 'finished', '{"home":2,"away":1}'::jsonb) returning id`,
    );
    await db.execute(sql`insert into core.event_participant (event_id, participant_id, side)
      values (${done!.id}, ${x!.id}, 'home'), (${done!.id}, ${y!.id}, 'away')`);

    const url = `/v1/communities/${c.id}/trivia/suggestions`;
    // sem saldo: nada é chamado
    await ensureWallet(db, t.id);
    const asksBefore = triviaAsks.length;
    const broke = await secret(t.key, 'POST', url, { count: 2 });
    expect(broke.statusCode).toBe(409);
    expect(broke.json().errors[0].message).toBe('insufficient_credits');
    expect(triviaAsks.length).toBe(asksBefore);

    await addEntry(db, {
      tenantId: t.id,
      kind: 'purchase',
      credits: 1000,
      idempotencyKey: `k-${randomUUID()}`,
    });
    triviaAnswer = JSON.stringify({
      questions: [
        {
          question: 'Quem venceu o último jogo entre Time X e Time Y?',
          options: ['Time X', 'Time Y', 'Ninguém'],
          correct_index: 0,
          explanation: 'O Time X venceu por 2 a 1.',
        },
        // resposta certa inventada: sai do lote
        { question: 'Quem é o técnico do Time X?', options: ['Fulano', 'Beltrano'], correct_index: 0 },
      ],
    });
    const res = await secret(t.key, 'POST', url, { count: 2, locale: 'pt-BR' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.rejected).toBe(1);
    expect(body.credits).toBeGreaterThan(0);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      scope: 'community',
      community_id: c.id,
      source: 'cosmos',
      status: 'draft',
      open: false,
      options: ['Time X', 'Time Y', 'Ninguém'],
      correct_index: 0,
    });
    // os fatos que foram ao modelo: a Âncora e o jogo encerrado com o placar
    const asked = triviaAsks[triviaAsks.length - 1]!;
    expect(asked).toContain(`liga-trivia-cosmos`);
    expect(asked).toContain('Time Y');
    const [charge] = await db.execute<{ scope: string; function_name: string; credits: number }>(
      sql`select scope, function_name, credits from cosmos.ledger
           where tenant_id = ${t.id}::uuid and kind = 'usage' order by created_at desc limit 1`,
    );
    expect(charge).toMatchObject({ scope: `community:${c.id}`, function_name: 'trivia.suggest' });
    expect((await getWallet(db, t.id))!.available).toBe(1000 - body.credits);

    // o rascunho não aparece para o torcedor até a equipe aprovar
    const member = await fan(t.key);
    await post(member.token, `/v1/communities/${c.id}/join`);
    expect((await get(member.token, `/v1/communities/${c.id}/trivia`)).json().data).toHaveLength(0);
    expect(
      (await secret(t.key, 'PATCH', `/v1/trivia/${body.data[0].id}`, { published: true })).json().data.status,
    ).toBe('published');
    expect((await get(member.token, `/v1/communities/${c.id}/trivia`)).json().data).toHaveLength(1);

    // nada que se confira: não cobra
    triviaAnswer = JSON.stringify({
      questions: [{ question: 'Qual o mascote?', options: ['Porco', 'Urubu'], correct_index: 0 }],
    });
    const none = await secret(t.key, 'POST', url, {});
    expect(none.statusCode).toBe(409);
    expect(none.json().errors[0].message).toBe('no_suggestion');
    expect((await getWallet(db, t.id))!.available).toBe(1000 - body.credits);

    // Comunidade de outro cliente não existe para esta chave; mais de 5 perguntas é pedido inválido
    const other = await setup('trivia-cosmos-2');
    expect((await secret(other.t.key, 'POST', url, {})).statusCode).toBe(404);
    expect((await secret(t.key, 'POST', url, { count: 9 })).statusCode).toBe(400);
  });

  it('relâmpago da Sala do Jogo exige o Chat ao vivo; texto com aposta e certa fora das opções são recusados', async () => {
    const { t, c } = await setup('trivia-room', ['core_data', 'communities', 'live_chat']);
    const [ev] = await db.execute<{ id: string }>(
      sql`select id from core.event order by created_at desc limit 1`,
    );
    const room = await secret(t.key, 'POST', '/v1/trivia', {
      fixture_id: ev!.id,
      question: 'Quantos títulos o Time X tem?',
      options: ['3', '5'],
      correct_index: 1,
    });
    expect(room.statusCode).toBe(201);
    expect(room.json().data).toMatchObject({ scope: 'room', community_id: null, fixture_id: ev!.id });
    expect(room.json().data.closes_at).not.toBeNull();
    const someone = await fan(t.key);
    const listed = await get(someone.token, `/v1/chat/rooms/${ev!.id}/trivia`);
    expect(listed.json().data.map((x: { id: string }) => x.id)).toEqual([room.json().data.id]);
    expect(
      (await post(someone.token, `/v1/trivia/${room.json().data.id}/answers`, { option_index: 1 })).json()
        .data.correct,
    ).toBe(true);

    const bet = await secret(t.key, 'POST', '/v1/trivia', {
      community_id: c.id,
      question: 'Qual a melhor bet para apostar no jogo?',
      options: ['bet365', 'Outra'],
      correct_index: 0,
    });
    expect(bet.statusCode).toBe(400);
    const outOfRange = await secret(t.key, 'POST', '/v1/trivia', {
      community_id: c.id,
      question: 'Pergunta?',
      options: ['A', 'B'],
      correct_index: 2,
    });
    expect(outOfRange.statusCode).toBe(400);

    const noChat = await setup('trivia-nochat');
    const refused = await secret(noChat.t.key, 'POST', '/v1/trivia', {
      fixture_id: ev!.id,
      question: 'Quem marca?',
      options: ['A', 'B'],
      correct_index: 0,
    });
    expect(refused.statusCode).toBe(403);
  });
});

describe('Salas do Jogo a partir da Comunidade (#949)', () => {
  /** Um time por Comunidade (todos os times do campeonato), com o jogo de agora e jogos fora e dentro da janela. */
  async function setup(slug: string, modules: string[]) {
    const t = await tenantKey(slug, modules);
    const lg = await league(`liga-${slug}`, ['Casa FC', 'Fora FC']);
    const sport = await sportSlug();
    const [s] = await db.execute<{ id: string }>(
      sql`select id from core.season where competition_id = ${lg.id} limit 1`,
    );
    const at = async (offset: string) => {
      const [e] = await db.execute<{ id: string }>(
        sql`insert into core.event (sport, competition_id, season_id, starts_at, ends_at_expected, status)
            values (${sport}, ${lg.id}, ${s!.id}, now() + ${offset}::interval,
                    now() + ${offset}::interval + interval '2 hours', 'scheduled') returning id`,
      );
      await db.execute(
        sql`insert into core.event_participant (event_id, participant_id, side)
            values (${e!.id}, ${lg.teamIds[1]}, 'home'), (${e!.id}, ${lg.teamIds[0]}, 'away')`,
      );
      return e!.id;
    };
    const later = await at('3 days');
    await at('-10 days');
    await at('40 days');
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition_participants',
      target: lg.id,
      actor: 'tenant:x',
    });
    const all = await listCommunities(db, t.id);
    const home = all.find((c) => c.anchorId === lg.teamIds[0])!;
    const away = all.find((c) => c.anchorId === lg.teamIds[1])!;
    return { t, home, away, later };
  }

  it('cada torcida chega pela sua Comunidade à mesma Sala do Jogo, com a janela da sala', async () => {
    const { t, home, away, later } = await setup('games-a', ['core_data', 'communities', 'live_chat']);
    const a = await fan(t.key);
    const b = await fan(t.key);
    expect((await post(a.token, `/v1/communities/${home.id}/join`)).statusCode).toBe(200);
    expect((await post(b.token, `/v1/communities/${away.id}/join`)).statusCode).toBe(200);
    const ga = await get(a.token, `/v1/communities/${home.id}/games`);
    expect(ga.statusCode).toBe(200);
    const gb = await get(b.token, `/v1/communities/${away.id}/games`);
    // o jogo de agora e o de daqui a 3 dias; o de 10 dias atrás e o de 40 dias à frente ficam de fora
    expect(ga.json().data).toHaveLength(2);
    const [now, next] = ga.json().data;
    expect(next.fixture_id).toBe(later);
    expect(now.participants.map((p: { name: string }) => p.name).sort()).toEqual(['Casa FC', 'Fora FC']);
    expect(now.room).toMatchObject({ state: 'open', href: `/v1/chat/rooms/${now.fixture_id}` });
    expect(next.room.state).toBe('scheduled');
    expect(new Date(next.room.opens_at).getTime()).toBeLessThan(new Date(next.starts_at).getTime());
    // as duas torcidas caem na mesma sala
    expect(gb.json().data.map((g: { room: { href: string } }) => g.room.href)).toEqual(
      ga.json().data.map((g: { room: { href: string } }) => g.room.href),
    );
    // e a sala é a mesma da leitura pela chave do cliente
    const room = await app.inject({
      method: 'GET',
      url: now.room.href,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(room.statusCode).toBe(200);
    expect(room.json().data).toMatchObject({ fixture_id: now.fixture_id, state: 'open' });
    // a janela pedida encurta a lista
    const short = await get(a.token, `/v1/communities/${home.id}/games?days=1`);
    expect(short.json().data.map((g: { fixture_id: string }) => g.fixture_id)).toEqual([now.fixture_id]);
  });

  it('jogo longo ainda em andamento continua na lista depois da margem de 6 h', async () => {
    const { t, home } = await setup('games-long', ['core_data', 'communities', 'live_chat']);
    const a = await fan(t.key);
    await post(a.token, `/v1/communities/${home.id}/join`);
    const [ev] = await db.execute<{ id: string }>(
      sql`select e.id from core.event e
           join core.event_participant ep on ep.event_id = e.id and ep.participant_id = ${home.anchorId}::uuid
          where e.starts_at > now() - interval '1 hour' and e.starts_at < now() + interval '1 hour' limit 1`,
    );
    await db.execute(
      sql`update core.event set status = 'live', starts_at = now() - interval '10 hours',
                 ends_at_expected = now() + interval '1 hour' where id = ${ev!.id}`,
    );
    const res = await get(a.token, `/v1/communities/${home.id}/games`);
    const g = res.json().data.find((x: { fixture_id: string }) => x.fixture_id === ev!.id);
    expect(g).toMatchObject({ status: 'live', room: { state: 'open' } });
  });

  it('sem o Chat ao vivo, o acesso à sala não aparece', async () => {
    const { t, home } = await setup('games-nochat', ['core_data', 'communities']);
    const a = await fan(t.key);
    await post(a.token, `/v1/communities/${home.id}/join`);
    const res = await get(a.token, `/v1/communities/${home.id}/games`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(2);
    expect(res.json().data.every((g: { room: unknown }) => g.room === null)).toBe(true);
  });

  it('só membros veem os jogos; outro cliente não acha a Comunidade', async () => {
    const { t, home } = await setup('games-guest', ['core_data', 'communities', 'live_chat']);
    const guest = await fan(t.key);
    const res = await get(guest.token, `/v1/communities/${home.id}/games`);
    expect(res.statusCode).toBe(409);
    expect(res.json().errors[0].message).toBe('not_member');
    const other = await tenantKey('games-other', ['core_data', 'communities', 'live_chat']);
    const stranger = await fan(other.key);
    expect((await get(stranger.token, `/v1/communities/${home.id}/games`)).statusCode).toBe(404);
  });
});

describe('Posts automáticos do jogo no Feed (#1367)', () => {
  it('próximo jogo, começou, gol, gol anulado e fim nas Comunidades das Âncoras, sem duplicar', async () => {
    const t = await tenantKey('auto-a', ['core_data', 'communities']);
    const lg = await league('liga-auto-a', ['Casa FC', 'Fora FC']);
    // o campeonato e os dois times têm Comunidade
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition_participants',
      target: lg.id,
      actor: 'tenant:x',
    });
    const all = await listCommunities(db, t.id);
    expect(all).toHaveLength(3);
    const home = all.find((c) => c.anchorId === lg.teamIds[0])!;
    const [ev] = await db.execute<{ id: string }>(
      sql`select e.id from core.event e where e.competition_id = ${lg.id} limit 1`,
    );
    const eventId = ev!.id;
    const f = await fan(t.key);
    await post(f.token, `/v1/communities/${home.id}/join`);
    const autos = async () =>
      (
        (await get(f.token, `/v1/communities/${home.id}/posts`)).json().data.posts as {
          author: { kind: string };
          auto: { kind: string; data: Record<string, unknown> & { text: Record<string, string> } } | null;
        }[]
      )
        .filter((p) => p.auto)
        .map((p) => p.auto!);

    let clock = Date.now() - 3 * 3_600_000; // 3 h antes do jogo (que começa agora)
    const feed = new CommunityAutoPosts(db, { now: () => clock });
    await feed.reconcile(eventId);
    let posts = await autos();
    expect(posts.map((p) => p.kind)).toEqual(['upcoming']);
    expect(posts[0]!.data.text['pt-BR']).toBe('📅 Próximo jogo: Casa FC x Fora FC.');
    // as três Comunidades receberam o post
    const [{ n }] = (await db.execute<{ n: number }>(
      sql`select count(*)::int as n from community.post where attachment_id = ${eventId} and auto_kind = 'upcoming'`,
    )) as unknown as [{ n: number }];
    expect(n).toBe(3);

    // começa o jogo e sai um gol
    clock = Date.now() + 20 * 60_000;
    const [p1] = await db.execute<{ id: string }>(
      sql`insert into core.person (name) values ('Artilheiro') returning id`,
    );
    await db.execute(
      sql`update core.event set status = 'live', score = '{"home":1,"away":0}' where id = ${eventId}`,
    );
    await db.execute(
      sql`insert into core.event_incident (event_id, minute, type, detail, participant_id, person_id, sequence)
          values (${eventId}, 23, 'goal', 'Normal Goal', ${lg.teamIds[0]}, ${p1!.id}, 1)`,
    );
    expect(await feed.reconcile(eventId)).toBeGreaterThan(0);
    // reprocessar não grava nada
    expect(await feed.reconcile(eventId)).toBe(0);
    posts = await autos();
    expect(posts.map((p) => p.kind).sort()).toEqual(['goal', 'kickoff', 'upcoming']);
    const goal = posts.find((p) => p.kind === 'goal')!;
    expect(goal.data.text['pt-BR']).toBe("23' ⚽ Gol: Casa FC (Artilheiro). 1-0");
    expect(goal.data.text.es).toBe("23' ⚽ Gol: Casa FC (Artilheiro). 1-0");

    // o VAR anula: o post é atualizado, não apagado
    await db.execute(
      sql`insert into core.event_incident (event_id, minute, type, detail, participant_id, sequence)
          values (${eventId}, 25, 'var', 'Goal cancelled', ${lg.teamIds[0]}, 2)`,
    );
    await db.execute(sql`update core.event set score = '{"home":0,"away":0}' where id = ${eventId}`);
    await feed.reconcile(eventId);
    posts = await autos();
    const cancelled = posts.filter((p) => p.kind === 'goal');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]!.data.cancelled).toBe(true);
    expect(cancelled[0]!.data.text['pt-BR']).toContain('Anulado pelo VAR');

    // fim de jogo
    await db.execute(sql`update core.event set status = 'finished' where id = ${eventId}`);
    await feed.reconcile(eventId);
    posts = await autos();
    expect(posts.find((p) => p.kind === 'full_time')!.data.text.en).toBe('Full time. 0-0');
    // a varredura não duplica nada
    await feed.sweep();
    const [{ total }] = (await db.execute<{ total: number }>(
      sql`select count(*)::int as total from community.post where attachment_id = ${eventId}`,
    )) as unknown as [{ total: number }];
    expect(total).toBe(3 * 4);
  });

  it('jogo encerrado sem acompanhamento ao vivo e cliente sem o módulo não recebem posts', async () => {
    const t = await tenantKey('auto-b', ['core_data', 'communities']);
    const lg = await league('liga-auto-b', ['Um FC', 'Dois FC']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [ev] = await db.execute<{ id: string }>(
      sql`select e.id from core.event e where e.competition_id = ${lg.id} limit 1`,
    );
    await db.execute(sql`update core.event set status = 'finished' where id = ${ev!.id}`);
    const feed = new CommunityAutoPosts(db);
    expect(await feed.reconcile(ev!.id)).toBe(0);
    // ao vivo, mas o cliente desligou o módulo
    await db.execute(sql`update core.event set status = 'live' where id = ${ev!.id}`);
    // pelo painel: os direitos e a memória do cliente são renovados (#2348)
    await patchTenant(t.id, { modules: ['core_data'] });
    expect(await feed.reconcile(ev!.id)).toBe(0);
  });

  it('trial vencido não recebe posts nem enquetes, mesmo com o módulo nas colunas (#2348)', async () => {
    const t = await tenantKey('auto-trial', ['core_data', 'communities', 'live_chat']);
    const lg = await league('liga-auto-trial', ['Tres FC', 'Quatro FC']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [ev] = await db.execute<{ id: string }>(
      sql`select e.id from core.event e where e.competition_id = ${lg.id} limit 1`,
    );
    await db.execute(sql`update core.event set status = 'live', starts_at = now() - interval '10 minutes'
                          where id = ${ev!.id}`);
    await db.execute(sql`update api.tenant set state = 'trial', trial_ends_at = now() - interval '1 day'
                          where id = ${t.id}`);
    await patchTenant(t.id, { name: 'auto-trial' });
    const feed = new CommunityAutoPosts(db);
    expect(await feed.reconcile(ev!.id)).toBe(0);
    const [n] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from community.post where tenant_id = ${t.id} and auto_kind is not null`,
    );
    expect(n!.n).toBe(0);
    // o trial renovado volta a receber
    await db.execute(sql`update api.tenant set trial_ends_at = now() + interval '7 days' where id = ${t.id}`);
    await patchTenant(t.id, { name: 'auto-trial' });
    expect(await feed.reconcile(ev!.id)).toBeGreaterThan(0);
  });
});

describe('Enquetes automáticas do jogo (#947)', () => {
  async function setup(slug: string) {
    const t = await tenantKey(slug, ['core_data', 'communities', 'live_chat']);
    const lg = await league(`liga-${slug}`, ['Mandante FC', 'Visitante FC']);
    await addScopeRule(db, {
      limitDef,
      tenantId: t.id,
      kind: 'competition',
      target: lg.id,
      actor: 'tenant:x',
    });
    const [c] = await listCommunities(db, t.id);
    const [ev] = await db.execute<{ id: string; starts_at: string }>(
      sql`select e.id, e.starts_at from core.event e where e.competition_id = ${lg.id} limit 1`,
    );
    return { t, c: c!, eventId: ev!.id, startsAt: new Date(ev!.starts_at).getTime() };
  }

  it('"quem marca primeiro?" na Comunidade e na Sala do Jogo, fecha no início, sem repetir', async () => {
    const { t, c, eventId, startsAt } = await setup('autopoll-a');
    // a enquete automática da Sala avisa o canal do stream da sala (#984)
    const notices: string[] = [];
    const listenPg = postgres(testUrl, { max: 1, onnotice: () => {} });
    await listenPg.listen(ROOM_POLL_CHANNEL, (payload) => notices.push(payload));
    const feed = new CommunityAutoPosts(db, { now: () => startsAt - 3 * 3_600_000 });
    await feed.reconcile(eventId);
    // a varredura de novo não cria outra
    await feed.reconcile(eventId);
    const f = await fan(t.key);
    await post(f.token, `/v1/communities/${c.id}/join`);
    const list = await get(f.token, `/v1/communities/${c.id}/polls`);
    expect(list.statusCode).toBe(200);
    const polls = list.json().data;
    expect(polls).toHaveLength(1);
    expect(polls[0]).toMatchObject({
      kind: 'free',
      auto_kind: 'first_scorer',
      question: 'Quem marca primeiro?',
      question_i18n: { es: '¿Quién anota primero?', en: 'Who scores first?' },
      fixture_id: eventId,
      closes_at: new Date(startsAt).toISOString(),
    });
    expect(polls[0].options.map((o: { label: string }) => o.label)).toEqual(['Mandante FC', 'Visitante FC']);
    expect(polls[0].options[0].team.name).toBe('Mandante FC');
    const room = await app.inject({
      method: 'GET',
      url: `/v1/chat/rooms/${eventId}/polls`,
      headers: { 'x-galaxie-key': t.key },
    });
    expect(room.json().data).toHaveLength(1);
    expect(room.json().data[0]).toMatchObject({ scope: 'room', auto_kind: 'first_scorer' });
    const roomPollId = room.json().data[0].id as string;
    await expect.poll(() => notices).toContain(`${t.id}:${roomPollId}`);
    // a varredura repetida não cria outra enquete, então não avisa de novo
    expect(notices.filter((n) => n.endsWith(roomPollId))).toHaveLength(1);
    await listenPg.end();
  });

  it('o cliente desliga na Comunidade e nas salas; o jogo encerrado sem escalação não ganha craque', async () => {
    const { t, c, eventId, startsAt } = await setup('autopoll-off');
    const [row] = await db.execute<{ version: number }>(
      sql`select version from community.community where id = ${c.id}`,
    );
    await updateCommunityConfig(db, {
      tenantId: t.id,
      id: c.id,
      expectedVersion: row!.version,
      patch: { autoPolls: false },
    });
    const put = await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { autoPolls: false },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().data.auto_polls).toBe(false);
    const feed = new CommunityAutoPosts(db, { now: () => startsAt - 3 * 3_600_000 });
    await feed.reconcile(eventId);
    const [{ n }] = (await db.execute<{ n: number }>(
      sql`select count(*)::int as n from community.poll where event_id = ${eventId}`,
    )) as unknown as [{ n: number }];
    expect(n).toBe(0);
    // religado (null = padrão), o jogo encerrado sem escalação não ganha o craque
    await app.inject({
      method: 'PUT',
      url: '/v1/chat/config',
      headers: { 'x-galaxie-key': t.key },
      payload: { autoPolls: null },
    });
    await db.execute(sql`update core.event set status = 'finished' where id = ${eventId}`);
    const after = new CommunityAutoPosts(db);
    await after.reconcile(eventId);
    const [{ m }] = (await db.execute<{ m: number }>(
      sql`select count(*)::int as m from community.poll where event_id = ${eventId}`,
    )) as unknown as [{ m: number }];
    expect(m).toBe(0);
  });
});
