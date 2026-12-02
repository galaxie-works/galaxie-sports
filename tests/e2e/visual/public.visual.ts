/**
 * Teste visual das telas públicas (#1325) nos três idiomas: home, as quatro páginas do exemplo (`/example`, cópia
 * gravada, a base mais estável), login e o primeiro passo do cadastro. Sem sessão.
 */
import { expect, test } from '@playwright/test';

import { DEMO_URL } from '../src/env.ts';
import { freezeClock, shot } from './shot.ts';

const LOCALES = ['pt-BR', 'en', 'es-AR'] as const;
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'exemplo-jogo', path: '/example/match' },
  { name: 'exemplo-time', path: '/example/team' },
  { name: 'exemplo-campeonato', path: '/example/competition' },
  { name: 'exemplo-jogador', path: '/example/player' },
  { name: 'login', path: '/login' },
  { name: 'cadastro', path: '/signup' },
] as const;

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale });

    for (const { name, path } of PAGES) {
      test(name, async ({ page, context }) => {
        test.fixme(
          locale === 'en' && name === 'exemplo-campeonato',
          '#1701: a cópia gravada não tem o conteúdo em en',
        );
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await context.addCookies([{ name: 'galaxie-idioma', value: locale, url: DEMO_URL }]);
        await freezeClock(page);
        const response = await page.goto(path);
        expect(response?.status()).toBeLessThan(400);
        await page.waitForLoadState('networkidle');
        // uma tela quebrada nunca vira referência
        expect(errors).toEqual([]);
        // a home inteira pesa ~3 MB por captura: inteira só em português; nos outros idiomas, a primeira dobra
        await shot(page, `${name}-${locale}`, { fullPage: name !== 'home' || locale === 'pt-BR' });
      });
    }
  });
}
