import { describe, expect, it } from 'vitest';

import {
  billingFor,
  firstCallCurl,
  isValidSlug,
  normalizeBrandColor,
  normalizeName,
  SLUG_PATTERN,
  SLUG_RE,
  slugFromName,
} from './organization';

describe('regras do assistente de criação da organização', () => {
  it('Brasil fatura pela Ltda em reais; os outros mercados pela LLC em dólares (PL8)', () => {
    expect(billingFor('BR')).toEqual({ currency: 'brl', billingEntity: 'ltda' });
    expect(billingFor('AR')).toEqual({ currency: 'usd', billingEntity: 'llc' });
    expect(billingFor('MX')).toEqual({ currency: 'usd', billingEntity: 'llc' });
  });

  it('identificador a partir do nome, no formato da API', () => {
    expect(slugFromName('Clube do Remo')).toBe('clube-do-remo');
    expect(slugFromName('  Operadora Ação & Cia.  ')).toBe('operadora-acao-cia');
    expect(slugFromName('Ñandú TV')).toBe('nandu-tv');
    expect(isValidSlug(slugFromName('Clube do Remo'))).toBe(true);
    expect(isValidSlug('a')).toBe(false);
    expect(isValidSlug('-abc')).toBe(false);
    expect(isValidSlug('Abc')).toBe(false);
  });

  it('nome e cor normalizados', () => {
    expect(normalizeName('  Minha   Marca ')).toBe('Minha Marca');
    expect(normalizeName('x')).toBeNull();
    expect(normalizeName('a'.repeat(121))).toBeNull();
    expect(normalizeBrandColor(' #1E90FF ')).toBe('#1e90ff');
    expect(normalizeBrandColor('#fff')).toBeNull();
    expect(normalizeBrandColor('blue')).toBeNull();
  });
});

describe('tela "Tudo pronto" e campo Identificador (#1661, #1662)', () => {
  it('o curl da primeira chamada usa x-galaxie-key, o header que a API lê', () => {
    const cmd = firstCallCurl('gs_test_abc', 'https://api.galaxiesports.com');
    expect(cmd).toBe('curl -H "x-galaxie-key: gs_test_abc" https://api.galaxiesports.com/v1/account');
    expect(cmd).not.toMatch(/authorization|bearer/i);
  });

  it('o pattern compila com a flag v (como o navegador) e aceita o mesmo que o SLUG_RE', () => {
    // o navegador monta ^(?:pattern)$ com a flag v; com o hífen solto, isto lança
    const re = new RegExp(`^(?:${SLUG_PATTERN})$`, 'v');
    for (const v of [
      'sky-sports',
      'ab',
      'a1',
      'x'.repeat(63),
      'Sky',
      'com espaco',
      '-abc',
      'a',
      'x'.repeat(64),
    ])
      expect(re.test(v), v).toBe(SLUG_RE.test(v));
  });
});
