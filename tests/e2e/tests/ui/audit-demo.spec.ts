/**
 * Auditoria da demo (#2112, épico #1998): as correções que dependem de login no painel, conferidas no build de
 * produção. A validação no ar pediria uma conta de equipe em produção (o login é por código no e-mail); aqui o mesmo
 * comportamento passa com as sessões do `setup` e uma pessoa de suporte criada pelo arquivo.
 *
 * - #2117: a rota JSON de Operação segue a página: o suporte recebe 403, o admin 200.
 * - #2116: só o admin marca ou desmarca o cliente zero; para o suporte a caixa fica desabilitada.
 * - #2120: o erro do Better Auth em Ajustes → Usuários sai traduzido, sem o texto interno em inglês.
 * - #2132: o convite do painel do cliente não diz de quem é o e-mail (conta da equipe ou de convidado).
 * - #2122: o receptor de webhooks do console traz os comentários em inglês, como o resto do código mostrado.
 * - #2143: o extrato da Cosmos em CSV sai com nome de arquivo em inglês, igual em todos os idiomas.
 *
 * O teto do cadastro (#2115) fica no `signup.spec.ts`, que já controla o cadastro ligado e desligado em fila.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Browser, type Page } from '@playwright/test';

import { ADMIN_EMAIL, ADMIN_STATE, CLIENT_STATE, DEMO_URL } from '../../src/env.ts';
import { loginWithCode } from '../../src/login.ts';
import { createPerson, ownIp, uniqueEmail } from '../../src/people.ts';

const SUPPORT_STATE = join(tmpdir(), `galaxie-e2e-audit-support-${process.pid}.json`);
const supportEmail = uniqueEmail('auditoria-suporte');
/** Organização de cliente do seed (não a da Galaxie): o diálogo é aberto e fechado sem gravar. */
const ORGANIZATION = 'Marca E2E';

const contextFor = (browser: Browser, storageState: string) =>
  browser.newContext({ baseURL: DEMO_URL, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', storageState });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  await createPerson({ email: supportEmail, name: 'Suporte Auditoria E2E', role: 'support' });
  const ctx = await browser.newContext({
    baseURL: DEMO_URL,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  });
  const page = await ctx.newPage();
  await ownIp(page);
  await loginWithCode(page, page.request, supportEmail, '/settings');
  await ctx.storageState({ path: SUPPORT_STATE });
  await ctx.close();
});

/** Abre a ficha da organização pela lista e o diálogo "Editar". */
async function openEditDialog(page: Page) {
  await page.goto('/settings/organizations');
  await page.getByRole('link', { name: ORGANIZATION, exact: true }).first().click();
  await page.waitForURL(/\/settings\/organizations\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar a organização' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('#2117: a rota JSON de Operação responde 403 ao suporte e 200 ao admin', async ({ browser }) => {
  for (const [state, status] of [
    [SUPPORT_STATE, 403],
    [ADMIN_STATE, 200],
  ] as const) {
    const ctx = await contextFor(browser, state);
    const res = await ctx.request.get('/api/settings/operations');
    expect(res.status(), `${state === ADMIN_STATE ? 'admin' : 'suporte'}`).toBe(status);
    if (status === 200) expect(((await res.json()) as { data?: unknown }).data).toBeTruthy();
    await ctx.close();
  }
});

test('#2116: o cliente zero só é marcado pelo admin; para o suporte a caixa fica desabilitada', async ({
  browser,
}) => {
  for (const [state, enabled] of [
    [SUPPORT_STATE, false],
    [ADMIN_STATE, true],
  ] as const) {
    const ctx = await contextFor(browser, state);
    const page = await ctx.newPage();
    const dialog = await openEditDialog(page);
    const box = dialog.getByRole('checkbox', { name: 'Cliente zero (a própria Galaxie)' });
    await expect(box).toBeVisible();
    if (enabled) await expect(box).toBeEnabled();
    else await expect(box).toBeDisabled();
    await page.keyboard.press('Escape');
    await ctx.close();
  }
});

test('#2120: convidar um e-mail que já tem conta mostra o erro traduzido', async ({ browser }) => {
  const ctx = await contextFor(browser, ADMIN_STATE);
  const page = await ctx.newPage();
  await page.goto('/settings/users');
  await page.getByRole('button', { name: 'Convidar pessoa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convidar pessoa' });
  await dialog.getByLabel('Nome').fill('Pessoa Repetida');
  await dialog.getByLabel('E-mail').fill(supportEmail);
  await dialog.getByRole('button', { name: 'Enviar convite' }).click();
  await expect(dialog.getByText('Já existe um usuário com este e-mail.')).toBeVisible();
  await expect(dialog.getByText(/already exists/i)).toHaveCount(0);
  await ctx.close();
});

test('#2132: o convite do painel do cliente não revela de quem é o e-mail', async ({ browser }) => {
  const ctx = await contextFor(browser, CLIENT_STATE);
  const page = await ctx.newPage();
  await ownIp(page);
  await page.goto('/client/users');
  await page.getByRole('button', { name: 'Convidar pessoa' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convidar para a equipe' });
  await dialog.getByRole('textbox', { name: 'Nome' }).fill('Conta da Equipe');
  // o e-mail do admin: uma conta da equipe Galaxie
  await dialog.getByRole('textbox', { name: 'E-mail' }).fill(ADMIN_EMAIL);
  await dialog.getByRole('button', { name: 'Enviar convite' }).click();
  await expect(
    page.getByText('Não dá para convidar este e-mail pelo painel. Fale com a Galaxie.'),
  ).toBeVisible();
  await expect(page.getByText(/equipe Galaxie ou de convidado/)).toHaveCount(0);
  await ctx.close();
});

test('#2122: o receptor de webhooks do console traz os comentários em inglês', async ({ browser }) => {
  const ctx = await contextFor(browser, CLIENT_STATE);
  const page = await ctx.newPage();
  await ownIp(page);
  await page.goto('/client/webhooks');
  await expect(
    page.getByText('answer fast (the default timeout is 10 s)', { exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByText(/responda rápido|responder rápido/i)).toHaveCount(0);
  await ctx.close();
});

test('#2143: o extrato da Cosmos em CSV sai com o nome do arquivo em inglês', async ({ browser }) => {
  const ctx = await contextFor(browser, CLIENT_STATE);
  const res = await ctx.request.get('/api/client/cosmos/statement');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-disposition']).toMatch(/filename="cosmos-statement-\d{4}-\d{2}-\d{2}\.csv"/);
  await ctx.close();
});
