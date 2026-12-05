import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  LiveList as WebLiveList,
  createPreviewFetch,
} from '@galaxie/widgets';

import { GalaxieNativeProvider } from '../provider.js';
import { LiveList } from './live-list.js';

/* Jogos do dia em React Native (#721): os mesmos jogos, grupos e título do web, com os mesmos dados de exemplo. */

const NOW = new Date('2026-05-10T19:30:00Z');
const preview = () => createPreviewFetch({ now: NOW });

function native(props: Parameters<typeof LiveList>[0], preset: 'phone' | 'tv' = 'phone') {
  return render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={preview()}
      timeZone="America/Sao_Paulo"
      preset={preset}
    >
      <LiveList {...props} />
    </GalaxieNativeProvider>,
  );
}

function web(props: Parameters<typeof WebLiveList>[0]) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      fetch={preview()}
      timeZone="America/Sao_Paulo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
    >
      <WebLiveList {...props} />
    </GalaxieWidgetProvider>,
  );
}

const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => cleanup());

describe('jogos do dia em React Native', () => {
  it.each([{}, { mode: 'live' as const }, { groupByCompetition: false, showVenue: true, showReferee: true }])(
    'mostra o mesmo título, os mesmos jogos e os mesmos grupos do web (%o)',
    async (opts) => {
      const w = web(opts);
      await waitFor(() => expect(w.container.querySelector('[aria-busy="true"]')).toBeNull());
      const title = textOf(w.container.querySelector('.gs-title'));
      const ids = [...w.container.querySelectorAll('[data-gs-event]')].map((e) =>
        e.getAttribute('data-gs-event'),
      );
      const groups = [...w.container.querySelectorAll('.gs-group-title')].map((g) => textOf(g));
      const rows = [...w.container.querySelectorAll('.gs-line')].map((l) => textOf(l).replace(/\(/g, ' ('));
      const meta = [...w.container.querySelectorAll('[data-gs-meta]')].map((m) => textOf(m));
      expect(ids.length).toBeGreaterThan(0);
      expect(rows.length).toBeGreaterThan(0);
      cleanup();
      const n = native(opts);
      await waitFor(() => expect(n.getByTestId('gs-live_list').getAttribute('aria-busy')).not.toBe('true'));
      expect(textOf(n.getByTestId('gs-title'))).toBe(title);
      const nativeIds = [...n.container.querySelectorAll('[data-testid^="gs-event-"]')].map((e) =>
        e.getAttribute('data-testid')!.slice('gs-event-'.length),
      );
      expect(nativeIds).toEqual(ids);
      const text = textOf(n.container);
      for (const g of [...groups, ...meta]) expect(text).toContain(g);
      for (const r of rows) expect(text).toContain(r.replace(/\s+/g, ' ').trim());
    },
  );

  it('com onEventPress cada jogo vira botão do controle remoto e avisa o app', async () => {
    const onEventPress = vi.fn();
    const n = native({ onEventPress, autoFocus: true }, 'tv');
    await waitFor(() => expect(n.queryAllByRole('button').length).toBeGreaterThan(0));
    const first = n.getAllByRole('button')[0]!;
    fireEvent.click(first);
    expect(onEventPress).toHaveBeenCalledTimes(1);
    expect(onEventPress.mock.calls[0]![0]).toHaveProperty('id');
  });

  it('sem ação, os jogos não são focáveis', async () => {
    const n = native({});
    await waitFor(() => expect(n.container.querySelector('[data-testid^="gs-event-"]')).not.toBeNull());
    expect(n.queryAllByRole('button')).toHaveLength(0);
  });

  it('mostra o erro com o status da API', async () => {
    const failing = (async () => new Response('{}', { status: 403 })) as typeof fetch;
    const n = render(
      <GalaxieNativeProvider baseUrl="https://api.exemplo.test" fetch={failing}>
        <LiveList />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(n.queryByTestId('gs-error-403')).not.toBeNull());
  });
});
