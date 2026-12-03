import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveWidget,
  BrandThemeLimitError,
  BrandThemeNameTakenError,
  BrandThemeNotFoundError,
  closeDb,
  deleteWidgetTheme,
  getWidgetTheme,
  listWidgetThemes,
  saveWidgetTheme,
  createDb,
  createPublishableKey,
  getWidget,
  hashPublishableKey,
  listActivePublishableOrigins,
  listPublishableKeys,
  listKeyEvents,
  listWidgets,
  MAX_PUBLISHABLE_KEYS_PER_TENANT,
  PUBLISHABLE_TEST_KEY_PREFIX,
  PublishableKeyLimitError,
  publishableKey,
  revokePublishableKey,
  runMigrations,
  saveWidget,
  setPublishableKeyLocale,
  tenant,
  touchPublishableKey,
  verifyPublishableKey,
  type Database,
  type WidgetConfig,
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

const config: WidgetConfig = {
  theme: {
    primary: '#0a84ff',
    background: '#ffffff',
    surface: '#f5f5f7',
    foreground: '#111111',
    mutedForeground: '#6b7280',
    border: '#e5e7eb',
    radius: 12,
    fontFamily: 'Inter, sans-serif',
    density: 'comfortable',
    mode: 'light',
  },
  locale: 'pt-BR',
  market: 'BR',
  defaults: { sport: 'football', competitionId: 'c1' },
};

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await runMigrations(testUrl);
  db = createDb(testUrl, { max: 3 });
  const rows = await db
    .insert(tenant)
    .values([
      {
        slug: 'operadora-exemplo',
        name: 'Operadora Exemplo',
        plan: 'fan_experience',
        modules: ['core_data'],
      },
      { slug: 'outra', name: 'Outra', plan: 'core_data', modules: ['core_data'] },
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

describe('widgets', () => {
  it('cria, atualiza (versão sobe), lista e arquiva por tenant', async () => {
    const w = await saveWidget(db, {
      tenantId: tenantA,
      kind: 'match_card',
      name: ' Card do jogo ',
      config,
      createdBy: 'teste.admin@galaxie.test',
    });
    expect(w).toMatchObject({ kind: 'match_card', name: 'Card do jogo', version: 1, archivedAt: null });

    const v2 = await saveWidget(db, {
      tenantId: tenantA,
      id: w.id,
      kind: 'match_card',
      name: 'Card do jogo',
      config: { ...config, theme: { ...config.theme, mode: 'dark' } },
      createdBy: 'outra.pessoa@galaxie.test',
    });
    expect(v2.version).toBe(2);
    expect(v2.createdBy).toBe('teste.admin@galaxie.test');
    expect(v2.config.theme.mode).toBe('dark');

    // outro tenant não edita nem arquiva
    await expect(
      saveWidget(db, { tenantId: tenantB, id: w.id, kind: 'standings', name: 'x', config, createdBy: 'x' }),
    ).rejects.toThrow(/não encontrado/);
    expect(await archiveWidget(db, tenantB, w.id)).toBe(false);

    expect((await listWidgets(db, tenantA)).map((x) => x.id)).toEqual([w.id]);
    expect(await listWidgets(db, tenantB)).toEqual([]);
    expect(await getWidget(db, w.id)).toMatchObject({ id: w.id, version: 2 });
    expect(await getWidget(db, 'nao-e-uuid')).toBeNull();

    expect(await archiveWidget(db, tenantA, w.id)).toBe(true);
    expect(await archiveWidget(db, tenantA, w.id)).toBe(false);
    expect(await listWidgets(db, tenantA)).toEqual([]);
    expect((await getWidget(db, w.id))?.archivedAt).toBeInstanceOf(Date);
    await expect(
      saveWidget(db, { tenantId: tenantA, id: w.id, kind: 'match_card', name: 'x', config, createdBy: 'x' }),
    ).rejects.toThrow(/não encontrado/);
  });

  it('recusa tipo e nome inválidos', async () => {
    await expect(
      saveWidget(db, {
        tenantId: tenantA,
        kind: 'tipo_inexistente' as never,
        name: 'x',
        config,
        createdBy: 'x',
      }),
    ).rejects.toThrow(/Tipo/);
    await expect(
      saveWidget(db, { tenantId: tenantA, kind: 'standings', name: '  ', config, createdBy: 'x' }),
    ).rejects.toThrow(/Nome/);
  });
});

describe('chaves publicáveis', () => {
  it('guarda só o hash, lista sem segredo e verifica pela chave em texto puro', async () => {
    const created = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'App da Operadora Exemplo',
      allowedOrigins: ['https://App.Exemplo.com/', 'https://*.exemplo.com', 'https://app.exemplo.com'],
    });
    expect(created.key).toMatch(/^gs_pk_live_/);

    const [row] = await db.select().from(publishableKey).where(eq(publishableKey.id, created.id));
    expect(row!.keyHash).toBe(hashPublishableKey(created.key));
    expect(JSON.stringify(row)).not.toContain(created.key);
    expect(row!.allowedOrigins).toEqual(['https://app.exemplo.com', 'https://*.exemplo.com']);

    const listed = await listPublishableKeys(db, tenantA);
    expect(listed.map((k) => k.id)).toContain(created.id);
    expect(JSON.stringify(listed)).not.toContain(row!.keyHash);
    expect(await listPublishableKeys(db, tenantB)).toEqual([]);

    const verified = await verifyPublishableKey(db, created.key);
    expect(verified).toMatchObject({
      keyId: created.id,
      tenantId: tenantA,
      tenant: { slug: 'operadora-exemplo', modules: ['core_data'] },
      allowedOrigins: ['https://app.exemplo.com', 'https://*.exemplo.com'],
      widgetId: null,
      widgetKind: null,
    });
    // chave adulterada: troca o último caractere por outro (trocar sempre por '0' não mudava nada quando a
    // chave já terminava em '0', 1 em cada 16 chaves de base64url)
    const tampered = created.key.slice(0, -1) + (created.key.endsWith('A') ? 'E' : 'A');
    expect(tampered).not.toBe(created.key);
    expect(await verifyPublishableKey(db, tampered)).toBeNull();
    expect(await verifyPublishableKey(db, 'gs_live_qualquer')).toBeNull();
    expect(await listActivePublishableOrigins(db)).toEqual(
      expect.arrayContaining(['https://app.exemplo.com', 'https://*.exemplo.com']),
    );

    await touchPublishableKey(db, created.id, new Date('2026-10-23T12:00:00Z'));
    expect((await listPublishableKeys(db, tenantA)).find((k) => k.id === created.id)?.lastUsedAt).toEqual(
      new Date('2026-10-23T12:00:00Z'),
    );

    expect(await revokePublishableKey(db, tenantB, created.id)).toBe(false);
    expect(await revokePublishableKey(db, tenantA, created.id)).toBe(true);
    expect(await revokePublishableKey(db, tenantA, created.id)).toBe(false);
    expect(await verifyPublishableKey(db, created.key)).toBeNull();
  });

  it('valida origens na criação', async () => {
    await expect(
      createPublishableKey(db, { tenantId: tenantA, name: 'x', allowedOrigins: [] }),
    ).rejects.toThrow(/ao menos uma origem/);
    await expect(
      createPublishableKey(db, { tenantId: tenantA, name: 'x', allowedOrigins: ['https://*.com'] }),
    ).rejects.toThrow(/Origem inválida/);
  });

  it('chave presa a widget: exige widget do tenant e cai quando ele é arquivado', async () => {
    const w = await saveWidget(db, {
      tenantId: tenantA,
      kind: 'standings',
      name: 'Tabela',
      config,
      createdBy: 'x',
    });
    await expect(
      createPublishableKey(db, {
        tenantId: tenantB,
        name: 'x',
        allowedOrigins: ['https://b.test'],
        widgetId: w.id,
      }),
    ).rejects.toThrow(/Widget/);

    const created = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'Só a tabela',
      allowedOrigins: ['https://app.exemplo.com'],
      widgetId: w.id,
    });
    expect(await verifyPublishableKey(db, created.key)).toMatchObject({
      widgetId: w.id,
      widgetKind: 'standings',
    });
    const free = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'Qualquer widget',
      allowedOrigins: ['https://app.exemplo.com'],
    });
    await archiveWidget(db, tenantA, w.id);
    expect(await verifyPublishableKey(db, created.key)).toBeNull();
    // o painel mostra a chave presa como revogada; a chave sem widget continua valendo
    const keys = await listPublishableKeys(db, tenantA);
    expect(keys.find((k) => k.id === created.id)?.revokedAt).toBeInstanceOf(Date);
    expect(keys.find((k) => k.id === free.id)?.revokedAt).toBeNull();
    expect(await verifyPublishableKey(db, free.key)).not.toBeNull();
  });

  it('publicável de teste: só localhost; produção recusa localhost; o prefixo precisa bater com o ambiente', async () => {
    await expect(
      createPublishableKey(db, { tenantId: tenantA, name: 'x', allowedOrigins: ['http://localhost:3000'] }),
    ).rejects.toThrow(/chave de teste/);
    await expect(
      createPublishableKey(db, {
        tenantId: tenantA,
        name: 'x',
        env: 'test',
        allowedOrigins: ['https://app.exemplo.com'],
      }),
    ).rejects.toThrow(/só aceita localhost/);
    const dev = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'dev',
      env: 'test',
      allowedOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'],
    });
    expect(dev.key.startsWith(PUBLISHABLE_TEST_KEY_PREFIX)).toBe(true);
    expect(await verifyPublishableKey(db, dev.key)).toMatchObject({ env: 'test' });
    expect((await listPublishableKeys(db, tenantA)).find((k) => k.id === dev.id)).toMatchObject({
      env: 'test',
    });
    // linha adulterada para outro ambiente: a chave não autentica
    await db.update(publishableKey).set({ env: 'live' }).where(eq(publishableKey.id, dev.id));
    expect(await verifyPublishableKey(db, dev.key)).toBeNull();
  });

  it('teto de temas da marca vindo dos direitos (#1449): o erro cita o limite efetivo', async () => {
    const [t] = await db
      .insert(tenant)
      .values({ slug: 'teto-tema', name: 'Teto', plan: 'fan_experience', modules: ['core_data'] })
      .returning();
    const base = { tenantId: t!.id, theme: config.theme, createdBy: 'teste', max: 1 };
    await saveWidgetTheme(db, { ...base, name: 'um' });
    const err = await saveWidgetTheme(db, { ...base, name: 'dois' }).catch((e) => e);
    expect(err).toBeInstanceOf(BrandThemeLimitError);
    expect(err).toMatchObject({ max: 1, message: 'Limite de 1 temas da marca por tenant.' });
  });

  it('teto de chaves publicáveis ativas por tenant; revogar libera vaga', async () => {
    const [t] = await db
      .insert(tenant)
      .values({ slug: 'teto-pk', name: 'Teto', plan: 'fan_experience', modules: ['core_data'] })
      .returning();
    const ids: string[] = [];
    for (let i = 0; i < MAX_PUBLISHABLE_KEYS_PER_TENANT; i++)
      ids.push(
        (
          await createPublishableKey(db, {
            tenantId: t!.id,
            name: `k${i}`,
            allowedOrigins: ['https://t.test'],
          })
        ).id,
      );
    await expect(
      createPublishableKey(db, { tenantId: t!.id, name: 'extra', allowedOrigins: ['https://t.test'] }),
    ).rejects.toBeInstanceOf(PublishableKeyLimitError);
    // teto vindo dos direitos (#1449): com 21, mais uma vaga; o erro leva o limite efetivo
    await createPublishableKey(db, {
      tenantId: t!.id,
      name: 'k20',
      allowedOrigins: ['https://t.test'],
      max: 21,
    });
    await expect(
      createPublishableKey(db, { tenantId: t!.id, name: 'k21', allowedOrigins: ['https://t.test'], max: 21 }),
    ).rejects.toMatchObject({ max: 21 });
    expect(await revokePublishableKey(db, t!.id, ids[0]!)).toBe(true);
    await expect(
      createPublishableKey(db, {
        tenantId: t!.id,
        name: 'extra',
        allowedOrigins: ['https://t.test'],
        max: 21,
      }),
    ).resolves.toBeDefined();
  });

  it('troca o idioma de uma chave ativa do próprio tenant; revogada ou de outro tenant não muda (#1445)', async () => {
    const k = await createPublishableKey(db, {
      tenantId: tenantA,
      name: 'idioma',
      allowedOrigins: ['https://idioma.test'],
    });
    expect(await setPublishableKeyLocale(db, tenantA, k.id, 'es-AR')).toBe(true);
    const localeOf = async () =>
      (await listPublishableKeys(db, tenantA)).find((r) => r.id === k.id)?.defaultLocale;
    expect(await localeOf()).toBe('es-AR');
    expect(await setPublishableKeyLocale(db, tenantB, k.id, 'en')).toBe(false);
    expect(await localeOf()).toBe('es-AR');
    expect(await setPublishableKeyLocale(db, tenantA, k.id, null)).toBe(true);
    expect(await localeOf()).toBeNull();
    expect(await revokePublishableKey(db, tenantA, k.id)).toBe(true);
    expect(await setPublishableKeyLocale(db, tenantA, k.id, 'en')).toBe(false);
    expect(await setPublishableKeyLocale(db, tenantA, 'não-é-uuid', 'en')).toBe(false);
  });

  it('criação e revogação da publicável ficam na auditoria, com quem fez', async () => {
    const created = await createPublishableKey(db, {
      tenantId: tenantB,
      name: 'auditada',
      allowedOrigins: ['https://b.test'],
      actor: 'panel:user-1',
    });
    expect(await revokePublishableKey(db, tenantB, created.id, 'panel:user-2')).toBe(true);
    const events = (await listKeyEvents(db, tenantB)).filter((e) => e.keyId === created.id);
    expect(events.map((e) => [e.action, e.actor, e.keyKind]).reverse()).toEqual([
      ['issued', 'panel:user-1', 'publishable'],
      ['revoked', 'panel:user-2', 'publishable'],
    ]);
    expect(JSON.stringify(events)).not.toContain(created.key);
  });

  // estado do tenant (plataforma comercial F3): a verificação devolve a chave com `tenant.state` e `trialEndsAt`; quem
  // recusa é a API (`tenantStateProblem`: TRIAL_EXPIRED, SUBSCRIPTION_SUSPENDED…), testado em apps/api
  it('trial: a chave volta com o estado e o prazo do trial, inclusive vencido', async () => {
    const [t] = await db
      .insert(tenant)
      .values({
        slug: 'trial-pk',
        name: 'T',
        plan: 'trial',
        modules: ['core_data'],
        state: 'trial',
        trialEndsAt: new Date(Date.now() + 60_000),
      })
      .returning();
    const created = await createPublishableKey(db, {
      tenantId: t!.id,
      name: 'x',
      allowedOrigins: ['https://t.test'],
    });
    const before = await verifyPublishableKey(db, created.key);
    expect(before?.tenant).toMatchObject({ state: 'trial', trialEndsAt: t!.trialEndsAt });
    const past = new Date(Date.now() - 1000);
    await db.update(tenant).set({ trialEndsAt: past }).where(eq(tenant.id, t!.id));
    const after = await verifyPublishableKey(db, created.key);
    expect(after?.tenant).toMatchObject({ state: 'trial', trialEndsAt: past });
    await db.update(tenant).set({ state: 'trial_expired' }).where(eq(tenant.id, t!.id));
    expect((await verifyPublishableKey(db, created.key))?.tenant.state).toBe('trial_expired');
  });

  it('tenant suspenso: a chave volta com state = suspended (a API responde 402)', async () => {
    const created = await createPublishableKey(db, {
      tenantId: tenantB,
      name: 'B',
      allowedOrigins: ['https://b.test'],
    });
    expect((await verifyPublishableKey(db, created.key))?.tenant.state).toBe('active');
    await db.update(tenant).set({ status: 'suspended', state: 'suspended' }).where(eq(tenant.id, tenantB));
    expect((await verifyPublishableKey(db, created.key))?.tenant.state).toBe('suspended');
    // revogada continua null: não há o que responder por estado
    await db.update(tenant).set({ status: 'active', state: 'active' }).where(eq(tenant.id, tenantB));
  });
});

describe('temas da marca', () => {
  const brand = { ...config.theme, primary: '#e30613', fontFamily: 'Roboto, sans-serif', radius: 8 };

  it('widget ligado ao tema segue o tema, guarda só os ajustes e muda junto quando o tema muda', async () => {
    const { theme } = await saveWidgetTheme(db, {
      tenantId: tenantA,
      name: ' SKY+  claro ',
      theme: brand,
      createdBy: 'teste',
    });
    expect(theme.name).toBe('SKY+ claro');

    // o tema efetivo vem do banco, não do navegador; ajuste igual ao tema não vira ajuste
    const w = await saveWidget(db, {
      tenantId: tenantA,
      kind: 'standings',
      name: 'Tabela com tema',
      config: {
        ...config,
        theme: config.theme,
        brandThemeId: theme.id,
        themeOverrides: { radius: 0, primary: '#e30613' },
      },
      createdBy: 'teste',
    });
    expect(w.config.brandThemeId).toBe(theme.id);
    expect(w.config.themeOverrides).toEqual({ radius: 0 });
    expect(w.config.theme).toEqual({ ...brand, radius: 0 });

    const solo = await saveWidget(db, {
      tenantId: tenantA,
      kind: 'match_card',
      name: 'Sem tema',
      config,
      createdBy: 'teste',
    });

    expect((await listWidgetThemes(db, tenantA)).map((t) => [t.name, t.widgetCount])).toEqual([
      ['SKY+ claro', 1],
    ]);
    expect(await listWidgetThemes(db, tenantB)).toEqual([]);

    const updated = await saveWidgetTheme(db, {
      tenantId: tenantA,
      id: theme.id,
      name: 'SKY+ claro',
      theme: { ...brand, primary: '#0057b8', mode: 'dark' },
      createdBy: 'teste',
    });
    expect(updated.widgetsUpdated).toBe(1);
    const after = await getWidget(db, w.id);
    expect(after?.version).toBe(2);
    expect(after?.config.theme).toEqual({ ...brand, primary: '#0057b8', mode: 'dark', radius: 0 });
    expect((await getWidget(db, solo.id))?.version).toBe(1);

    // o tema passa a ter raio 0: o ajuste igual ao tema some e o raio volta a seguir o tema
    await saveWidgetTheme(db, {
      tenantId: tenantA,
      id: theme.id,
      name: 'SKY+ claro',
      theme: { ...brand, primary: '#0057b8', mode: 'dark', radius: 0 },
      createdBy: 'teste',
    });
    const normalized = await getWidget(db, w.id);
    expect(normalized?.config.themeOverrides).toBeUndefined();
    expect(normalized?.version).toBe(2);

    // apagar o tema desliga o widget sem mudar o visual
    expect(await deleteWidgetTheme(db, tenantB, theme.id)).toBeNull();
    expect(await deleteWidgetTheme(db, tenantA, theme.id)).toBe(1);
    const unlinked = await getWidget(db, w.id);
    expect(unlinked?.config.brandThemeId).toBeUndefined();
    expect(unlinked?.config.themeOverrides).toBeUndefined();
    expect(unlinked?.config.theme).toEqual(after?.config.theme);
    expect(await getWidgetTheme(db, tenantA, theme.id)).toBeNull();
  });

  it('nome repetido, tema de outro tenant e tema inexistente são recusados', async () => {
    const { theme } = await saveWidgetTheme(db, {
      tenantId: tenantA,
      name: 'Único',
      theme: brand,
      createdBy: 'teste',
    });
    await expect(
      saveWidgetTheme(db, { tenantId: tenantA, name: 'Único', theme: brand, createdBy: 'teste' }),
    ).rejects.toBeInstanceOf(BrandThemeNameTakenError);
    // o mesmo nome em outro tenant pode
    await saveWidgetTheme(db, { tenantId: tenantB, name: 'Único', theme: brand, createdBy: 'teste' });
    await expect(
      saveWidget(db, {
        tenantId: tenantB,
        kind: 'match_card',
        name: 'x',
        config: { ...config, brandThemeId: theme.id },
        createdBy: 'x',
      }),
    ).rejects.toBeInstanceOf(BrandThemeNotFoundError);
    await expect(
      saveWidgetTheme(db, { tenantId: tenantB, id: theme.id, name: 'x', theme: brand, createdBy: 'x' }),
    ).rejects.toBeInstanceOf(BrandThemeNotFoundError);
  });
});
