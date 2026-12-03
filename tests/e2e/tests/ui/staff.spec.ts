/**
 * Cenário 6 do brief (docs/qa/README.md), onda 2, #1323: a equipe controla o ciclo de vida da marca pelo painel
 * (Ajustes › Organizações e marcas) e cada ação chega aos três lados: o painel, a API e o console do cliente.
 *
 * As marcas são do seed, só deste arquivo (`lifecycle` em `src/seed.ts`): duas na fila de revisão (uma sem chave, para
 * a aprovação emitir, e outra com chave, para conferir a recusa na API), uma em trial para suspender, reativar e cancelar
 * e outra em trial para estender o prazo. Os testes rodam em fila, cada um a partir do estado que o anterior deixou.
 *
 * A API guarda o contexto de uma chave autenticada por até 60 s (`apps/api/src/auth/authenticator.ts`); a recusa não
 * fica guardada. Por isso o teste só chama a API depois de cada ação e, quando a chamada anterior foi um 200, confere
 * de novo até a mudança valer.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

import { ADMIN_STATE, API_URL, CLIENT_STATE, DEMO_URL, seeded } from '../../src/env.ts';
import type { LifecycleSeed } from '../../src/seed.ts';
import { loginWithCode } from '../../src/login.ts';
import { createPerson, ownIp, uniqueEmail } from '../../src/people.ts';

test.describe.configure({ mode: 'serial' });
// a aprovação mostra as chaves emitidas uma vez: sem trace nem captura, para o texto delas não ficar em artefato
test.use({ storageState: ADMIN_STATE, trace: 'off', screenshot: 'off', video: 'off' });

const brands = () => JSON.parse(seeded('E2E_LIFECYCLE')) as LifecycleSeed;
const reason = (what: string) => `E2E ${what} ${Date.now().toString(36)}`;

/** Dono de cada marca, criado no começo; a sessão é gravada no primeiro acesso e reaproveitada. */
const owners = {
  reject: uniqueEmail('dono-recusar'),
  cycle: uniqueEmail('dono-ciclo'),
  extend: uniqueEmail('dono-prazo'),
} as const;
const sessions = new Map<string, string>();

test.beforeAll(async () => {
  const b = brands();
  for (const [which, email] of Object.entries(owners) as [keyof typeof owners, string][])
    await createPerson({ email, name: `Dono ${which}`, role: 'client', tenantId: b[which].tenantId });
});

/** Página do console com a sessão do Dono (entra pelo código na primeira vez). */
async function ownerPage(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext({
    baseURL: DEMO_URL,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    ...(sessions.has(email) ? { storageState: sessions.get(email)! } : {}),
  });
  const page = await ctx.newPage();
  await ownIp(page);
  if (!sessions.has(email)) {
    await loginWithCode(page, page.request, email, '/client');
    const path = join(tmpdir(), `galaxie-e2e-staff-${process.pid}-${sessions.size}.json`);
    await ctx.storageState({ path });
    sessions.set(email, path);
  } else await page.goto('/client');
  return page;
}

/** Abre a ficha da organização da marca pela lista, como a equipe faz. */
async function openOrganization(page: Page, brand: string) {
  await page.goto('/settings/organizations');
  await page.getByRole('link', { name: brand, exact: true }).first().click();
  await page.waitForURL(/\/settings\/organizations\/[0-9a-f-]{36}$/);
}

const brandRow = (page: Page, brand: string) =>
  page.getByRole('region', { name: 'Marcas' }).getByRole('row', { name: new RegExp(brand) });

/**
 * Faz a ação pelo botão da linha da marca: o diálogo pede motivo (vazio ou curto não confirma) e o motivo vai para o
 * histórico "Ações da equipe".
 */
async function act(
  page: Page,
  brand: string,
  button: string,
  why: string,
  fill?: (dialog: ReturnType<Page['getByRole']>) => Promise<void>,
) {
  await brandRow(page, brand).getByRole('button', { name: button }).click();
  const dialog = page.getByRole('dialog', { name: `${button} · ${brand}` });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Confirmar' });
  // passo 8: sem motivo (ou com menos de 5 caracteres) não confirma
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Motivo' }).fill('ok');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Motivo' }).fill(why);
  if (fill) await fill(dialog);
  await confirm.click();
  return dialog;
}

/** O histórico da organização mostra a ação com o motivo. */
async function expectHistory(page: Page, why: string) {
  await page.reload();
  const history = page.getByRole('region', { name: 'Ações da equipe' });
  await expect(history.getByText(why).first()).toBeVisible();
}

/** Status e código da API com a chave secreta, conferindo de novo até valer (cache de 60 s da autenticação). */
async function expectApi(request: APIRequestContext, key: string, status: number, code?: string) {
  await expect(async () => {
    const res = await request.get(`${API_URL}/v1/account`, { headers: { 'x-galaxie-key': key } });
    expect(res.status()).toBe(status);
    if (code) expect(((await res.json()) as { code: string }).code).toBe(code);
  }).toPass({ intervals: [2_000, 5_000], timeout: 75_000 });
}

test('aprovar da fila de revisão: a marca vai a trial, as chaves aparecem uma vez e a API responde 200', async ({
  page,
  request,
}) => {
  const { approve } = brands();
  // 1. a organização aparece na fila: revisão do cadastro "Em revisão"
  await page.goto('/settings/organizations');
  await expect(page.getByRole('row', { name: new RegExp(approve.name) }).first()).toContainText('Em revisão');
  await openOrganization(page, approve.name);
  await expect(brandRow(page, approve.name)).toContainText('Em revisão');

  const why = reason('aprovar');
  await act(page, approve.name, 'Aprovar', why);
  // as chaves emitidas aparecem uma vez, para a equipe repassar
  const keys = page.locator('pre, code').filter({ hasText: /^gs_test_/ });
  await expect(keys.first()).toBeVisible();
  const testKey = (await keys.first().innerText()).trim();
  expect(testKey).toMatch(/^gs_test_/);

  await page.reload();
  await expect(brandRow(page, approve.name)).toContainText('Em trial');
  expect((await page.locator('main').innerText()).includes(testKey), 'a chave voltou na tela').toBe(false);
  await expectHistory(page, why);
  await expectApi(request, testKey, 200);
});

test('recusar: a marca vai a rejected, a API responde 401 TENANT_REJECTED e o console mostra o aviso', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(150_000);
  const { reject } = brands();
  await openOrganization(page, reject.name);
  const why = reason('recusar');
  await act(page, reject.name, 'Recusar', why);
  await expect(brandRow(page, reject.name)).toContainText('Recusado');
  await expectHistory(page, why);
  await expectApi(request, reject.key, 401, 'TENANT_REJECTED');

  const owner = await ownerPage(browser, owners.reject);
  try {
    await expect(owner.getByText('Cadastro recusado').first()).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Falar com a Galaxie' })).toHaveAttribute(
      'href',
      /^mailto:/,
    );
  } finally {
    await owner.context().close();
  }
});

test.describe('marca em trial: suspender, reativar e cancelar', () => {
  test('suspender: a API responde 402 SUBSCRIPTION_SUSPENDED e o console abre só Chaves e Planos', async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(150_000);
    const { cycle } = brands();
    await openOrganization(page, cycle.name);
    const why = reason('suspender');
    await act(page, cycle.name, 'Suspender', why);
    await expect(brandRow(page, cycle.name)).toContainText('Suspens');
    await expectHistory(page, why);
    await expectApi(request, cycle.key, 402, 'SUBSCRIPTION_SUSPENDED');

    const owner = await ownerPage(browser, owners.cycle);
    try {
      await expect(owner.getByText('Conta suspensa').first()).toBeVisible();
      const nav = owner.getByRole('navigation', { name: 'Áreas do painel do cliente' });
      await expect(nav.getByRole('link', { name: 'Chaves publicáveis' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Planos e módulos' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Builder' })).toHaveCount(0);
      // a rota fechada mostra o aviso em vez da tela
      await owner.goto('/client/builder');
      await expect(owner.getByText('Área fechada pelo estado da conta').first()).toBeVisible();
    } finally {
      await owner.context().close();
    }
  });

  test('reativar: vai a active, a API volta a 200 e o menu do console volta inteiro', async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(150_000);
    const { cycle } = brands();
    await openOrganization(page, cycle.name);
    const why = reason('reativar');
    await act(page, cycle.name, 'Reativar', why);
    await expect(brandRow(page, cycle.name)).toContainText('Ativ');
    await expectHistory(page, why);
    await expectApi(request, cycle.key, 200);

    const owner = await ownerPage(browser, owners.cycle);
    try {
      const nav = owner.getByRole('navigation', { name: 'Áreas do painel do cliente' });
      await expect(nav.getByRole('link', { name: 'Builder' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Usuários e cargos' })).toBeVisible();
      await expect(owner.getByText('Conta suspensa')).toHaveCount(0);
    } finally {
      await owner.context().close();
    }
  });

  test('cancelar: vai a cancelled e a API responde 401 TENANT_CANCELLED', async ({ page, request }) => {
    test.setTimeout(150_000);
    const { cycle } = brands();
    await openOrganization(page, cycle.name);
    const why = reason('cancelar');
    await act(page, cycle.name, 'Cancelar conta', why);
    await expect(brandRow(page, cycle.name)).toContainText('Cancelad');
    await expectHistory(page, why);
    // o 200 do passo anterior fica guardado até 60 s na API
    await expectApi(request, cycle.key, 401, 'TENANT_CANCELLED');
  });
});

test('estender o trial: o prazo muda no console sem mudar o estado', async ({ page, browser, request }) => {
  const { extend } = brands();
  // o dia do prazo no fuso de São Paulo (o do console): pela data UTC, entre 21h e meia-noite de Brasília o teste
  // pedia um dia e conferia o anterior
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(Date.now() + 45 * 86_400_000),
  );
  const until = new Date(`${ymd}T12:00:00-03:00`);
  await openOrganization(page, extend.name);
  const why = reason('estender');
  await act(page, extend.name, 'Estender trial', why, async (dialog) => {
    await dialog.locator('input[type="date"], input[type="datetime-local"]').first().fill(ymd);
  });
  const shown = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo',
  }).format(until);
  await expect(brandRow(page, extend.name)).toContainText('Em trial');
  await expectHistory(page, why);
  await expectApi(request, extend.key, 200);

  const owner = await ownerPage(browser, owners.extend);
  try {
    await expect(owner.getByText(`Teste até ${shown}`).first()).toBeVisible();
    await expect(owner.getByText('Em teste').first()).toBeVisible();
  } finally {
    await owner.context().close();
  }
});

test.describe('sem papel de equipe', () => {
  test.use({ storageState: CLIENT_STATE });

  test('o cliente não abre Organizações e marcas', async ({ page }) => {
    // 9
    await page.goto('/settings/organizations');
    await expect(page.getByRole('heading', { name: 'Organizações e marcas' })).toHaveCount(0);
    expect(new URL(page.url()).pathname).not.toBe('/settings/organizations');
  });
});
