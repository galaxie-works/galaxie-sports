import { describe, expect, it } from 'vitest';

import { guardianSpanishFor } from './guardian-regional';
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
