import { describe, expect, it } from 'vitest';
import { publisherOf } from './public.js';

describe('host da fonte na resposta pública (#2046)', () => {
  it('URL malformada ou fora de http sai (null) em vez de lançar; o www fica como estava', () => {
    expect(publisherOf('https://www.ge.globo.com/x')).toBe('www.ge.globo.com');
    expect(publisherOf('nao é url')).toBeNull();
    expect(publisherOf('javascript:alert(1)')).toBeNull();
    expect(publisherOf('')).toBeNull();
  });
});
