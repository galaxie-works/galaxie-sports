import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_THEMES } from './core/model.js';
import { GalaxieWidgetProvider, WidgetFrame, reportWidgetView } from './core/react.js';
import { PREVIEW_IDS, createPreviewFetch } from './fixtures.js';
import { parseScreen } from './screen/document.js';
import { ScreenView } from './screen/render.js';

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

  it('Screen aberta conta uma visualização só, não uma por widget dentro dela (#2534)', async () => {
    const preview = createPreviewFetch();
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/v1/widgets/views')
        ? Promise.resolve(new Response(null, { status: 204 }))
        : preview(input, init),
    );
    vi.stubGlobal('fetch', fetch);
    const parsed = parseScreen({
      schema: 1,
      context: 'event',
      sport: null,
      locale: 'pt-BR',
      market: 'BR',
      blocks: [
        { id: 'b1', type: 'widget', kind: 'match_card' },
        { id: 'b2', type: 'widget', kind: 'match_timeline' },
      ],
    });
    if (!parsed.ok) throw new Error(parsed.code);
    const view = render(
      <GalaxieWidgetProvider
        baseUrl="https://api3.test"
        publishableKey="pk_z"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
      >
        <ScreenView screen={parsed.screen} eventId={PREVIEW_IDS.finishedEvent} />
      </GalaxieWidgetProvider>,
    );
    const views = () => fetch.mock.calls.filter(([u]) => String(u).includes('/v1/widgets/views'));
    await waitFor(() => expect(views()).toHaveLength(1), { timeout: 5_000 });
    expect(decodeURIComponent(String(views()[0]![0]))).toBe('https://api3.test/v1/widgets/views?v=screen:1');
    view.rerender(
      <GalaxieWidgetProvider
        baseUrl="https://api3.test"
        publishableKey="pk_z"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
      >
        <ScreenView screen={parsed.screen} eventId={PREVIEW_IDS.finishedEvent} />
      </GalaxieWidgetProvider>,
    );
    // espera um envio inteiro (VIEW_FLUSH_MS = 2 s) para ter certeza de que o rerender não contou de novo
    await new Promise((r) => setTimeout(r, 2_500));
    expect(views()).toHaveLength(1);
    // o envio leva 2 s e a conferência mais 2,5 s: no CI isso passa dos 5 s padrão do vitest
  }, 15_000);
});
