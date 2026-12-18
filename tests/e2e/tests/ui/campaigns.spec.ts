/**
 * Campanhas e Prêmios (#941, #945): o Dono de uma marca com o módulo Gamificação ativa o programa do Brasil, monta uma
 * Campanha de Ranking do mês em passos (tipo e período, Prêmio por posição, passo jurídico, lista de checagem do país) e
 * publica. Confere as regras fixas que a tela mostra: nunca há sorteio, o regulamento sai nos três idiomas e a
 * publicação fica travada até o passo jurídico e a lista de checagem fecharem.
 *
 * A marca é do seed, só deste arquivo (`campaignTenantId` em `src/seed.ts`): nasce com Gamificação e o Brasil como
 * país-alvo, sem programa nem Campanha. O Dono é criado aqui e entra pelo código.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

import { seeded } from '../../src/env.ts';
import { loginWithCode } from '../../src/login.ts';
import { createPerson, ownIp, uniqueEmail } from '../../src/people.ts';

test.describe.configure({ mode: 'serial' });

const owner = uniqueEmail('dono-campanhas');
const NAME = `Desafio E2E ${Date.now().toString(36)}`;
const PRIZE = 'Camisa oficial autografada';

/**
 * Só o que está na tela: no CI a página tinha uma segunda cópia oculta do mesmo conteúdo no DOM, e `getByText` e
 * `locator('#id')` achavam as duas e quebravam o modo estrito. `getByRole` já ignora o que está oculto.
 */
const shown = (l: Locator) => l.filter({ visible: true });

/** O quadro da tela pelo título (Frame com FrameTitle). */
const frame = (page: Page, title: string) =>
  shown(
    page
      .locator('[data-slot="frame"]')
      .filter({ has: page.locator('[data-slot="frame-panel-title"]').getByText(title, { exact: true }) }),
  );

test.beforeAll(async () => {
  await createPerson({
    email: owner,
    name: 'Dono Campanhas',
    role: 'client',
    tenantId: seeded('E2E_CAMPAIGN_TENANT_ID'),
  });
});

test('o Dono monta e publica uma Campanha de Ranking com Prêmio, sem sorteio (#941, #945)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await ctx.newPage();
  await ownIp(page);
  page.on('dialog', (d) => void d.accept());
  await loginWithCode(page, page.request, owner, '/client/gamification');

  // 1. o programa do país-alvo (na nova tentativa do Playwright o banco já tem o programa ativo)
  if (test.info().retry === 0) {
    await page.getByRole('button', { name: 'Ativar programa' }).click();
    await expect(shown(page.getByText('Programa ativado.'))).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ativar programa' })).toHaveCount(0);
  }

  // 2. tipo e período: o Ranking do mês corrente já vem escolhido
  await page.goto('/client/gamification/campaigns');
  await expect(
    shown(page.getByText('Participar é sempre grátis e nunca há sorteio', { exact: false })),
  ).toBeVisible();
  await shown(page.locator('#campaign-title-pt')).fill(NAME);
  await page.getByRole('button', { name: 'Criar rascunho' }).click();
  await expect(shown(page.getByText('Rascunho criado.'))).toBeVisible();
  await expect(shown(page.getByText(NAME)).first()).toBeVisible();
  await expect(shown(page.getByText('Rascunho', { exact: true })).first()).toBeVisible();

  // sem Prêmio, sem passo jurídico: não publica
  const publish = page.getByRole('button', { name: 'Publicar Campanha' });
  await expect(publish).toBeDisabled();

  // 3. Prêmio por posição no Ranking: o gatilho só oferece posição (nada de sorteio)
  await shown(page.locator('#prize-trigger')).click();
  const triggers = page.getByRole('option');
  await expect(triggers).toHaveText(['Posição no Ranking']);
  await page.keyboard.press('Escape');
  await shown(page.locator('#prize-name-pt')).fill(PRIZE);
  await shown(page.locator('#prize-value')).fill('150');
  await page.getByRole('button', { name: 'Acrescentar Prêmio' }).click();
  await expect(shown(page.getByText('Prêmio salvo.'))).toBeVisible();
  // o regulamento em rascunho também cita o Prêmio: a conferência fica na lista de Prêmios
  const prize = frame(page, 'Prêmios').getByRole('listitem').filter({ hasText: PRIZE });
  await expect(prize).toBeVisible();
  await expect(prize).toContainText('1º lugar');

  // a lista de checagem gerada da ficha do país diz que sorteio não se aplica
  const checklist = frame(page, 'Lista de checagem do país');
  await expect(checklist.getByRole('listitem').filter({ hasText: 'se for sorteio' })).toContainText(
    'Não se aplica',
  );
  await expect(publish).toBeDisabled();

  // 4. passo jurídico: classificação e declaração do organizador
  await shown(page.locator('#campaign-legal')).fill('Concurso cultural sem sorteio');
  await frame(page, 'Passo jurídico').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Salvar passo jurídico' }).click();
  await expect(shown(page.getByText('Passo jurídico salvo.'))).toBeVisible();

  // itens que só o organizador confirma
  for (const box of await checklist.getByRole('checkbox').all()) await box.check();
  await expect(checklist.getByText('Pendente', { exact: true })).toHaveCount(0);

  // 5. regulamento nos três idiomas, com o Prêmio
  const regulation = frame(page, 'Regulamento');
  // Na troca de aba o painel que sai fica no DOM durante a animação (inert): cada painel é achado pelo nome da aba.
  for (const lang of ['Português', 'Espanhol', 'Inglês']) {
    await regulation.getByRole('tab', { name: lang }).click();
    await expect(regulation.getByRole('tabpanel', { name: lang })).not.toBeEmpty();
  }
  await regulation.getByRole('tab', { name: 'Português' }).click();
  await expect(regulation.getByRole('tabpanel', { name: 'Português' })).toContainText(PRIZE);

  // 6. publica
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(shown(page.getByText('Campanha publicada.'))).toBeVisible();
  await expect(shown(page.getByText('Publicada', { exact: true })).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publicar Campanha' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Acrescentar Prêmio' })).toHaveCount(0);
  await expect(frame(page, 'Ganhadores')).toBeVisible();
  await ctx.close();
});
