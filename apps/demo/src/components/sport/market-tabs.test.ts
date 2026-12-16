import { describe, expect, it } from 'vitest';

import { marketHref } from './market-tabs';

describe('troca de mercado do onde assistir (#2158)', () => {
  it('troca só o ?country= e mantém os outros parâmetros', () => {
    expect(marketHref('e1', 'AR')).toBe('/events/e1?country=AR');
    expect(marketHref('e1', 'AR', { country: 'BR', utm_source: 'x', aba: 'stats' })).toBe(
      '/events/e1?country=AR&utm_source=x&aba=stats',
    );
  });
});
