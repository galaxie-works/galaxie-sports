import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_THEMES, PUBLISHABLE_KEY_HEADER } from '../core/model.js';
import { PREVIEW_IDS, createPreviewFetch } from '../fixtures.js';
import {
  SCREEN_ERROR_EVENT,
  SCREEN_NAVIGATE_EVENT,
  SCREEN_READY_EVENT,
  SCREEN_TAB_EVENT,
  SCREEN_TAG,
  defineGalaxieWidgetElement,
  parseScreenEmbedConfig,
} from './element.js';

const SCREEN = '01a16029-9283-77d0-b2e5-1d89336b2e01';
const EVIL = '01a16029-9283-77d0-b2e5-1d89336b2e02';
const LEAGUE = '01a16029-9283-77d0-b2e5-1d89336b2e03';

/** Screen de campeonato que abre a Screen de jogo acima ao tocar num jogo (#2545). */
const leagueDocument = {
  schema: 1,
  context: 'competition',
  sport: null,
  locale: 'pt-BR',
  market: 'BR',
  eventScreenId: SCREEN,
  blocks: [
    { id: 'f', type: 'widget', kind: 'competition_fixtures' },
    { id: 'm', type: 'widget', kind: 'match_card' },
  ],
};

const document_ = {
  schema: 1,
  context: 'event',
  sport: null,
  locale: 'pt-BR',
  market: 'BR',
  blocks: [
    { id: 'b1', type: 'widget', kind: 'match_card' },
    {
      id: 'g',
      type: 'tabs',
      tabs: [
        {
          id: 't1',
          label: { 'pt-BR': 'Minuto a minuto' },
          blocks: [{ id: 'b2', type: 'widget', kind: 'match_timeline' }],
        },
        {
          id: 't2',
          label: { 'pt-BR': 'Estatísticas' },
          blocks: [{ id: 'b3', type: 'widget', kind: 'match_stats' }],
        },
      ],
    },
  ],
};

const screenConfig = (over: Record<string, unknown> = {}) => ({
  id: SCREEN,
  version: 3,
  theme: DEFAULT_THEMES.sunset,
  refKinds: {},
  screen: document_,
  apiBaseUrl: 'https://api.exemplo.test',
  ...over,
});

const preview = createPreviewFetch();
const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  if (url === `https://sports.exemplo.test/s/${SCREEN}.json`) return Response.json(screenConfig());
  if (url === `https://sports.exemplo.test/s/${LEAGUE}.json`)
    return Response.json(screenConfig({ id: LEAGUE, screen: leagueDocument }));
  if (url === `https://sports.exemplo.test/s/${EVIL}.json`)
    return Response.json(screenConfig({ id: EVIL, apiBaseUrl: 'https://coletor.terceiro.test' }));
  if (url.includes('/s/')) return Response.json({ error: 'not_found' }, { status: 404 });
  return preview(input, init);
});

defineGalaxieWidgetElement({ origin: 'https://sports.exemplo.test', fetch: fetchMock });

afterEach(() => {
  document.body.innerHTML = '';
  fetchMock.mockClear();
});

const shadowText = (el: Element) => el.shadowRoot?.textContent ?? '';

function mount(attrs: Record<string, string>) {
  const el = document.createElement(SCREEN_TAG);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  const events: { type: string; detail: unknown }[] = [];
  for (const type of [SCREEN_READY_EVENT, SCREEN_TAB_EVENT, SCREEN_ERROR_EVENT, SCREEN_NAVIGATE_EVENT])
    document.addEventListener(type, (e) => events.push({ type, detail: (e as CustomEvent).detail }), {
      once: false,
    });
  document.body.append(el);
  return { el, events };
}

describe('<galaxie-screen> (#2533)', () => {
  it('lê a Screen publicada, desenha o jogo do event-id com a chave do site e avisa a página', async () => {
    const { el, events } = mount({
      screen: SCREEN,
      'event-id': PREVIEW_IDS.finishedEvent,
      key: 'pk_test_site',
    });
    await waitFor(() => expect(el.shadowRoot?.querySelectorAll('[role="tab"]').length).toBe(2));
    expect(shadowText(el)).toContain('Minuto a minuto');
    const apiCalls = fetchMock.mock.calls.filter(([u]) => String(u).startsWith('https://api.exemplo.test/'));
    expect(apiCalls.length).toBeGreaterThan(0);
    for (const [, init] of apiCalls)
      expect(new Headers(init?.headers).get(PUBLISHABLE_KEY_HEADER)).toBe('pk_test_site');
    await waitFor(() =>
      expect(events).toContainEqual({
        type: SCREEN_READY_EVENT,
        detail: { screen: SCREEN, version: 3, eventId: PREVIEW_IDS.finishedEvent },
      }),
    );
  });

  it('trocar o event-id redesenha a Screen para o outro jogo sem ler a configuração de novo', async () => {
    const { el } = mount({ screen: SCREEN, 'event-id': PREVIEW_IDS.finishedEvent, key: 'pk_test_site' });
    await waitFor(() => expect(el.shadowRoot?.querySelectorAll('[role="tab"]').length).toBe(2));
    el.setAttribute('event-id', PREVIEW_IDS.liveEvent);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).includes(`/v1/events/${PREVIEW_IDS.liveEvent}`)),
      ).toBe(true),
    );
    const configReads = fetchMock.mock.calls.filter(([u]) => String(u).includes(`/s/${SCREEN}.json`));
    // a configuração fica 60 s em cache na página (pode já ter vindo do teste anterior)
    expect(configReads.length).toBeLessThanOrEqual(1);
  });

  it('Screen de campeonato: abre os jogos, o jogo abre dentro dela e "Voltar" retorna à lista (#2545)', async () => {
    const { el, events } = mount({
      screen: LEAGUE,
      'competition-id': PREVIEW_IDS.competition,
      key: 'pk_test_site',
    });
    await waitFor(() => expect(el.shadowRoot?.querySelectorAll('.gs-row-button').length).toBeGreaterThan(0));
    // bloco que exige um jogo (cartão da partida) não é montado sem jogo no contexto
    expect(el.shadowRoot!.querySelector('[data-gs-screen-block="m"]')).toBeNull();
    await waitFor(() =>
      expect(events).toContainEqual({
        type: SCREEN_READY_EVENT,
        detail: { screen: LEAGUE, version: 3, eventId: null, competitionId: PREVIEW_IDS.competition },
      }),
    );
    const row = el.shadowRoot!.querySelector('.gs-row-button')!;
    const eventId = row.closest('[data-gs-event]')!.getAttribute('data-gs-event');
    (row as HTMLElement).click();
    await waitFor(() => expect(el.shadowRoot?.querySelectorAll('[role="tab"]').length).toBe(2));
    expect(el.shadowRoot!.querySelector(`[data-gs-screen-event="${eventId}"]`)).not.toBeNull();
    expect(events).toContainEqual({
      type: SCREEN_NAVIGATE_EVENT,
      detail: { screen: LEAGUE, eventId: null, competitionId: PREVIEW_IDS.competition, openEventId: eventId },
    });
    (el.shadowRoot!.querySelector('.gs-screen-back') as HTMLElement).click();
    await waitFor(() => expect(el.shadowRoot?.querySelector('[data-gs-screen-event]')).toBeNull());
    expect(el.shadowRoot!.querySelector('.gs-row-button')).not.toBeNull();
    expect(events.filter((e) => e.type === SCREEN_NAVIGATE_EVENT).at(-1)?.detail).toMatchObject({
      openEventId: null,
    });
  });

  it('clicar numa aba avisa a página com galaxie:screen-tab', async () => {
    const { el, events } = mount({
      screen: SCREEN,
      'event-id': PREVIEW_IDS.finishedEvent,
      key: 'pk_test_site',
    });
    await waitFor(() => expect(el.shadowRoot?.querySelectorAll('[role="tab"]').length).toBe(2));
    (el.shadowRoot!.querySelectorAll('[role="tab"]')[1] as HTMLElement).click();
    await waitFor(() =>
      expect(
        events.some((e) => e.type === SCREEN_TAB_EVENT && (e.detail as { tab: string }).tab === 't2'),
      ).toBe(true),
    );
  });

  it('a aba das estatísticas não some enquanto a consulta dela começa', async () => {
    const { el } = mount({ screen: SCREEN, 'event-id': PREVIEW_IDS.finishedEvent, key: 'pk_test_site' });
    const seen: number[] = [];
    const observer = new MutationObserver(() => {
      seen.push(el.shadowRoot!.querySelectorAll('[role="tab"]').length);
    });
    await waitFor(() => expect(el.shadowRoot).not.toBeNull());
    observer.observe(el.shadowRoot!, { childList: true, subtree: true });
    await waitFor(() => expect(el.shadowRoot!.querySelector('.gs-mstats')).not.toBeNull());
    observer.disconnect();
    const first = seen.indexOf(2);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(seen.slice(first).every((n) => n === 2)).toBe(true);
  });

  it('Screen inexistente mostra o aviso curto e avisa a página', async () => {
    const { el, events } = mount({
      screen: '01a16029-9283-77d0-b2e5-1d89336b2eff',
      'event-id': 'x',
      key: 'k',
    });
    await waitFor(() => expect(el.shadowRoot?.querySelector('.gs-embed-error')).not.toBeNull());
    expect(events.some((e) => e.type === SCREEN_ERROR_EVENT)).toBe(true);
  });

  it('API fora dos hosts confiáveis: não desenha nem manda chave (#2184)', async () => {
    const { el } = mount({ screen: EVIL, 'event-id': PREVIEW_IDS.finishedEvent, key: 'pk_test_site' });
    await waitFor(() => expect(el.shadowRoot?.querySelector('.gs-embed-error')).not.toBeNull());
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('https://coletor.terceiro.test'))).toBe(
      false,
    );
  });
});

describe('parseScreenEmbedConfig', () => {
  it('recusa o que não tem o formato da rota e descarta tipo de widget desconhecido', () => {
    expect(parseScreenEmbedConfig(null)).toBeNull();
    expect(parseScreenEmbedConfig({ ...screenConfig(), screen: { schema: 99 } })).toBeNull();
    const c = parseScreenEmbedConfig(screenConfig({ refKinds: { a: 'shop_the_game', b: 'nada' } }));
    expect(c?.refKinds).toEqual({ a: 'shop_the_game' });
    expect(c?.version).toBe(3);
  });
});
