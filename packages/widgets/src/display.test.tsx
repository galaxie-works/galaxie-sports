import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyRefresh,
  displayFromSearchParams,
  displayScale,
  normalizeWidgetDisplay,
  parseWidgetDisplay,
} from './core/model.js';
import { DEFAULT_THEMES, WIDGET_CSS } from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';

afterEach(cleanup);

describe('parâmetros de exibição (#697, #699)', () => {
  it('lê os parâmetros da URL com os nomes públicos', () => {
    const d = displayFromSearchParams(
      new URLSearchParams('display=tv&scale=2&transparent=true&refresh=60&primary-color=%23FF0044'),
    );
    expect(d).toEqual({ screen: 'tv', scale: 2, transparent: true, refresh: 60, primaryColor: '#ff0044' });
  });

  it('o modo de tela é `display`, não `screen` (nome do id da Screen)', () => {
    expect(displayFromSearchParams(new URLSearchParams('screen=tv'))).toEqual({});
  });

  it('parâmetro inválido fica de fora', () => {
    const d = displayFromSearchParams(
      new URLSearchParams('display=watch&scale=9&transparent=talvez&refresh=3&primary-color=red'),
    );
    expect(d).toEqual({});
    expect(displayFromSearchParams(new URLSearchParams('scale=-1&refresh=1.5'))).toEqual({});
  });

  it('atributo sem valor liga o transparente; refresh aceita auto e off', () => {
    const attrs: Record<string, string> = { transparent: '', refresh: 'OFF' };
    expect(parseWidgetDisplay((n) => attrs[n] ?? null)).toEqual({ transparent: true, refresh: 'off' });
    expect(parseWidgetDisplay((n) => (n === 'refresh' ? 'auto' : null))).toEqual({ refresh: 'auto' });
  });

  it('page-size: inteiro de 1 a 50, igual na URL e na prop', () => {
    expect(displayFromSearchParams(new URLSearchParams('page-size=4'))).toEqual({ pageSize: 4 });
    for (const bad of ['0', '51', '2.5', '-3', 'seis', ''])
      expect(displayFromSearchParams(new URLSearchParams({ 'page-size': bad }))).toEqual({});
    expect(normalizeWidgetDisplay({ pageSize: 10 })).toEqual({ pageSize: 10 });
    expect(normalizeWidgetDisplay({ pageSize: 0 })).toEqual({});
  });

  it('confere a prop do provider como os parâmetros', () => {
    expect(normalizeWidgetDisplay({ screen: 'tv', scale: 10, refresh: 2, primaryColor: 'x' })).toEqual({
      screen: 'tv',
    });
    expect(normalizeWidgetDisplay(undefined)).toEqual({});
  });

  it('escala: a pedida vale mais que a do preset', () => {
    expect(displayScale({})).toBe(1);
    expect(displayScale({ screen: 'mobile' })).toBe(1);
    expect(displayScale({ screen: 'tv' })).toBe(1.7);
    expect(displayScale({ screen: 'tv', scale: 1.2 })).toBe(1.2);
  });

  it('refresh: off para tudo, número vira piso, widget parado continua parado', () => {
    expect(applyRefresh(30_000, undefined)).toBe(30_000);
    expect(applyRefresh(30_000, 'auto')).toBe(30_000);
    expect(applyRefresh(30_000, 'off')).toBeNull();
    expect(applyRefresh(30_000, 60)).toBe(60_000);
    expect(applyRefresh(120_000, 60)).toBe(120_000);
    expect(applyRefresh(null, 60)).toBeNull();
  });
});

describe('provider com display', () => {
  const root = (display?: Parameters<typeof GalaxieWidgetProvider>[0]['display']) => {
    const { container } = render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        display={display}
      >
        <p>oi</p>
      </GalaxieWidgetProvider>,
    );
    return container.querySelector('.gs-root') as HTMLElement;
  };

  it('sem display, o visual de hoje: nenhum atributo nem zoom', () => {
    const el = root();
    expect(el.hasAttribute('data-gs-screen')).toBe(false);
    expect(el.hasAttribute('data-gs-zoom')).toBe(false);
    expect(el.hasAttribute('data-gs-transparent')).toBe(false);
    expect(el.style.getPropertyValue('--gs-screen-zoom')).toBe('');
    expect(el.style.getPropertyValue('--gs-primary')).toBe(DEFAULT_THEMES.dark.primary);
  });

  it('modo TV: atributo, zoom do preset e cor principal por cima do tema', () => {
    const el = root({ screen: 'tv', transparent: true, primaryColor: '#ff0044' });
    expect(el.getAttribute('data-gs-screen')).toBe('tv');
    expect(el.hasAttribute('data-gs-zoom')).toBe(true);
    expect(el.hasAttribute('data-gs-transparent')).toBe(true);
    expect(el.style.getPropertyValue('--gs-screen-zoom')).toBe('1.7');
    expect(el.style.getPropertyValue('--gs-primary')).toBe('#ff0044');
  });

  it('o CSS aplica o zoom e o cartão transparente', () => {
    expect(WIDGET_CSS).toContain('.gs-root[data-gs-zoom]{zoom:var(--gs-screen-zoom,1)}');
    expect(WIDGET_CSS).toContain('.gs-root[data-gs-transparent] .gs-card{background:transparent');
  });

  it('letras da TV: título e rótulos maiores só em display=tv', () => {
    expect(WIDGET_CSS).toContain(
      '.gs-root[data-gs-screen=tv] .gs-title{font-size:calc(var(--gs-font-size)*1.6)',
    );
    expect(WIDGET_CSS).toContain('.gs-title{margin:0;font-size:1em;');
    // a coluna do selo alarga também na linha clicável (navigation=app)
    expect(WIDGET_CSS).toContain(
      '.gs-root[data-gs-screen=tv] .gs-row,.gs-root[data-gs-screen=tv] .gs-row-link{grid-template-columns:',
    );
  });

  it('tabela herda cor e letra também em página sem doctype', () => {
    expect(WIDGET_CSS).toMatch(/\.gs-table\{[^}]*color:inherit;font-size:inherit/);
  });
});
