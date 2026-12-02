/**
 * Captura estável para o teste visual (#1325): espera a página assentar, congela o relógio do navegador e cobre o que
 * muda sozinho entre execuções (hora, data relativa ao dia, "há N minutos", ao vivo, texto de chave).
 *
 * A tolerância (`maxDiffPixelRatio` 1 %, `threshold` 0,2), `animations: 'disabled'` e o caminho das referências ficam
 * no `playwright.config.ts`.
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** Meses nos três idiomas (abreviados ou por extenso, pelo começo do nome). */
const MONTH =
  '(jan|fev|feb|mar|abr|apr|mai|may|jun|jul|ago|aug|set|sep|out|oct|nov|dez|dec|dic|ene)[a-zç]*\\.?';
/** Datas e horas: "03 de dez. de 2026", "Dec 3, 2026", "3 de dic.", "19:00", "7:00 PM". */
const DATE_TEXT = new RegExp(
  `\\b\\d{1,2} (de )?${MONTH}( de \\d{4})?|\\b${MONTH} \\d{1,2}(, \\d{4})?\\b|\\b\\d{1,2}:\\d{2}( ?[AP]M)?\\b`,
  'i',
);
/** Tempo relativo nos três idiomas. */
const RELATIVE_TEXT = /\bhá \d+|\b\d+ (min|h|d)\b|\bago\b|\bhace \d+/i;

/** O que muda entre execuções e entra coberto em toda captura. */
export function volatile(page: Page): Locator[] {
  return [
    page.locator('time'),
    // o fundo de estrelas do login e do cadastro: canvas animado, outro quadro a cada captura
    page.locator('canvas'),
    page.locator('[data-live], [data-gs-live], [aria-live="polite"] [data-time]'),
    page.getByText(DATE_TEXT),
    page.getByText(RELATIVE_TEXT),
    // texto de chave: nunca numa referência versionada
    page.locator('code, pre').filter({ hasText: /gs_(live|test|pk)_/ }),
  ];
}

/**
 * Antes de navegar: hora do navegador parada e `Math.random` com semente fixa (larguras sorteadas dos esqueletos de
 * carregamento, por exemplo).
 */
export async function freezeClock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let seed = 1_234_567;
    Math.random = () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return (seed - 1) / 2_147_483_646;
    };
  });
  // a hora do navegador fica parada; os timers seguem (o cadastro e a pré-visualização do Builder dependem deles)
  await page.clock.setFixedTime(new Date());
}

/** Espera rede e fontes e compara a página inteira com a referência `<name>.png`. */
export async function shot(page: Page, name: string, options: { mask?: Locator[]; fullPage?: boolean } = {}) {
  await page.waitForLoadState('networkidle');
  // string: o tsconfig do pacote não tem os tipos do DOM
  await page.evaluate('document.fonts.ready.then(() => true)');
  await expect(page).toHaveScreenshot(`${name}.png`, {
    fullPage: options.fullPage ?? true,
    mask: [...volatile(page), ...(options.mask ?? [])],
  });
}
