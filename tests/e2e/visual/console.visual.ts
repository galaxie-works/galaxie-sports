/**
 * Teste visual do console e do painel (#1325), em português: visão geral do console, Chaves, Planos e módulos, o
 * Builder (a lista e o editor com o widget fixo do seed), Ajustes › Organizações (a ficha da organização de
 * referência: a lista muda com o que os cadastros criam) e os passos do cadastro depois do código.
 */
import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { ADMIN_STATE, CLIENT_STATE } from '../src/env.ts';
import { mailboxIds, otpFrom, waitForMail } from '../src/mailpit.ts';
import { ownIp } from '../src/people.ts';
import { freezeClock, shot } from './shot.ts';

test.describe('console do cliente', () => {
  test.use({ storageState: CLIENT_STATE });

  for (const { name, path } of [
    { name: 'console-visao-geral', path: '/client' },
    { name: 'console-chaves', path: '/client/keys' },
    { name: 'console-planos', path: '/client/plans' },
    { name: 'console-builder', path: '/client/builder' },
  ]) {
    test(name, async ({ page }) => {
      await freezeClock(page);
      await page.goto(path);
      await shot(page, name);
    });
  }

  test('console-builder-widget', async ({ page }) => {
    await freezeClock(page);
    await page.goto('/client/builder');
    await page.getByRole('link', { name: 'Placar da marca' }).first().click();
    await page.waitForURL(/\/client\/builder\/[0-9a-f-]{36}$/);
    // a pré-visualização desenha o jogo encerrado do seed
    await expect(page.getByText('Encerrado').first()).toBeVisible();
    await shot(page, 'console-builder-widget');
  });
});

test.describe('painel da equipe', () => {
  test.use({ storageState: ADMIN_STATE });

  test('ajustes-organizacao', async ({ page }) => {
    await freezeClock(page);
    await page.goto('/settings/organizations');
    await page.getByRole('link', { name: 'Marca E2E', exact: true }).first().click();
    await page.waitForURL(/\/settings\/organizations\/[0-9a-f-]{36}$/);
    await shot(page, 'ajustes-organizacao');
  });
});

test('cadastro-passos', async ({ page }) => {
  // e-mail e domínio novos a cada execução (um trial por domínio): o que mostra o texto deles entra coberto
  const run = randomBytes(4).toString('hex');
  const email = `visual-${run}@empresa-${run}.test`;
  await ownIp(page);
  await freezeClock(page);
  await page.goto('/signup');
  await page.getByLabel('Seu nome').fill('Pessoa Visual');
  await page.getByLabel('E-mail de trabalho').fill(email);
  const seen = await mailboxIds(page.request, email);
  await page.getByRole('button', { name: 'Criar conta' }).click();
  const code = otpFrom(await waitForMail(page.request, email, seen));
  await page.getByLabel('Código de acesso').fill(code);
  await page.waitForURL('**/signup/organization');
  // a troca de página do cadastro entra aos poucos: a captura espera o formulário na tela
  await expect(page.getByRole('textbox', { name: 'Nome da organização' })).toBeVisible();
  const typed = () => [page.getByText(email), page.getByText(run)];

  await shot(page, 'cadastro-organizacao', { mask: typed() });
  await page.getByLabel('Nome da organização').fill('Organização Visual');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('textbox', { name: 'Nome da marca' })).toBeVisible();
  await shot(page, 'cadastro-marca', { mask: typed() });
  await page.getByRole('textbox', { name: 'Nome da marca' }).fill('Marca Visual');
  await page.getByRole('textbox', { name: 'Identificador' }).fill(`visual-${run}`);
  await page.getByRole('button', { name: 'Futebol', exact: true }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('textbox', { name: 'Visualizações de widget por mês' })).toBeVisible();
  await shot(page, 'cadastro-uso', { mask: typed() });
});
