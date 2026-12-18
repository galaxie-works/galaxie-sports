import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveScreen,
  closeDb,
  createDb,
  createPublishableKey,
  createScreen,
  getPublishedScreen,
  getScreenVersion,
  listScreens,
  listScreenVersions,
  publishScreen,
  saveWidget,
  restoreScreenVersion,
  runMigrations,
  saveScreenDraft,
  ScreenNotFoundError,
  ScreenRevisionConflictError,
  ScreenVersionNotFoundError,
  tenant,
  verifyPublishableKey,
  type Database,
  type ScreenDocumentJson,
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
let db: Database;
let tenantA: string;
let tenantB: string;

const doc = (kind: string): ScreenDocumentJson => ({
  schema: 1,
  context: 'event',
  sport: 'football',
  locale: 'pt-BR',
  market: 'BR',
  blocks: [{ id: 'b1', type: 'widget', kind }],
});

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 3 });
  const rows = await db
    .insert(tenant)
    .values([
      { slug: 'operadora-screens', name: 'Operadora', plan: 'fan_experience', modules: ['core_data'] },
      { slug: 'outra-screens', name: 'Outra', plan: 'core_data', modules: ['core_data'] },
    ])
    .returning({ id: tenant.id });
  tenantA = rows[0]!.id;
  tenantB = rows[1]!.id;
});

afterAll(async () => {
  if (db) await closeDb(db);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.end();
});

describe('screens', () => {
  it('rascunho não vai ao ar até publicar; publicar cria versões em sequência', async () => {
    const s = await createScreen(db, {
      tenantId: tenantA,
      name: ' Jogo encerrado ',
      draft: doc('match_card'),
      createdBy: 'u1',
    });
    expect(s).toMatchObject({ name: 'Jogo encerrado', draftRevision: 1, publishedVersion: null });
    expect(await getPublishedScreen(db, s.id)).toBeNull();

    const p1 = await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1', revision: 1 });
    expect(p1.version.version).toBe(1);
    expect(p1.screen.publishedVersion).toBe(1);

    // editar o rascunho não muda o que está no ar
    const s2 = await saveScreenDraft(db, {
      tenantId: tenantA,
      id: s.id,
      revision: 1,
      name: 'Jogo encerrado',
      draft: doc('lineups'),
    });
    expect(s2.draftRevision).toBe(2);
    const live = await getPublishedScreen(db, s.id);
    expect(live?.version.document.blocks).toEqual([{ id: 'b1', type: 'widget', kind: 'match_card' }]);

    const p2 = await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u2' });
    expect(p2.version).toMatchObject({ version: 2, restoredFrom: null, publishedBy: 'u2' });
    expect((await getPublishedScreen(db, s.id))?.version.document.blocks).toEqual([
      { id: 'b1', type: 'widget', kind: 'lineups' },
    ]);
  });

  it('revisão antiga é recusada ao gravar e ao publicar', async () => {
    const s = await createScreen(db, {
      tenantId: tenantA,
      name: 'Ao vivo',
      draft: doc('match_card'),
      createdBy: 'u1',
    });
    await saveScreenDraft(db, {
      tenantId: tenantA,
      id: s.id,
      revision: 1,
      name: 'Ao vivo',
      draft: doc('match_stats'),
    });
    await expect(
      saveScreenDraft(db, {
        tenantId: tenantA,
        id: s.id,
        revision: 1,
        name: 'Ao vivo',
        draft: doc('lineups'),
      }),
    ).rejects.toMatchObject({ currentRevision: 2 });
    await expect(
      publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1', revision: 1 }),
    ).rejects.toBeInstanceOf(ScreenRevisionConflictError);
    expect(
      (await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1', revision: 2 })).version
        .version,
    ).toBe(1);
  });

  it('voltar a uma versão publica uma cópia com número novo e põe a cópia no rascunho', async () => {
    const s = await createScreen(db, {
      tenantId: tenantA,
      name: 'Antes do jogo',
      draft: doc('countdown'),
      createdBy: 'u1',
    });
    await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1' });
    await saveScreenDraft(db, {
      tenantId: tenantA,
      id: s.id,
      revision: 1,
      name: 'Antes do jogo',
      draft: doc('head_to_head'),
    });
    await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1' });

    // revisão velha (o editor leu antes do último rascunho): não troca o rascunho de ninguém
    await expect(
      restoreScreenVersion(db, { tenantId: tenantA, id: s.id, version: 1, publishedBy: 'u3', revision: 1 }),
    ).rejects.toBeInstanceOf(ScreenRevisionConflictError);
    const r = await restoreScreenVersion(db, {
      tenantId: tenantA,
      id: s.id,
      version: 1,
      publishedBy: 'u3',
      revision: 2,
    });
    expect(r.version).toMatchObject({ version: 3, restoredFrom: 1 });
    expect(r.screen).toMatchObject({ publishedVersion: 3, draftRevision: 3 });
    expect(r.screen.draft.blocks).toEqual(doc('countdown').blocks);
    expect((await listScreenVersions(db, tenantA, s.id)).map((v) => v.version)).toEqual([3, 2, 1]);
    // a versão 1 continua igual (linha imutável)
    expect((await getScreenVersion(db, tenantA, s.id, 1))?.document.blocks).toEqual(doc('countdown').blocks);
    await expect(
      restoreScreenVersion(db, { tenantId: tenantA, id: s.id, version: 99, publishedBy: 'u3' }),
    ).rejects.toBeInstanceOf(ScreenVersionNotFoundError);
  });

  it('outro tenant não lê, não grava, não publica e não arquiva', async () => {
    const s = await createScreen(db, {
      tenantId: tenantA,
      name: 'Privada',
      draft: doc('match_card'),
      createdBy: 'u1',
    });
    await expect(
      saveScreenDraft(db, { tenantId: tenantB, id: s.id, revision: 1, name: 'x', draft: doc('lineups') }),
    ).rejects.toBeInstanceOf(ScreenNotFoundError);
    await expect(publishScreen(db, { tenantId: tenantB, id: s.id, publishedBy: 'x' })).rejects.toBeInstanceOf(
      ScreenNotFoundError,
    );
    expect(await listScreenVersions(db, tenantB, s.id)).toEqual([]);
    expect(await archiveScreen(db, tenantB, s.id)).toBe(false);
    expect((await listScreens(db, tenantB)).map((x) => x.id)).not.toContain(s.id);
  });

  it('arquivar tira do painel e do ar', async () => {
    const s = await createScreen(db, {
      tenantId: tenantA,
      name: 'Arquivar',
      draft: doc('match_card'),
      createdBy: 'u1',
    });
    await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1' });
    expect(await getPublishedScreen(db, s.id)).not.toBeNull();
    expect(await archiveScreen(db, tenantA, s.id)).toBe(true);
    expect(await getPublishedScreen(db, s.id)).toBeNull();
    expect((await listScreens(db, tenantA)).map((x) => x.id)).not.toContain(s.id);
    await expect(
      publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1' }),
    ).rejects.toBeInstanceOf(ScreenNotFoundError);
  });

  it('chave presa à Screen (#2539): tipos da versão publicada, e arquivar revoga a chave', async () => {
    const shop = await saveWidget(db, {
      tenantId: tenantA,
      name: 'Loja',
      kind: 'shop_the_game',
      config: {} as never,
      createdBy: 'u1',
    });
    const s = await createScreen(db, {
      tenantId: tenantA,
      name: 'Com chave',
      draft: {
        ...doc('match_card'),
        blocks: [
          { id: 'b1', type: 'widget', kind: 'match_card' },
          {
            id: 'g1',
            type: 'tabs',
            tabs: [
              {
                id: 't1',
                label: { 'pt-BR': 'Chat' },
                blocks: [{ id: 'b2', type: 'widget', kind: 'live_chat' }],
              },
              {
                id: 't2',
                label: { 'pt-BR': 'Loja' },
                blocks: [{ id: 'r1', type: 'widget_ref', widgetId: shop.id }],
              },
            ],
          },
        ],
      },
      createdBy: 'u1',
    });
    await publishScreen(db, { tenantId: tenantA, id: s.id, publishedBy: 'u1' });
    const { key } = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'Screen',
      allowedOrigins: ['https://portal.exemplo.com'],
      screenId: s.id,
    });
    const v = await verifyPublishableKey(db, key);
    expect(v?.screenId).toBe(s.id);
    expect([...(v?.screenKinds ?? [])].sort()).toEqual(['live_chat', 'match_card', 'shop_the_game']);
    expect(v?.screenWidgetIds).toEqual([shop.id]);

    // a chave não fica presa a um widget e a uma Screen ao mesmo tempo, nem a Screen de outro tenant
    await expect(
      createPublishableKey(db, {
        tenantId: tenantB,
        name: 'Outra',
        allowedOrigins: ['https://portal.exemplo.com'],
        screenId: s.id,
      }),
    ).rejects.toThrow();

    expect(await archiveScreen(db, tenantA, s.id)).toBe(true);
    expect(await verifyPublishableKey(db, key)).toBeNull();
  });

  it('chave de Screen de campeonato inclui a Screen de jogo ligada (#2539)', async () => {
    const ev = await createScreen(db, {
      tenantId: tenantA,
      name: 'Jogo ligado',
      draft: doc('match_odds'),
      createdBy: 'u1',
    });
    await publishScreen(db, { tenantId: tenantA, id: ev.id, publishedBy: 'u1' });
    const comp = await createScreen(db, {
      tenantId: tenantA,
      name: 'Campeonato',
      draft: {
        ...doc('competition_fixtures'),
        context: 'competition',
        eventScreenId: ev.id,
      } as ScreenDocumentJson,
      createdBy: 'u1',
    });
    await publishScreen(db, { tenantId: tenantA, id: comp.id, publishedBy: 'u1' });
    const { key } = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'Campeonato',
      allowedOrigins: ['https://portal.exemplo.com'],
      screenId: comp.id,
    });
    const v = await verifyPublishableKey(db, key);
    expect([...(v?.screenKinds ?? [])].sort()).toEqual(['competition_fixtures', 'match_odds']);
  });
});
