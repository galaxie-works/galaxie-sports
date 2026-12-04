import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHAT_VISIBILITY_CHANNEL,
  closeCase,
  closeDb,
  createDb,
  fileReport,
  runMigrations,
  contentUnderLegalHold,
  setContentVisibility,
  undoDecision,
  type Database,
  type ModerationClocks,
} from '../src/index.js';

/** Aprovar ou desfazer na fila devolve o que a Cosmos tirou do ar (#1810), no chat e nas Comunidades. */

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

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 5 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  const [t] = await pg`insert into api.tenant (slug, name, plan, modules)
    values ('devolver-a', 'devolver-a', 'enterprise', ${['chat', 'communities']}) returning id`;
  tenantId = t!.id as string;
}, 60_000);

afterAll(async () => {
  await pg?.end();
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

let seq = 0;
async function profile(): Promise<string> {
  seq += 1;
  const [acc] = await pg`insert into fan.account (tenant_id, external_account_id)
    values (${tenantId}, ${`acc_${seq}`}) returning id`;
  const [prof] = await pg`insert into fan.profile
      (tenant_id, account_id, external_profile_id, nickname, age_band, country, locale)
    values (${tenantId}, ${acc!.id}, ${`prof_${seq}`}, ${`Torcedor${seq}`}, '18plus', 'BR', 'pt-BR') returning id`;
  return prof!.id as string;
}

const day = 24 * 3600_000;
const later = new Date(Date.now() + 365 * day);
const clocks = (at = Date.now()): ModerationClocks => ({
  contentPurgeAt: new Date(at + 30 * day),
  decisionPurgeAt: new Date(at + 365 * day),
});
const mod = { id: 'user:mod', kind: 'person' as const };

async function room(): Promise<{ id: string; eventId: string }> {
  const eventId = randomUUID();
  const [r] =
    await pg`insert into chat.room (tenant_id, event_id) values (${tenantId}, ${eventId}) returning id`;
  return { id: r!.id as string, eventId };
}

async function message(roomId: string, author: string, visibility: string, flags: string[]): Promise<string> {
  const [m] =
    await pg`insert into chat.message (tenant_id, room_id, profile_id, body, visibility, flags, purge_at)
    values (${tenantId}, ${roomId}, ${author}, 'oi', ${visibility}, ${flags}, ${later}) returning id`;
  return m!.id as string;
}

async function post(author: string, visibility: string, flags: string[], moderatedBy: string | null) {
  const [c] = await pg`insert into community.community (tenant_id, anchor_type, anchor_id)
    values (${tenantId}, 'sport', ${`esporte-${randomUUID()}`}) returning id`;
  const [p] = await pg`insert into community.post
      (tenant_id, community_id, author, profile_id, body, visibility, flags, moderated_by, purge_at)
    values (${tenantId}, ${c!.id}, 'member', ${author}, 'texto', ${visibility}, ${flags}, ${moderatedBy}, ${later})
    returning id, community_id`;
  return { id: p!.id as string, communityId: p!.community_id as string };
}

async function comment(postId: string, author: string, moderatedBy: string | null): Promise<string> {
  const [c] = await pg`insert into community.comment
      (tenant_id, post_id, profile_id, body, visibility, moderated_by, purge_at)
    values (${tenantId}, ${postId}, ${author}, 'comentário', 'hidden', ${moderatedBy}, ${later}) returning id`;
  return c!.id as string;
}

/** Caso da Cosmos: aberto (vai à fila) ou já fechado por ela (age sozinha, pode ser desfeito). */
async function cosmosCase(input: {
  module: 'chat' | 'communities';
  targetType: string;
  targetId: string;
  author: string;
  open: boolean;
}): Promise<string> {
  const [c] = await pg`insert into engage.moderation_case
      (tenant_id, source, target_type, target_id, target_profile_id, module, severity, status,
       resolved_at, resolved_by, detail, hidden_at)
    values (${tenantId}, 'cosmos', ${input.targetType}, ${input.targetId}, ${input.author}, ${input.module}, 60,
            ${input.open ? 'open' : 'resolved'}, ${input.open ? null : new Date()}, ${input.open ? null : 'cosmos'},
            ${pg.json({ cosmos: { category: 'insult' } })}, now())
    returning id`;
  return c!.id as string;
}

const chatRow = async (id: string) =>
  (await pg`select visibility, flags from chat.message where id = ${id}`)[0] as {
    visibility: string;
    flags: string[];
  };
const contentRow = async (table: 'post' | 'comment', id: string) =>
  (
    await pg.unsafe<{ visibility: string; flags: string[]; moderated_by: string | null }[]>(
      `select visibility, flags, moderated_by from community.${table} where id = $1`,
      [id],
    )
  )[0];

describe('aprovar ou desfazer devolve o que a Cosmos tirou do ar (#1810)', () => {
  it('chat: aprovar devolve a mensagem pública e avisa a sala aberta', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'hidden', ['cosmos_hidden']);
    const caseId = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: id,
      author,
      open: true,
    });

    const heard: string[] = [];
    const sub = await pg.listen(CHAT_VISIBILITY_CHANNEL, (payload) => heard.push(payload));
    try {
      const ok = await closeCase(db, {
        tenantId,
        caseId,
        status: 'dismissed',
        actor: mod,
        reason: 'queue.approve',
        note: null,
        clocks: clocks(),
      });
      expect(ok).toBe(true);
      await expect.poll(() => heard.length).toBe(1);
    } finally {
      await sub.unlisten();
    }
    const row = await chatRow(id);
    expect(row.visibility).toBe('public');
    // devolvida pela equipe: a decisão atrasada da Cosmos não esconde de novo
    expect(row.flags).toEqual(['restored']);
    const notice = JSON.parse(heard[0]!) as Record<string, unknown>;
    expect(notice).toMatchObject({ t: tenantId, r: r.id, f: r.eventId, m: id, h: false });
    const [audit] = await pg`select rules from engage.moderation_audit
      where case_id = ${caseId} and action = 'case.dismiss'`;
    expect(audit!.rules).toEqual({ restored: true });
  });

  it('chat: desfazer devolve em silêncio invisível o que estava assim, sem aviso à sala', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'hidden', ['suspect', 'was_shadow', 'cosmos_hidden']);
    const caseId = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: id,
      author,
      open: false,
    });

    const heard: string[] = [];
    const sub = await pg.listen(CHAT_VISIBILITY_CHANNEL, (payload) => heard.push(payload));
    try {
      const out = await undoDecision(db, { tenantId, caseId, actor: mod, note: null, clocks: clocks() });
      expect(out).toEqual({ ok: true, revoked: 0 });
      // dá tempo do aviso chegar, se tivesse saído
      await pg`select pg_sleep(0.2)`;
    } finally {
      await sub.unlisten();
    }
    expect(heard).toEqual([]);
    const row = await chatRow(id);
    expect(row.visibility).toBe('shadow');
    expect(row.flags).toEqual(['suspect', 'restored']);
  });

  it('chat: o que a equipe tirou à mão e o que está sob guarda legal não voltam', async () => {
    const author = await profile();
    const r = await room();
    const byStaff = await message(r.id, author, 'hidden', []);
    const held = await message(r.id, author, 'hidden', ['cosmos_hidden']);
    await pg`update chat.message set legal_hold_until = now() + interval '30 days' where id = ${held}`;
    for (const id of [byStaff, held]) {
      const caseId = await cosmosCase({
        module: 'chat',
        targetType: 'message',
        targetId: id,
        author,
        open: true,
      });
      const ok = await closeCase(db, {
        tenantId,
        caseId,
        status: 'dismissed',
        actor: mod,
        reason: 'queue.approve',
        note: null,
        clocks: clocks(),
      });
      expect(ok).toBe(true);
    }
    expect((await chatRow(byStaff)).visibility).toBe('hidden');
    expect((await chatRow(held)).visibility).toBe('hidden');
  });

  it('chat: remover (resolver) não devolve', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'hidden', ['cosmos_hidden']);
    const caseId = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: id,
      author,
      open: true,
    });
    await closeCase(db, {
      tenantId,
      caseId,
      status: 'resolved',
      actor: mod,
      reason: 'queue.remove',
      note: null,
      clocks: clocks(),
      hide: true,
    });
    // removido pela equipe: a marca da Cosmos sai (a decisão passa a ser da equipe, #1815)
    expect(await chatRow(id)).toEqual({ visibility: 'hidden', flags: [] });
  });

  it('Comunidades: aprovar devolve o post, e desfazer devolve o comentário, como decisão da equipe', async () => {
    const author = await profile();
    const p = await post(author, 'hidden', ['was_shadow'], 'cosmos');
    const postCase = await cosmosCase({
      module: 'communities',
      targetType: 'post',
      targetId: p.id,
      author,
      open: true,
    });
    expect(
      await closeCase(db, {
        tenantId,
        caseId: postCase,
        status: 'dismissed',
        actor: mod,
        reason: 'queue.approve',
        note: null,
        clocks: clocks(),
      }),
    ).toBe(true);
    expect(await contentRow('post', p.id)).toEqual({
      visibility: 'shadow',
      flags: [],
      moderated_by: 'user:mod',
    });

    const c = await comment(p.id, author, 'cosmos');
    const commentCase = await cosmosCase({
      module: 'communities',
      targetType: 'comment',
      // o id do caso pode vir em maiúsculas
      targetId: c.toUpperCase(),
      author,
      open: false,
    });
    const out = await undoDecision(db, {
      tenantId,
      caseId: commentCase,
      actor: mod,
      note: null,
      clocks: clocks(),
    });
    expect(out.ok).toBe(true);
    expect(await contentRow('comment', c)).toEqual({
      visibility: 'public',
      flags: [],
      moderated_by: 'user:mod',
    });
    const [audit] =
      await pg`select rules from engage.moderation_audit where case_id = ${commentCase} and action = 'undo'`;
    expect(audit!.rules).toMatchObject({ restored: true });
  });

  it('Comunidades: o que a equipe tirou do ar não volta pela fila', async () => {
    const author = await profile();
    const p = await post(author, 'hidden', [], 'user:outra');
    const caseId = await cosmosCase({
      module: 'communities',
      targetType: 'post',
      targetId: p.id,
      author,
      open: true,
    });
    const ok = await closeCase(db, {
      tenantId,
      caseId,
      status: 'dismissed',
      actor: mod,
      reason: 'queue.approve',
      note: null,
      clocks: clocks(),
    });
    expect(ok).toBe(true);
    expect(await contentRow('post', p.id)).toEqual({
      visibility: 'hidden',
      flags: [],
      moderated_by: 'user:outra',
    });
  });
  it('abuso infantil: aprovar depois da denúncia às autoridades não devolve', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'hidden', ['cosmos_hidden']);
    const caseId = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: id,
      author,
      open: true,
    });
    await pg`update engage.moderation_case set child_safety = true, authority_reported_at = now(), authority_reported_by = 'user:admin' where id = ${caseId}`;
    const ok = await closeCase(db, {
      tenantId,
      caseId,
      status: 'dismissed',
      actor: mod,
      reason: 'queue.approve',
      note: null,
      clocks: clocks(),
    });
    expect(ok).toBe(true);
    expect(await chatRow(id)).toEqual({ visibility: 'hidden', flags: ['cosmos_hidden'] });
  });

  it('aprovar antes de a Cosmos esconder marca o conteúdo como decisão da equipe', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'public', []);
    const chatCase = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: id,
      author,
      open: true,
    });
    const p = await post(author, 'public', [], null);
    const postCase = await cosmosCase({
      module: 'communities',
      targetType: 'post',
      targetId: p.id,
      author,
      open: true,
    });
    for (const caseId of [chatCase, postCase])
      expect(
        await closeCase(db, {
          tenantId,
          caseId,
          status: 'dismissed',
          actor: mod,
          reason: 'queue.approve',
          note: null,
          clocks: clocks(),
        }),
      ).toBe(true);
    // a decisão atrasada da Cosmos olha restored (chat) e moderated_by (Comunidades) e não esconde
    expect(await chatRow(id)).toEqual({ visibility: 'public', flags: ['restored'] });
    expect(await contentRow('post', p.id)).toEqual({
      visibility: 'public',
      flags: [],
      moderated_by: 'user:mod',
    });
  });
});

describe('remover e o limite de denúncias tiram do ar de verdade (#1815)', () => {
  const remove = (caseId: string) =>
    closeCase(db, {
      tenantId,
      caseId,
      status: 'resolved',
      actor: mod,
      reason: 'queue.remove',
      note: null,
      clocks: clocks(),
      hide: true,
    });
  const approve = (caseId: string) =>
    closeCase(db, {
      tenantId,
      caseId,
      status: 'dismissed',
      actor: mod,
      reason: 'queue.approve',
      note: null,
      clocks: clocks(),
    });
  const reportBy = (
    reporter: string,
    input: { module: string; targetType: string; targetId: string; author: string },
  ) =>
    fileReport(db, {
      tenantId,
      targetType: input.targetType,
      targetId: input.targetId,
      targetProfileId: input.author,
      module: input.module,
      room: null,
      community: null,
      reporterProfileId: reporter,
      reason: 'hate',
      note: null,
      content: null,
      clocks: clocks(),
      rules: { perHour: 20, hideAt: 3, hides: true, severity: () => 90 },
    });

  it('chat: remover tira do ar, desafixa e avisa a sala; em silêncio invisível guarda was_shadow', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'public', []);
    const shadow = await message(r.id, author, 'shadow', ['muted']);
    await pg`update chat.room set pinned_message_id = ${id}, pinned_by = 'user:mod', pinned_at = now() where id = ${r.id}`;
    const caseId = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: id,
      author,
      open: true,
    });
    const shadowCase = await cosmosCase({
      module: 'chat',
      targetType: 'message',
      targetId: shadow,
      author,
      open: true,
    });

    const heard: string[] = [];
    const sub = await pg.listen(CHAT_VISIBILITY_CHANNEL, (payload) => heard.push(payload));
    try {
      expect(await remove(caseId)).toBe(true);
      expect(await remove(shadowCase)).toBe(true);
      await expect.poll(() => heard.length).toBe(2);
    } finally {
      await sub.unlisten();
    }
    expect(await chatRow(id)).toEqual({ visibility: 'hidden', flags: [] });
    expect(await chatRow(shadow)).toEqual({ visibility: 'hidden', flags: ['muted', 'was_shadow'] });
    const [pinned] = await pg`select pinned_message_id from chat.room where id = ${r.id}`;
    expect(pinned!.pinned_message_id).toBeNull();
    expect(JSON.parse(heard[0]!)).toMatchObject({ r: r.id, f: r.eventId, m: id, h: true });
  });

  it('Comunidades: remover tira do ar, desafixa e grava quem decidiu; o que a Cosmos tirou passa à equipe', async () => {
    const author = await profile();
    const p = await post(author, 'public', [], null);
    await pg`update community.post set pinned_at = now(), pinned_by = 'user:mod' where id = ${p.id}`;
    const byCosmos = await post(author, 'hidden', [], 'cosmos');
    for (const id of [p.id, byCosmos.id])
      expect(
        await remove(
          await cosmosCase({ module: 'communities', targetType: 'post', targetId: id, author, open: true }),
        ),
      ).toBe(true);
    const [row] = await pg`select visibility, moderated_by, pinned_at from community.post where id = ${p.id}`;
    expect(row).toEqual({ visibility: 'hidden', moderated_by: 'user:mod', pinned_at: null });
    expect((await contentRow('post', byCosmos.id))?.moderated_by).toBe('user:mod');
  });

  it('chat: o limite de denúncias tira do ar até a revisão, e aprovar devolve', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'public', []);
    const target = { module: 'chat', targetType: 'message', targetId: id, author };
    const first = await reportBy(await profile(), target);
    await reportBy(await profile(), target);
    expect((await chatRow(id)).visibility).toBe('public');
    const third = await reportBy(await profile(), target);
    expect(third).toMatchObject({ ok: true, hidden: true });
    expect(await chatRow(id)).toEqual({ visibility: 'hidden', flags: ['report_hidden'] });

    expect(first.ok && (await approve(first.caseId))).toBe(true);
    expect(await chatRow(id)).toEqual({ visibility: 'public', flags: ['restored'] });
  });

  it('o limite de denúncias não tira o que a equipe já decidiu', async () => {
    const author = await profile();
    const r = await room();
    const restored = await message(r.id, author, 'public', ['restored']);
    const p = await post(author, 'public', [], 'user:outra');
    for (const target of [
      { module: 'chat', targetType: 'message', targetId: restored, author },
      { module: 'communities', targetType: 'post', targetId: p.id, author },
    ])
      for (let i = 0; i < 3; i++) await reportBy(await profile(), target);
    expect((await chatRow(restored)).visibility).toBe('public');
    expect((await contentRow('post', p.id))?.visibility).toBe('public');
  });

  it('Comunidades: o limite de denúncias tira o comentário do ar, e aprovar devolve', async () => {
    const author = await profile();
    const p = await post(author, 'public', [], null);
    const [c] = await pg`insert into community.comment (tenant_id, post_id, profile_id, body, purge_at)
      values (${tenantId}, ${p.id}, ${author}, 'comentário', ${later}) returning id`;
    const target = { module: 'communities', targetType: 'comment', targetId: c!.id as string, author };
    let caseId = '';
    for (let i = 0; i < 3; i++) {
      const out = await reportBy(await profile(), target);
      if (out.ok) caseId = out.caseId;
    }
    expect(await contentRow('comment', c!.id as string)).toEqual({
      visibility: 'hidden',
      flags: [],
      moderated_by: 'reports',
    });
    expect(await approve(caseId)).toBe(true);
    expect(await contentRow('comment', c!.id as string)).toEqual({
      visibility: 'public',
      flags: [],
      moderated_by: 'user:mod',
    });
  });
  it('o limite usa o alvo do caso: módulo trocado por quem denuncia não tira nada do ar', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'public', []);
    // o primeiro denunciante abre o caso noutro módulo; os seguintes mandam 'chat' para o mesmo alvo
    const first = await reportBy(await profile(), {
      module: 'gamification',
      targetType: 'message',
      targetId: id,
      author,
    });
    let last;
    for (let i = 0; i < 2; i++)
      last = await reportBy(await profile(), { module: 'chat', targetType: 'message', targetId: id, author });
    expect(first.ok && last?.ok && last.caseId === first.caseId).toBe(true);
    expect((await chatRow(id))?.visibility).toBe('public');
    // o caso continua no módulo do primeiro denunciante: aprovar não mexe na mensagem do chat
    expect(first.ok && (await approve(first.caseId))).toBe(true);
    expect(await chatRow(id)).toEqual({ visibility: 'public', flags: [] });
  });

  it('o limite não desafixa: aprovar devolve a fixada no topo; desfazer não vale para caso de denúncia', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'public', []);
    await pg`update chat.room set pinned_message_id = ${id}, pinned_by = 'user:mod', pinned_at = now() where id = ${r.id}`;
    const p = await post(author, 'public', [], null);
    await pg`update community.post set pinned_at = now(), pinned_by = 'user:mod' where id = ${p.id}`;
    const cases: string[] = [];
    for (const target of [
      { module: 'chat', targetType: 'message', targetId: id, author },
      { module: 'communities', targetType: 'post', targetId: p.id, author },
    ]) {
      let out;
      for (let i = 0; i < 3; i++) out = await reportBy(await profile(), target);
      expect(out).toMatchObject({ ok: true, hidden: true });
      if (out?.ok) cases.push(out.caseId);
    }
    expect((await chatRow(id))?.visibility).toBe('hidden');
    const [pinnedRoom] = await pg`select pinned_message_id from chat.room where id = ${r.id}`;
    expect(pinnedRoom!.pinned_message_id).toBe(id);
    for (const caseId of cases) expect(await approve(caseId)).toBe(true);
    expect((await chatRow(id))?.visibility).toBe('public');
    const [back] =
      await pg`select visibility, moderated_by, pinned_at is not null as pinned from community.post where id = ${p.id}`;
    expect(back).toEqual({ visibility: 'public', moderated_by: 'user:mod', pinned: true });
  });
  it('remover depois do limite tira a fixada do topo', async () => {
    const author = await profile();
    const r = await room();
    const id = await message(r.id, author, 'public', []);
    await pg`update chat.room set pinned_message_id = ${id}, pinned_by = 'user:mod', pinned_at = now() where id = ${r.id}`;
    const p = await post(author, 'public', [], null);
    await pg`update community.post set pinned_at = now(), pinned_by = 'user:mod' where id = ${p.id}`;
    for (const target of [
      { module: 'chat', targetType: 'message', targetId: id, author },
      { module: 'communities', targetType: 'post', targetId: p.id, author },
    ]) {
      let out;
      for (let i = 0; i < 3; i++) out = await reportBy(await profile(), target);
      expect(out?.ok && (await remove(out.caseId))).toBe(true);
    }
    expect(await chatRow(id)).toEqual({ visibility: 'hidden', flags: [] });
    const [pinnedRoom] = await pg`select pinned_message_id from chat.room where id = ${r.id}`;
    expect(pinnedRoom!.pinned_message_id).toBeNull();
    const [row] = await pg`select visibility, moderated_by, pinned_at from community.post where id = ${p.id}`;
    expect(row).toEqual({ visibility: 'hidden', moderated_by: 'user:mod', pinned_at: null });
  });
});

describe('painel das Comunidades: tirar e devolver (#1818)', () => {
  it('devolve em silêncio invisível o que estava assim, e não devolve o que está sob guarda', async () => {
    const author = await profile();
    const shadow = await post(author, 'shadow', [], null);
    const set = (id: string, visibility: 'public' | 'hidden') =>
      setContentVisibility(db, { tenantId, kind: 'post', id, visibility, actor: 'user:mod' });
    expect(await set(shadow.id, 'hidden')).toBe(true);
    expect(await contentRow('post', shadow.id)).toEqual({
      visibility: 'hidden',
      flags: ['was_shadow'],
      moderated_by: 'user:mod',
    });
    expect(await set(shadow.id, 'public')).toBe(true);
    expect(await contentRow('post', shadow.id)).toEqual({
      visibility: 'shadow',
      flags: [],
      moderated_by: 'user:mod',
    });

    // a Cosmos tirou um comentário em silêncio invisível: devolver pelo painel volta shadow
    const p = await post(author, 'public', [], null);
    const [c] =
      await pg`insert into community.comment (tenant_id, post_id, profile_id, body, visibility, flags, moderated_by, purge_at)
      values (${tenantId}, ${p.id}, ${author}, 'oi', 'hidden', ${['was_shadow']}, 'cosmos', ${later}) returning id`;
    expect(
      await setContentVisibility(db, {
        tenantId,
        kind: 'comment',
        id: c!.id as string,
        visibility: 'public',
        actor: 'user:mod',
      }),
    ).toBe(true);
    expect((await contentRow('comment', c!.id as string))?.visibility).toBe('shadow');

    const held = await post(author, 'hidden', [], 'legal_hold');
    await pg`update community.post set legal_hold_until = now() + interval '30 days' where id = ${held.id}`;
    expect(await set(held.id, 'public')).toBe(false);
    // sob guarda nada muda, e o painel sabe dizer por quê (#1820)
    expect(await contentRow('post', held.id)).toEqual({
      visibility: 'hidden',
      flags: [],
      moderated_by: 'legal_hold',
    });
    const underHold = (id: string) => contentUnderLegalHold(db, { tenantId, kind: 'post', id });
    expect(await underHold(held.id)).toBe(true);
    expect(await underHold(shadow.id)).toBe(false);

    // guarda vencida: devolve
    await pg`update community.post set legal_hold_until = now() - interval '1 day' where id = ${held.id}`;
    expect(await underHold(held.id)).toBe(false);
    expect(await set(held.id, 'public')).toBe(true);
    expect((await contentRow('post', held.id))?.visibility).toBe('public');

    // público, tirado e devolvido: volta público, sem marca
    const pub = await post(author, 'public', [], null);
    expect(await set(pub.id, 'hidden')).toBe(true);
    expect(await contentRow('post', pub.id)).toEqual({
      visibility: 'hidden',
      flags: [],
      moderated_by: 'user:mod',
    });
    expect(await set(pub.id, 'public')).toBe(true);
    expect(await contentRow('post', pub.id)).toEqual({
      visibility: 'public',
      flags: [],
      moderated_by: 'user:mod',
    });
  });
});
