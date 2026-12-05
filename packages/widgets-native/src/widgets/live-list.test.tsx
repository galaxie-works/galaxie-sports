import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  LiveList as WebLiveList,
  createPreviewFetch,
} from '@galaxie/widgets';

import { PUBLISHABLE_KEY_HEADER } from '@galaxie/widgets/model';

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

  it('canais do jogo pedem include=broadcasts, como no web; só os direitos viram "a confirmar"', async () => {
    const fetchImpl = vi.fn(preview());
    const n = render(
      <GalaxieNativeProvider baseUrl="https://api.exemplo.test" fetch={fetchImpl as typeof fetch}>
        <LiveList sport="football" showChannels />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(n.queryByText('TV Exemplo')).not.toBeNull());
    expect(String(fetchImpl.mock.calls[0]![0])).toMatch(/include=broadcasts/);
    const rows = [...n.container.querySelectorAll('[data-testid^="gs-channels-"]')];
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'gs-channels-confirmed',
      'gs-channels-to_confirm',
    ]);
    expect(textOf(rows[1]!)).toContain('Canal a confirmar');
    expect(textOf(rows[0]!)).not.toContain('Canal a confirmar');
  });

  it('sem a opção, a lista não pede nem mostra canais', async () => {
    const fetchImpl = vi.fn(preview());
    const n = render(
      <GalaxieNativeProvider baseUrl="https://api.exemplo.test" fetch={fetchImpl as typeof fetch}>
        <LiveList sport="football" />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(n.queryByText('Clube Aurora')).not.toBeNull());
    expect(String(fetchImpl.mock.calls[0]![0])).not.toMatch(/include=/);
    expect(n.container.querySelector('[data-testid^="gs-channels-"]')).toBeNull();
  });

  it('plano sem onde assistir: a lista segue sem os canais; outra chave pede de novo', async () => {
    const base = preview();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = new Headers(init?.headers).get(PUBLISHABLE_KEY_HEADER);
      return String(input).includes('include=broadcasts') && key === 'pk_sem_modulo'
        ? new Response(JSON.stringify({ title: 'Plan does not include the where_to_watch module' }), {
            status: 403,
            headers: { 'content-type': 'application/problem+json' },
          })
        : base(input, init);
    });
    const tree = (key: string) => (
      <GalaxieNativeProvider
        baseUrl="https://api.exemplo.test"
        publishableKey={key}
        origin="https://app.exemplo.test"
        fetch={fetchImpl as unknown as typeof fetch}
      >
        <LiveList sport="football" showChannels />
      </GalaxieNativeProvider>
    );
    const n = render(tree('pk_sem_modulo'));
    await waitFor(() => expect(n.queryByText('Clube Aurora')).not.toBeNull());
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(n.queryByTestId('gs-error-403')).toBeNull();
    expect(n.container.querySelector('[data-testid^="gs-channels-"]')).toBeNull();
    n.rerender(tree('pk_com_modulo'));
    await waitFor(() => expect(n.queryByText('TV Exemplo')).not.toBeNull());
  });

  it('trocar para uma chave sem onde assistir derruba os canais da chave anterior', async () => {
    const base = preview();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = new Headers(init?.headers).get(PUBLISHABLE_KEY_HEADER);
      return String(input).includes('include=broadcasts') && key === 'pk_sem_modulo'
        ? new Response('{}', { status: 403 })
        : base(input, init);
    });
    const tree = (key: string) => (
      <GalaxieNativeProvider
        baseUrl="https://api.exemplo.test"
        publishableKey={key}
        fetch={fetchImpl as unknown as typeof fetch}
      >
        <LiveList sport="football" showChannels />
      </GalaxieNativeProvider>
    );
    const n = render(tree('pk_com_modulo'));
    await waitFor(() => expect(n.queryByText('TV Exemplo')).not.toBeNull());
    n.rerender(tree('pk_sem_modulo'));
    await waitFor(() => expect(n.queryByText('Clube Aurora')).not.toBeNull());
    await waitFor(() => expect(n.queryByText('TV Exemplo')).toBeNull());
    expect(String(fetchImpl.mock.calls.at(-1)![0])).not.toMatch(/include=/);
    expect(n.queryByTestId('gs-error-403')).toBeNull();
  });
});
