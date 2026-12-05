import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_THEMES } from './core/model.js';
import { GalaxieWidgetProvider, WidgetFrame, reportWidgetView } from './core/react.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sinal de visualização do widget (#1138)', () => {
  it('junta as visualizações da página num pedido, com a chave publicável', () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetch);
    const ctx = { baseUrl: 'https://api.test', publishableKey: 'pk_x', fetchImpl: undefined };
    reportWidgetView(ctx, 'match_card');
    reportWidgetView(ctx, 'match_card');
    reportWidgetView(ctx, 'standings');
    expect(fetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(decodeURIComponent(url)).toBe('https://api.test/v1/widgets/views?v=match_card:2,standings:1');
    expect(new Headers(init.headers).get('x-galaxie-publishable-key')).toBe('pk_x');
    expect(init.keepalive).toBeUndefined();
  });

  it('a moldura conta uma vez, só depois de carregar; o preview com fetch próprio não conta', () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('fetch', fetch);
    const tree = (busy: boolean, preview?: typeof globalThis.fetch) => (
      <GalaxieWidgetProvider
        baseUrl="https://api2.test"
        publishableKey="pk_y"
        theme={DEFAULT_THEMES.light}
        locale="en"
        fetch={preview}
      >
        <WidgetFrame kind="team_card" busy={busy}>
          x
        </WidgetFrame>
      </GalaxieWidgetProvider>
    );
    const view = render(tree(true));
    vi.advanceTimersByTime(3_000);
    expect(fetch).not.toHaveBeenCalled();
    view.rerender(tree(false));
    view.rerender(tree(false));
    vi.advanceTimersByTime(3_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent((fetch.mock.calls[0] as unknown as [string])[0])).toContain('v=team_card:1');

    cleanup();
    render(tree(false, vi.fn() as unknown as typeof globalThis.fetch));
    vi.advanceTimersByTime(3_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
