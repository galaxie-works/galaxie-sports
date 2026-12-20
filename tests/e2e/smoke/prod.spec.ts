/**
 * Smoke pós-deploy na produção (#1326, cenário 9 do brief). Só GET: nada de login, formulário, POST nem chave secreta,
 * e nada que gaste cota de fornecedor ou de IA. Cada teste confere que o navegador não pediu outro método aos hosts da
 * produção. Configuração e variáveis: `playwright.smoke.config.ts`.
 */
import { appendFileSync } from 'node:fs';

import { expect, test as base, type Page, type APIRequestContext } from '@playwright/test';

const env = (name: string) => (process.env[name] ?? '').replace(/\/$/, '');
const SITE = env('SMOKE_SITE_URL');
const API = env('SMOKE_API_URL');
const WIDGET_ID = process.env.SMOKE_WIDGET_ID ?? '';
const WIDGET_KEY = process.env.SMOKE_WIDGET_KEY ?? '';

/** Hosts da produção: o que o navegador pedir a eles tem de ser GET (ou HEAD). */
const HOSTS = new Set([SITE, API].filter(Boolean).map((url) => new URL(url).host));

/** Grava o tempo de um passo no arquivo do resumo do job (`SMOKE_TIMINGS`), além do relatório. */
function record(step: string, ms: number, status: number | string) {
  test.info().annotations.push({ type: 'tempo', description: `${step}: ${ms} ms (${status})` });
  const file = process.env.SMOKE_TIMINGS;
  if (file) appendFileSync(file, `${JSON.stringify({ step, ms, status })}\n`);
}

/** GET com o tempo medido. */
async function timedGet(request: APIRequestContext, step: string, url: string) {
  const started = Date.now();
  const res = await request.get(url, { maxRedirects: 0 });
  record(step, Date.now() - started, res.status());
  return res;
}

/** Cada teste falha se o navegador pedir à produção algo que não seja GET ou HEAD. */
const test = base.extend<{ getOnly: void }>({
  getOnly: [
    async ({ page }, use) => {
      const others: string[] = [];
      page.on('request', (req) => {
        const { host, pathname } = new URL(req.url());
        // /cdn-cgi/ é a borda do Cloudflare, não a nossa origem: o beacon do Web Analytics (liberado na CSP no #2367)
        // manda o POST /cdn-cgi/rum do próprio navegador, e isso não escreve nada na produção
        if (pathname.startsWith('/cdn-cgi/')) return;
        if (HOSTS.has(host) && !['GET', 'HEAD'].includes(req.method()))
          others.push(`${req.method()} ${req.url()}`);
      });
      await use();
      expect(others, 'o smoke só pode fazer GET na produção').toEqual([]);
    },
    { auto: true },
  ],
});

test.beforeAll(() => {
  if (!SITE || !API)
    throw new Error('SMOKE_SITE_URL e SMOKE_API_URL são obrigatórias (playwright.smoke.config.ts)');
});

test('API: /health 200 e /version com a imagem publicada', async ({ request }) => {
  // 1
  const health = await timedGet(request, 'API /health', `${API}/health`);
  expect(health.status()).toBe(200);
  const version = await timedGet(request, 'API /version', `${API}/version`);
  expect(version.status()).toBe(200);
  const body = (await version.json()) as { service: string; image_hash: string };
  expect(body.service).toBe('api');
  if (process.env.SMOKE_API_IMAGE) expect(body.image_hash).toBe(process.env.SMOKE_API_IMAGE);
  else expect(body.image_hash).toMatch(/\S/);
});

test('demo: /api/version com a imagem publicada', async ({ request }) => {
  // 2
  const version = await timedGet(request, 'demo /api/version', `${SITE}/api/version`);
  expect(version.status()).toBe(200);
  const body = (await version.json()) as { service: string; image_hash: string };
  // `site` (com a divisão de papéis) ou `demo` (tudo num processo)
  expect(['site', 'demo']).toContain(body.service);
  if (process.env.SMOKE_DEMO_IMAGE) expect(body.image_hash).toBe(process.env.SMOKE_DEMO_IMAGE);
  else expect(body.image_hash).toMatch(/\S/);
});

/**
 * Página pública com conteúdo em cada idioma: o time do exemplo público (`/example/team`, a cópia gravada das telas
 * da demo, `apps/demo/src/lib/example/pages.ts`): Palmeiras em português e inglês, Estudiantes em espanhol.
 */
const PUBLIC_PAGES = [
  { locale: 'pt-BR', team: 'Palmeiras' },
  { locale: 'en', team: 'Palmeiras' },
  { locale: 'es', team: 'Estudiantes' },
] as const;

for (const { locale, team } of PUBLIC_PAGES) {
  test(`página pública em ${locale}: 200, título e o time, sem erro no console`, async ({ page }) => {
    // 3
    const errors = watchErrors(page);
    await page.context().addCookies([{ name: 'galaxie-idioma', value: locale, url: SITE }]);
    const started = Date.now();
    const res = await page.goto('/example/team');
    record(`página pública ${locale}`, Date.now() - started, res?.status() ?? 'sem resposta');
    expect(res?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page).toHaveTitle(new RegExp(team));
    await expect(page.getByRole('heading', { name: new RegExp(team) }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(errors).toEqual([]);
  });
}

/**
 * Na troca de versão, a borda pode guardar o 404 de um script novo, e a página abre mas não responde a clique (#2842).
 * Só as páginas abertas a todos: os scripts que só o console usa, depois do login, ficam de fora.
 */
test('arquivos do build citados nas páginas públicas: todos 200 pela borda', async ({ request }) => {
  const files = new Set<string>();
  for (const path of ['/', '/login', '/signup', '/example/team']) {
    const res = await timedGet(request, `página ${path}`, `${SITE}${path}`);
    expect(res.status(), path).toBe(200);
    const found = (await res.text()).match(/\/_next\/static\/[\w./~-]+\.(?:js|css|woff2)/g) ?? [];
    expect(found.length, `${path} não cita arquivo do build`).toBeGreaterThan(0);
    for (const file of found) files.add(file);
  }
  const broken: string[] = [];
  const started = Date.now();
  await Promise.all(
    [...files].map(async (file) => {
      const res = await request.get(`${SITE}${file}`, { maxRedirects: 0 });
      if (res.status() !== 200)
        broken.push(`${res.status()} ${file} (borda: ${res.headers()['cf-cache-status'] ?? 'sem cache'})`);
    }),
  );
  record(`${files.size} arquivos do build`, Date.now() - started, broken.length ? 'com falha' : 200);
  expect(
    broken,
    'sem deploy em andamento, purgue na Cloudflare as URLs com 404 que a origem já serve',
  ).toEqual([]);
});

test('/embed.js: JavaScript com etag e cabeçalho de cache', async ({ request }) => {
  // 4
  const res = await timedGet(request, '/embed.js', `${SITE}/embed.js`);
  expect(res.status()).toBe(200);
  const headers = res.headers();
  expect(headers['content-type']).toMatch(/^(application|text)\/javascript/);
  expect(headers['etag']).toBeTruthy();
  expect(headers['cache-control']).toMatch(/max-age=\d+/);
});

test('widget de referência: /e/<id>.json e o widget desenhado numa página da origem do site', async ({
  page,
  request,
}) => {
  // 5
  test.skip(
    !WIDGET_ID || !WIDGET_KEY,
    'sem SMOKE_WIDGET_ID e SMOKE_WIDGET_KEY (widget e chave de referência)',
  );
  const config = await timedGet(request, '/e/<id>.json', `${SITE}/e/${WIDGET_ID}.json`);
  expect(config.status()).toBe(200);

  // Página de "portal" na origem do site, servida pelo próprio teste (`page.route`): nada é escrito na produção
  const portal = `${SITE}/__smoke-portal`;
  await page.route(portal, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Smoke</title></head><body>
<galaxie-widget widget="${WIDGET_ID}" key="${WIDGET_KEY}"></galaxie-widget>
<script src="${SITE}/embed.js" async></script></body></html>`,
    }),
  );
  const errors = watchErrors(page);
  const started = Date.now();
  await page.goto(portal);
  const widget = page.locator('galaxie-widget');
  // desenhou dados: o cartão do widget tem conteúdo e não está no estado de erro nem de indisponível
  await expect(widget.locator('[data-gs-widget]')).toBeVisible();
  await expect(widget.getByRole('alert')).toHaveCount(0);
  await expect(widget.locator('.gs-embed-error')).toHaveCount(0);
  await expect
    .poll(async () => (await widget.locator('[data-gs-widget]').innerText()).trim().length)
    .toBeGreaterThan(0);
  record('widget desenhado', Date.now() - started, 'ok');
  expect(errors).toEqual([]);
});

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
