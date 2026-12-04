/**
 * Destaques do anfitrião na Sala do Jogo (#968): publicar avisa o canal no commit (não antes, nem se voltar atrás),
 * a lista mostra só os do cliente e no ar, e tirar do ar marca a linha e avisa de novo.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHAT_HIGHLIGHT_CHANNEL,
  closeDb,
  createDb,
  listRoomHighlights,
  parseChatHighlight,
  postRoomHighlight,
  readRoomHighlight,
  removeRoomHighlight,
  runMigrations,
  type ChatHighlightNotice,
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
const notices: ChatHighlightNotice[] = [];
const fixture = randomUUID();

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 3 });
  pg = postgres(testUrl, { max: 2, onnotice: () => {} });
  const tenant = async (slug: string) =>
    (
      await pg`insert into api.tenant (slug, name, plan, modules)
        values (${slug}, ${slug}, 'enterprise', ${['live_chat']}) returning id`
    )[0]!.id as string;
  tenantId = await tenant('anfitriao-a');
  otherTenant = await tenant('anfitriao-b');
  await pg.listen(CHAT_HIGHLIGHT_CHANNEL, (payload) => {
    const n = parseChatHighlight(payload);
    if (n) notices.push(n);
  });
}, 60_000);

afterAll(async () => {
  await pg?.end();
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

const settle = () => new Promise((r) => setTimeout(r, 150));
const post = (body: string, tenant = tenantId) =>
  postRoomHighlight(db, {
    tenantId: tenant,
    eventId: fixture,
    body,
    hostLabel: 'Clube',
    minute: 12,
    by: 'tenant:u1',
  });

describe('destaques do anfitrião (#968)', () => {
  it('publica, avisa o canal e lista do mais novo ao mais antigo, só do cliente', async () => {
    notices.length = 0;
    const a = await post('Primeiro');
    const b = await post('Segundo');
    await post('De outro cliente', otherTenant);
    await settle();
    const list = await listRoomHighlights(db, tenantId, fixture);
    expect(list.map((h) => h.body)).toEqual(['Segundo', 'Primeiro']);
    expect(list[0]).toMatchObject({ hostLabel: 'Clube', minute: 12 });
    expect(notices.filter((n) => n.tenantId === tenantId)).toEqual([
      { tenantId, fixtureId: fixture, highlightId: a.id, removed: false },
      { tenantId, fixtureId: fixture, highlightId: b.id, removed: false },
    ]);
  });

  it('transação que volta atrás não publica nem avisa', async () => {
    notices.length = 0;
    await expect(
      db.transaction(async (tx) => {
        await postRoomHighlight(tx as unknown as Database, {
          tenantId,
          eventId: fixture,
          body: 'Volta atrás',
          hostLabel: 'Clube',
          minute: null,
          by: 'tenant:u1',
        });
        throw new Error('desfaz');
      }),
    ).rejects.toThrow('desfaz');
    await settle();
    expect((await listRoomHighlights(db, tenantId, fixture, 10)).map((h) => h.body)).not.toContain(
      'Volta atrás',
    );
    expect(notices).toEqual([]);
  });

  it('tirar do ar marca a linha, avisa e não repete', async () => {
    const h = await post('Sai do ar');
    notices.length = 0;
    expect(
      await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: h.id, by: 'tenant:u2' }),
    ).toBe(true);
    expect(
      await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: h.id, by: 'tenant:u2' }),
    ).toBe(false);
    // de outro cliente não tira
    const other = await post('Outro', otherTenant);
    expect(
      await removeRoomHighlight(db, { tenantId, eventId: fixture, highlightId: other.id, by: 'tenant:u2' }),
    ).toBe(false);
    await settle();
    expect(notices.filter((n) => n.removed)).toEqual([
      { tenantId, fixtureId: fixture, highlightId: h.id, removed: true },
    ]);
    expect(await readRoomHighlight(db, tenantId, h.id)).toBeNull();
    const [row] = await pg`select removed_by from chat.room_highlight where id = ${h.id}`;
    expect(row!.removed_by).toBe('tenant:u2');
  });

  it('o banco recusa texto vazio ou longo demais', async () => {
    await expect(post('')).rejects.toThrow();
    await expect(post('x'.repeat(281))).rejects.toThrow();
  });

  it('aviso inválido do canal vira null', () => {
    expect(parseChatHighlight('não é json')).toBeNull();
    expect(parseChatHighlight(JSON.stringify({ t: tenantId, f: fixture, h: 'x', x: false }))).toBeNull();
  });
});
