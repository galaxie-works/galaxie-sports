import { describe, expect, it } from 'vitest';
import { DEFAULT_THEMES, themeToCssVars, warnColorFor } from './core/model.js';

/** Contraste WCAG entre duas cores hex (#rrggbb). */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe('cores de estado dos widgets com contraste AA (#2190)', () => {
  for (const [id, theme] of Object.entries(DEFAULT_THEMES)) {
    const vars = themeToCssVars(theme);
    it(`${id}: texto branco sobre vitória e derrota, e aviso sobre o fundo e o cartão, com 4,5:1`, () => {
      expect(contrast('#ffffff', vars['--gs-win']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#ffffff', vars['--gs-loss']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars['--gs-warn']!, theme.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars['--gs-warn']!, theme.surface)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('transferência de saída: texto branco sobre a cor da derrota', () => {
    expect(contrast('#ffffff', themeToCssVars(DEFAULT_THEMES.dark)['--gs-loss']!)).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it('tema customizado com cartão acinzentado: o aviso escurece até passar de 4,5:1', () => {
    for (const surface of ['#e5e7eb', '#d1d5db']) {
      const warn = warnColorFor('#f3f4f6', surface);
      expect(contrast(warn, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
