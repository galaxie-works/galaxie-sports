import { describe, expect, it } from 'vitest';

import { getDictionary } from './i18n/dictionary';
import { fill } from './i18n/text';
import { legalVars, visibleSections } from './legal-sections';
import { LEGAL } from './site';

const LOCALES = ['pt-BR', 'en', 'es'] as const;
const FULL = { ...LEGAL, cnpj: '00.000.000/0000-00', dpo: 'Pessoa de Teste', dpoEmail: 'dpo@example.com' };

describe('seções dos termos e da privacidade (#1856)', () => {
  it.each(LOCALES)('%s: sem CNPJ e encarregado, empresa e responsável não aparecem', (locale) => {
    const { terms, privacy } = getDictionary(locale).site.legal;
    const vars = {
      ...legalVars({ ...LEGAL, cnpj: null, dpo: null, dpoEmail: null }),
      email: 'a@example.com',
    };
    const keys = (s: Parameters<typeof visibleSections>[0]) => visibleSections(s, vars).map(([k]) => k);
    expect(keys(terms.sections)).toContain('law');
    expect(keys(terms.sections)).not.toContain('company');
    expect(keys(privacy.sections)).toContain('basis');
    expect(keys(privacy.sections)).not.toContain('controller');
  });

  it.each(LOCALES)('%s: com tudo preenchido, todas aparecem e nenhum campo sobra em branco', (locale) => {
    const { terms, privacy } = getDictionary(locale).site.legal;
    const vars = { ...legalVars(FULL), email: 'a@example.com' };
    for (const doc of [terms, privacy]) {
      const visible = visibleSections(doc.sections, vars);
      expect(visible).toHaveLength(Object.keys(doc.sections).length);
      for (const [key, section] of visible) expect(fill(section.body, vars), key).not.toMatch(/[{}[\]]/);
    }
  });
});
