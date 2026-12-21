/**
 * Cenário 4 do brief (docs/qa/README.md), onda 3, #1324: o widget do cliente funciona numa página dele, fora da demo,
 * com a chave publicável.
 *
 * A marca é do seed, só deste arquivo (`marca-e2e-widget`), com uma chave publicável de teste presa à origem do portal
 * (`PORTAL_ORIGIN`). O Dono monta o widget no Builder; a página do portal (`fixtures/portal.html`), com o
 * `<script src="<demo>/embed.js">` e o `<galaxie-widget>`, é servida por um `http.createServer` do próprio teste nessa
 * origem e numa outra, fora da lista da chave. A chave entra na página só na hora de servir.
 *
 * Por que um servidor e não `page.route`: a resposta inventada pelo `route.fulfill` não tem endereço, o Chromium a
 * trata como rede pública e o Local Network Access barra o `embed.js` vindo do localhost. Com o portal servido de
 * verdade na máquina, a página é loopback como a demo, que é o caso de um portal e de uma plataforma na mesma rede.
 */
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { test as base, expect, type Browser, type Page } from '@playwright/test';

import { API_URL, DEMO_URL, seeded } from '../../src/env.ts';
import { loginWithCode } from '../../src/login.ts';
import { createPerson, ownIp, uniqueEmail } from '../../src/people.ts';
import { SEED_AWAY_TEAM, SEED_HOME_TEAM, type SportsSeed } from '../../src/sports.ts';

interface WidgetSeed {
  tenantId: string;
  publishableKey: string;
  portalOrigin: string;
}
const brand = () => JSON.parse(seeded('E2E_WIDGET')) as WidgetSeed;
const sports = () => JSON.parse(seeded('E2E_SPORTS')) as SportsSeed;

const PORTAL_HTML = readFileSync(new URL('../../fixtures/portal.html', import.meta.url), 'utf8');
const PORTAL_SCREEN_HTML = readFileSync(
  new URL('../../fixtures/portal-screen.html', import.meta.url),
  'utf8',
);
/** Outra origem da máquina, fora da lista da chave. */
const FOREIGN_ORIGIN = 'http://127.0.0.1:4556';
const OWNER_STATE = join(tmpdir(), `galaxie-e2e-widget-owner-${process.pid}.json`);
const ownerEmail = uniqueEmail('widget-dono');
const PRIMARY = '#E11D48';

/** `page` do Dono da marca no console, com IP próprio (a sessão é gravada no `beforeAll`). */
const test = base.extend<{ owner: Page }>({
  owner: async ({ browser }, use) => {
    const ctx = await browser.newContext({
      baseURL: DEMO_URL,
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo',
      storageState: OWNER_STATE,
    });
    const page = await ctx.newPage();
    await ownIp(page);
    await use(page);
    await ctx.close();
  },
});

test.describe.configure({ mode: 'serial' });
// a chave publicável vai no HTML do portal: sem trace nem captura, para ela não ficar em artefato
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

let servers: Server[] = [];

/**
 * Serve o portal nas duas origens (a permitida e a de fora); o `widget` da página vem na query `?w=`. Com `?s=` e `?e=`,
 * a página é o painel lateral com a Screen do jogo (#2538).
 */
async function startPortals() {
  const render = (widgetId: string) =>
    PORTAL_HTML.replaceAll('__DEMO_URL__', DEMO_URL)
      .replaceAll('__WIDGET_ID__', widgetId)
      .replaceAll('__KEY__', brand().publishableKey);
  // com `?c=1`, o carrossel "O que passou" com os dois jogos do seed, cada card com o event_id dele
  const renderScreen = (screenId: string, eventId: string, carousel: boolean) =>
    PORTAL_SCREEN_HTML.replaceAll('__DEMO_URL__', DEMO_URL)
      .replaceAll('__SCREEN_ID__', screenId)
      .replaceAll('__EVENT_ID__', eventId)
      .replaceAll(
        '__EVENTS__',
        JSON.stringify(
          carousel
            ? [
                { id: sports().finishedEventId, label: 'Encerrado ontem' },
                { id: sports().eventId, label: 'Amanhã' },
              ]
            : [],
        ),
      )
      .replaceAll('__KEY__', brand().publishableKey);
  servers = await Promise.all(
    [brand().portalOrigin, FOREIGN_ORIGIN].map(
      (origin) =>
        new Promise<Server>((resolve, reject) => {
          const server = createServer((req, res) => {
            const q = new URL(req.url ?? '/', origin).searchParams;
            const screen = q.get('s');
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            res.end(
              screen ? renderScreen(screen, q.get('e') ?? '', q.get('c') === '1') : render(q.get('w') ?? ''),
            );
          });
          const { hostname, port } = new URL(origin);
          server.once('error', reject);
          server.listen(Number(port), hostname, () => resolve(server));
        }),
    ),
  );
}

test.afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
});

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  await startPortals();
  await createPerson({
    email: ownerEmail,
    name: 'Dono Widget E2E',
    role: 'client',
    tenantId: brand().tenantId,
  });
  const ctx = await browser.newContext({
    baseURL: DEMO_URL,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  });
  const page = await ctx.newPage();
  await ownIp(page);
  await loginWithCode(page, page.request, ownerEmail, '/client');
  await ctx.storageState({ path: OWNER_STATE });
  await ctx.close();
});

/** Abre o portal de `origin` com o widget. Devolve os erros do console da página hospedeira. */
async function openPortal(page: Page, origin: string, widgetId: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${origin}/portal?w=${widgetId}`);
  await expect(page.getByRole('heading', { name: 'Portal E2E' })).toBeVisible();
  return errors;
}

/** O conteúdo do widget, dentro do Shadow DOM do `<galaxie-widget>` (os locators do Playwright atravessam). */
const widget = (page: Page) => page.locator('galaxie-widget');
/** O escudo do time no placar: o nome inteiro fica no rótulo (o texto mostra o nome curto). */
const crest = (page: Page, team: string) => widget(page).getByRole('img', { name: team, exact: true });

let widgetId = '';

test('o Dono monta o widget no Builder: placar do jogo do seed, cor primária própria, em português', async ({
  owner,
}) => {
  await owner.goto('/client/builder/new?type=match_card&sport=football');
  await owner.getByRole('textbox', { name: 'Nome do widget' }).fill('Placar do portal');
  await owner.getByRole('textbox', { name: 'Cor primária' }).fill(PRIMARY);
  await owner.getByRole('combobox', { name: 'Buscar competição, time ou jogo (time x time)' }).click();
  await owner.keyboard.type(SEED_HOME_TEAM);
  await owner
    .getByRole('option', { name: new RegExp(`${SEED_HOME_TEAM} x ${SEED_AWAY_TEAM}`) })
    .first()
    .click();
  await owner.getByRole('button', { name: 'Salvar widget' }).click();
  await owner.waitForURL(/\/client\/builder\/[0-9a-f-]{36}$/);
  widgetId = new URL(owner.url()).pathname.split('/').pop()!;
});

test('o script e a configuração públicos: /embed.js com ETag e /e/<id>.json com o que o Builder salvou', async ({
  request,
}) => {
  test.skip(!widgetId, 'depende do widget do teste anterior');
  const script = await request.get(`${DEMO_URL}/embed.js`);
  expect(script.status()).toBe(200);
  expect(script.headers()['content-type']).toMatch(/^application\/javascript/);
  const etag = script.headers()['etag'];
  expect(etag).toBeTruthy();
  const again = await request.get(`${DEMO_URL}/embed.js`, { headers: { 'if-none-match': etag! } });
  expect(again.status()).toBe(304);

  const config = await request.get(`${DEMO_URL}/e/${widgetId}.json`);
  expect(config.status()).toBe(200);
  const body = (await config.json()) as {
    kind: string;
    locale: string;
    theme: { primary?: string };
    defaults: { eventId?: string };
  };
  expect(body.kind).toBe('match_card');
  expect(body.locale).toBe('pt-BR');
  expect(JSON.stringify(body.theme).toLowerCase()).toContain(PRIMARY.toLowerCase());
  expect(JSON.stringify(body.defaults)).toContain(sports().eventId);
});

test('no portal da origem permitida o widget desenha o jogo do seed, com a cor do tema e sem erro', async ({
  page,
}) => {
  test.skip(!widgetId, 'depende do widget do primeiro teste');
  const errors = await openPortal(page, brand().portalOrigin, widgetId);
  await expect(crest(page, SEED_HOME_TEAM)).toBeVisible({ timeout: 20_000 });
  await expect(crest(page, SEED_AWAY_TEAM)).toBeVisible();
  await expect(widget(page).getByText('Agendado')).toBeVisible();
  // a cor primária do tema chega ao Shadow DOM como variável CSS
  const vars = await widget(page).evaluate((el) => el.shadowRoot?.innerHTML ?? '');
  expect(vars.toLowerCase()).toContain(PRIMARY.toLowerCase());
  // a página hospedeira continua inteira
  await expect(page.locator('#antes')).toBeVisible();
  await expect(page.locator('#depois')).toBeVisible();
  expect(errors).toEqual([]);
});

test('trocar o idioma no Builder muda o texto do widget no portal', async ({ owner, page }) => {
  test.skip(!widgetId, 'depende do widget do primeiro teste');
  const errors = await openPortal(page, brand().portalOrigin, widgetId);
  await expect(widget(page).getByText('Agendado')).toBeVisible({ timeout: 20_000 });

  await owner.goto(`/client/builder/${widgetId}`);
  await owner.getByRole('combobox', { name: 'Idioma' }).click();
  await owner.getByRole('option', { name: /English/ }).click();
  await owner.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(owner.getByText('Widget salvo (versão 2)').first()).toBeVisible();

  // a configuração pública fica em cache por até 60 s no navegador; o teste pede de novo sem cache
  await page.route(`${DEMO_URL}/e/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'cache-control': 'no-cache' } }),
  );
  await expect(async () => {
    await page.reload();
    await expect(crest(page, SEED_HOME_TEAM)).toBeVisible();
    await expect(widget(page).getByText('Scheduled')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  const lang = await page.request.get(`${DEMO_URL}/e/${widgetId}.json`, {
    headers: { 'cache-control': 'no-cache' },
  });
  expect(((await lang.json()) as { locale: string }).locale).toBe('en');
  expect(errors).toEqual([]);
});

test('numa origem não permitida a API recusa com ORIGIN_NOT_ALLOWED e a página não quebra', async ({
  page,
  request,
}) => {
  test.skip(!widgetId, 'depende do widget do primeiro teste');
  const res = await request.get(`${API_URL}/v1/events/${sports().eventId}`, {
    headers: { 'x-galaxie-publishable-key': brand().publishableKey, origin: FOREIGN_ORIGIN },
  });
  expect(res.status()).toBe(403);
  expect(((await res.json()) as { code: string }).code).toBe('ORIGIN_NOT_ALLOWED');

  // No navegador a recusa acontece já no preflight: a API não libera CORS para a origem de fora, então a página nem
  // chega a ler o 403 (a chamada falha na rede). O widget mostra o estado de erro com "tentar de novo".
  const blocked = page.waitForEvent('requestfailed', (r) => r.url().startsWith(`${API_URL}/v1/events/`));
  await openPortal(page, FOREIGN_ORIGIN, widgetId);
  await blocked;
  // nenhum dado do jogo chega; o widget fica no estado de erro e a página hospedeira segue de pé
  // o widget está em inglês desde o teste anterior
  await expect(widget(page).getByRole('alert')).toContainText("We couldn't load the data right now.");
  await expect(widget(page).getByRole('alert').getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(crest(page, SEED_HOME_TEAM)).toHaveCount(0);
  await expect(page.locator('#depois')).toBeVisible();
});

test('arquivar o widget no Builder: /e/<id>.json responde 404 e o portal mostra "widget indisponível"', async ({
  owner,
  page,
  request,
}) => {
  test.skip(!widgetId, 'depende do widget do primeiro teste');
  await owner.goto('/client/builder');
  // pelo id, não pelo nome: o retry do Playwright refaz o primeiro teste e cria outro "Placar do portal"
  const row = owner.getByRole('row').filter({ has: owner.locator(`a[href$="/client/builder/${widgetId}"]`) });
  await row.getByRole('button', { name: 'Arquivar' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Arquivar' }).click();
  await expect(owner.getByText('Widget arquivado').first()).toBeVisible();

  const config = await request.get(`${DEMO_URL}/e/${widgetId}.json`);
  expect(config.status()).toBe(404);
  await page.route(`${DEMO_URL}/e/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'cache-control': 'no-cache' } }),
  );
  await openPortal(page, brand().portalOrigin, widgetId);
  await expect(widget(page).getByText('Galaxie Sports: widget indisponível.')).toBeVisible();
  await expect(page.locator('#depois')).toBeVisible();
});

// ─── Screens (#2538): a operadora monta a tela no Builder e o portal mostra o jogo pelo event-id ───────────────────

let screenId = '';

/** Arrasta com o ponteiro, em passos: o sensor do arrastar e soltar só começa depois de 5 px de movimento. */
async function drag(page: Page, from: ReturnType<Page['locator']>, to: ReturnType<Page['locator']>) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.mouse.up();
}

test('Screens: o Dono monta a tela com o placar e abas, arrasta um widget para a aba e publica', async ({
  owner,
}) => {
  await owner.goto('/client/builder/screens');
  await owner.getByRole('textbox', { name: 'Nome' }).fill('Painel do jogo');
  // este teste monta do zero; o modelo pronto é o padrão (#2537) e tem o teste dele
  await owner.getByRole('combobox', { name: 'Começar de' }).click();
  await owner.getByRole('option', { name: 'Tela vazia' }).click();
  await owner.getByRole('button', { name: 'Nova Screen' }).click();
  await owner.waitForURL(/\/client\/builder\/screens\/[0-9a-f-]{36}$/);
  screenId = new URL(owner.url()).pathname.split('/').pop()!;

  // o placar no topo e um grupo de abas, pelos botões +
  await owner.getByRole('button', { name: '+ Placar do jogo' }).click();
  await owner.getByRole('button', { name: '+ Grupo de abas' }).click();
  await owner.getByRole('textbox', { name: 'Nome da aba' }).fill('Minuto a minuto');
  // o lance a lance entra na aba arrastando da paleta
  await drag(
    owner,
    owner.getByRole('button', { name: 'Lance a lance', exact: true }),
    owner.getByText('Arraste widgets para esta aba.'),
  );
  await expect(owner.getByText('2 de 30 widgets')).toBeVisible();

  await owner.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(owner.getByText('Rascunho salvo').first()).toBeVisible();
  // a prévia desenha a Screen com o jogo de exemplo, com a aba
  await expect(owner.getByRole('tab', { name: 'Minuto a minuto' }).last()).toBeVisible();

  await owner.getByRole('button', { name: 'Publicar' }).click();
  await expect(owner.getByText('Versão 1 publicada').first()).toBeVisible();
  await expect(owner.getByText(/<galaxie-screen screen="/)).toBeVisible();
});

test('Screens: o modelo pronto de campeonato já abre com as abas e ligado à Screen de jogo (#2537)', async ({
  owner,
}) => {
  await owner.goto('/client/builder/screens');
  await owner.getByRole('textbox', { name: 'Nome' }).fill('Campeonato navegável');
  await owner.getByRole('combobox', { name: 'Tipo' }).click();
  await owner.getByRole('option', { name: 'De campeonato' }).click();
  await owner.getByRole('button', { name: 'Nova Screen' }).click();
  await owner.waitForURL(/\/client\/builder\/screens\/[0-9a-f-]{36}$/);
  // a prévia desenha o campeonato de exemplo, aberto na rodada, com a tabela numa aba
  await expect(owner.getByRole('tab', { name: 'Rodada' }).last()).toBeVisible({ timeout: 20_000 });
  await expect(owner.getByRole('tab', { name: 'Tabela' }).last()).toBeVisible();
  // cenários da prévia (#2557): o tamanho troca sem recarregar
  await owner.getByRole('combobox', { name: 'Tamanho' }).click();
  await owner.getByRole('option', { name: 'Celular' }).click();
  await expect(owner.locator('[data-gs-preview-size="mobile"]')).toBeVisible();
  // a Screen de jogo do modelo nasceu junto, publicada, e é a que abre ao tocar num jogo
  await expect(owner.getByRole('combobox', { name: 'Ao tocar num jogo' })).toContainText(
    'Campeonato navegável · De jogo',
  );
  await owner.getByRole('button', { name: 'Publicar' }).click();
  await expect(owner.getByText('Versão 1 publicada').first()).toBeVisible();
});

test('Screens: /s/<id>.json traz só a versão publicada, e o portal desenha o jogo do event-id', async ({
  page,
  request,
}) => {
  test.skip(!screenId, 'depende da Screen do teste anterior');
  const config = await request.get(`${DEMO_URL}/s/${screenId}.json`);
  expect(config.status()).toBe(200);
  const body = (await config.json()) as { version: number; screen: { blocks: { type: string }[] } };
  expect(body.version).toBe(1);
  expect(body.screen.blocks.map((b) => b.type)).toEqual(['widget', 'tabs']);
  expect(JSON.stringify(body)).not.toMatch(/tenant|createdBy/);

  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${brand().portalOrigin}/portal?s=${screenId}&e=${sports().finishedEventId}`);
  const screen = page.locator('galaxie-screen');
  await expect(screen.getByRole('img', { name: SEED_HOME_TEAM, exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(screen.getByRole('tab', { name: 'Minuto a minuto' })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => (globalThis as unknown as { screenEvents: { name: string }[] }).screenEvents),
    )
    .toContainEqual(expect.objectContaining({ name: 'galaxie:screen-ready' }));
  await expect(page.locator('#depois')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Screens: carrossel com vários jogos e uma Screen só; troca de jogo e de aba, com os pedidos à API medidos', async ({
  owner,
  page,
}) => {
  // o modelo pronto de jogo, publicado: placar e as abas do jogo (#2537)
  await owner.goto('/client/builder/screens');
  await owner.getByRole('textbox', { name: 'Nome' }).fill('Jogo encerrado');
  await owner.getByRole('button', { name: 'Nova Screen' }).click();
  await owner.waitForURL(/\/client\/builder\/screens\/[0-9a-f-]{36}$/);
  const id = new URL(owner.url()).pathname.split('/').pop()!;
  await owner.getByRole('button', { name: 'Publicar' }).click();
  await expect(owner.getByText('Versão 1 publicada').first()).toBeVisible();

  type ScreenEvent = { name: string; detail: { eventId?: string; tab?: string } };
  const events = () =>
    page.evaluate(() => (globalThis as unknown as { screenEvents: ScreenEvent[] }).screenEvents);
  const apiCalls: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/v1/') && r.method() === 'GET') apiCalls.push(url.pathname);
  });

  // abrir o jogo encerrado: o placar e a aba do minuto a minuto
  await page.goto(`${brand().portalOrigin}/portal?s=${id}&e=${sports().finishedEventId}&c=1`);
  const screen = page.locator('galaxie-screen');
  await expect(screen.getByRole('img', { name: SEED_HOME_TEAM, exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(screen.getByRole('tab', { name: 'Minuto a minuto' })).toBeVisible();
  await expect.poll(events).toContainEqual(
    expect.objectContaining({
      name: 'galaxie:screen-ready',
      detail: expect.objectContaining({ eventId: sports().finishedEventId }),
    }),
  );
  await page.waitForLoadState('networkidle');
  // pedidos da página à API por abertura do modelo (o número vai no PR; inclui o que o navegador servir do cache):
  // o jogo uma ou duas vezes (a Screen e os blocos saem juntos), mais os blocos
  const opening = [...apiCalls];
  test.info().annotations.push({ type: 'pedidos à API na abertura', description: opening.join(', ') });
  console.log(`[#2538] pedidos à API ao abrir o modelo de jogo encerrado: ${opening.length}`, opening);
  expect(opening.filter((p) => p === `/v1/events/${sports().finishedEventId}`).length).toBeLessThanOrEqual(3);
  expect(opening.length).toBeLessThanOrEqual(20);

  // trocar de aba pelo teclado: a página fica sabendo
  const tabs = screen.getByRole('tab');
  // o jogo encerrado do seed tem lances e estatísticas: as duas abas aparecem
  await expect(screen.getByRole('tab', { name: 'Estatísticas' })).toBeVisible();
  expect(await tabs.count()).toBeGreaterThan(1);
  await tabs.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(events).toContainEqual(expect.objectContaining({ name: 'galaxie:screen-tab' }));

  // trocar de jogo pelo carrossel: a mesma Screen, outro event-id, sem recarregar a página
  apiCalls.length = 0;
  await page.locator('.carrossel').getByRole('button', { name: 'Amanhã', exact: true }).click();
  await expect(screen).toHaveAttribute('event-id', sports().eventId);
  await expect.poll(events).toContainEqual(
    expect.objectContaining({
      name: 'galaxie:screen-ready',
      detail: expect.objectContaining({ eventId: sports().eventId }),
    }),
  );
  expect(apiCalls).toContain(`/v1/events/${sports().eventId}`);
  await expect(page.locator('#antes')).toBeVisible();
});

test('Screens: jogo inexistente mostra o aviso na Screen e a página segue de pé', async ({ page }) => {
  test.skip(!screenId, 'depende da Screen do primeiro teste');
  await page.goto(`${brand().portalOrigin}/portal?s=${screenId}&e=00000000-0000-7000-8000-000000000000`);
  await expect
    .poll(
      () => page.evaluate(() => (globalThis as unknown as { screenEvents: { name: string }[] }).screenEvents),
      {
        timeout: 20_000,
      },
    )
    .toContainEqual(expect.objectContaining({ name: 'galaxie:screen-error' }));
  await expect(page.locator('#depois')).toBeVisible();
});

test('a prévia do Álbum de Cartas no Builder agrupa por Coleção, com o progresso e o que cada uma destrava (#922)', async ({
  owner,
}) => {
  await owner.goto('/client/builder/new?type=fan_cards');
  // a prévia usa o torcedor de exemplo do pacote de widgets: uma Coleção pela metade, uma completa e uma pausada
  const loyal = owner.getByRole('region', { name: 'Fiel de carteirinha' });
  await expect(loyal).toBeVisible();
  await expect(loyal).toContainText('3 de 5');
  await expect(loyal).toContainText('Ao completar: Moldura Arquibancada');
  await expect(owner.getByRole('region', { name: 'No último minuto' })).toContainText(
    'Destravou: Título Coração forte',
  );
  const oracle = owner.getByRole('region', { name: 'Vidente' });
  await expect(oracle).toContainText('só completa quando a Conquista voltar');
  await expect(oracle.getByRole('img', { name: 'Indisponível no momento' })).toBeVisible();
  await expect(owner.getByRole('region', { name: 'Outras Cartas' })).toBeVisible();
});

test('a prévia de Conquistas no Builder tem a aba Perfil: equipa o título destravado e arruma a Vitrine (#922)', async ({
  owner,
}) => {
  await owner.goto('/client/builder/new?type=fan_achievements');
  await owner
    .getByRole('group', { name: 'Minhas Conquistas' })
    .getByRole('button', { name: 'Perfil', exact: true })
    .click();
  // o torcedor de exemplo usa a moldura do Nível 3 e destravou o título da Coleção completa
  const frames = owner.getByRole('radiogroup', { name: 'Moldura' });
  await expect(frames.getByRole('radio', { name: 'Prata' })).toHaveAttribute('aria-checked', 'true');
  await expect(frames.getByRole('radio', { name: 'Arquibancada' })).toBeDisabled();
  const titles = owner.getByRole('radiogroup', { name: 'Título' });
  await titles.getByRole('radio', { name: 'Coração forte' }).click();
  await expect(titles.getByRole('radio', { name: 'Coração forte' })).toHaveAttribute('aria-checked', 'true');
  await expect(owner.getByText('Perfil atualizado.')).toBeVisible();
  const showcase = owner.getByRole('region', { name: 'Vitrine' });
  await expect(showcase).toContainText('3 de 4 espaços (Nível 3)');
  await showcase.getByRole('combobox', { name: 'Peça para a Vitrine' }).selectOption({ label: 'Palpiteiro' });
  await showcase.getByRole('button', { name: 'Adicionar' }).click();
  await showcase.getByRole('button', { name: 'Salvar Vitrine' }).click();
  await expect(showcase).toContainText('4 de 4 espaços (Nível 3)');
  await expect(showcase.getByRole('button', { name: 'Voltar às mais recentes' })).toBeVisible();
});
