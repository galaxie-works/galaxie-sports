import { describe, expect, it } from 'vitest';

import { parseAmountMinor } from './prices-shared';

describe('parseAmountMinor', () => {
  it.each([
    ['1500', 150000],
    ['1.500', 150000],
    ['1,500', 150000],
    ['1500.5', 150050],
    ['1.500,50', 150050],
    ['1,500.50', 150050],
    ['US$ 15.300', 1530000],
    ['R$ 76.500,00', 7650000],
    ['0', 0],
  ])('%s → %i centavos', (text, minor) => {
    expect(parseAmountMinor(text)).toBe(minor);
  });

  it.each(['', 'abc', '-10', '1.500,5x', '.50'])('recusa %j', (text) => {
    expect(parseAmountMinor(text)).toBeNull();
  });
});
