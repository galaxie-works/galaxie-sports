import { describe, expect, it } from 'vitest';
import { nextNormalizeCursor } from './raw-runner.js';

describe('nextNormalizeCursor (#2031)', () => {
  it('sem erro, vai até a última resposta assentada', () => {
    expect(nextNormalizeCursor(10, 25, [])).toBe(25);
    expect(nextNormalizeCursor(10, null, [])).toBeNull();
  });

  it('com erro, para antes da primeira que falhou', () => {
    expect(nextNormalizeCursor(10, 25, [18, 21])).toBe(17);
  });

  it('erro numa resposta recente não leva o cursor além da última assentada', () => {
    // assentadas até 15; 16 ainda pode ter uma transação aberta; 30 (recente) falhou
    expect(nextNormalizeCursor(10, 15, [30])).toBe(15);
    // nada assentado nesta execução: fica onde estava
    expect(nextNormalizeCursor(10, null, [30])).toBe(10);
  });
});
