import { describe, expect, it } from 'vitest';

import { guardianContentLang, guardianSpanishFor } from './guardian-regional';
import { getDictionary } from './dictionary';

describe('espanhol do país do pedido na página do responsável (#2096)', () => {
  const es = getDictionary('es-AR').guardian;

  it('no México e na Espanha, "aficionados" no lugar de "hinchas"', () => {
    for (const country of ['MX', 'mx', 'ES']) {
      const t = guardianSpanishFor(es, 'es-AR', country);
      expect(JSON.stringify(t)).not.toMatch(/\bhinchas\b/);
      expect(t.intro).toContain('funciones para aficionados');
    }
  });

  it('nos outros países, fora do espanhol ou sem país, os mesmos textos', () => {
    expect(guardianSpanishFor(es, 'es-AR', 'AR')).toBe(es);
    expect(guardianSpanishFor(es, 'es-AR', undefined)).toBe(es);
    const pt = getDictionary('pt-BR').guardian;
    expect(guardianSpanishFor(pt, 'pt-BR', 'MX')).toBe(pt);
  });
});

describe('lang do conteúdo da página do responsável (#2439)', () => {
  it('espanhol: o do país do pedido; o mesmo do site, sem país ou fora do espanhol fica o do site', () => {
    expect(guardianContentLang(false, 'es-AR', 'MX')).toBe('es-MX');
    expect(guardianContentLang(false, 'es-AR', 'co')).toBe('es-CO');
    expect(guardianContentLang(false, 'es-AR', 'AR')).toBeNull();
    expect(guardianContentLang(false, 'es-AR', undefined)).toBeNull();
    expect(guardianContentLang(false, 'es-AR', 'x"><')).toBeNull();
    expect(guardianContentLang(false, 'pt-BR', 'MX')).toBeNull();
    // pedido de país que não fala espanhol, ou código que não existe: fica o do site
    for (const country of ['BR', 'US', 'PT', 'XX'])
      expect(guardianContentLang(false, 'es-AR', country)).toBeNull();
  });

  it('pedido em francês: fr-CA, qualquer que seja o site', () => {
    expect(guardianContentLang(true, 'es-AR', 'MX')).toBe('fr-CA');
    expect(guardianContentLang(true, 'pt-BR', undefined)).toBe('fr-CA');
  });
});
