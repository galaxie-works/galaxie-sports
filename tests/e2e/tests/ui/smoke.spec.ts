/**
 * Fumaça do harness (onda 0, #1317): a demo de produção abre, e as sessões gravadas pelo `setup` (login por código)
 * levam o admin a Ajustes e o cliente ao console da marca dele. Os cenários de verdade são das ondas 1 a 5.
 */
import { expect, test } from '@playwright/test';

import { ADMIN_STATE, CLIENT_STATE } from '../../src/env.ts';

test('a home pública abre sem login', async ({ page }) => {
  const res = await page.goto('/');
  expect(res?.status()).toBe(200);
  await expect(page.locator('main')).toBeVisible();
});

test('cada idioma da página pública tem endereço próprio, ligado pelo hreflang (#2153)', async ({ page }) => {
  const href = (sel: string) => page.locator(`head ${sel}`).getAttribute('href');
  // O primeiro acesso grava o inglês no cookie; o ?lang=pt do fim tem de vencer esse cookie.
  for (const [lang, html] of [
    ['en', 'en'],
    ['es', 'es'],
    ['pt', 'pt-BR'],
  ] as const) {
    const res = await page.goto(`/terms?lang=${lang}`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('html')).toHaveAttribute('lang', html);
    expect(await href('link[rel="canonical"]')).toMatch(new RegExp(`/terms\\?lang=${lang}$`));
    expect(await href('link[rel="alternate"][hreflang="en"]')).toMatch(/\/terms\?lang=en$/);
    expect(await href('link[rel="alternate"][hreflang="es"]')).toMatch(/\/terms\?lang=es$/);
    expect(await href('link[rel="alternate"][hreflang="pt-BR"]')).toMatch(/\/terms\?lang=pt$/);
    expect(await href('link[rel="alternate"][hreflang="x-default"]')).toMatch(/\/terms$/);
  }
  const sitemap = await (await page.request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('/terms?lang=es');
});

test.describe('admin logado', () => {
  test.use({ storageState: ADMIN_STATE });

  test('vê Ajustes', async ({ page }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test.describe('cliente logado', () => {
  test.use({ storageState: CLIENT_STATE });

  test('vê o console da marca dele', async ({ page }) => {
    await page.goto('/client');
    await expect(page).toHaveURL(/\/client$/);
    await expect(page.getByText('Marca E2E').first()).toBeVisible();
  });
});
