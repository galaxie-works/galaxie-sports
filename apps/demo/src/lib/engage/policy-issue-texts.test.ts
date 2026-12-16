/** Problemas da ficha por país no idioma de quem usa Ajustes (#2571): um texto por código em cada idioma. */
import { describe, expect, it } from 'vitest';

import { POLICY_ISSUE_CODES } from '@galaxie/engage';

import { LOCALES } from '@/lib/i18n/config';
import { getDictionary } from '@/lib/i18n/dictionary';
import { fill } from '@/lib/i18n/text';

describe('textos dos problemas da ficha (#2571)', () => {
  it('cada código tem texto em todo idioma, e os parâmetros entram no texto', () => {
    for (const locale of LOCALES) {
      const T = getDictionary(locale).countryPolicies.policyIssues;
      for (const code of POLICY_ISSUE_CODES) expect(T[code], `${locale}/${code}`).toBeTruthy();
      const text = fill(T.int_range, { min: 13, max: 21 });
      expect(text, locale).toContain('13');
      expect(text, locale).toContain('21');
      expect(fill(T.lower_write_age, { floor: 18 }), locale).toContain('18');
    }
  });

  it('inglês e espanhol não saem em português', () => {
    for (const locale of LOCALES.filter((l) => l !== 'pt-BR')) {
      const T = getDictionary(locale).countryPolicies.policyIssues;
      expect(T.int_range, locale).not.toMatch(/inteiro/);
      expect(T.boolean, locale).not.toBe('sim ou não');
    }
  });
});
