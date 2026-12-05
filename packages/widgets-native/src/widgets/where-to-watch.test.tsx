import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  PREVIEW_IDS,
  WhereToWatch as WebWhereToWatch,
  createPreviewFetch,
  createPreviewFixtures,
} from '@galaxie/widgets';

import { GalaxieNativeProvider } from '../provider.js';
import { WhereToWatch, firstFocusKey } from './where-to-watch.js';
import { whereToWatchByMedium, whereToWatchGroups } from '@galaxie/widgets/model';

/* Onde assistir em React Native (#722): o mesmo conteúdo do web e, no app, escolher o canal dispara a ação com o
 * canal da operadora (mapa de canais), sem navegador. */

function native(
  ui: ReactNode,
  fetchImpl: typeof fetch = createPreviewFetch(),
  preset: 'phone' | 'tv' = 'phone',
) {
  return render(
    <GalaxieNativeProvider
      baseUrl="https://api.exemplo.test"
      fetch={fetchImpl}
      market="BR"
      timeZone="America/Sao_Paulo"
      preset={preset}
    >
      {ui}
    </GalaxieNativeProvider>,
  );
}

function web(ui: ReactNode, fetchImpl: typeof fetch = createPreviewFetch()) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      fetch={fetchImpl}
      market="BR"
      timeZone="America/Sao_Paulo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
}

const textOf = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const squash = (s: string) => s.replace(/\s/g, '');
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const wtwWith = (patch: object): typeof fetch => {
  const base = createPreviewFixtures().whereToWatch;
  const preview = createPreviewFetch();
  return (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('/where-to-watch')
      ? json({ ...base, ...patch })
      : preview(input, init)) as typeof fetch;
};

afterEach(() => cleanup());

describe('Onde assistir em React Native', () => {
  it('os mesmos grupos, cartões, planos e aviso do canal do web', async () => {
    const n = native(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="br" />);
    await waitFor(() => expect(n.queryByTestId('gs-group-also_on')).not.toBeNull());
    const groups = ['free_tv', 'pay_tv', 'also_on'].map((g) =>
      squash(textOf(n.getByTestId(`gs-group-${g}`))),
    );
    const notice = textOf(n.getByTestId('gs-notice-confirmed'));
    expect(n.getAllByTestId(/^gs-platform-/)).toHaveLength(3);
    cleanup();
    const w = web(<WebWhereToWatch eventId={PREVIEW_IDS.liveEvent} market="br" />);
    await waitFor(() => expect(w.container.querySelector('[data-gs-group="also_on"]')).not.toBeNull());
    expect(notice).toBe(textOf(w.container.querySelector('[data-gs-match-channel="confirmed"]')));
    ['free_tv', 'pay_tv', 'also_on'].forEach((g, i) => {
      // o crédito do logo e o link "Assistir" são texto nos dois; o resto é o mesmo
      expect(groups[i]).toBe(squash(textOf(w.container.querySelector(`[data-gs-group="${g}"]`))));
    });
  });

  it('escolher um canal do plano dispara a ação com o canal da operadora, sem navegador', async () => {
    const plan = createPreviewFixtures().whereToWatch.availability!.platforms[0]!.plans[0]!;
    const channel = plan.via_channels[0]!;
    const onChannelPress = vi.fn();
    const n = native(
      <WhereToWatch
        eventId={PREVIEW_IDS.liveEvent}
        market="BR"
        channelMap={{ [channel.id]: '039' }}
        onChannelPress={onChannelPress}
        autoFocus
      />,
      createPreviewFetch(),
      'tv',
    );
    await waitFor(() => expect(n.queryAllByTestId('gs-chip').length).toBeGreaterThan(0));
    fireEvent.click(n.getAllByTestId('gs-chip').find((c) => textOf(c).endsWith(channel.name))!);
    expect(onChannelPress).toHaveBeenCalledWith(
      expect.objectContaining({
        id: channel.id,
        name: channel.name,
        group: 'plan_channel',
        operatorChannel: '039',
      }),
    );
  });

  it('o streaming do jogo vai com o link de assistir; fora do mapa, sem canal da operadora', async () => {
    const onChannelPress = vi.fn();
    const n = native(
      <WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" onChannelPress={onChannelPress} />,
    );
    await waitFor(() => expect(n.queryByTestId('gs-platform-streaming')).not.toBeNull());
    const streaming = n.getByTestId('gs-platform-streaming');
    fireEvent.click(streaming.querySelector('[role="button"]')!);
    expect(onChannelPress).toHaveBeenCalledWith(
      expect.objectContaining({
        group: 'platform',
        watchUrl: 'https://example.com/assistir',
        operatorChannel: null,
      }),
    );
  });

  it('sem mapa, o canal vem da lista de canais confirmada do cliente: id e número na operadora (#702)', async () => {
    const base = createPreviewFetch();
    let providerId = '';
    // a resposta sem o bloco `availability` (lista por mídia) e com o `client_channels` da 1ª opção
    const fetchImpl: typeof fetch = async (input, init) => {
      const res = await base(input, init);
      if (!String(input).includes('/where-to-watch')) return res;
      const body = (await res.json()) as {
        options: { provider_id?: string | null; client_channels?: unknown }[];
        availability?: unknown;
      };
      const first = body.options.find((o) => o.provider_id)!;
      providerId = first.provider_id!;
      first.client_channels = [
        {
          index: 3,
          name: 'BR: SEM ID',
          match: 'exato',
          operator_channel_id: null,
          operator_channel_number: null,
        },
        {
          index: 4,
          name: 'BR: GLOBO HD',
          match: 'exato',
          operator_channel_id: 'globo.br',
          operator_channel_number: '505',
        },
      ];
      return new Response(JSON.stringify({ ...body, availability: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const onChannelPress = vi.fn();
    const n = native(
      <WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" onChannelPress={onChannelPress} />,
      fetchImpl,
    );
    await waitFor(() => expect(n.queryAllByTestId('gs-watch-option').length).toBeGreaterThan(0));
    const optionOf = (r: typeof n) =>
      r.getAllByTestId('gs-watch-option').find((el) => el.getAttribute('role') === 'button') ??
      r.getAllByTestId('gs-watch-option')[0]!;
    fireEvent.click(optionOf(n));
    expect(onChannelPress).toHaveBeenCalledWith(
      expect.objectContaining({
        id: providerId,
        operatorChannel: '505',
        operatorChannelId: 'globo.br',
        operatorChannelNumber: '505',
      }),
    );

    // o mapa do app vence; o id e o número da lista seguem no evento
    cleanup();
    const mapped = vi.fn();
    const m = native(
      <WhereToWatch
        eventId={PREVIEW_IDS.liveEvent}
        market="BR"
        channelMap={{ [providerId]: 'app:7' }}
        onChannelPress={mapped}
      />,
      fetchImpl,
    );
    await waitFor(() => expect(m.queryAllByTestId('gs-watch-option').length).toBeGreaterThan(0));
    fireEvent.click(optionOf(m));
    expect(mapped).toHaveBeenCalledWith(
      expect.objectContaining({ operatorChannel: 'app:7', operatorChannelId: 'globo.br' }),
    );
  });

  it('sem a ação do app, nada é botão (o widget não abre navegador)', async () => {
    const n = native(<WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />);
    await waitFor(() => expect(n.queryByTestId('gs-group-also_on')).not.toBeNull());
    expect(n.queryAllByRole('button')).toHaveLength(0);
  });

  it('resposta sem o bloco availability: as opções por mídia, como no web', async () => {
    const n = native(
      <WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />,
      wtwWith({ availability: undefined }),
    );
    await waitFor(() => expect(n.queryAllByTestId('gs-watch-option').length).toBeGreaterThan(0));
    expect(n.queryAllByTestId(/^gs-medium-/)).toHaveLength(3);
    expect(textOf(n.container)).toContain('Operadora Exemplo Play');
    expect(textOf(n.container)).toContain('TV por assinatura');
    expect(n.queryAllByTestId(/^gs-platform-/)).toHaveLength(0);
  });

  it('canal a confirmar e operadora do tenant fora da grade, como no web', async () => {
    const base = createPreviewFixtures().whereToWatch;
    const n = native(
      <WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />,
      wtwWith({
        status: 'unknown',
        options: [],
        availability: {
          ...base.availability!,
          channel_status: 'to_confirm',
          match_channel: { phase: 'pre', state: 'to_confirm', headline: '', hint: null, channels: [] },
        },
      }),
    );
    await waitFor(() => expect(n.queryByTestId('gs-notice-to_confirm')).not.toBeNull());
    expect(textOf(n.container)).toContain('Canal deste jogo a confirmar');
    cleanup();
    const mine = base.availability!.platforms[0]!;
    const m = native(
      <WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" />,
      wtwWith({
        availability: {
          ...base.availability!,
          platforms: base.availability!.platforms.slice(1),
          your_operator: { ...mine, plans: [] },
        },
      }),
    );
    await waitFor(() => expect(textOf(m.container)).toContain('Sua operadora'));
    expect(textOf(m.container)).toContain('Este jogo não está na grade da sua operadora.');
  });

  it('sem preço dos complementos e sem link de assistir, com as opções desligadas', async () => {
    const onChannelPress = vi.fn();
    const n = native(
      <WhereToWatch
        eventId={PREVIEW_IDS.liveEvent}
        market="BR"
        showAddonPrices={false}
        showWatchLinks={false}
        onChannelPress={onChannelPress}
      />,
    );
    await waitFor(() => expect(n.queryByTestId('gs-platform-streaming')).not.toBeNull());
    expect(textOf(n.container)).not.toMatch(/a partir de/);
    fireEvent.click(n.getByTestId('gs-platform-streaming').querySelector('[role="button"]')!);
    expect(onChannelPress).toHaveBeenCalledWith(expect.objectContaining({ watchUrl: null }));
  });

  it('lista por mídia: o grupo da escolha vem da mídia, como no agrupado (#1957)', async () => {
    const onChannelPress = vi.fn();
    const n = native(
      <WhereToWatch eventId={PREVIEW_IDS.liveEvent} market="BR" onChannelPress={onChannelPress} />,
      wtwWith({ availability: undefined }),
    );
    await waitFor(() => expect(n.queryAllByTestId('gs-watch-option').length).toBeGreaterThan(0));
    for (const b of n.getAllByRole('button')) fireEvent.click(b);
    const options = createPreviewFixtures().whereToWatch.options;
    const groups = onChannelPress.mock.calls.map(([c]) => c.group);
    expect(groups).toEqual(
      whereToWatchByMedium(options).flatMap(([medium, list]) =>
        list.map(() => (medium === 'free_tv' || medium === 'pay_tv' ? medium : 'other')),
      ),
    );
    expect(groups).toContain('pay_tv');
  });

  it('foco inicial: o primeiro item na ordem da tela, o cartão antes dos demais meios (#1957)', () => {
    const base = createPreviewFixtures().whereToWatch;
    const data = { ...base, availability: { ...base.availability!, free_tv: [], pay_tv_channels: [] } };
    const groups = whereToWatchGroups(data, data.availability);
    expect(firstFocusKey(groups, [])).toBe(`platform:${groups.cards[0]!.platform.id}`);
    expect(firstFocusKey(null, whereToWatchByMedium(base.options))).toBe(
      `option:${whereToWatchByMedium(base.options)[0]![1][0]!.id}`,
    );
  });
});
