/** Textos dos e-mails do worker: sem marca de gênero entre parênteses, como "Bem-vindo(a)" (#2224). */
import { describe, expect, it } from 'vitest';

import { MAIL_LOCALES, MAIL_TEXTS } from './texts.js';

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
