import { describe, expect, it } from 'vitest';

import { withoutNulls } from './persist.js';

describe('withoutNulls (#2025)', () => {
  it('tira do SET o que o fornecedor mandou nulo, para não apagar o que outra fonte preencheu', () => {
    expect(
      withoutNulls({
        name: 'Lakers',
        shortName: null,
        code: undefined,
        countryCode: 'US',
        logoAssetId: null,
      }),
    ).toEqual({ name: 'Lakers', countryCode: 'US' });
  });

  it('mantém zero, falso e texto vazio, que são valores de verdade', () => {
    expect(withoutNulls({ capacity: 0, current: false, city: '' })).toEqual({
      capacity: 0,
      current: false,
      city: '',
    });
  });
});
