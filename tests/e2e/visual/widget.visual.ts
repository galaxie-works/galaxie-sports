/**
 * Teste visual do widget embutido no portal de teste (#1325): o placar fixo do seed (`widget.visualWidgetId`, jogo
 * encerrado, tema escuro com a cor primária da marca) na página de `fixtures/portal.html`.
 *
 * O portal sai por `page.route` na origem da chave publicável: os projetos visuais desligam o Local Network Access do
 * Chromium (`playwright.config.ts`), que barraria o `embed.js` do localhost numa página sem endereço. Assim as duas
 * telas (computador e celular) rodam lado a lado sem disputar a porta de um servidor.
 */
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { DEMO_URL, seeded } from '../src/env.ts';
import { freezeClock, shot } from './shot.ts';

interface WidgetSeed {
  publishableKey: string;
  portalOrigin: string;
  visualWidgetId: string;
}

test('widget-no-portal', async ({ page }) => {
  const seed = JSON.parse(seeded('E2E_WIDGET')) as WidgetSeed;
  const html = readFileSync(new URL('../fixtures/portal.html', import.meta.url), 'utf8')
    .replaceAll('__DEMO_URL__', DEMO_URL)
    .replaceAll('__WIDGET_ID__', seed.visualWidgetId)
    .replaceAll('__KEY__', seed.publishableKey);
  const portal = `${seed.portalOrigin}/portal`;
  await page.route(portal, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await freezeClock(page);
  await page.goto(portal);
  await expect(page.locator('galaxie-widget [data-gs-widget="match_card"]')).toBeVisible();
  await expect(page.locator('galaxie-widget').getByText('Encerrado')).toBeVisible();
  await shot(page, 'widget-no-portal');
});
