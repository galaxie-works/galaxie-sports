/**
 * Cenário 3 do brief (docs/qa/README.md), onda 2, #1322: o cliente opera o console sozinho (chaves publicáveis, planos
 * e módulos, equipe com cargos, Builder e o checklist da primeira sessão).
 *
 * Roda numa marca só dele (`marca-e2e-console`, do seed, em trial no Fan Experience): o arquivo cria chave, tema,
 * widget e membros sem mexer na marca de referência dos outros cenários. O Dono é criado no começo, com e-mail próprio,
 * e entra uma vez; os testes seguem com a sessão dele, em fila, porque cada um parte do que o anterior deixou.
 *
 * Diferenças do texto da issue, conferidas no código: o console não cria nem revoga chave secreta (só publicável; a
 * secreta é da operação e da rotação pela API; o aviso do cadastro que manda criar outra no painel é o #1668), e nenhum módulo do catálogo atual está "disponível com teste" na loja para o
 * Fan Experience (os de dados vêm pelo plano, os de engajamento estão "em breve"), então os passos 5 e 6 rodam só quando
 * algum cartão oferecer "Ativar teste".
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { test as base, expect, type Browser, type Page } from '@playwright/test';

import { API_URL, DEMO_URL, seeded } from '../../src/env.ts';
import { loginWithCode } from '../../src/login.ts';
import { linkFrom, mailboxIds, waitForMail } from '../../src/mailpit.ts';
import { createPerson, ownIp, uniqueEmail } from '../../src/people.ts';

const OWNER_STATE = join(tmpdir(), `galaxie-e2e-console-owner-${process.pid}.json`);
const ownerEmail = uniqueEmail('console-dono');
const inviteEmail = uniqueEmail('convite');
const THEME = { name: `Tema E2E ${Date.now().toString(36)}`, color: '#0EA5E9' };
const WIDGET = `Placar E2E ${Date.now().toString(36)}`;
const KEY_NAME = `Portal E2E ${Date.now().toString(36)}`;

/** Contexto novo, com as opções do projeto (o `browser.newContext` não herda o `use` da config). */
const newContext = (browser: Browser) =>
  browser.newContext({ baseURL: DEMO_URL, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });

/**
 * `page` com a sessão do Dono e IP próprio. O arquivo da sessão só existe depois do `beforeAll`; a página é aberta na
 * hora de cada teste, quando ele já está gravado.
 */
const test = base.extend<{ page: Page }>({
  page: async ({ browser }, use) => {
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
// a chave publicável aparece uma vez na tela: sem trace nem captura, para o texto dela não ficar em artefato
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return errors;
}

test.beforeAll(async ({ browser }) => {
  await createPerson({
    email: ownerEmail,
    name: 'Dono Console E2E',
    role: 'client',
    tenantId: seeded('E2E_CONSOLE_TENANT_ID'),
  });
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await ownIp(page);
  await loginWithCode(page, page.request, ownerEmail, '/client');
  await ctx.storageState({ path: OWNER_STATE });
  await ctx.close();
});

test.describe('chaves publicáveis', () => {
  /** A chave criada no passo 2; só em memória. */
  let publishable = '';

  test('criar uma chave publicável: o texto aparece uma vez e a lista mostra só o prefixo', async ({
    page,
    request,
  }) => {
    const errors = watchErrors(page);
    await page.goto('/client/keys');
    await page.getByRole('button', { name: 'Nova chave' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nova chave publicável' });
    await dialog.getByRole('textbox', { name: 'Nome' }).fill(KEY_NAME);
    // localhost só com chave de teste
    await dialog.getByRole('combobox', { name: 'Ambiente' }).click();
    await page.getByRole('option', { name: /gs_pk_test_/ }).click();
    await dialog.getByRole('textbox', { name: 'Domínios permitidos' }).fill(DEMO_URL);
    await dialog.getByRole('button', { name: 'Criar chave' }).click();

    const created = page.getByRole('dialog', { name: 'Chave criada' });
    await expect(created.getByText('Copie a chave agora', { exact: false })).toBeVisible();
    publishable = (await created.locator('pre').first().innerText()).trim();
    expect(/^gs_pk_test_/.test(publishable), 'a chave publicável de teste aparece no diálogo').toBe(true);
    await created.getByRole('button', { name: 'Já copiei' }).click();

    // a lista mostra a chave pelo prefixo, nunca o texto inteiro
    const row = page.getByRole('row', { name: new RegExp(KEY_NAME) });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Ativa');
    expect((await page.locator('main').innerText()).includes(publishable), 'o texto inteiro na lista').toBe(
      false,
    );

    // a chave vale na API, da origem permitida
    const res = await request.get(`${API_URL}/v1/events/${sportsEventId()}`, {
      headers: { 'x-galaxie-publishable-key': publishable, origin: DEMO_URL },
    });
    expect(res.status()).toBe(200);
    expect(errors).toEqual([]);
  });

  test('revogar a chave: a lista mostra "Revogada" e a API responde 401 INVALID_KEY', async ({
    page,
    request,
  }) => {
    test.skip(!publishable, 'depende da chave criada no teste anterior');
    test.setTimeout(120_000);
    await page.goto('/client/keys');
    const row = page.getByRole('row', { name: new RegExp(KEY_NAME) });
    await row.getByRole('button', { name: 'Revogar' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revogar' }).click();
    await expect(page.getByText('Chave revogada').first()).toBeVisible();
    await expect(row).toContainText('Revogada');

    // a API guarda a chave autenticada por até 60 s (docs/politica-de-chaves.md §3): confere até a revogação valer
    await expect(async () => {
      const res = await request.get(`${API_URL}/v1/events/${sportsEventId()}`, {
        headers: { 'x-galaxie-publishable-key': publishable, origin: DEMO_URL },
      });
      expect(res.status()).toBe(401);
      expect(((await res.json()) as { code: string }).code).toBe('INVALID_KEY');
    }).toPass({ intervals: [2_000, 5_000], timeout: 75_000 });
  });
});

const sportsEventId = () => (JSON.parse(seeded('E2E_SPORTS')) as { eventId: string }).eventId;

test.describe('planos e módulos', () => {
  test('cada cartão mostra o estado do plano da marca (Fan Experience em teste)', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/client/plans');
    await expect(page.getByText('Plano atual').first()).toBeVisible();
    const store = page
      .getByRole('list', { name: 'Dados esportivos' })
      .or(page.getByRole('list', { name: 'Engajamento do torcedor' }));
    const card = (name: string) => store.getByRole('listitem').filter({ hasText: name }).first();
    // incluídos no plano, em teste junto com a conta
    for (const name of ['Dados esportivos', 'Onde assistir', 'Base semântica']) {
      await expect(card(name)).toContainText('Em teste');
      await expect(card(name).getByRole('link', { name: 'Contratar antes do fim' })).toBeVisible();
    }
    // de dados, só num plano acima
    for (const name of ['Inteligência ao vivo', 'Multiesporte'])
      await expect(card(name)).toContainText('Precisa de plano maior');
    await expect(card('Odds')).toContainText('Sob contrato');
    await expect(card('Vídeos relacionados')).toContainText('Indisponível');
    for (const name of ['Chat ao vivo', 'Comunidades', 'Gamificação', 'Shopping'])
      await expect(card(name)).toContainText('Em breve');
    await expect(card('Cosmos AI')).toContainText('Disponível');
    expect(errors).toEqual([]);
  });

  test('ativar o teste de um módulo uma vez só', async ({ page }) => {
    await page.goto('/client/plans');
    const start = page.getByRole('button', { name: /Ativar teste/ });
    // no catálogo de hoje nenhum cartão oferece teste para o Fan Experience; o passo liga sozinho quando oferecer
    test.skip((await start.count()) === 0, 'nenhum módulo disponível com teste na loja para este plano');
    const card = page.getByRole('listitem').filter({ has: start.first() });
    const name = (await card.locator('span').first().innerText()).trim();
    await start.first().click();
    await expect(page.getByRole('listitem').filter({ hasText: name }).first()).toContainText('Em teste');
    await page.reload();
    const again = page.getByRole('listitem').filter({ hasText: name }).first();
    await expect(again.getByRole('button', { name: /Ativar teste/ })).toHaveCount(0);
  });
});

/** A linha da pessoa convidada na tabela da equipe (a auditoria, mais abaixo, também cita o e-mail). */
const memberRow = (page: Page) =>
  page.getByRole('region', { name: 'Usuários e cargos' }).getByRole('row', { name: new RegExp(inviteEmail) });

test.describe('usuários e cargos', () => {
  test('convidar como Desenvolvedor: o convite chega e a pessoa entra no console sem ver o que é do Dono', async ({
    page,
    browser,
  }) => {
    const errors = watchErrors(page);
    await page.goto('/client/users');
    const seen = await mailboxIds(page.request, inviteEmail);
    await page.getByRole('button', { name: 'Convidar pessoa' }).click();
    const dialog = page.getByRole('dialog', { name: 'Convidar para a equipe' });
    await dialog.getByRole('textbox', { name: 'Nome' }).fill('Dev Convidado');
    await dialog.getByRole('textbox', { name: 'E-mail' }).fill(inviteEmail);
    await dialog.getByRole('combobox', { name: 'Cargo' }).click();
    await page.getByRole('option', { name: 'Desenvolvedor' }).click();
    await dialog.getByRole('button', { name: 'Enviar convite' }).click();
    await expect(memberRow(page)).toBeVisible();

    // o convite chega no SMTP falso, com o link de acesso
    const mail = await waitForMail(page.request, inviteEmail, seen);
    expect(mail.subject).toBe('Você recebeu um convite para a demo da Galaxie Sports');
    const link = linkFrom(mail, DEMO_URL);

    // a pessoa convidada entra pelo link e cai no console
    const ctx = await newContext(browser);
    const dev = await ctx.newPage();
    await ownIp(dev);
    try {
      await dev.goto(link);
      await loginWithCode(dev, dev.request, inviteEmail, '/client');
      await expect(dev.getByText('Marca E2E Console').first()).toBeVisible();
      // Desenvolvedor: chaves e Builder sim; equipe e cobrança não
      const nav = dev.getByRole('navigation', { name: 'Áreas do painel do cliente' });
      await expect(nav.getByRole('link', { name: 'Builder' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Chaves publicáveis' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Usuários e cargos' })).toHaveCount(0);
      await dev.goto('/client/users');
      await expect(dev.getByRole('button', { name: 'Convidar pessoa' })).toHaveCount(0);
    } finally {
      await ctx.close();
    }
    // o convite aceito marca o passo do checklist da primeira sessão
    await page.goto('/client');
    await expect(page.getByRole('listitem').filter({ hasText: 'Convide alguém' }).first()).toContainText(
      'Feito',
    );
    expect(errors).toEqual([]);
  });

  test('o Dono troca o cargo e depois tira o acesso', async ({ page }) => {
    await page.goto('/client/users');
    const row = memberRow(page);
    await row.getByRole('combobox', { name: `Cargo · ${inviteEmail}` }).click();
    await page.getByRole('option', { name: 'Admin' }).click();
    await expect(row.getByRole('combobox', { name: `Cargo · ${inviteEmail}` })).toContainText('Admin');
    await page.reload();
    await expect(memberRow(page).getByRole('combobox', { name: /Cargo/ })).toContainText('Admin');

    await page
      .getByRole('row', { name: new RegExp(inviteEmail) })
      .getByRole('button', { name: 'Tirar acesso' })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /Tirar acesso/ })
      .click();
    await expect(memberRow(page)).toHaveCount(0);
  });
});

test.describe('Builder', () => {
  let widgetUrl = '';

  test('tema da marca com cor e fonte, widget com o tema, idioma e jogo do seed, pré-visualização e salvar', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    // tema
    await page.goto('/client/themes/new');
    await page.getByRole('textbox', { name: 'Nome do tema' }).fill(THEME.name);
    await page.getByRole('textbox', { name: 'Cor primária' }).fill(THEME.color);
    await page.getByRole('combobox', { name: 'Fonte' }).click();
    await page.getByRole('option').nth(1).click();
    const font = (await page.getByRole('combobox', { name: 'Fonte' }).innerText()).trim();
    await page.getByRole('button', { name: 'Criar tema' }).click();
    await page.waitForURL(/\/client\/themes\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Tema criado').first()).toBeVisible();

    // widget "Placar do jogo" com o tema, em português, no jogo de amanhã do seed
    await page.goto('/client/builder/new?type=match_card&sport=football');
    await page.getByRole('textbox', { name: 'Nome do widget' }).fill(WIDGET);
    await page.getByRole('combobox', { name: 'Tema da marca' }).click();
    await page.getByRole('option', { name: THEME.name }).click();
    await expect(page.getByRole('combobox', { name: 'Idioma' })).toContainText('Português (Brasil)');
    await page.getByRole('combobox', { name: 'Buscar competição, time ou jogo (time x time)' }).click();
    await page.keyboard.type('Atlético E2E');
    await page
      .getByRole('option', { name: /Atlético E2E x Esporte Clube Teste/ })
      .first()
      .click();
    // a pré-visualização sai dos dados de exemplo para o jogo do seed
    await expect(page.getByText('Aurora')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('Atlético', { exact: false }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Salvar widget' }).click();
    await expect(page.getByText('Widget salvo (versão 1)').first()).toBeVisible();
    await page.waitForURL(/\/client\/builder\/[0-9a-f-]{36}$/);
    widgetUrl = new URL(page.url()).pathname;
    expect(font.length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('editar o widget salvo: a mudança persiste ao recarregar e a versão sobe', async ({ page }) => {
    test.skip(!widgetUrl, 'depende do widget salvo no teste anterior');
    await page.goto(widgetUrl);
    const toggle = page.getByRole('switch', { name: 'Placar do 1º tempo' });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(page.getByText('Widget salvo (versão 2)').first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Placar do 1º tempo' })).toBeChecked();
    await expect(page.getByRole('textbox', { name: 'Nome do widget' })).toHaveValue(WIDGET);

    // o widget aparece na lista do Builder
    await page.goto('/client/builder');
    await expect(page.getByText(WIDGET).first()).toBeVisible();
  });
});

test('checklist da primeira sessão: a chamada com a chave de teste marca o passo', async ({
  page,
  request,
}) => {
  const call = await request.get(`${API_URL}/v1/sports`, {
    headers: { 'x-galaxie-key': seeded('E2E_CONSOLE_API_KEY') },
  });
  expect(call.status()).toBe(200);
  await page.goto('/client');
  const step = (name: string) => page.getByRole('listitem').filter({ hasText: name }).first();
  // o uso da chave é gravado em lote: a tela confere de novo até marcar
  await expect(async () => {
    await page.reload();
    await expect(step('Primeira chamada')).toContainText('Feito', { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
});
