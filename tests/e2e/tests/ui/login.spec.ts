/**
 * Cenário 1 do brief (docs/qa/README.md), onda 1, #1318: a pessoa entra pelo código por e-mail, cai na área do papel
 * dela, e a troca de idioma vale em toda a navegação.
 *
 * Cada teste cria a própria pessoa (`<cenário>-<hex>@galaxie.test`) e usa um IP próprio nas rotas do login (`ownIp`):
 * assim nenhum esbarra no limite de 45 s por e-mail nem no de 3 pedidos de código por minuto por IP, e a sessão do
 * `setup` (que os outros cenários reaproveitam) nunca é encerrada aqui.
 *
 * O idioma da demo não fica na URL: o proxy reescreve `/client` para `/<idioma>/client` por dentro e a URL visível não
 * muda (`apps/demo/src/proxy.ts`). O que o teste confere é o cookie `galaxie-idioma`, o `lang` do documento e os textos.
 */
import { expect, test, type Page } from '@playwright/test';

import { mailboxIds, otpFrom, waitForMail } from '../../src/mailpit.ts';
import { createPerson, ownIp, uniqueEmail } from '../../src/people.ts';
import { seeded } from '../../src/env.ts';

/** Textos da tela de login e do menu da pessoa, nos três idiomas (apps/demo/src/lib/i18n/messages). */
const TEXT = {
  'pt-BR': {
    invalidOtp: 'Código incorreto. Confira o e-mail e tente de novo.',
    resendTooSoon: 'Aguarde um pouco para pedir outro código.',
    changeEmail: 'Usar outro e-mail',
    clientNav: 'Áreas do painel do cliente',
    overview: 'Visão geral',
    keys: 'Chaves publicáveis',
    signOut: 'Sair',
  },
  en: {
    clientNav: 'Client panel sections',
    overview: 'Overview',
    keys: 'Publishable keys',
    signOut: 'Sign out',
  },
  'es-AR': {
    clientNav: 'Secciones del panel del cliente',
    overview: 'Resumen',
    keys: 'Claves publicables',
    signOut: 'Cerrar sesión',
  },
} as const;

/** Nome do idioma no seletor (sempre no próprio idioma). */
const LANGUAGE_LABEL = { 'pt-BR': 'Português (Brasil)', en: 'English', 'es-AR': 'Español' } as const;

/** Abre o login com `next`, informa o e-mail e pede o código; devolve o código que chegou no Mailpit. */
async function requestCode(page: Page, email: string, next: string): Promise<string> {
  const seen = await mailboxIds(page.request, email);
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.locator('#email').fill(email);
  await page.locator('form button[type="submit"]').click();
  const code = otpFrom(await waitForMail(page.request, email, seen));
  await expect(page.locator('#otp')).toBeEditable();
  return code;
}

async function typeCode(page: Page, code: string) {
  const otp = page.locator('#otp');
  await expect(otp).toBeEditable();
  await otp.fill(code);
}

const pathIs = (path: string) => (url: URL) => url.pathname === path || url.pathname.startsWith(`${path}/`);

/** Cliente novo, Dono da marca de referência no primeiro acesso. */
async function newClient(scenario: string) {
  const email = uniqueEmail(scenario);
  await createPerson({
    email,
    name: `Cliente ${scenario}`,
    role: 'client',
    tenantId: seeded('E2E_CLIENT_TENANT_ID'),
  });
  return email;
}

test.beforeEach(async ({ page }) => {
  await ownIp(page);
});

test('admin entra pelo código e cai em Ajustes', async ({ page }) => {
  const email = uniqueEmail('login-admin');
  await createPerson({ email, name: 'Admin login', role: 'admin' });

  const code = await requestCode(page, email, '/settings');
  await typeCode(page, code);

  await page.waitForURL(pathIs('/settings'));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('Dono da marca entra no console do cliente e Ajustes fica fechado para ele', async ({ page }) => {
  const email = await newClient('login-dono');

  const code = await requestCode(page, email, '/client');
  await typeCode(page, code);
  await page.waitForURL(pathIs('/client'));
  await expect(page.getByRole('navigation', { name: TEXT['pt-BR'].clientNav })).toBeVisible();
  await expect(page.getByText('Marca E2E').first()).toBeVisible();

  // a página de Ajustes manda para o início, e a API de Ajustes responde 403
  await page.goto('/settings');
  await page.waitForURL((url) => url.pathname === '/');
  const api = await page.request.get('/api/settings/operations');
  expect(api.status()).toBe(403);
});

test('código errado mostra o erro, não entra e não trava o e-mail', async ({ page }) => {
  const email = await newClient('login-erro');

  const code = await requestCode(page, email, '/client');
  // um código de 6 dígitos que certamente não é o enviado
  const wrong = code === '000000' ? '111111' : '000000';
  await typeCode(page, wrong);

  await expect(page.getByRole('alert').filter({ hasText: TEXT['pt-BR'].invalidOtp })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/login');

  // depois de um erro, o código certo ainda entra
  await typeCode(page, code);
  await page.waitForURL(pathIs('/client'));
});

test('um segundo pedido de código antes de 45 s é recusado com aviso de espera', async ({ page }) => {
  const email = await newClient('login-espera');

  await requestCode(page, email, '/client');
  // o "Reenviar" fica desabilitado na tela; trocar o e-mail e pedir de novo chega ao servidor, que recusa
  await page.getByRole('button', { name: TEXT['pt-BR'].changeEmail }).click();
  await page.locator('#email').fill(email);
  await page.locator('form button[type="submit"]').click();

  await expect(page.getByRole('alert').filter({ hasText: TEXT['pt-BR'].resendTooSoon })).toBeVisible();
  // continua no passo do e-mail: nenhum código novo foi aceito
  await expect(page.locator('#email')).toBeVisible();
});

test('sem sessão, /client e /settings levam ao login e guardam o destino', async ({ page }) => {
  for (const path of ['/client', '/settings']) {
    await page.goto(path);
    await page.waitForURL(pathIs('/login'));
    expect(new URL(page.url()).searchParams.get('next')).toBe(path);
    await expect(page.locator('#email')).toBeVisible();
  }
});

/** Abre o menu da pessoa (rodapé da barra lateral, com o e-mail dela). */
async function openUserMenu(page: Page, email: string) {
  await page.getByRole('button', { name: new RegExp(email.replace(/[.+]/g, '\\$&')) }).click();
}

async function switchLanguage(page: Page, email: string, to: keyof typeof LANGUAGE_LABEL) {
  await openUserMenu(page, email);
  await page.getByRole('combobox', { name: /^(Idioma|Language)$/ }).click();
  // trocar recarrega a página (switchLocale)
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('option', { name: new RegExp(LANGUAGE_LABEL[to]) }).click(),
  ]);
}

async function expectLanguage(page: Page, locale: keyof typeof TEXT) {
  const text = TEXT[locale];
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  const nav = page.getByRole('navigation', { name: text.clientNav });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('link', { name: text.overview })).toBeVisible();
  await expect(nav.getByRole('link', { name: text.keys })).toBeVisible();
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === 'galaxie-idioma')?.value).toBe(locale);
}

test('troca de idioma para en e es-AR vale no menu, na navegação e ao recarregar', async ({ page }) => {
  const email = await newClient('login-idioma');
  const code = await requestCode(page, email, '/client');
  await typeCode(page, code);
  await page.waitForURL(pathIs('/client'));
  await expectLanguage(page, 'pt-BR');

  for (const locale of ['en', 'es-AR'] as const) {
    await switchLanguage(page, email, locale);
    await expectLanguage(page, locale);
    // URL sem prefixo de idioma: o proxy reescreve por dentro
    expect(new URL(page.url()).pathname).toBe('/client');

    // outro item do menu
    await page
      .getByRole('navigation', { name: TEXT[locale].clientNav })
      .getByRole('link', { name: TEXT[locale].keys })
      .click();
    await page.waitForURL(pathIs('/client/keys'));
    await expectLanguage(page, locale);

    // recarregar
    await page.reload();
    await expectLanguage(page, locale);

    await page
      .getByRole('navigation', { name: TEXT[locale].clientNav })
      .getByRole('link', { name: TEXT[locale].overview })
      .click();
    await page.waitForURL((url) => url.pathname === '/client');
  }

  // o menu da pessoa também mudou
  await openUserMenu(page, email);
  await expect(page.getByRole('menuitem', { name: TEXT['es-AR'].signOut })).toBeVisible();
});

test('sair encerra a sessão e /client volta a pedir login', async ({ page }) => {
  const email = await newClient('login-sair');
  const code = await requestCode(page, email, '/client');
  await typeCode(page, code);
  await page.waitForURL(pathIs('/client'));

  await openUserMenu(page, email);
  await page.getByRole('menuitem', { name: TEXT['pt-BR'].signOut }).click();
  await page.waitForURL(pathIs('/login'));

  await page.goto('/client');
  await page.waitForURL(pathIs('/login'));
  expect(new URL(page.url()).searchParams.get('next')).toBe('/client');
});
