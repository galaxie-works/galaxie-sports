import { describe, expect, it } from 'vitest';

import { createFormatters } from './format';

describe('decimal (#2217)', () => {
  it('usa o separador do idioma e casas fixas, no lugar de toFixed', () => {
    expect(createFormatters('pt-BR', 'UTC').decimal(1.6, 2)).toBe('1,60');
    expect(createFormatters('en', 'UTC').decimal(1.6, 2)).toBe('1.60');
    expect(createFormatters('en', 'UTC').decimal(7.25, 1)).toBe('7.3');
  });
});
