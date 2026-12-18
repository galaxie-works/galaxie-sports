import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  WIDGET_CSS,
  isBackKey,
  nextFocusIndex,
  sliceGroups,
  tvPageCount,
  type FocusRect,
  type WidgetAction,
} from './core/model.js';
import { GalaxieWidgetProvider, TvPaged } from './core/react.js';

afterEach(cleanup);

const box = (left: number, top: number, w = 100, h = 40): FocusRect => ({
  left,
  top,
  right: left + w,
  bottom: top + h,
});

describe('navegação espacial (#698)', () => {
  // lista de 3 linhas e uma coluna de botões à direita
  const rows = [box(0, 0), box(0, 50), box(0, 100), box(200, 0, 60), box(200, 50, 60)];

  it('para baixo vai à linha de baixo, não à coluna ao lado', () => {
    expect(nextFocusIndex(rows[0]!, rows, 'down')).toBe(1);
    expect(nextFocusIndex(rows[1]!, rows, 'down')).toBe(2);
    expect(nextFocusIndex(rows[2]!, rows, 'down')).toBe(-1);
  });

  it('para cima, direita e esquerda', () => {
    expect(nextFocusIndex(rows[2]!, rows, 'up')).toBe(1);
    expect(nextFocusIndex(rows[1]!, rows, 'right')).toBe(4);
    expect(nextFocusIndex(rows[4]!, rows, 'left')).toBe(1);
    expect(nextFocusIndex(rows[0]!, rows, 'left')).toBe(-1);
  });

  it('teclas voltar do controle: Escape, GoBack, Tizen e webOS', () => {
    expect(isBackKey({ key: 'Escape' })).toBe(true);
    expect(isBackKey({ key: 'GoBack' })).toBe(true);
    expect(isBackKey({ keyCode: 10009 })).toBe(true);
    expect(isBackKey({ keyCode: 461 })).toBe(true);
    expect(isBackKey({ key: 'Enter', keyCode: 13 })).toBe(false);
  });

  it('o CSS do foco na TV é grosso e na cor principal', () => {
    expect(WIDGET_CSS).toContain('outline:4px solid var(--gs-primary)');
  });
});

describe('controle remoto no provider', () => {
  const setup = (screenMode: 'tv' | 'web') => {
    const actions: WidgetAction[] = [];
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        display={{ screen: screenMode }}
        onAction={(a) => actions.push(a)}
      >
        <button type="button">primeiro</button>
        <button type="button">segundo</button>
      </GalaxieWidgetProvider>,
    );
    return actions;
  };

  it('na TV, o primeiro item recebe o foco e voltar manda a ação back', () => {
    const actions = setup('tv');
    expect(document.activeElement).toBe(screen.getByText('primeiro'));
    const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    screen.getByText('primeiro').dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(actions.map((a) => a.type)).toContain('back');
  });

  it('no site, nada muda: sem foco automático e sem tratar as teclas', () => {
    const actions = setup('web');
    expect(document.activeElement).toBe(document.body);
    const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    expect(actions.some((a) => a.type === 'back')).toBe(false);
  });
});

describe('controle remoto: setas, foco perdido e tecla já tratada', () => {
  // happy-dom não faz layout: cada botão ganha uma caixa numa coluna (y = 50 * posição)
  const placeColumn = () => {
    screen.getAllByRole('button').forEach((el, i) => {
      el.getBoundingClientRect = () => ({ left: 0, top: i * 50, right: 100, bottom: i * 50 + 40 }) as DOMRect;
    });
  };
  const press = (el: Element | Document, key: string) => {
    const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev;
  };
  const tv = (
    children: ReactNode,
    opts: { remoteControl?: boolean; onAction?: (a: WidgetAction) => void } = {},
  ) =>
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        display={{ screen: 'tv' }}
        remoteControl={opts.remoteControl}
        onAction={opts.onAction}
      >
        {children}
      </GalaxieWidgetProvider>,
    );

  it('seta para baixo leva ao item de baixo; sem item, a tecla segue', () => {
    tv(
      <>
        <button key="a" type="button">
          a
        </button>
        <button key="b" type="button">
          b
        </button>
      </>,
    );
    placeColumn();
    expect(press(screen.getByText('a'), 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByText('b'));
    expect(press(screen.getByText('b'), 'ArrowDown').defaultPrevented).toBe(false);
  });

  it('item com foco que some: a próxima seta volta para a mesma posição', () => {
    const { rerender } = tv(
      <>
        <button key="a" type="button">
          a
        </button>
        <button key="b" type="button">
          b
        </button>
        <button key="c" type="button">
          c
        </button>
      </>,
    );
    placeColumn();
    screen.getByText('b').focus();
    rerender(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        display={{ screen: 'tv' }}
      >
        <button key="a" type="button">
          a
        </button>
        <button key="c" type="button">
          c
        </button>
      </GalaxieWidgetProvider>,
    );
    expect(document.activeElement).toBe(document.body);
    press(document, 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByText('c'));
  });

  it('voltar já tratado dentro do widget (detalhe da carta) não chega ao app', () => {
    const actions: WidgetAction[] = [];
    tv(
      <button
        type="button"
        onKeyDown={(e) => {
          if (isBackKey(e)) e.preventDefault();
        }}
      >
        detalhe
      </button>,
      { onAction: (a) => actions.push(a) },
    );
    press(screen.getByText('detalhe'), 'GoBack');
    expect(actions.some((a) => a.type === 'back')).toBe(false);
  });

  it('tecla do app no elemento de fora do Shadow DOM (embed) chega ao item com foco', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const container = document.createElement('div');
    host.attachShadow({ mode: 'open' }).append(container);
    const actions: WidgetAction[] = [];
    let detail = true;
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        display={{ screen: 'tv' }}
        onAction={(a) => actions.push(a)}
      >
        <button
          type="button"
          onKeyDown={(e) => {
            if (!detail || !isBackKey(e)) return;
            e.preventDefault();
            detail = false;
          }}
        >
          carta
        </button>
      </GalaxieWidgetProvider>,
      { container },
    );
    container.querySelector('button')!.focus();
    expect(document.activeElement).toBe(host);
    const backs = () => actions.filter((a) => a.type === 'back').length;
    expect(press(host, 'GoBack').defaultPrevented).toBe(true);
    expect(backs()).toBe(0); // o detalhe fechou
    press(host, 'GoBack');
    expect(backs()).toBe(1);
    // sem foco em nada, a tecla mandada direto ao embed também vale
    container.querySelector('button')!.blur();
    press(host, 'GoBack');
    expect(backs()).toBe(2);
    cleanup();
    host.remove();
  });

  it('remoteControl={false} deixa as teclas e o foco com o app', () => {
    const actions: WidgetAction[] = [];
    tv(<button type="button">a</button>, { remoteControl: false, onAction: (a) => actions.push(a) });
    expect(document.activeElement).toBe(document.body);
    expect(press(document, 'Escape').defaultPrevented).toBe(false);
    expect(actions.some((a) => a.type === 'back')).toBe(false);
  });

  it('a primeira raiz sem itens não segura o controle: o foco vai para a de baixo', () => {
    render(
      <>
        <GalaxieWidgetProvider
          baseUrl="https://api.x"
          theme={DEFAULT_THEMES.dark}
          locale="pt-BR"
          fetch={vi.fn()}
          display={{ screen: 'tv' }}
        >
          <p>contagem</p>
        </GalaxieWidgetProvider>
        <GalaxieWidgetProvider
          baseUrl="https://api.x"
          theme={DEFAULT_THEMES.dark}
          locale="pt-BR"
          fetch={vi.fn()}
          display={{ screen: 'tv' }}
        >
          <button type="button">lista</button>
        </GalaxieWidgetProvider>
      </>,
    );
    expect(document.activeElement).toBe(screen.getByText('lista'));
  });
});

describe('páginas na TV (#697)', () => {
  it('tvPageCount e sliceGroups cortam a janela sobre todos os grupos', () => {
    expect(tvPageCount(0, 6)).toBe(1);
    expect(tvPageCount(13, 6)).toBe(3);
    const groups = [
      { k: 'a', xs: [1, 2, 3, 4] },
      { k: 'b', xs: [5, 6, 7] },
    ];
    expect(sliceGroups(groups, (g) => g.xs, 0, 3)).toEqual([
      { group: groups[0], items: [1, 2, 3], offset: 0 },
    ]);
    expect(sliceGroups(groups, (g) => g.xs, 3, 6)).toEqual([
      { group: groups[0], items: [4], offset: 3 },
      { group: groups[1], items: [5, 6], offset: 0 },
    ]);
    expect(sliceGroups(groups, (g) => g.xs, 6, 12)).toEqual([{ group: groups[1], items: [7], offset: 2 }]);
  });

  const list = (screenMode: 'tv' | 'web', pageSize?: number) =>
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        display={{ screen: screenMode, pageSize }}
      >
        <TvPaged total={8} size={3}>
          {(start, end) => (
            <ul>
              {Array.from({ length: end - start }, (_, i) => (
                <li key={start + i}>item {start + i + 1}</li>
              ))}
            </ul>
          )}
        </TvPaged>
      </GalaxieWidgetProvider>,
    );

  it('na TV mostra uma página por vez e troca pelos botões', () => {
    list('tv');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'item 1',
      'item 2',
      'item 3',
    ]);
    expect(screen.getByText('1/3')).toBeTruthy();
    const next = () => screen.getByRole('button', { name: 'Próxima página' });
    fireEvent.click(next());
    fireEvent.click(next());
    fireEvent.click(next());
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['item 7', 'item 8']);
    expect(next().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Página anterior' }));
    expect(screen.getByText('2/3')).toBeTruthy();
  });

  it('no site a lista vem inteira, sem botões', () => {
    list('web');
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('page-size vale mais que o tamanho da lista e cria páginas também no site (#699)', () => {
    list('tv', 5);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('1/2')).toBeTruthy();
    cleanup();
    list('web', 2);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('1/4')).toBeTruthy();
  });
});

describe('páginas na TV: lista que muda', () => {
  const paged = (total: number, resetKey: string) => (
    <GalaxieWidgetProvider
      baseUrl="https://api.x"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
      fetch={vi.fn()}
      display={{ screen: 'tv' }}
    >
      <TvPaged total={total} size={3} resetKey={resetKey}>
        {(start, end) => <p>{`${start}-${end}`}</p>}
      </TvPaged>
    </GalaxieWidgetProvider>
  );

  it('lista que encolhe traz a página para dentro e não pula de volta; outra lista volta ao começo', () => {
    const { rerender } = render(paged(9, 'a'));
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
    expect(screen.getByText('6-9')).toBeTruthy();
    rerender(paged(6, 'a'));
    expect(screen.getByText('3-6')).toBeTruthy();
    rerender(paged(9, 'a'));
    expect(screen.getByText('3-6')).toBeTruthy();
    rerender(paged(9, 'b'));
    expect(screen.getByText('0-3')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Páginas' })).toBeTruthy();
    expect(screen.getByLabelText('Página 1 de 3')).toBeTruthy();
  });
});
