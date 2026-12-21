import { act, cleanup, render, waitFor } from '@testing-library/react';
import { AppState, Text } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_THEMES, themeToCssVars } from '@galaxie/widgets/model';

import { GalaxieNativeProvider, useGalaxieNative, useGalaxieQuery, nativeTheme, firstFont } from './index.js';

/* Núcleo do pacote React Native (#720): o mesmo modelo do web, o tema em objeto de estilo e os dados com AppState. */

describe('tema em objeto de estilo', () => {
  it('vermelho do ao vivo e aviso iguais aos do web em todos os temas prontos (#2857)', () => {
    for (const theme of Object.values(DEFAULT_THEMES)) {
      const web = themeToCssVars(theme);
      expect(nativeTheme(theme).colors.live).toBe(web['--gs-live']);
      expect(nativeTheme(theme).colors.warn).toBe(web['--gs-warn']);
    }
  });

  it('converte o tema do Builder e aumenta tudo no preset da TV', () => {
    const phone = nativeTheme(DEFAULT_THEMES.dark, 'phone');
    const tv = nativeTheme(DEFAULT_THEMES.dark, 'tv');
    expect(phone.colors.background).toBe(DEFAULT_THEMES.dark.background);
    expect(phone.colors.primaryForeground).toBe('#ffffff');
    expect([phone.fontSize, phone.pad, phone.crest, phone.radius]).toEqual([14, 16, 44, 12]);
    expect([tv.fontSize, tv.pad, tv.crest, tv.radius]).toEqual([21, 24, 66, 18]);
    expect(phone.focusWidth).toBe(0);
    expect(tv.focusWidth).toBeGreaterThan(0);
    // densidade compacta e raio fora da faixa, como no web
    const compact = nativeTheme({ ...DEFAULT_THEMES.emerald, radius: 99 });
    expect([compact.fontSize, compact.radius]).toEqual([13, 32]);
  });

  it('usa só a primeira fonte da lista, e a do sistema para as genéricas', () => {
    expect(firstFont('"Clube Sans", Inter, sans-serif')).toBe('Clube Sans');
    expect(firstFont('ui-sans-serif, system-ui')).toBeUndefined();
    expect(firstFont(DEFAULT_THEMES.dark.fontFamily)).toBe('Inter');
  });
});

function Probe({ path, refresh }: { path: string | null; refresh?: number | null }) {
  const { texts } = useGalaxieNative();
  const q = useGalaxieQuery<{ n: number }>(path, { limit: 5 }, () => refresh ?? null);
  return (
    <Text testID="probe">
      {q.loading ? 'loading' : q.error ? `error ${q.error.status}` : `n=${q.data?.n} ${texts.liveChat.title}`}
    </Text>
  );
}

describe('dados com AppState', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('chama a API com idioma, fuso, chave publicável e os parâmetros, e mostra os textos do idioma', async () => {
    const fetch = vi.fn(async () => Response.json({ n: 1 }));
    const { getByTestId } = render(
      <GalaxieNativeProvider
        baseUrl="https://api.exemplo.test/"
        publishableKey="gpk_x"
        origin="https://app.exemplo.test"
        locale="es"
        market="MX"
        timeZone="America/Mexico_City"
        fetch={fetch}
      >
        <Probe path="/v1/events/abc" />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(getByTestId('probe').textContent).toBe('n=1 Chat del partido'));
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.exemplo.test/v1/events/abc?locale=es-MX&tz=America%2FMexico_City&limit=5');
    expect((init.headers as Record<string, string>)['x-galaxie-publishable-key']).toBe('gpk_x');
    // o app não tem página: a origem cadastrada na chave vai no header, senão a API recusa a chave
    expect((init.headers as Record<string, string>).origin).toBe('https://app.exemplo.test');
  });

  it('chave de app (#703): manda o id do pacote e nenhuma origem', async () => {
    const fetch = vi.fn(async () => Response.json({ n: 1 }));
    const { getByTestId } = render(
      <GalaxieNativeProvider
        baseUrl="https://api.exemplo.test"
        publishableKey="gpk_x"
        appId=" com.exemplo.tv "
        fetch={fetch}
      >
        <Probe path="/v1/events/abc" />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(getByTestId('probe').textContent).toContain('n=1'));
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['x-galaxie-app-id']).toBe('com.exemplo.tv');
    expect(headers.origin).toBeUndefined();
  });

  it('sem chave (servidor do parceiro) não manda header; erro da API vira status', async () => {
    const fetch = vi.fn(async () => Response.json({ title: 'Not found' }, { status: 404 }));
    const { getByTestId } = render(
      <GalaxieNativeProvider baseUrl="https://parceiro.test/galaxie" fetch={fetch}>
        <Probe path="/v1/events/nao-existe" />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(getByTestId('probe').textContent).toBe('error 404'));
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(Object.keys(init.headers as object)).toEqual(['accept']);
  });

  it('200 com null vira erro, não carregando sem fim', async () => {
    const fetch = vi.fn(async () => Response.json(null));
    const { getByTestId } = render(
      <GalaxieNativeProvider baseUrl="https://parceiro.test/galaxie" fetch={fetch}>
        <Probe path="/v1/events/abc" />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(getByTestId('probe').textContent).toBe('error 200'));
  });

  it('a URL que aparece depois já começa como carregando, sem passar pelo vazio', async () => {
    const seen: string[] = [];
    function Late({ path }: { path: string | null }) {
      const q = useGalaxieQuery<{ n: number }>(path);
      if (path) seen.push(q.data ? 'dados' : q.error ? 'erro' : q.loading ? 'carregando' : 'vazio');
      return null;
    }
    const fetch = vi.fn(async () => Response.json({ n: 1 }));
    const tree = (path: string | null) => (
      <GalaxieNativeProvider baseUrl="https://parceiro.test/galaxie" fetch={fetch}>
        <Late path={path} />
      </GalaxieNativeProvider>
    );
    const { rerender } = render(tree(null));
    rerender(tree('/v1/events/abc'));
    await waitFor(() => expect(seen.at(-1)).toBe('dados'));
    expect(seen[0]).toBe('carregando');
    expect(seen).not.toContain('vazio');
  });

  it('em segundo plano o polling espera o app voltar à frente', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let listener: ((s: string) => void) | undefined;
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
      listener = fn;
      return { remove: () => (listener = undefined) };
    }) as never);
    let current = 'active';
    vi.spyOn(AppState, 'currentState', 'get').mockImplementation(() => current as never);
    let n = 0;
    const fetch = vi.fn(async () => Response.json({ n: ++n }));
    const { getByTestId, unmount } = render(
      <GalaxieNativeProvider baseUrl="https://api.exemplo.test" fetch={fetch}>
        <Probe path="/v1/live" refresh={15_000} />
      </GalaxieNativeProvider>,
    );
    await waitFor(() => expect(getByTestId('probe').textContent).toContain('n=1'));

    current = 'background';
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(fetch).toHaveBeenCalledTimes(1);

    current = 'active';
    await act(async () => listener?.('active'));
    await waitFor(() => expect(getByTestId('probe').textContent).toContain('n=2'));

    unmount();
    expect(listener).toBeUndefined();
  });

  it('fora do provider avisa o que falta', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe path={null} />)).toThrow(/GalaxieNativeProvider/);
  });
});
