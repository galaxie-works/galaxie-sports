/**
 * Teste visual das telas públicas (#1325) nos três idiomas: home, as quatro páginas do exemplo (`/example`, cópia
 * gravada, a base mais estável), login e o primeiro passo do cadastro. Sem sessão.
 */
import { test } from '@playwright/test';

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
        await context.addCookies([{ name: 'galaxie-idioma', value: locale, url: DEMO_URL }]);
        await freezeClock(page);
        await page.goto(path);
        await shot(page, `${name}-${locale}`);
      });
    }
  });
}
