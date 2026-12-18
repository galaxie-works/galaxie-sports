/** Textos dos e-mails do worker: sem marca de gênero entre parênteses, como "Bem-vindo(a)" (#2224). */
import { describe, expect, it } from 'vitest';

import { longDate, MAIL_LOCALES, MAIL_TEXTS, MAIL_TIME_ZONE } from './mail-texts.js';

const strings = (value: unknown, path = ''): [string, string][] =>
  typeof value === 'string'
    ? [[path, value]]
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k))
      : [];

describe('textos dos e-mails do worker', () => {
  it.each(MAIL_LOCALES)('%s não marca gênero com parênteses', (locale) => {
    const marked = strings(MAIL_TEXTS[locale])
      .filter(([, text]) => /\p{L}\((?:a|as|o|os)\)/u.test(text))
      .map(([key]) => key);
    expect(marked).toEqual([]);
  });
});

// 23h30 em São Paulo do dia 14 = 02h30 UTC do dia 15; em Nova York ainda é dia 14, em Lisboa já é 15
const AT = new Date('2026-01-15T02:30:00Z');

describe('data longa dos e-mails (#2118, #2213)', () => {
  it('usa o fuso dado (o do país da organização) e escreve o nome do fuso', () => {
    expect(longDate('en', AT, 'America/New_York')).toBe('January 14, 2026 (Eastern Time)');
    expect(longDate('en', AT, 'Europe/Lisbon')).toMatch(/^January 15, 2026 \(/);
    expect(longDate('pt-BR', AT, 'America/Sao_Paulo')).toMatch(/^14 de janeiro de 2026 \(.*Brasília\)$/);
    expect(longDate('es', AT, 'America/Mexico_City')).toMatch(/^14 de enero de 2026 \(/);
  });

  it('sem fuso, usa o de reserva do idioma: um mapa só para worker e console', () => {
    expect(longDate('pt-BR', AT)).toMatch(/^14 de janeiro/);
    expect(longDate('en', AT, null)).toMatch(/^January 15, 2026 \(/);
    expect(MAIL_TIME_ZONE.en).toBe('UTC');
  });
});

describe('boas-vindas: fonte única do worker e do console (#2213)', () => {
  it('tem os quatro passos e a nota das chaves em todo idioma', () => {
    for (const locale of MAIL_LOCALES) {
      expect(MAIL_TEXTS[locale].welcome.steps).toHaveLength(4);
      expect(MAIL_TEXTS[locale].welcome.footnote).toBeTruthy();
      expect(MAIL_TEXTS[locale].welcome.introNoDate).toBeTruthy();
    }
  });
});
