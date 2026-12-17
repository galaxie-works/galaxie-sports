import { describe, expect, it } from 'vitest';

import { checkoutLocale } from './checkout.js';

describe('idioma do Checkout e portal do Stripe (#2207)', () => {
  it('o es neutro da demo e o es-AR antigo vão ao espanhol latino-americano', () => {
    expect(checkoutLocale('es')).toBe('es-419');
    expect(checkoutLocale('es-AR')).toBe('es-419');
    expect(checkoutLocale('pt-BR')).toBe('pt-BR');
    expect(checkoutLocale('en')).toBe('en');
  });

  it('idioma desconhecido ou propriedade herdada fica de fora', () => {
    for (const value of [undefined, '', 'fr', '__proto__', 'constructor', 'toString'])
      expect(checkoutLocale(value), String(value)).toBeUndefined();
  });
});
