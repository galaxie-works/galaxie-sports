import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  FAN_TOKEN_CHANGED_EVENT,
  FAN_TOKEN_TIMEOUT_MS,
  PUBLISHABLE_KEY_HEADER,
} from '../core/model.js';
import { PREVIEW_IDS, createPreviewFetch } from '../fixtures.js';
import {
  EMBED_TAG,
  defineGalaxieWidgetElement,
  parseEmbedConfig,
  trustedApiBase,
  unavailableLocale,
  resolveEmbed,
  sharedPageToken,
  type EmbedConfig,
} from './element.js';

const WIDGET = '01a16029-9283-77d0-b2e5-1d89336b2dbc';
const SCHEDULE = '01a16029-9283-77d0-b2e5-1d89336b2dbd';
const VIDEOS = '01a16029-9283-77d0-b2e5-1d89336b2dbe';
const SQUAD = '01a16029-9283-77d0-b2e5-1d89336b2dbf';
const STATS = '01a16029-9283-77d0-b2e5-1d89336b2dc0';
const GUIDE = '01a16029-9283-77d0-b2e5-1d89336b2dc1';
const CHAT = '01a16029-9283-77d0-b2e5-1d89336b2dc2';
const EVIL = '01a16029-9283-77d0-b2e5-1d89336b2dc3';

const config = (over: Partial<EmbedConfig> = {}): EmbedConfig => ({
  id: WIDGET,
  kind: 'match_card',
  version: 2,
  theme: DEFAULT_THEMES.sunset,
  locale: 'pt-BR',
  market: 'BR',
  defaults: { eventId: PREVIEW_IDS.liveEvent },
  apiBaseUrl: 'https://api.exemplo.test',
  ...over,
});

const preview = createPreviewFetch();
const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  if (url === `https://sports.exemplo.test/e/${WIDGET}.json`) return Response.json(config());
  if (url === `https://sports.exemplo.test/e/${SCHEDULE}.json`)
    return Response.json(
      config({ id: SCHEDULE, kind: 'team_schedule', defaults: { teamId: 'time-salvo-no-builder' } }),
    );
  if (url === `https://sports.exemplo.test/e/${VIDEOS}.json`)
    return Response.json(
      config({ id: VIDEOS, kind: 'related_videos', defaults: { eventId: PREVIEW_IDS.finishedEvent } }),
    );
  if (url === `https://sports.exemplo.test/e/${SQUAD}.json`)
    return Response.json({
      ...config({ id: SQUAD, kind: 'team_squad', defaults: { teamId: PREVIEW_IDS.team } }),
      options: { showCoaches: false, groupByPosition: true, season: 2025 },
    });
  if (url === `https://sports.exemplo.test/e/${STATS}.json`)
    return Response.json({
      ...config({ id: STATS, kind: 'team_stats', defaults: { teamId: PREVIEW_IDS.team } }),
      options: { showSummary: false, season: 2025 },
    });
  if (url === `https://sports.exemplo.test/e/${GUIDE}.json`)
    return Response.json(
      config({ id: GUIDE, kind: 'channel_guide', defaults: {}, options: { groupBy: 'channel' } }),
    );
  if (url === `https://sports.exemplo.test/e/${CHAT}.json`)
    return Response.json(
      config({ id: CHAT, kind: 'live_chat', defaults: { eventId: PREVIEW_IDS.liveEvent } }),
    );
  if (url === `https://sports.exemplo.test/e/${EVIL}.json`)
    return Response.json(config({ id: EVIL, apiBaseUrl: 'https://coletor.terceiro.test' }));
  if (url.includes('/e/')) return Response.json({ error: 'not_found' }, { status: 404 });
  return preview(input, init);
});

// o elemento é registrado uma vez por página (e por arquivo de teste)
defineGalaxieWidgetElement({ origin: 'https://sports.exemplo.test', fetch: fetchMock });

afterEach(() => {
  document.body.innerHTML = '';
  fetchMock.mockClear();
});

const shadowText = (el: Element) => el.shadowRoot?.textContent ?? '';

describe('<galaxie-widget>', () => {
  it('lê a configuração salva e desenha o widget no Shadow DOM, com a chave publicável', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="gs_pk_live_exemplo"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('2 – 1'));
    expect(el.shadowRoot!.querySelector('.gs-root')).toBeTruthy();
    // a folha dos widgets fica dentro do shadow root (a página não alcança) (#2199)
    expect(el.shadowRoot!.querySelector('style[data-href="galaxie-widgets"]')?.textContent).toContain(
      '.gs-root',
    );
    expect(document.head.querySelector('style[data-href="galaxie-widgets"]')).toBeNull();
    // nada vaza para o DOM da página
    expect(document.body.querySelector('.gs-root')).toBeNull();
    const api = fetchMock.mock.calls.find(([u]) =>
      String(u).startsWith('https://api.exemplo.test/v1/events/'),
    );
    expect(new Headers(api![1]?.headers).get(PUBLISHABLE_KEY_HEADER)).toBe('gs_pk_live_exemplo');
  });

  it('torcedor: o token do atributo (ou da função da página) vai para a API com a chave do site', async () => {
    const fanCall = () =>
      fetchMock.mock.calls.filter(([u]) => String(u) === 'https://api.exemplo.test/v1/fans/me').at(-1);
    document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="gs_pk_live_exemplo" fan-token="gft_do.atributo"></${EMBED_TAG}>`;
    await waitFor(() => expect(fanCall()).toBeTruthy());
    let h = new Headers(fanCall()![1]?.headers);
    expect(h.get('authorization')).toBe('Bearer gft_do.atributo');
    expect(h.get(PUBLISHABLE_KEY_HEADER)).toBe('gs_pk_live_exemplo');
    document.body.innerHTML = '';
    fetchMock.mockClear();
    (globalThis as { galaxieSports?: unknown }).galaxieSports = { getFanToken: async () => 'gft_da.pagina' };
    try {
      document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="k" fan-token="gft_do.atributo"></${EMBED_TAG}>`;
      await waitFor(() => expect(fanCall()).toBeTruthy());
      h = new Headers(fanCall()![1]?.headers);
      expect(h.get('authorization')).toBe('Bearer gft_da.pagina');
    } finally {
      delete (globalThis as { galaxieSports?: unknown }).galaxieSports;
    }
  });

  it('torcedor: o atributo fan-token é lido e esvaziado no DOM; a propriedade fanToken também serve (#2201)', async () => {
    const fanCall = () =>
      fetchMock.mock.calls.filter(([u]) => String(u) === 'https://api.exemplo.test/v1/fans/me').at(-1);
    document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="k" fan-token="gft_some.do_dom"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG) as HTMLElement & { fanToken: string | null };
    expect(el.getAttribute('fan-token')).toBe('');
    expect(document.body.innerHTML).not.toContain('gft_some');
    await waitFor(() => expect(fanCall()).toBeTruthy());
    expect(new Headers(fanCall()![1]?.headers).get('authorization')).toBe('Bearer gft_some.do_dom');
    fetchMock.mockClear();
    el.fanToken = 'gft_da.propriedade';
    await waitFor(() =>
      expect(new Headers(fanCall()?.[1]?.headers).get('authorization')).toBe('Bearer gft_da.propriedade'),
    );
    expect(el.getAttribute('fan-token')).toBe('');
    expect(document.body.innerHTML).not.toContain('gft_da');
  });

  it('torcedor: tirar o atributo fan-token continua saindo da conta (#2201)', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="k" fan-token="gft_entra.sai"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG) as HTMLElement & { fanToken: string | null };
    expect(el.fanToken).toBe('gft_entra.sai');
    el.removeAttribute('fan-token');
    expect(el.fanToken).toBeNull();
    el.setAttribute('fan-token', 'gft_de.novo');
    expect(el.fanToken).toBe('gft_de.novo');
    el.setAttribute('fan-token', '');
    expect(el.fanToken).toBeNull();
  });

  it('configuração com a API fora dos hosts confiáveis não desenha nem manda chave ou token (#2184)', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${EVIL}" key="gs_pk_live_exemplo" fan-token="gft_x.y"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('widget indisponível'));
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('terceiro.test'))).toBe(false);
  });

  it('torcedor: a função da página definida depois do embed vale, com o aviso de token novo', async () => {
    const fanCall = () =>
      fetchMock.mock.calls.filter(([u]) => String(u) === 'https://api.exemplo.test/v1/fans/me').at(-1);
    document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="k"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)! as HTMLElement & { refreshFanToken(): void };
    await waitFor(() => expect(el.shadowRoot?.querySelector('.gs-root')).toBeTruthy());
    expect(fanCall()).toBeUndefined();
    (globalThis as { galaxieSports?: unknown }).galaxieSports = { getFanToken: () => 'gft_depois.pagina' };
    try {
      el.refreshFanToken();
      await waitFor(() => expect(fanCall()).toBeTruthy());
      expect(new Headers(fanCall()![1]?.headers).get('authorization')).toBe('Bearer gft_depois.pagina');
    } finally {
      delete (globalThis as { galaxieSports?: unknown }).galaxieSports;
    }
  });

  it('torcedor: vários elementos da página pedem o token e a sessão uma vez só (#2200)', async () => {
    // o site busca o token no servidor dele: os três elementos esperam a mesma resposta. A resposta só sai
    // depois que os três montaram (um prazo fixo deixava o terceiro chegar tarde no CI lento e pedir de novo)
    let answer: (token: string) => void = () => {};
    const tokenReady = new Promise<string>((r) => (answer = r));
    const getFanToken = vi.fn(() => tokenReady);
    (globalThis as { galaxieSports?: unknown }).galaxieSports = { getFanToken };
    try {
      document.body.innerHTML = [1, 2, 3]
        .map(() => `<${EMBED_TAG} widget="${WIDGET}" key="k"></${EMBED_TAG}>`)
        .join('');
      const els = [...document.querySelectorAll(EMBED_TAG)];
      await waitFor(() => {
        for (const el of els) expect(shadowText(el)).toContain('2 – 1');
      });
      answer('gft_pagina.unica');
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([u]) => String(u) === 'https://api.exemplo.test/v1/fans/me')).toBe(
          true,
        ),
      );
      expect(getFanToken).toHaveBeenCalledTimes(1);
      const mes = fetchMock.mock.calls.filter(([u]) => String(u) === 'https://api.exemplo.test/v1/fans/me');
      expect(mes).toHaveLength(1);
    } finally {
      delete (globalThis as { galaxieSports?: unknown }).galaxieSports;
    }
  });

  it('mover o elemento no DOM no mesmo tick não deixa o widget em branco (#2186)', async () => {
    document.body.innerHTML = `<div id="a"><${EMBED_TAG} widget="${WIDGET}"></${EMBED_TAG}></div><div id="b"></div>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('2 – 1'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    // framework que move o nó: sai e volta antes do microtask
    document.getElementById('b')!.append(el);
    await new Promise((r) => setTimeout(r, 50));
    expect(shadowText(el)).toContain('2 – 1');
    // e continua vivo para mudanças de atributo
    el.setAttribute('locale', 'en');
    await new Promise((r) => setTimeout(r, 50));
    expect(shadowText(el)).toContain('2 – 1');
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    // tirar de vez desmonta
    el.remove();
    await new Promise((r) => setTimeout(r, 0));
    expect(el.shadowRoot!.querySelector('.gs-root')).toBeNull();
  });

  it('dois elementos do mesmo widget leem a configuração uma vez só', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${WIDGET}" key="k"></${EMBED_TAG}><${EMBED_TAG} widget="${WIDGET}" key="k"></${EMBED_TAG}>`;
    const [a, b] = document.querySelectorAll(EMBED_TAG);
    await waitFor(() => expect(shadowText(a!) + shadowText(b!)).toMatch(/2 – 1[\s\S]*2 – 1/));
    // a configuração ficou em cache desde o primeiro teste
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/e/'))).toHaveLength(0);
  });

  it('grade nos canais: pede a grade da rota presa ao próprio widget', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${GUIDE}" key="gs_pk_live_exemplo"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('Play Esportes'));
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).startsWith(`https://api.exemplo.test/v1/widgets/${GUIDE}/channel-guide?`),
      ),
    ).toBe(true);
    expect(el.shadowRoot!.querySelectorAll('[data-gs-channel]').length).toBeGreaterThan(0);
  });

  it('chat na smart TV (#983): mode="tv" tira o campo e os botões e mostra o QR do join-url', async () => {
    document.body.innerHTML =
      `<${EMBED_TAG} widget="${CHAT}" key="k" mode="tv" join-url="https://clube.example.com/jogo/{event}"></${EMBED_TAG}>` +
      `<${EMBED_TAG} widget="${CHAT}" key="k" join-url="https://clube.example.com/jogo/{event}"></${EMBED_TAG}>`;
    const [tv, site] = document.querySelectorAll(EMBED_TAG);
    await waitFor(() => expect(shadowText(tv!)).toContain('Participe pelo celular'));
    const figure = tv!.shadowRoot!.querySelector('[data-gs-join]')!;
    expect(figure.getAttribute('data-gs-join')).toBe(
      `https://clube.example.com/jogo/${PREVIEW_IDS.liveEvent}`,
    );
    expect(tv!.shadowRoot!.querySelector('.gs-chat-tv button, .gs-chat-tv textarea')).toBeNull();
    // fora do modo TV o join-url não faz nada
    await waitFor(() => expect(site!.shadowRoot!.querySelector('.gs-chat')).toBeTruthy());
    expect(site!.shadowRoot!.querySelector('[data-gs-join]')).toBeNull();
  });

  it('o aviso de indisponível sai no idioma do trecho da página (#2192)', async () => {
    document.body.innerHTML = `<div lang="es"><${EMBED_TAG} widget="nao-existe-es"></${EMBED_TAG}></div>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('widget no disponible'));
  });

  it('widget inexistente mostra um aviso curto no lugar', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="nao-existe"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('widget indisponível'));
    // a falha não fica em cache: outro elemento tenta de novo
    document.body.innerHTML += `<${EMBED_TAG} widget="nao-existe"></${EMBED_TAG}>`;
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/e/nao-existe'))).toHaveLength(2),
    );
  });

  it('os tipos novos também: agenda do time com team-id no atributo e vídeos do jogo', async () => {
    document.body.innerHTML =
      `<${EMBED_TAG} widget="${SCHEDULE}" key="k" team-id="${PREVIEW_IDS.team}"></${EMBED_TAG}>` +
      `<${EMBED_TAG} widget="${VIDEOS}" key="k"></${EMBED_TAG}>`;
    const [schedule, videos] = document.querySelectorAll(EMBED_TAG);
    await waitFor(() => expect(shadowText(schedule!)).toContain('Próximos jogos'));
    await waitFor(() => expect(shadowText(videos!)).toContain('Vídeos do jogo'));
    expect(videos!.shadowRoot!.querySelectorAll('.gs-video').length).toBeGreaterThan(0);
    const calls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(calls.some((u) => u.includes(`/v1/teams/${PREVIEW_IDS.team}/events`))).toBe(true);
    expect(calls.some((u) => u.includes('time-salvo-no-builder'))).toBe(false);
  });

  it('elenco do time (#825): time salvo e opções do Builder', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${SQUAD}" key="k"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('Goleiros'));
    expect(shadowText(el)).toContain('Rafael Moura');
    expect(shadowText(el)).not.toContain('Técnicos');
    const calls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(
      calls.some((u) => u.includes(`/v1/teams/${PREVIEW_IDS.team}/squad?`) && u.includes('season=2025')),
    ).toBe(true);
  });

  it('estatísticas do time (#893): time salvo e blocos escolhidos no Builder', async () => {
    document.body.innerHTML = `<${EMBED_TAG} widget="${STATS}" key="k"></${EMBED_TAG}>`;
    const el = document.querySelector(EMBED_TAG)!;
    await waitFor(() => expect(shadowText(el)).toContain('Casa e fora'));
    expect(shadowText(el)).toContain('Liga Exemplo · 2025');
    expect(shadowText(el)).not.toContain('Resumo da temporada');
    const calls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(
      calls.some((u) => u.includes(`/v1/teams/${PREVIEW_IDS.team}/statistics?`) && u.includes('season=2025')),
    ).toBe(true);
  });

  it('carregar o script de novo não registra o elemento duas vezes', () => {
    expect(() => defineGalaxieWidgetElement()).not.toThrow();
  });
});

describe('resolveEmbed', () => {
  it('atributos trocam idioma, mercado e entidade; valores inválidos ficam com o salvo', () => {
    expect(resolveEmbed(config({ defaults: { teamId: 'salvo' } }), { teamId: 'outro-time' })).toMatchObject({
      teamId: 'outro-time',
    });
    expect(resolveEmbed(config({ defaults: { teamId: 'salvo' } }))).toMatchObject({ teamId: 'salvo' });
    expect(resolveEmbed(config(), { locale: 'es', market: 'ar', eventId: 'outro' })).toMatchObject({
      locale: 'es',
      market: 'AR',
      eventId: 'outro',
    });
    // atributo fora da lista vai ao idioma base ou ao inglês (#2485); vazio fica com o salvo
    expect(resolveEmbed(config(), { locale: 'es-MX' })).toMatchObject({ locale: 'es' });
    expect(resolveEmbed(config(), { locale: '' })).toMatchObject({ locale: 'pt-BR' });
    expect(resolveEmbed(config(), { locale: 'de', market: 'ARG' })).toMatchObject({
      locale: 'en',
      market: 'BR',
      eventId: PREVIEW_IDS.liveEvent,
    });
  });
});

describe('trustedApiBase (#2184)', () => {
  it('aceita o domínio do produto, o host do script e o mesmo domínio pai; recusa o resto', () => {
    const script = 'https://platform.exemplo.com';
    expect(trustedApiBase('https://api.galaxiesports.com', script)).toBe('https://api.galaxiesports.com');
    expect(trustedApiBase('https://api.exemplo.com', script)).toBe('https://api.exemplo.com');
    expect(trustedApiBase('https://platform.exemplo.com/api', script)).toBe(
      'https://platform.exemplo.com/api',
    );
    expect(trustedApiBase('https://api.outro.com', script)).toBeNull();
    expect(trustedApiBase('https://exemplo.com.evil.test', script)).toBeNull();
    expect(trustedApiBase('https://galaxiesports.com.evil.test', script)).toBeNull();
    // http só em localhost, com o script também local
    expect(trustedApiBase('http://api.galaxiesports.com', script)).toBeNull();
    expect(trustedApiBase('http://localhost:8080', 'http://localhost:3000')).toBe('http://localhost:8080');
    expect(trustedApiBase('http://localhost:8080', script)).toBeNull();
    // credenciais na URL, esquema estranho e lixo
    expect(trustedApiBase('https://u:p@api.exemplo.com', script)).toBeNull();
    expect(trustedApiBase('javascript:alert(1)', script)).toBeNull();
    expect(trustedApiBase('não é url', script)).toBeNull();
    // script num domínio de dois rótulos: só o próprio host e o do produto
    expect(trustedApiBase('https://api.exemplo.com', 'https://exemplo.com')).toBeNull();
    // o pai não pode ser sufixo público, hospedagem compartilhada nem IP
    expect(trustedApiBase('https://outro.com.br', 'https://clube.com.br')).toBeNull();
    expect(trustedApiBase('https://ataque.co.uk', 'https://clube.co.uk')).toBeNull();
    expect(trustedApiBase('https://api.clube.com.br', 'https://platform.clube.com.br')).toBe(
      'https://api.clube.com.br',
    );
    expect(trustedApiBase('https://ataque.github.io', 'https://clube.github.io')).toBeNull();
    expect(trustedApiBase('https://ataque.vercel.app', 'https://demo-abc.vercel.app')).toBeNull();
    expect(trustedApiBase('https://9.2.3.4', 'https://1.2.3.4')).toBeNull();
    expect(trustedApiBase('https://1.2.3.4', 'https://1.2.3.4')).toBe('https://1.2.3.4');
  });
});

describe('parseEmbedConfig', () => {
  it('recusa o que não tem o formato da rota /e/<id>.json', () => {
    expect(parseEmbedConfig(config())).toMatchObject({ kind: 'match_card' });
    expect(parseEmbedConfig({ ...config(), kind: 'outro' })).toBeNull();
    // locale fora da lista não derruba o widget: idioma base, senão inglês (#2485)
    expect(parseEmbedConfig({ ...config(), locale: 'de' })).toMatchObject({ locale: 'en' });
    expect(parseEmbedConfig({ ...config(), locale: 'de-DE' })).toMatchObject({ locale: 'en' });
    expect(parseEmbedConfig({ ...config(), locale: 'pt-PT' })).toMatchObject({ locale: 'pt-BR' });
    expect(parseEmbedConfig({ ...config(), locale: undefined })).toMatchObject({ locale: 'en' });
    expect(parseEmbedConfig({ ...config(), locale: 42 })).toBeNull();
    expect(parseEmbedConfig({ ...config(), locale: null })).toMatchObject({ locale: 'en' });
    // francês do Québec (#1113)
    expect(parseEmbedConfig({ ...config(), locale: 'fr' })).toMatchObject({ locale: 'fr' });
    expect(parseEmbedConfig(null)).toBeNull();
    expect(parseEmbedConfig({ ...config(), defaults: undefined })?.defaults).toEqual({});
  });

  it('opções de conteúdo: só as do tipo, válidas', () => {
    const parsed = parseEmbedConfig({
      ...config(),
      options: { showGoals: true, showVenue: true, showReferee: 'x', limit: 3 },
    });
    expect(parsed?.options).toEqual({ showGoals: true });
  });

  it('opções da tabela: só faixas conhecidas com #rrggbb', () => {
    const parsed = parseEmbedConfig({
      ...config(),
      kind: 'standings',
      standings: {
        showLegend: false,
        zoneColors: { relegation: '#AA0000', direct: 'red;}', outra: '#000000' },
      },
    });
    expect(parsed?.standings).toEqual({ showLegend: false, zoneColors: { relegation: '#aa0000' } });
  });

  it('lê as opções da lista de jogos e descarta o que não conhece', () => {
    const parsed = parseEmbedConfig({
      ...config(),
      kind: 'live_list',
      liveList: { liveOnly: true, showVenue: true, showCity: 'sim', limit: 5000, outra: true },
    });
    // liveOnly antigo vira o modo ao vivo
    expect(parsed?.liveList).toEqual({ mode: 'live', showVenue: true });
  });
});

describe('aviso de widget indisponível no idioma do site (#2192)', () => {
  const el = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector('x-probe')!;
  };
  afterEach(() => {
    document.documentElement.removeAttribute('lang');
    document.body.innerHTML = '';
  });

  it('atributo locale, lang mais próximo, html lang; idioma desconhecido cai no inglês', () => {
    expect(unavailableLocale(el('<x-probe locale="es"></x-probe>'))).toBe('es');
    // atributo fora do formato exato segue o critério do desenho (#2485)
    expect(unavailableLocale(el('<div lang="pt-BR"><x-probe locale="es-MX"></x-probe></div>'))).toBe('es');
    expect(unavailableLocale(el('<div lang="pt-BR"><x-probe locale="de"></x-probe></div>'))).toBe('en');
    expect(unavailableLocale(el('<div lang="en-GB"><x-probe></x-probe></div>'))).toBe('en');
    expect(unavailableLocale(el('<x-probe lang="fr-CA"></x-probe>'))).toBe('fr');
    expect(unavailableLocale(el('<x-probe></x-probe>'))).toBe('pt-BR');
    document.documentElement.setAttribute('lang', 'es-MX');
    expect(unavailableLocale(el('<x-probe></x-probe>'))).toBe('es');
    document.documentElement.setAttribute('lang', 'pt-PT');
    expect(unavailableLocale(el('<x-probe></x-probe>'))).toBe('pt-BR');
    document.documentElement.setAttribute('lang', 'de');
    expect(unavailableLocale(el('<x-probe></x-probe>'))).toBe('en');
    // dentro do shadow root de outro componente: o lang do host vale
    const host = el('<div lang="es"></div><x-probe></x-probe>').previousElementSibling as HTMLElement;
    const inner = document.createElement('x-probe');
    host.attachShadow({ mode: 'open' }).append(inner);
    expect(unavailableLocale(inner)).toBe('es');
  });
});

describe('token da página compartilhado (#2200)', () => {
  afterEach(() => vi.useRealTimers());

  it('pedidos ao mesmo tempo esperam uma chamada só; depois de responder, o próximo chama de novo', async () => {
    const getter = vi.fn(async () => 'tok');
    const [a, b] = await Promise.all([sharedPageToken(getter), sharedPageToken(getter)]);
    expect([a, b]).toEqual(['tok', 'tok']);
    expect(getter).toHaveBeenCalledTimes(1);
    await sharedPageToken(getter);
    expect(getter).toHaveBeenCalledTimes(2);
  });

  it('troca de sessão no meio de um pedido: a nova sessão chama o getter de novo (#2200)', async () => {
    let answer: (v: string) => void = () => {};
    const getter = vi
      .fn<() => Promise<string | null>>()
      .mockImplementationOnce(() => new Promise<string>((r) => (answer = r)))
      .mockResolvedValueOnce('nova');
    const old = sharedPageToken(getter);
    await Promise.resolve();
    document.dispatchEvent(new CustomEvent(FAN_TOKEN_CHANGED_EVENT));
    await expect(sharedPageToken(getter)).resolves.toBe('nova');
    expect(getter).toHaveBeenCalledTimes(2);
    answer('velha');
    await expect(old).resolves.toBe('velha');
  });

  it('getter da página que nunca responde não prende as tentativas seguintes', async () => {
    vi.useFakeTimers();
    const getter = vi.fn(() => new Promise<string | null>(() => {}));
    void sharedPageToken(getter);
    void sharedPageToken(getter);
    await vi.advanceTimersByTimeAsync(0);
    expect(getter).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FAN_TOKEN_TIMEOUT_MS);
    void sharedPageToken(getter);
    await vi.advanceTimersByTimeAsync(0);
    expect(getter).toHaveBeenCalledTimes(2);
  });
});
