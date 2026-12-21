import { describe, expect, it } from 'vitest';
import {
  fallbackChain,
  formatInstant,
  hintLocales,
  parseAcceptLanguage,
  pickList,
  pickText,
  requestLocale,
  resolveLocale,
} from './i18n.js';

describe('locale', () => {
  // #1445: ?locale > Accept-Language > padrão da chave/tenant > pt-BR
  it('padrão da chave ou do tenant só vale sem ?locale nem Accept-Language compatível', () => {
    expect(resolveLocale(undefined, undefined, 'es-AR')).toBe('es-AR');
    expect(resolveLocale(undefined, 'fr-FR', 'en')).toBe('en');
    expect(resolveLocale(undefined, 'pt', 'es-AR')).toBe('pt-BR');
    expect(resolveLocale('es-MX', undefined, 'en')).toBe('es-MX');
    expect(resolveLocale(undefined, undefined)).toBe('pt-BR');
    const req = (tenant: { defaultLocale?: 'en' } | null, accept?: string) => ({
      headers: accept ? { 'accept-language': accept } : {},
      tenant,
    });
    expect(requestLocale(req({ defaultLocale: 'en' }), undefined)).toBe('en');
    expect(requestLocale(req({ defaultLocale: 'en' }, 'es-AR'), undefined)).toBe('es-AR');
    expect(requestLocale(req(null), undefined)).toBe('pt-BR');
  });

  it('?locale tem precedência sobre Accept-Language', () => {
    expect(resolveLocale('es-MX', 'pt-BR')).toBe('es-MX');
  });

  it('casa Accept-Language pela tag exata, pelo idioma e respeita q', () => {
    expect(resolveLocale(undefined, 'es-CL,es;q=0.9')).toBe('es-CL');
    expect(resolveLocale(undefined, 'fr-FR, es;q=0.8, pt;q=0.9')).toBe('pt-BR');
    // espanhol sem mercado próprio cai no neutro, não num mercado (#2881)
    expect(resolveLocale(undefined, 'es-ES')).toBe('es');
    expect(resolveLocale(undefined, 'es')).toBe('es');
    expect(resolveLocale(undefined, 'es-419,es;q=0.9')).toBe('es');
    expect(resolveLocale(undefined, 'es-AR,es;q=0.9')).toBe('es-AR');
    expect(resolveLocale('es', 'es-MX')).toBe('es');
    expect(resolveLocale(undefined, 'en-US,en;q=0.9')).toBe('en');
    expect(resolveLocale(undefined, 'en-GB')).toBe('en');
    expect(resolveLocale('en', 'pt-BR')).toBe('en');
    expect(resolveLocale(undefined, 'de-DE')).toBe('pt-BR');
    expect(resolveLocale(undefined, undefined)).toBe('pt-BR');
    expect(parseAcceptLanguage('en;q=0, es-AR')).toEqual(['es-AR']);
  });

  it('fallback es-XX → es → en', () => {
    expect(fallbackChain('es-AR')).toEqual(['es-AR', 'es', 'en']);
    expect(fallbackChain('es')).toEqual(['es', 'en']);
    const text = { es: 'Fútbol', en: 'Football', 'pt-BR': 'Futebol' };
    expect(pickText(text, 'es-AR')).toBe('Fútbol');
    expect(pickText({ en: 'Brazil' }, 'es-AR')).toBe('Brazil');
    expect(pickText({ 'pt-BR': 'Brasileirão' }, 'es-AR', 'Serie A')).toBe('Serie A');
    expect(pickText({ 'pt-BR': 'Brasileirão' }, 'es-AR')).toBe('Brasileirão');
    expect(pickText(null, 'pt-BR')).toBeNull();
    expect(pickList({ 'pt-BR': ['Liberta'], es: ['La Copa'] }, 'es-UY')).toEqual(['La Copa']);
    expect(pickList({ 'pt-BR': ['Liberta'] }, 'es-UY')).toEqual([]);
  });
});

describe('fuso', () => {
  it('formata instantes com o offset do fuso pedido', () => {
    const d = new Date('2026-10-22T00:30:00.000Z');
    expect(formatInstant(d)).toBe('2026-10-22T00:30:00Z');
    expect(formatInstant(d, 'America/Sao_Paulo')).toBe('2026-10-21T21:30:00-03:00');
    expect(formatInstant(d, 'Asia/Kolkata')).toBe('2026-10-22T06:00:00+05:30');
  });
});

describe('hintLocales', () => {
  it('pedido, depois o locale do clube no mesmo idioma, depois o idioma', () => {
    expect(hintLocales('es-MX', 'es-AR')).toEqual(['es-MX', 'es-AR', 'es']);
    expect(hintLocales('es-AR', 'es-AR')).toEqual(['es-AR', 'es']);
    expect(hintLocales('pt-BR', 'es-AR')).toEqual(['pt-BR', 'pt']);
    expect(hintLocales('es-CL')).toEqual(['es-CL', 'es']);
  });

  it('en não tem grito próprio: cai nos do idioma do clube (text_locale), nunca em outro mercado', () => {
    expect(hintLocales('en', 'pt-BR')).toEqual(['en', 'pt-BR', 'pt']);
    expect(hintLocales('en', 'es-AR')).toEqual(['en', 'es-AR', 'es']);
    expect(hintLocales('en', null)).toEqual(['en']);
    expect(hintLocales('en')).toEqual(['en']);
  });
});
