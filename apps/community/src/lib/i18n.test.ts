import { describe, expect, it } from 'vitest';

import { LOCALES, dictionary, fill, resolveLocale } from './i18n';

describe('idioma do App da Comunidade', () => {
  it('cookie vale primeiro; depois o Accept-Language; por último o padrão do cliente', () => {
    expect(resolveLocale('en', 'es-AR', 'pt-BR')).toBe('en');
    expect(resolveLocale(undefined, 'fr-FR, es-AR;q=0.8, en;q=0.5', 'pt-BR')).toBe('es');
    expect(resolveLocale(undefined, 'en;q=0.2, pt-PT;q=0.9', 'es')).toBe('pt-BR');
    expect(resolveLocale('xx', 'de-DE', 'es')).toBe('es');
    expect(resolveLocale(undefined, null, 'qualquer')).toBe('pt-BR');
  });

  it('com sessão, o idioma do Perfil vence o navegador; a escolha do rodapé vence o Perfil (#2092)', () => {
    expect(resolveLocale(undefined, 'en-US,en;q=0.9', 'pt-BR', 'es-EC')).toBe('es');
    expect(resolveLocale('pt-BR', 'en-US', 'es', 'es-EC')).toBe('pt-BR');
    // Perfil num idioma que o app não tem: segue o navegador
    expect(resolveLocale(undefined, 'en-US', 'pt-BR', 'fr-CA')).toBe('en');
    expect(resolveLocale(undefined, 'en-US', 'pt-BR', null)).toBe('en');
  });

  it('os três dicionários têm as mesmas chaves, sem texto vazio', () => {
    const keys = Object.keys(dictionary('pt-BR')).sort();
    for (const l of LOCALES) {
      expect(Object.keys(dictionary(l)).sort()).toEqual(keys);
      for (const v of Object.values(dictionary(l))) expect(v.trim()).not.toBe('');
    }
  });

  it('preenche as chaves e deixa as desconhecidas', () => {
    expect(fill('Olá, {name}! {x}', { name: 'Ana' })).toBe('Olá, Ana! {x}');
  });
});
