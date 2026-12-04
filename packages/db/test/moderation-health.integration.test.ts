import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDb,
  createDb,
  moderationHealth,
  runMigrations,
  uuidV7Floor,
  type Database,
} from '../src/index.js';

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL é obrigatória para os testes de integração (pnpm infra:up).');

const dbName = `galaxie_test_${randomBytes(4).toString('hex')}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: postgres.Sql;
let pg: postgres.Sql;
let db: Database;
let tenantId: string;
let otherTenant: string;

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  const tenant = async (slug: string) =>
    (
      await pg`insert into api.tenant (slug, name, plan, modules)
        values (${slug}, ${slug}, 'enterprise', ${['chat', 'communities']}) returning id`
    )[0]!.id as string;
  tenantId = await tenant('saude-a');
  otherTenant = await tenant('saude-b');
}, 60_000);

afterAll(async () => {
  await pg?.end();
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

let seq = 0;
async function profile(tenant = tenantId): Promise<string> {
  seq += 1;
  const [acc] = await pg`insert into fan.account (tenant_id, external_account_id)
    values (${tenant}, ${`acc_${seq}`}) returning id`;
  const [prof] = await pg`insert into fan.profile
      (tenant_id, account_id, external_profile_id, nickname, age_band, country, locale)
    values (${tenant}, ${acc!.id}, ${`prof_${seq}`}, ${`Torcedor${seq}`}, '18plus', 'BR', 'pt-BR') returning id`;
  return prof!.id as string;
}

const H = 3600_000;
const later = new Date(Date.now() + 365 * 24 * H);

async function room(tenant = tenantId): Promise<string> {
  const [r] =
    await pg`insert into chat.room (tenant_id, event_id) values (${tenant}, ${randomUUID()}) returning id`;
  return r!.id as string;
}

async function message(roomId: string, author: string, at: Date, visibility = 'public', tenant = tenantId) {
  await pg`insert into chat.message (tenant_id, room_id, profile_id, body, visibility, purge_at, created_at)
    values (${tenant}, ${roomId}, ${author}, 'oi', ${visibility}, ${later}, ${at})`;
}

async function community(): Promise<string> {
  const [c] = await pg`insert into community.community (tenant_id, anchor_type, anchor_id)
    values (${tenantId}, 'sport', ${`esporte-${randomUUID()}`}) returning id`;
  return c!.id as string;
}

async function post(
  communityId: string,
  author: string | null,
  at: Date,
  visibility = 'public',
): Promise<string> {
  const [p] = await pg`insert into community.post
      (tenant_id, community_id, author, profile_id, body, visibility, purge_at, created_at)
    values (${tenantId}, ${communityId}, ${author ? 'member' : 'system'}, ${author}, 'texto', ${visibility},
            ${later}, ${at}) returning id`;
  return p!.id as string;
}

async function kase(input: {
  room?: string;
  community?: string;
  module?: string;
  at: Date;
  resolvedAt?: Date;
  resolvedBy?: string;
  source?: string;
  sanctionId?: string;
}): Promise<string> {
  const [c] = await pg`insert into engage.moderation_case
      (tenant_id, source, target_type, target_id, module, room, community, severity, status,
       resolved_at, resolved_by, sanction_id, created_at)
    values (${tenantId}, ${input.source ?? 'report'}, 'message', ${randomUUID()},
            ${input.module ?? (input.room ? 'chat' : 'communities')}, ${input.room ?? null},
            ${input.community ?? null}, 30, ${input.resolvedAt ? 'resolved' : 'open'},
            ${input.resolvedAt ?? null}, ${input.resolvedBy ?? null}, ${input.sanctionId ?? null}, ${input.at})
    returning id`;
  return c!.id as string;
}

async function report(caseId: string, reporter: string, at: Date) {
  await pg`insert into engage.moderation_report (tenant_id, case_id, reporter_profile_id, target_type, target_id, reason, created_at)
    values (${tenantId}, ${caseId}, ${reporter}, 'message', ${randomUUID()}, 'spam', ${at})`;
}

async function audit(
  caseId: string | null,
  actorKind: string,
  action: string,
  at: Date,
  rules: object | null = null,
) {
  await pg`insert into engage.moderation_audit (tenant_id, actor, actor_kind, action, case_id, rules, purge_at, created_at)
    values (${tenantId}, ${actorKind === 'person' ? 'user:x' : actorKind}, ${actorKind}, ${action}, ${caseId},
            ${rules ? pg.json(rules as postgres.JSONValue) : null}, ${later}, ${at})`;
}

async function ledger(scope: string, credits: number, at: Date) {
  await pg`insert into cosmos.ledger (tenant_id, kind, credits, balance_before, balance_after, scope, created_at)
    values (${tenantId}, 'usage', ${-credits}, ${1000}, ${1000 - credits}, ${scope}, ${at})`;
}

describe('saúde da moderação (#958)', () => {
  it('soma por sala e por Comunidade no período, com decisões, resposta, apelações e créditos', async () => {
    const now = Date.now();
    const from = new Date(now - 2 * H);
    const to = new Date(now + H);
    const before = new Date(now - 5 * H);
    const inside = new Date(now - H);
    const [a, b] = [await profile(), await profile()];
    const r1 = await room();
    const c1 = await community();

    // sala: 3 mensagens no período (1 retida, 1 tirada do ar) e 1 antes
    await message(r1, a, inside);
    await message(r1, a, inside, 'shadow');
    await message(r1, b, inside, 'hidden');
    await message(r1, a, before);
    // Comunidade: 2 posts de membro (1 oculto), 1 automático (não conta) e 1 comentário oculto
    const p1 = await post(c1, a, inside);
    await post(c1, b, inside, 'hidden');
    await post(c1, null, inside);
    await pg`insert into community.comment (tenant_id, post_id, profile_id, body, visibility, purge_at, created_at)
      values (${tenantId}, ${p1}, ${b}, 'comentário', 'hidden', ${later}, ${inside})`;

    // denúncias e decisões
    const k1 = await kase({
      room: r1,
      at: inside,
      resolvedAt: new Date(inside.getTime() + 600_000),
      resolvedBy: 'user:x',
    });
    await report(k1, b, inside);
    await audit(k1, 'person', 'case.resolve', inside);
    await audit(k1, 'cosmos', 'cosmos.flag', inside);
    await audit(null, 'cosmos', 'cosmos.allow', inside, { module: 'chat', room: r1 });
    await audit(null, 'cosmos', 'cosmos.skip', inside, { module: 'chat', room: r1 });
    await audit(k1, 'fan', 'report', inside);
    const k2 = await kase({
      community: c1,
      at: inside,
      resolvedAt: new Date(inside.getTime() + 1200_000),
      resolvedBy: 'fan:v',
    });
    await audit(k2, 'system', 'filter.hold', inside);
    // Voluntário pelo widget (#951): sem caso; o registro novo leva o módulo, o antigo só a Comunidade
    await audit(null, 'person', 'content.hide', inside, {
      from: 'widget',
      module: 'communities',
      community: c1,
    });
    await audit(null, 'person', 'sanction.mute', inside, { from: 'widget', community: c1 });
    // fechado pela Cosmos não entra no tempo de resposta
    await kase({ room: r1, at: inside, resolvedAt: inside, resolvedBy: 'cosmos' });

    // apelação atrasada esperando, no lugar do caso
    const [s] = await pg`insert into engage.moderation_sanction
        (tenant_id, profile_id, level, scope, reason, decided_by, decided_by_kind, purge_at)
      values (${tenantId}, ${a}, 'mute', 'place', 'spam', 'user:x', 'person', ${later}) returning id`;
    const appealCase = await kase({ room: r1, at: inside, source: 'appeal', sanctionId: s!.id as string });
    await pg`insert into engage.moderation_appeal (tenant_id, sanction_id, stage, route, due_at, case_id, created_at)
      values (${tenantId}, ${s!.id}, 1, 'team', ${new Date(now - 60_000)}, ${appealCase}, ${inside})`;

    // créditos: da sala, da Comunidade, de outro lugar e fora do período
    await ledger(`chat:${r1}`, 2.5, inside);
    await ledger(`community:${c1}`, 1, inside);
    await ledger('assistant', 9, inside);
    await ledger(`chat:${r1}`, 7, before);

    // outro cliente não aparece
    const other = await room(otherTenant);
    await message(other, await profile(otherTenant), inside, 'public', otherTenant);

    const h = await moderationHealth(db, tenantId, { from, to });
    const roomRow = h.rows.find((r) => r.key === `chat:${r1}`);
    expect(roomRow).toMatchObject({
      kind: 'room',
      id: r1,
      items: 3,
      hidden: 2,
      reports: 1,
      byCosmos: 2,
      byPeople: 1,
      byFilter: 0,
      responded: 1,
      responseSeconds: 600,
      appeals: 1,
      appealsPending: 1,
      appealsOverdue: 1,
      appealsLate: 0,
      credits: 2.5,
    });
    expect(h.rows.find((r) => r.key === `community:${c1}`)).toMatchObject({
      kind: 'community',
      items: 3,
      hidden: 2,
      byFilter: 1,
      byPeople: 2,
      responded: 1,
      responseSeconds: 1200,
      credits: 1,
    });
    expect(h.rows.some((r) => r.id === other)).toBe(false);
    expect(h.total).toMatchObject({ items: 6, hidden: 4, credits: 3.5, responded: 2, responseSeconds: 1800 });

    // filtros: só o chat, só a Comunidade, uma sala
    const chatOnly = await moderationHealth(db, tenantId, { from, to, module: 'chat' });
    expect(chatOnly.rows.map((r) => r.kind)).toEqual(['room']);
    const one = await moderationHealth(db, tenantId, { from, to, community: c1 });
    expect(one.rows.map((r) => r.key)).toEqual([`community:${c1}`]);
    expect((await moderationHealth(db, tenantId, { from, to, room: r1 })).total.items).toBe(3);
  });

  it('recusa período vazio ou longo demais', async () => {
    const at = new Date();
    await expect(moderationHealth(db, tenantId, { from: at, to: at })).rejects.toThrow(RangeError);
    await expect(
      moderationHealth(db, tenantId, { from: new Date(at.getTime() - 100 * 24 * H), to: at }),
    ).rejects.toThrow(RangeError);
  });

  it('o piso do UUIDv7 ordena junto com o tempo', () => {
    expect(uuidV7Floor(new Date(0))).toBe('00000000-0000-0000-0000-000000000000');
    expect(uuidV7Floor(new Date(1_700_000_000_000)) < uuidV7Floor(new Date(1_700_000_000_001))).toBe(true);
  });
});
