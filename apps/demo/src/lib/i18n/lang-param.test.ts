import { describe, expect, it } from 'vitest';

import { languageAlternates, localeFromLangParam, localizedPath } from './lang-param';

describe('idioma na URL (#2153)', () => {
  it('lê o idioma de ?lang=', () => {
    expect(localeFromLangParam('en')).toBe('en');
    expect(localeFromLangParam('es')).toBe('es');
    expect(localeFromLangParam('pt')).toBe('pt-BR');
    expect(localeFromLangParam('EN')).toBe('en');
  });

  it('ignora o que não é idioma da interface', () => {
    for (const v of [null, undefined, '', 'fr', 'es-AR', 'pt-BR', 'xx'])
      expect(localeFromLangParam(v)).toBeNull();
  });

  it('o português fica sem parâmetro; inglês e espanhol ganham ?lang=', () => {
    expect(localizedPath('/terms', 'pt-BR')).toBe('/terms');
    expect(localizedPath('/terms', 'en')).toBe('/terms?lang=en');
    expect(localizedPath('/terms', 'es')).toBe('/terms?lang=es');
  });

  it('liga os três idiomas e o x-default pelo hreflang', () => {
    expect(languageAlternates('/about')).toEqual({
      'pt-BR': '/about',
      en: '/about?lang=en',
      es: '/about?lang=es',
      'x-default': '/about',
    });
  });

  it('cada endereço devolve o próprio idioma', () => {
    for (const [locale, path] of Object.entries(languageAlternates('/privacy'))) {
      if (locale === 'x-default') continue;
      const lang = new URL(path, 'https://x.test').searchParams.get('lang');
      expect(localeFromLangParam(lang) ?? 'pt-BR').toBe(locale);
    }
  });
});
