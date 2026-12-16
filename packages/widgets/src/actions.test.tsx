import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  WIDGET_ACTION_SOURCE,
  WIDGET_ACTION_VERSION,
  deliverWidgetAction,
  gameSelectedData,
  parseWidgetNavigation,
  widgetAction,
  type GsEvent,
  type WidgetAction,
  type WidgetNavigation,
} from './core/model.js';
import {
  ErrorState,
  GalaxieWidgetError,
  GalaxieWidgetProvider,
  WidgetFrame,
  errorActionCode,
  useWidgetAction,
} from './core/react.js';

afterEach(cleanup);

const event = {
  id: 'ev-1',
  sport: 'football',
  competition: { id: 'c-1', slug: 'brasileirao', name: 'Brasileirão', logo: null },
  stage: null,
  starts_at: '2026-12-20T19:00:00Z',
  status: 'scheduled',
  clock: null,
  participants: [
    { side: 'home', id: 't-1', name: 'Flamengo', short_name: 'FLA', logo: null, winner: null },
    { side: 'away', id: 't-2', name: 'Palmeiras', short_name: 'PAL', logo: null, winner: null },
  ],
  score: { home: null, away: null, penalty: null },
} as unknown as GsEvent;

describe('formato das ações (#700)', () => {
  it('envelope com marca, versão, tipo, widget e dados', () => {
    const a = widgetAction('game_selected', gameSelectedData(event), { id: 'w-1', kind: 'live_list' });
    expect(a).toEqual({
      source: WIDGET_ACTION_SOURCE,
      version: WIDGET_ACTION_VERSION,
      type: 'game_selected',
      widget: { id: 'w-1', kind: 'live_list' },
      data: {
        event_id: 'ev-1',
        sport: 'football',
        starts_at: '2026-12-20T19:00:00Z',
        status: 'scheduled',
        competition: { id: 'c-1', name: 'Brasileirão' },
        home: { id: 't-1', name: 'Flamengo' },
        away: { id: 't-2', name: 'Palmeiras' },
      },
    });
    expect(widgetAction('loaded', {}).widget).toEqual({ id: null, kind: null });
  });

  it('navigation: só widget ou app', () => {
    expect(parseWidgetNavigation(' APP ')).toBe('app');
    expect(parseWidgetNavigation('widget')).toBe('widget');
    expect(parseWidgetNavigation('tv')).toBeUndefined();
    expect(parseWidgetNavigation(null)).toBeUndefined();
  });
});

describe('entrega nas pontes', () => {
  const action = widgetAction('error', { status: 404, code: 'not_found' });

  it('postMessage ao pai, Android, iOS e react-native-webview', () => {
    const parent = { postMessage: vi.fn() };
    const android = { postMessage: vi.fn() };
    const ios = { postMessage: vi.fn() };
    const rn = { postMessage: vi.fn() };
    const win = {
      parent,
      GalaxieBridge: android,
      webkit: { messageHandlers: { galaxie: ios } },
      ReactNativeWebView: rn,
    };
    expect(deliverWidgetAction(action, win)).toEqual(['postMessage', 'android', 'ios', 'react-native']);
    expect(parent.postMessage).toHaveBeenCalledWith(action, '*');
    expect(JSON.parse(android.postMessage.mock.calls[0]![0])).toEqual(action);
    expect(ios.postMessage).toHaveBeenCalledWith(action);
    expect(JSON.parse(rn.postMessage.mock.calls[0]![0])).toEqual(action);
  });

  it('janela de topo não manda a si mesma; ponte que lança não impede as outras', () => {
    const win: Record<string, unknown> = {
      GalaxieBridge: {
        postMessage: () => {
          throw new Error('quebrou');
        },
      },
      ReactNativeWebView: { postMessage: vi.fn() },
    };
    win.parent = win;
    expect(deliverWidgetAction(action, win)).toEqual(['react-native']);
    expect(deliverWidgetAction(action, {})).toEqual([]);
  });
});

function Chooser() {
  const { select, appNavigates } = useWidgetAction();
  return (
    <a
      href="https://exemplo.com/jogo"
      data-app={appNavigates ? '' : undefined}
      onClick={(e) => select('game_selected', gameSelectedData(event), e)}
    >
      jogo
    </a>
  );
}

function setup(navigation?: WidgetNavigation) {
  const actions: WidgetAction[] = [];
  render(
    <GalaxieWidgetProvider
      baseUrl="https://api.x"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
      fetch={vi.fn()}
      widgetId="w-9"
      navigation={navigation}
      onAction={(a) => actions.push(a)}
    >
      <WidgetFrame kind="live_list">
        <Chooser />
      </WidgetFrame>
    </GalaxieWidgetProvider>,
  );
  return actions;
}

describe('ações no provider', () => {
  it('carregado ao montar a moldura e jogo escolhido no clique, com o id e o tipo do widget', async () => {
    const actions = setup();
    await waitFor(() => expect(actions.map((a) => a.type)).toContain('loaded'));
    const link = screen.getByText('jogo');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    const chosen = actions.find((a) => a.type === 'game_selected')!;
    expect(chosen.widget).toEqual({ id: 'w-9', kind: 'live_list' });
    expect(chosen.data).toMatchObject({ event_id: 'ev-1' });
    // navegação do widget: o link abre como hoje
    expect(click.defaultPrevented).toBe(false);
    expect(link.hasAttribute('data-app')).toBe(false);
  });

  it('navigation="app": avisa e cancela o clique', () => {
    const actions = setup('app');
    const link = screen.getByText('jogo');
    expect(link.hasAttribute('data-app')).toBe(true);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(actions.some((a) => a.type === 'game_selected')).toBe(true);
  });

  it('onAction que lança não quebra o widget', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        onAction={() => {
          throw new Error('app');
        }}
      >
        <WidgetFrame kind="live_list">
          <Chooser />
        </WidgetFrame>
      </GalaxieWidgetProvider>,
    );
    fireEvent.click(screen.getByText('jogo'));
    expect(screen.getByText('jogo')).toBeTruthy();
    spy.mockRestore();
  });
});

describe('loaded e error (#700)', () => {
  const frame = (error: GalaxieWidgetError | null, actions: WidgetAction[]) => (
    <GalaxieWidgetProvider
      baseUrl="https://api.x"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
      fetch={vi.fn()}
      onAction={(a) => actions.push(a)}
    >
      <WidgetFrame kind="where_to_watch">
        {error ? <ErrorState error={error} onRetry={() => {}} /> : <p>conteúdo</p>}
      </WidgetFrame>
    </GalaxieWidgetProvider>
  );

  it('com o aviso de erro, sai error e não loaded; depois do tentar de novo, sai loaded', () => {
    const actions: WidgetAction[] = [];
    const { rerender } = render(frame(new GalaxieWidgetError(404, 'Not Found'), actions));
    expect(actions.map((a) => [a.type, a.data])).toEqual([['error', { status: 404, code: 'not_found' }]]);
    rerender(frame(null, actions));
    expect(actions.map((a) => a.type)).toEqual(['error', 'loaded']);
    rerender(frame(null, actions));
    expect(actions.map((a) => a.type)).toEqual(['error', 'loaded']);
  });

  it('aviso sem erro não manda nada', () => {
    const actions: WidgetAction[] = [];
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.x"
        theme={DEFAULT_THEMES.dark}
        locale="pt-BR"
        fetch={vi.fn()}
        onAction={(a) => actions.push(a)}
      >
        <ErrorState error={null} onRetry={() => {}} />
      </GalaxieWidgetProvider>,
    );
    expect(actions).toEqual([]);
  });

  it('código fixo em inglês, não o título da API nem a mensagem do navegador', () => {
    const code = (status: number, message = 'x') => errorActionCode(new GalaxieWidgetError(status, message));
    expect(code(401, 'missing_key')).toBe('missing_key');
    expect(code(200, 'invalid_response')).toBe('invalid_response');
    expect(code(0, 'Failed to fetch')).toBe('network_error');
    expect(code(401)).toBe('invalid_key');
    expect(code(403)).toBe('forbidden');
    expect(code(404, 'Not Found')).toBe('not_found');
    expect(code(429)).toBe('rate_limited');
    expect(code(503, 'HTTP 503')).toBe('server_error');
    expect(code(418)).toBe('error');
  });
});
