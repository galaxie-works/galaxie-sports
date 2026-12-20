import { describe, expect, it } from 'vitest';
import { DEFAULT_THEMES, liveColorFor, themeToCssVars, warnColorFor, WIDGET_CSS } from './core/model.js';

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

describe('vermelho do ao vivo com contraste AA (#2857)', () => {
  /** Fundo do selo: 12% do vermelho sobre a cor de baixo. */
  const tinted = (color: string, under: string) =>
    '#' +
    [1, 3, 5]
      .map((i) => parseInt(color.slice(i, i + 2), 16) * 0.12 + parseInt(under.slice(i, i + 2), 16) * 0.88)
      .map((v) => Math.round(v).toString(16).padStart(2, '0'))
      .join('');

  for (const [id, theme] of Object.entries(DEFAULT_THEMES)) {
    it(`${id}: texto e selo com 4,5:1 sobre o fundo e o cartão`, () => {
      const live = themeToCssVars(theme)['--gs-live']!;
      for (const under of [theme.background, theme.surface]) {
        expect(contrast(live, under)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(live, tinted(live, under))).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it('o selo tinge o fundo com os mesmos 12% da conta', () => {
    expect(WIDGET_CSS).toContain('background:color-mix(in srgb,var(--gs-live) 12%,transparent)');
  });

  it('tema escuro segue com o vermelho de antes', () => {
    expect(themeToCssVars(DEFAULT_THEMES.dark)['--gs-live']).toBe('#ff6b6b');
  });

  it('cartão acinzentado: escurece até o selo passar de 4,5:1', () => {
    for (const surface of ['#e5e7eb', '#d1d5db']) {
      const live = liveColorFor('#f3f4f6', surface);
      expect(contrast(live, tinted(live, surface))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
