import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_THEMES,
  FAN_TOKEN_CHANGED_EVENT,
  fanGateMessage,
  fanTokenExpiresAt,
  isFanToken,
  type FanCapability,
} from './core/model.js';
import {
  ageCheckReturnUrl,
  ageCheckStateOf,
  FanGate,
  GalaxieWidgetProvider,
  guardianRequestStateOf,
  useFanSession,
} from './core/react.js';
import { LiveChat } from './widgets/live-chat.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenFor = (tenant: string, exp = Math.floor(Date.now() / 1000) + 900) =>
  `gft_${b64({ v: 1, t: tenant, exp })}.assinatura`;
/** Volta à aba. Dentro de um waitFor, repete até o efeito que escuta o foco já estar montado (#1973). */
const refocus = () =>
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });

const CAPS: Record<string, FanCapability[]> = {
  under13: [],
  '13_17': ['read', 'predict'],
  '18plus': ['read', 'predict', 'write'],
};

/** API de mentira: token `gft_` do tenant `site` vale; de outro tenant, 401 (como a API real). */
function api(band: keyof typeof CAPS = '18plus') {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const auth = headers.get('authorization') ?? '';
    const tenant = /"t":"([^"]+)"/.exec(
      atob(auth.slice('Bearer gft_'.length).split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/')),
    )?.[1];
    if (String(url).endsWith('/v1/fans/me')) {
      if (tenant !== 'site' || headers.get('x-galaxie-publishable-key') !== 'gs_pk_test_site')
        return new Response(JSON.stringify({ code: 'INVALID_KEY' }), { status: 401 });
      return new Response(
        JSON.stringify({
          data: {
            profile_id: 'p1',
            nickname: 'Tricolor_77',
            avatar_url: null,
            age_band: band,
            country: 'BR',
            locale: 'pt-BR',
            capabilities: CAPS[band],
          },
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ ok: tenant === 'site' }), { status: tenant === 'site' ? 200 : 401 });
  });
}

function setup(
  ui: ReactNode,
  props: Partial<Parameters<typeof GalaxieWidgetProvider>[0]> = {},
  fetchImpl = api(),
) {
  render(
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      publishableKey="gs_pk_test_site"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      fetch={fetchImpl}
      {...props}
    >
      {ui}
    </GalaxieWidgetProvider>,
  );
  return fetchImpl;
}

describe('token do torcedor (modelo)', () => {
  it('lê a validade do corpo do token e recusa o que não é gft_', () => {
    expect(fanTokenExpiresAt(tokenFor('site', 1_800_000_000))).toBe(1_800_000_000_000);
    expect(fanTokenExpiresAt('gft_lixo.x')).toBeNull();
    expect(isFanToken('gs_sk_live_x')).toBe(false);
    expect(isFanToken(null)).toBe(false);
  });

  it('portão: sem token, faixa e capacidade', () => {
    expect(fanGateMessage('none', [], 'write')).toBe('signIn');
    expect(fanGateMessage('expired', [], 'read')).toBe('expired');
    expect(fanGateMessage('ready', CAPS['13_17']!, 'write')).toBe('readOnly');
    expect(fanGateMessage('ready', CAPS['13_17']!, 'predict')).toBeNull();
    expect(fanGateMessage('ready', CAPS.under13!, 'read')).toBe('restricted');
    expect(fanGateMessage('ready', CAPS['18plus']!, 'write')).toBeNull();
  });
});

describe('<FanGate> e a sessão do torcedor', () => {
  const Chat = () => (
    <FanGate>
      <button type="button">Enviar mensagem</button>
    </FanGate>
  );

  it('sem token: "entre para participar", com o botão quando o site passa onFanSignIn', async () => {
    const onFanSignIn = vi.fn();
    const fetchImpl = setup(<Chat />, { onFanSignIn });
    expect(await screen.findByText('Entre para participar.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(onFanSignIn).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('18plus escreve; 13_17 só lê; under13 não usa', async () => {
    setup(<Chat />, { fanToken: tokenFor('site') });
    expect(await screen.findByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
    cleanup();
    setup(<Chat />, { fanToken: tokenFor('site') }, api('13_17'));
    expect(await screen.findByText(/podem ler e palpitar/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enviar mensagem' })).toBeNull();
    cleanup();
    setup(<Chat />, { fanToken: tokenFor('site') }, api('under13'));
    expect(await screen.findByText(/menores de 13 anos/)).toBeTruthy();
  });

  it('vários widgets da página com o mesmo token pedem a sessão uma vez só (#2200)', async () => {
    const fetchImpl = api();
    const token = tokenFor('site');
    const provider = (key: string) => (
      <GalaxieWidgetProvider
        key={key}
        baseUrl="https://api.exemplo.test"
        publishableKey="gs_pk_test_site"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={fetchImpl}
        fanToken={token}
      >
        <Chat />
      </GalaxieWidgetProvider>
    );
    render(<>{['a', 'b', 'c'].map(provider)}</>);
    expect(await screen.findAllByRole('button', { name: 'Enviar mensagem' })).toHaveLength(3);
    const mes = fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/v1/fans/me'));
    expect(mes).toHaveLength(1);
  });

  it('token de outro cliente é recusado: o widget não deixa participar', async () => {
    setup(<Chat />, { fanToken: tokenFor('outro') });
    expect(await screen.findByText(/sessão terminou/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enviar mensagem' })).toBeNull();
  });

  it('getFanToken vale mais que fanToken e renova um minuto antes de vencer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = Date.now();
    const getFanToken = vi.fn(async () => tokenFor('site', Math.floor(now / 1000) + 120));
    setup(<Chat />, { fanToken: tokenFor('outro'), getFanToken });
    expect(await screen.findByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
    expect(getFanToken).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(getFanToken).toHaveBeenCalledTimes(2);
  });

  it('fetch do torcedor leva o token, a chave do site e nenhum cookie', async () => {
    const getFanToken = vi.fn(async () => tokenFor('site'));
    const seen: number[] = [];
    function Probe() {
      const fan = useFanSession();
      return (
        <button
          type="button"
          onClick={() => void fan.fetch('/v1/fans/me/wallet').then((r) => seen.push(r.status))}
        >
          {fan.status}
        </button>
      );
    }
    const fetchImpl = setup(<Probe />, { getFanToken });
    fireEvent.click(await screen.findByRole('button', { name: 'ready' }));
    await waitFor(() => expect(seen).toEqual([200]));
    const last = fetchImpl.mock.calls.at(-1)!;
    expect(String(last[0])).toBe('https://api.exemplo.test/v1/fans/me/wallet');
    expect(new Headers(last[1]?.headers).get('x-galaxie-publishable-key')).toBe('gs_pk_test_site');
    expect(last[1]?.credentials).toBe('omit');
  });

  it('login sem recarregar: o evento do site faz o widget pedir o token de novo', async () => {
    let logged = false;
    const getFanToken = vi.fn(async () => (logged ? tokenFor('site') : null));
    setup(<Chat />, { getFanToken, onFanSignIn: () => {} });
    expect(await screen.findByText('Entre para participar.')).toBeTruthy();
    logged = true;
    act(() => {
      document.dispatchEvent(new Event(FAN_TOKEN_CHANGED_EVENT));
    });
    expect(await screen.findByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
  });

  it('token guardado e vencido na primeira conferência: pede outro uma vez e entra', async () => {
    const tokens = [tokenFor('outro'), tokenFor('site')];
    const getFanToken = vi.fn(async () => tokens.shift() ?? null);
    setup(<Chat />, { getFanToken });
    expect(await screen.findByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
    expect(getFanToken).toHaveBeenCalledTimes(2);
  });

  it('recusas ao mesmo tempo pedem um token só; caminho fora da API é recusado', async () => {
    let n = 0;
    const getFanToken = vi.fn(async () => (n++ === 0 ? tokenFor('site') : tokenFor('site', 1_900_000_000)));
    let fan: ReturnType<typeof useFanSession> | null = null;
    function Probe() {
      fan = useFanSession();
      return <span>{fan.status}</span>;
    }
    // a API recusa o token da primeira chamada à carteira
    const base = api();
    let refused = 0;
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/wallet') && refused++ < 3) return new Response(null, { status: 401 });
      return base(url, init);
    });
    setup(<Probe />, { getFanToken }, fetchImpl);
    await screen.findByText('ready');
    const before = getFanToken.mock.calls.length;
    await act(async () => {
      await Promise.all([1, 2, 3].map(() => fan!.fetch('/v1/fans/me/wallet')));
    });
    // as três recusas dividem um pedido de token
    expect(getFanToken.mock.calls.length - before).toBe(1);
    await expect(fan!.fetch('@evil.test/x')).rejects.toThrow(TypeError);
    await expect(fan!.fetch('//evil.test/x')).rejects.toThrow(TypeError);
    await expect(fan!.fetch('/\\evil.test/x')).rejects.toThrow(TypeError);
  });

  it('chave que não leva o torcedor (403): indisponível, sem pedir outro token', async () => {
    const getFanToken = vi.fn(async () => tokenFor('site'));
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ code: 'PUBLISHABLE_KEY_NOT_ALLOWED' }), { status: 403 }),
    );
    let status = '';
    function Probe() {
      status = useFanSession().status;
      return <span>{status}</span>;
    }
    setup(<Probe />, { getFanToken }, fetchImpl);
    expect(await screen.findByText('unavailable')).toBeTruthy();
    expect(getFanToken).toHaveBeenCalledTimes(1);
  });

  it('token fixo recusado no fetch: não repete com o mesmo token e a sessão termina', async () => {
    const token = tokenFor('site');
    let fan: ReturnType<typeof useFanSession> | null = null;
    function Probe() {
      fan = useFanSession();
      return <span>{fan.status}</span>;
    }
    const base = api();
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/wallet') ? new Response(null, { status: 401 }) : base(url, init),
    );
    setup(<Probe />, { getFanToken: () => token }, fetchImpl);
    await screen.findByText('ready');
    await act(async () => {
      expect((await fan!.fetch('/v1/fans/me/wallet')).status).toBe(401);
    });
    expect(fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/wallet'))).toHaveLength(1);
    expect(await screen.findByText('expired')).toBeTruthy();
  });

  it('logout com um pedido de token em voo: o refresh não aproveita o token de quem saiu', async () => {
    let logged = true;
    const slow: ((t: string | null) => void)[] = [];
    const getFanToken = vi.fn(() => {
      if (logged) return new Promise<string | null>((r) => slow.push(r));
      return null;
    });
    let fan: ReturnType<typeof useFanSession> | null = null;
    function Probe() {
      fan = useFanSession();
      return <span>{fan.status}</span>;
    }
    const fetchImpl = setup(<Probe />, { getFanToken });
    await waitFor(() => expect(slow).toHaveLength(1));
    logged = false;
    act(() => fan!.refresh());
    expect(await screen.findByText('none')).toBeTruthy();
    // o pedido antigo chega depois: não traz de volta o torcedor que saiu
    await act(async () => {
      slow[0]!(tokenFor('site'));
    });
    expect(screen.getByText('none')).toBeTruthy();
    // e o fetch do torcedor não usa o token de quem saiu
    const calls = fetchImpl.mock.calls.length;
    await act(async () => {
      expect((await fan!.fetch('/v1/fans/me/wallet')).status).toBe(401);
    });
    expect(fetchImpl.mock.calls.length).toBe(calls);
  });

  it('outro torcedor no mesmo widget: o Perfil anterior sai da tela enquanto confere', async () => {
    let who = 'p1';
    const tok = () => `gft_${b64({ v: 1, t: 'site', p: who, exp: Math.floor(Date.now() / 1000) + 900 })}.x`;
    const base = api();
    let fail = false;
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (fail) throw new TypeError('rede fora');
      return base(url, init);
    });
    let fan: ReturnType<typeof useFanSession> | null = null;
    function Probe() {
      fan = useFanSession();
      return <span>{`${fan.status}:${fan.me?.nickname ?? '-'}`}</span>;
    }
    setup(<Probe />, { getFanToken: async () => tok() }, fetchImpl);
    expect(await screen.findByText('ready:Tricolor_77')).toBeTruthy();
    who = 'p2';
    fail = true;
    act(() => fan!.refresh());
    expect(await screen.findByText('unavailable:-')).toBeTruthy();
  });

  it('troca de torcedor durante a renovação de um fetch: o token antigo não volta', async () => {
    let who = 'A';
    const tok = (p: string, sig = p) =>
      `gft_${b64({ v: 1, t: 'site', p, exp: Math.floor(Date.now() / 1000) + 900 })}.${sig}`;
    const slow: ((t: string) => void)[] = [];
    let first = true;
    const getFanToken = vi.fn(() => {
      if (first) {
        first = false;
        return tok('A', 'A1');
      }
      // a renovação de A demora; depois do refresh, o site já é de B
      return who === 'A' ? new Promise<string>((r) => slow.push(r)) : tok('B');
    });
    const base = api();
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/wallet') && new Headers(init?.headers).get('authorization')?.endsWith('.A1')
        ? new Response(null, { status: 401 })
        : base(url, init),
    );
    let fan: ReturnType<typeof useFanSession> | null = null;
    function Probe() {
      fan = useFanSession();
      return <span>{fan.status}</span>;
    }
    setup(<Probe />, { getFanToken }, fetchImpl);
    await screen.findByText('ready');
    let pending: Promise<Response> | null = null;
    act(() => {
      pending = fan!.fetch('/v1/fans/me/wallet');
    });
    await waitFor(() => expect(slow).toHaveLength(1));
    who = 'B';
    act(() => fan!.refresh());
    const authOf = (c: unknown[]) =>
      new Headers((c[1] as RequestInit | undefined)?.headers).get('authorization');
    // a conferência nova já foi como B
    await waitFor(() =>
      expect(
        fetchImpl.mock.calls.some((c) => String(c[0]).endsWith('/v1/fans/me') && authOf(c)?.endsWith('.B')),
      ).toBe(true),
    );
    await screen.findByText('ready');
    let late: Response | null = null;
    await act(async () => {
      slow[0]!(tok('A', 'A2'));
      late = await pending;
    });
    // a renovação de antes do refresh não sai nem fica: a chamada pendente termina com a recusa
    expect(late!.status).toBe(401);
    expect(fetchImpl.mock.calls.some((c) => authOf(c)?.endsWith('.A2'))).toBe(false);
    // a próxima chamada vai como B
    await act(async () => {
      await fan!.fetch('/v1/fans/me/wallet');
    });
    expect(authOf(fetchImpl.mock.calls.at(-1)!)?.endsWith('.B')).toBe(true);
    expect(fetchImpl.mock.calls.some((c) => authOf(c)?.endsWith('.A2'))).toBe(false);
  });
});

describe('<AgeCheck> (verificação de idade da Galaxie, #1109)', () => {
  const Chat = () => (
    <FanGate>
      <button type="button">Enviar mensagem</button>
    </FanGate>
  );

  /** API de mentira: adulto que precisa comprovar; `verification` responde o GET/POST da verificação. */
  function ageApi(
    verification: (init?: RequestInit) => Response,
    after?: () => 'needs_verification' | 'can_write',
  ) {
    let verified = false;
    return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/v1/fans/me')) {
        const status = after?.() ?? (verified ? 'can_write' : 'needs_verification');
        return new Response(
          JSON.stringify({
            data: {
              profile_id: 'p1',
              nickname: 'Tricolor_77',
              avatar_url: null,
              age_band: '18plus',
              country: 'BR',
              locale: 'pt-BR',
              capabilities: status === 'can_write' ? CAPS['18plus'] : ['read', 'predict'],
              age_status: status,
            },
          }),
          { status: 200 },
        );
      }
      if (u.endsWith('/v1/fans/me/age-verification')) {
        const res = verification(init);
        if (res.headers.get('x-test-verified')) verified = true;
        return res;
      }
      return new Response('{}', { status: 404 });
    });
  }

  const item = (status: string, extra: object = {}) => ({
    verification_id: '00000000-0000-4000-8000-000000000001',
    status,
    method: status === 'approved' ? 'estimated' : null,
    decided_at: null,
    created_at: '2026-11-16T10:00:00.000Z',
    ...extra,
  });

  it('sem o módulo (403): mostra o pedido de idade e deixa o site comprovar', async () => {
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(() => new Response('{}', { status: 403 })),
    );
    expect(await screen.findByText(/18 anos ou mais/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verificar idade' })).toBeNull();
    expect(screen.queryByText(/podem ler e palpitar/)).toBeNull();
  });

  it('com o módulo: aviso de biometria, consentimento obrigatório e ida para o provedor na mesma aba', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { href: 'https://site.exemplo/jogo?id=1#chat', assign });
    try {
      const posts: unknown[] = [];
      const fetchImpl = ageApi((init) => {
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return new Response(
            JSON.stringify({
              data: item('pending', {
                url: 'https://verify.provedor.test/s/1',
                expires_at: '2026-11-16T11:00:00.000Z',
              }),
            }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify({ data: null }), { status: 200 });
      });
      setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
      // sem o nome do cliente na resposta (API antiga): "este site"
      expect(await screen.findByText(/este site usa a Galaxie Sports/)).toBeTruthy();
      const go = screen.getByRole('button', { name: 'Verificar idade' }) as HTMLButtonElement;
      expect(go.disabled).toBe(true);
      // consentimento com o nome de quem trata, sem o marcador cru
      const consentText = screen.getByRole('checkbox').closest('label')!.textContent!;
      expect(consentText).toContain('dados biométricos');
      expect(consentText).not.toContain('{client}');
      fireEvent.click(screen.getByRole('checkbox'));
      expect(go.disabled).toBe(false);
      fireEvent.click(go);
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://verify.provedor.test/s/1'));
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        returnUrl: 'https://site.exemplo/jogo',
        consent: { textVersion: 'v3' },
      });
      expect(Date.parse((posts[0] as { consent: { givenAt: string } }).consent.givenAt)).not.toBeNaN();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('só documento (#1842): quem recusa o rosto vai ao provedor sem consentimento biométrico', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { href: 'https://site.exemplo/jogo', assign });
    try {
      const posts: unknown[] = [];
      const fetchImpl = ageApi((init) => {
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return new Response(
            JSON.stringify({
              data: item('pending', {
                url: 'https://verify.provedor.test/s/2',
                expires_at: '2026-11-16T11:00:00.000Z',
              }),
            }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify({ methods: ['face', 'document'], data: null }), { status: 200 });
      });
      setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
      const doc = (await screen.findByRole('button', {
        name: 'Verificar só com documento',
      })) as HTMLButtonElement;
      // sem marcar o consentimento do rosto
      expect(doc.disabled).toBe(false);
      fireEvent.click(doc);
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://verify.provedor.test/s/2'));
      expect(posts).toEqual([{ returnUrl: 'https://site.exemplo/jogo', method: 'document' }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('documento que deixou de estar configurado (503): mostra erro, não esconde o rosto', async () => {
    vi.stubGlobal('location', { href: 'https://site.exemplo/jogo', assign: vi.fn() });
    try {
      const fetchImpl = ageApi((init) =>
        init?.method === 'POST'
          ? new Response('{}', { status: 503 })
          : new Response(JSON.stringify({ methods: ['face', 'document'], data: null }), { status: 200 }),
      );
      setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
      fireEvent.click(await screen.findByRole('button', { name: 'Verificar só com documento' }));
      expect(await screen.findByText(/indisponível agora/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('EUA e Canadá (#1857): não oferece a verificação e aponta o caminho do site', async () => {
    const posts: unknown[] = [];
    const fetchImpl = ageApi((init) => {
      if (init?.method === 'POST') posts.push(init.body);
      return new Response(JSON.stringify({ methods: [], available_in_country: false, data: null }), {
        status: 200,
      });
    });
    setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
    expect(await screen.findByText(/não está disponível no seu país/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verificar idade' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Verificar só com documento' })).toBeNull();
    expect(posts).toEqual([]);
  });

  it('403 not_in_country ao abrir (ficha mudou no meio): mostra o caminho do site', async () => {
    vi.stubGlobal('location', { href: 'https://site.exemplo/jogo', assign: vi.fn() });
    try {
      const fetchImpl = ageApi((init) =>
        init?.method === 'POST'
          ? new Response(
              JSON.stringify({
                status: 403,
                code: 'FAN_AGE_RESTRICTED',
                age_gate: { reason: 'not_in_country' },
              }),
              { status: 403 },
            )
          : new Response(
              JSON.stringify({ methods: ['face', 'document'], available_in_country: true, data: null }),
              {
                status: 200,
              },
            ),
      );
      setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
      fireEvent.click(await screen.findByRole('button', { name: 'Verificar só com documento' }));
      expect(await screen.findByText(/não está disponível no seu país/)).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('aviso v2 (#1855): nome do cliente, link da política e frase do documento só com o caminho ligado', async () => {
    const body = (methods: string[], privacy: string | null) =>
      JSON.stringify({
        methods,
        available_in_country: true,
        client: { name: 'Clube Exemplo', privacy_url: privacy },
        data: null,
      });
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(
        () => new Response(body(['face', 'document'], 'https://clube.exemplo/privacidade'), { status: 200 }),
      ),
    );
    expect(await screen.findByText(/Clube Exemplo usa a Galaxie Sports/)).toBeTruthy();
    expect(screen.getByText(/União Europeia/)).toBeTruthy();
    expect(screen.getByText(/Se preferir, verifique só com um documento/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'política de privacidade de Clube Exemplo' });
    expect(link.getAttribute('href')).toBe('https://clube.exemplo/privacidade');
    cleanup();
    // sem o documento e sem a URL: nem a frase do documento nem o item de direitos
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(() => new Response(body(['face'], null), { status: 200 })),
    );
    expect(await screen.findByText(/Clube Exemplo usa a Galaxie Sports/)).toBeTruthy();
    expect(screen.getByText(/Você não é obrigado a usar o rosto/)).toBeTruthy();
    expect(screen.queryByText(/Se preferir, verifique só com um documento/)).toBeNull();
    expect(screen.queryByText(/Seus direitos/)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('sem o caminho do documento configurado, só o rosto aparece', async () => {
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(() => new Response(JSON.stringify({ methods: ['face'], data: null }), { status: 200 })),
    );
    expect(await screen.findByRole('button', { name: 'Verificar idade' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verificar só com documento' })).toBeNull();
  });

  it('só o documento configurado: o rosto e o consentimento biométrico não aparecem', async () => {
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(() => new Response(JSON.stringify({ methods: ['document'], data: null }), { status: 200 })),
    );
    expect(await screen.findByRole('button', { name: 'Verificar só com documento' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verificar idade' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('nenhum caminho configurado no país ligado: não oferece botão que só falharia no início', async () => {
    let calls = 0;
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(() => {
        calls += 1;
        return new Response(JSON.stringify({ methods: [], available_in_country: true, data: null }), {
          status: 200,
        });
      }),
    );
    await waitFor(() => expect(calls).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('button', { name: 'Verificar idade' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Verificar só com documento' })).toBeNull();
  });

  it('na volta: confere até aprovar e relê o Perfil (libera escrever)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    const fetchImpl = ageApi(() => {
      calls += 1;
      if (calls < 2) return new Response(JSON.stringify({ data: item('pending') }), { status: 200 });
      return new Response(JSON.stringify({ data: item('approved') }), {
        status: 200,
        headers: { 'x-test-verified': '1' },
      });
    });
    setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
    expect(await screen.findByText(/Conferindo a sua verificação/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
  });

  it('recusada: avisa e deixa tentar de novo; limite (429) sem botão', async () => {
    setup(
      <Chat />,
      { fanToken: tokenFor('site') },
      ageApi(
        () =>
          new Response(JSON.stringify({ data: item('declined', { decided_at: new Date().toISOString() }) }), {
            status: 200,
          }),
      ),
    );
    expect(await screen.findByText('Não foi possível confirmar a sua idade.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(screen.getByRole('button', { name: 'Verificar idade' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('location', { href: 'https://site.exemplo/', assign: vi.fn() });
    try {
      setup(
        <Chat />,
        { fanToken: tokenFor('site') },
        ageApi((init) =>
          init?.method === 'POST'
            ? new Response('{}', { status: 429 })
            : new Response(JSON.stringify({ data: null }), { status: 200 }),
        ),
      );
      fireEvent.click(await screen.findByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Verificar idade' }));
      expect(await screen.findByText(/limite de tentativas/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Tentar de novo' })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('aprovada sem liberar o Perfil (faixa congelada): relê uma vez e oferece outra verificação', async () => {
    let gets = 0;
    const fetchImpl = ageApi(
      () => {
        gets += 1;
        return new Response(
          JSON.stringify({
            data: item('approved', { verification_id: '00000000-0000-4000-8000-0000000000aa' }),
          }),
          { status: 200 },
        );
      },
      () => 'needs_verification',
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
    expect(await screen.findByText(/Conferindo a sua verificação/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByRole('button', { name: 'Verificar idade' })).toBeTruthy();
    const mes = fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/v1/fans/me')).length;
    expect(mes).toBe(2);
    expect(gets).toBe(2);
  });

  it('modelo: falha antiga volta ao consentimento; a volta leva só origem e caminho, e só em https', () => {
    const now = Date.parse('2026-11-16T12:00:00Z');
    const v = item('declined', { decided_at: '2026-11-16T11:30:00.000Z' }) as never;
    expect(ageCheckStateOf(v, now)).toBe('failed');
    expect(ageCheckStateOf(item('expired', { decided_at: '2026-11-15T11:00:00.000Z' }) as never, now)).toBe(
      'idle',
    );
    expect(ageCheckStateOf(null, now)).toBe('idle');
    expect(ageCheckReturnUrl('https://site.exemplo/jogo?id=1&utm=x#chat')).toBe('https://site.exemplo/jogo');
    expect(ageCheckReturnUrl('http://localhost:3000/jogo')).toBeNull();
  });

  it('"Atualizar" no meio da espera não para a conferência automática', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    const fetchImpl = ageApi(() => {
      calls += 1;
      if (calls < 3) return new Response(JSON.stringify({ data: item('pending') }), { status: 200 });
      return new Response(
        JSON.stringify({
          data: item('approved', { verification_id: '00000000-0000-4000-8000-0000000000bb' }),
        }),
        {
          status: 200,
          headers: { 'x-test-verified': '1' },
        },
      );
    });
    setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
    fireEvent.click(await screen.findByRole('button', { name: 'Atualizar' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByRole('button', { name: 'Enviar mensagem' })).toBeTruthy();
  });
});

describe('<GuardianRequest> (pedido ao responsável pelo widget, #1108/#1113)', () => {
  const Chat = () => (
    <FanGate need="read">
      <p>Sala do jogo</p>
    </FanGate>
  );
  const req = (status: 'pending' | 'granted' | 'denied' | 'expired', extra: object = {}) => ({
    request_id: '00000000-0000-4000-8000-000000000009',
    status,
    expires_at: '2099-01-10T12:00:00.000Z',
    decided_at: null,
    created_at: '2099-01-03T12:00:00.000Z',
    ...extra,
  });

  /** Adolescente sem a autorização; `consent` responde o GET/POST do pedido. */
  function teenApi(consent: (init?: RequestInit) => Response) {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/v1/fans/me'))
        return new Response(
          JSON.stringify({
            data: {
              profile_id: 'p1',
              nickname: 'Tricolor_77',
              avatar_url: null,
              age_band: '13_17',
              country: 'BR',
              locale: 'pt-BR',
              capabilities: [],
              age_status: 'needs_guardian',
            },
          }),
          { status: 200 },
        );
      if (u.endsWith('/v1/fans/me/guardian-consent')) {
        if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
        return consent(init);
      }
      return new Response('{}', { status: 404 });
    });
    return { fetchImpl, posts };
  }

  it('sem a prop: só o aviso padrão, sem formulário nem chamada ao pedido', async () => {
    const { fetchImpl } = teenApi(() => new Response(JSON.stringify({ data: null }), { status: 200 }));
    setup(<Chat />, { fanToken: tokenFor('site') }, fetchImpl);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Sala do jogo')).toBeNull());
    expect(screen.queryByLabelText('E-mail de quem é responsável por você')).toBeNull();
    expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith('/guardian-consent'))).toBe(false);
  });

  it('com a prop: aviso curto, e-mail e pedido enviado mostram até quando o link vale', async () => {
    let sent = false;
    const { fetchImpl, posts } = teenApi((init) => {
      if (init?.method === 'POST') sent = true;
      return init?.method === 'POST'
        ? new Response(JSON.stringify({ data: req('pending') }), { status: 201 })
        : new Response(JSON.stringify({ data: sent ? req('pending') : null }), { status: 200 });
    });
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    const email = await screen.findByLabelText('E-mail de quem é responsável por você');
    expect(screen.getByText(/Nunca o e-mail em si nem a sua data de nascimento/)).toBeTruthy();
    expect(screen.getByText(/não vai poder escrever texto livre/)).toBeTruthy();
    fireEvent.change(email, { target: { value: 'mae@exemplo.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect(await screen.findByText(/Pedido enviado.*o link vale até 10 de janeiro de 2099/)).toBeTruthy();
    expect(posts).toEqual([{ guardianEmail: 'mae@exemplo.com' }]);
  });

  it('a ficha do país pede a voz do menor: pergunta "você quer participar?" e manda junto', async () => {
    let calls = 0;
    const { fetchImpl, posts } = teenApi((init) => {
      if (init?.method !== 'POST')
        return new Response(JSON.stringify({ data: calls > 1 ? req('pending') : null }), { status: 200 });
      calls += 1;
      return calls === 1
        ? new Response(
            JSON.stringify({ code: 'INVALID_PARAMS', errors: [{ path: 'minorVoice', message: 'x' }] }),
            { status: 400 },
          )
        : new Response(JSON.stringify({ data: req('pending') }), { status: 201 });
    });
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    fireEvent.change(await screen.findByLabelText('E-mail de quem é responsável por você'), {
      target: { value: 'pai@exemplo.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect(await screen.findByText('Você quer participar?')).toBeTruthy();
    // sem campo de texto livre: menor não escreve
    expect(screen.queryByRole('textbox', { name: /nota|comentário/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(posts).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Sim, quero'));
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect(await screen.findByText(/Pedido enviado/)).toBeTruthy();
    expect(posts[1]).toEqual({ guardianEmail: 'pai@exemplo.com', minorVoice: { wants: 'yes' } });
  });

  it('chat ao vivo: o adolescente sem autorização vê o pedido no lugar do aviso', async () => {
    const { fetchImpl: teen } = teenApi(() => new Response(JSON.stringify({ data: null }), { status: 200 }));
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).includes('/v1/chat/rooms/')
        ? new Response(
            JSON.stringify({
              data: {
                room_id: 'r1',
                fixture_id: 'f1',
                state: 'open',
                opens_at: '2026-11-18T18:00:00Z',
                closes_at: '2099-11-18T21:30:00Z',
                settings: { slow_mode_seconds: 0, strictness: 'standard', max_chars: 280 },
                messages: [],
                pinned: null,
                reactions: {},
                game_messages: [],
              },
            }),
            { status: 200 },
          )
        : teen(url, init),
    );
    setup(
      <LiveChat eventId="f1" showSponsor={false} />,
      { fanToken: tokenFor('site'), guardianRequest: true },
      fetchImpl,
    );
    expect(await screen.findByLabelText('E-mail de quem é responsável por você')).toBeTruthy();
  });

  it('pendente com o widget aberto: ao voltar à aba, mostra a negativa sem recarregar', async () => {
    let decided = false;
    const { fetchImpl } = teenApi(
      () =>
        new Response(
          JSON.stringify({
            data: decided ? req('denied', { decided_at: new Date().toISOString() }) : req('pending'),
          }),
          { status: 200 },
        ),
    );
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    expect(await screen.findByText(/Pedido enviado/)).toBeTruthy();
    decided = true;
    // o "Pedido enviado" aparece no commit, antes do efeito que escuta o foco: repete o foco até a releitura pegar
    await waitFor(
      () => {
        refocus();
        expect(screen.getByText(/não foi autorizado/)).toBeTruthy();
      },
      { timeout: 4000 },
    );
  });

  it('autorizado com o widget aberto: relê a sessão do torcedor', async () => {
    let decided = false;
    const { fetchImpl } = teenApi(
      () =>
        new Response(JSON.stringify({ data: decided ? req('granted') : req('pending') }), { status: 200 }),
    );
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    expect(await screen.findByText(/Pedido enviado/)).toBeTruthy();
    const me = () => fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/v1/fans/me')).length;
    const before = me();
    decided = true;
    await waitFor(() => {
      refocus();
      expect(me()).toBeGreaterThan(before);
    });
  });

  it('503 no envio (o e-mail não saiu): erro que dá para tentar de novo, sem sumir com o formulário', async () => {
    const { fetchImpl } = teenApi((init) =>
      init?.method === 'POST'
        ? new Response('{}', { status: 503 })
        : new Response(JSON.stringify({ data: null }), { status: 200 }),
    );
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    const email = await screen.findByLabelText('E-mail de quem é responsável por você');
    fireEvent.change(email, { target: { value: 'mae@exemplo.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Não deu para enviar/);
    expect(screen.getByLabelText('E-mail de quem é responsável por você')).toBeTruthy();
  });

  it('409 com a autorização já dada: avisa e relê a sessão; 429 avisa o limite', async () => {
    let granted = false;
    const { fetchImpl } = teenApi((init) => {
      if (init?.method === 'POST') {
        if ((JSON.parse(String(init.body)) as { guardianEmail: string }).guardianEmail.startsWith('muito'))
          return new Response('{}', { status: 429 });
        granted = true;
        return new Response('{}', { status: 409 });
      }
      return new Response(JSON.stringify({ data: granted ? req('granted') : null }), { status: 200 });
    });
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    const email = await screen.findByLabelText('E-mail de quem é responsável por você');
    fireEvent.change(email, { target: { value: 'muito@exemplo.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Muitos pedidos/);
    const me = () => fetchImpl.mock.calls.filter(([u]) => String(u).endsWith('/v1/fans/me')).length;
    const before = me();
    fireEvent.change(email, { target: { value: 'mae@exemplo.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar o pedido' }));
    expect(await screen.findByText(/já autorizou/)).toBeTruthy();
    await waitFor(() => expect(me()).toBeGreaterThan(before));
  });

  it('dois widgets na página: o envio num faz o outro reler, sem oferecer um segundo envio', async () => {
    let sent = false;
    const { fetchImpl } = teenApi((init) => {
      if (init?.method === 'POST') {
        sent = true;
        return new Response(JSON.stringify({ data: req('pending') }), { status: 201 });
      }
      return new Response(JSON.stringify({ data: sent ? req('pending') : null }), { status: 200 });
    });
    setup(
      <>
        <Chat />
        <Chat />
      </>,
      { fanToken: tokenFor('site'), guardianRequest: true },
      fetchImpl,
    );
    await waitFor(() =>
      expect(screen.getAllByLabelText('E-mail de quem é responsável por você')).toHaveLength(2),
    );
    const [first] = screen.getAllByLabelText('E-mail de quem é responsável por você');
    fireEvent.change(first!, { target: { value: 'mae@exemplo.com' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Enviar o pedido' })[0]!);
    await waitFor(() => expect(screen.getAllByText(/Pedido enviado/)).toHaveLength(2));
    expect(screen.queryByLabelText('E-mail de quem é responsável por você')).toBeNull();
  });

  it('fluxo desligado no site (503): o aviso padrão no lugar do formulário', async () => {
    const { fetchImpl } = teenApi(() => new Response('{}', { status: 503 }));
    setup(<Chat />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    await waitFor(() =>
      expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith('/guardian-consent'))).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText(/Carregando|Loading/)).toBeNull());
    expect(screen.queryByLabelText('E-mail de quem é responsável por você')).toBeNull();
  });

  it('estado do último pedido: pendente valendo, negado há menos de 30 dias, ou formulário', () => {
    const now = new Date('2099-01-05T12:00:00.000Z');
    expect(guardianRequestStateOf(null, now)).toEqual({ step: 'form' });
    expect(guardianRequestStateOf(req('pending'), now).step).toBe('pending');
    expect(guardianRequestStateOf(req('pending', { expires_at: '2099-01-01T00:00:00.000Z' }), now).step).toBe(
      'form',
    );
    expect(guardianRequestStateOf(req('denied', { decided_at: '2099-01-01T00:00:00.000Z' }), now)).toEqual({
      step: 'denied',
      until: new Date('2099-01-31T00:00:00.000Z'),
    });
    expect(guardianRequestStateOf(req('denied', { decided_at: '2098-11-01T00:00:00.000Z' }), now).step).toBe(
      'form',
    );
    expect(guardianRequestStateOf(req('granted'), now).step).toBe('granted');
  });
});

describe('adolescente: aviso certo, cancelar a autorização e prazo do token (#1909)', () => {
  const granted = {
    request_id: '00000000-0000-4000-8000-000000000010',
    status: 'granted',
    expires_at: '2099-01-10T12:00:00.000Z',
    decided_at: '2099-01-04T12:00:00.000Z',
    created_at: '2099-01-03T12:00:00.000Z',
  };
  const teenMe = (ageStatus: string, capabilities: FanCapability[]) =>
    new Response(
      JSON.stringify({
        data: {
          profile_id: 'p1',
          nickname: 'Tricolor_77',
          avatar_url: null,
          age_band: '13_17',
          country: 'BR',
          locale: 'pt-BR',
          capabilities,
          age_status: ageStatus,
        },
      }),
      { status: 200 },
    );

  it('sem o pedido ligado, quem espera o responsável vê que falta a autorização, não "menor de 13"', async () => {
    const fetchImpl = vi.fn(async () => teenMe('needs_guardian', []));
    setup(
      <FanGate need="read">
        <p>Sala do jogo</p>
      </FanGate>,
      { fanToken: tokenFor('site') },
      fetchImpl,
    );
    expect(await screen.findByText(/falta a autorização de quem é responsável por você/)).toBeTruthy();
    expect(screen.queryByText(/menores de 13/)).toBeNull();
  });

  it('o adolescente autorizado cancela no portão de escrita: confirma, a API recebe o DELETE e a sessão é relida', async () => {
    let revoked = false;
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/v1/fans/me'))
        return revoked ? teenMe('needs_guardian', []) : teenMe('read_only', ['read', 'predict']);
      if (u.endsWith('/v1/fans/me/guardian-consent')) {
        if (init?.method === 'DELETE') {
          revoked = true;
          return new Response(
            JSON.stringify({ data: { revoked: true, revoked_at: '2099-01-05T00:00:00.000Z' } }),
          );
        }
        return new Response(JSON.stringify({ data: revoked ? { ...granted, status: 'revoked' } : granted }));
      }
      return new Response('{}', { status: 404 });
    });
    setup(
      <FanGate need="write">
        <p>Escrever</p>
      </FanGate>,
      { fanToken: tokenFor('site'), guardianRequest: true },
      fetchImpl,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Cancelar a autorização de quem é responsável por você' }),
    );
    expect(screen.getByText(/O que foi liberado deixa de valer/)).toBeTruthy();
    // voltar não cancela nada
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Cancelar a autorização de quem é responsável por você' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar' }));
    // a sessão relida volta ao pedido (needs_guardian, com o pedido ligado), com a confirmação em foco
    expect(await screen.findByLabelText('E-mail de quem é responsável por você')).toBeTruthy();
    const done = await screen.findByText('Autorização cancelada.');
    await waitFor(() => expect(document.activeElement).toBe(done));
    const deletes = fetchImpl.mock.calls.filter(
      ([, i]) => (i as RequestInit | undefined)?.method === 'DELETE',
    );
    expect(deletes).toHaveLength(1);
  });

  it('sem autorização dada pela Galaxie (cliente declarou ou nada), o portão não oferece cancelar', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith('/v1/fans/me')
        ? teenMe('read_only', ['read', 'predict'])
        : new Response(JSON.stringify({ data: null })),
    );
    setup(
      <FanGate need="write">
        <p>Escrever</p>
      </FanGate>,
      { fanToken: tokenFor('site'), guardianRequest: true },
      fetchImpl,
    );
    await waitFor(() =>
      expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith('/guardian-consent'))).toBe(true),
    );
    expect(screen.queryByRole('button', { name: /Cancelar a autorização/ })).toBeNull();
  });

  /** Adolescente autorizado (só leitura); `del` responde o DELETE. */
  function grantedTeen(del: () => Response) {
    return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/v1/fans/me')) return teenMe('read_only', ['read', 'predict']);
      if (u.endsWith('/v1/fans/me/guardian-consent'))
        return init?.method === 'DELETE' ? del() : new Response(JSON.stringify({ data: granted }));
      return new Response('{}', { status: 404 });
    });
  }
  const openConfirm = async () => {
    fireEvent.click(
      await screen.findByRole('button', { name: 'Cancelar a autorização de quem é responsável por você' }),
    );
    // o foco vai para a pergunta, nunca direto para o "sim"
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/Cancelar agora\?/));
  };
  const Write = () => (
    <FanGate need="write">
      <p>Escrever</p>
    </FanGate>
  );

  it('cancelar falhou (5xx): avisa o erro e deixa tentar de novo; voltar devolve o foco ao link', async () => {
    const fetchImpl = grantedTeen(() => new Response('{}', { status: 500 }));
    setup(<Write />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    await openConfirm();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sim, cancelar' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    const link = await screen.findByRole('button', { name: /Cancelar a autorização/ });
    await waitFor(() => expect(document.activeElement).toBe(link));
  });

  it('voltar logo depois do erro (antes dos efeitos da confirmação) ainda devolve o foco ao link (#1973)', async () => {
    // a resposta do erro chega fora do evento: o DOM da confirmação aparece antes de os efeitos dela rodarem, e o
    // clique em "voltar" nesse intervalo não pode perder o pedido de devolver o foco
    let answer: (r: Response) => void = () => undefined;
    const fetchImpl = grantedTeen(() => new Response('{}', { status: 500 }));
    const answered = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation((url, init) =>
      init?.method === 'DELETE'
        ? new Promise<Response>((resolve) => (answer = resolve))
        : answered(url, init),
    );
    setup(<Write />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    await openConfirm();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar' }));
    answer(new Response('{}', { status: 500 }));
    // espera o alerta sem act(): o clique cai antes dos efeitos passivos da confirmação
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).toBeTruthy(), { interval: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    const link = await screen.findByRole('button', { name: /Cancelar a autorização/ });
    await waitFor(() => expect(document.activeElement).toBe(link));
  });

  it('nada a cancelar (404): o link some, sem dizer que cancelou', async () => {
    const fetchImpl = grantedTeen(() => new Response('{}', { status: 404 }));
    setup(<Write />, { fanToken: tokenFor('site'), guardianRequest: true }, fetchImpl);
    await openConfirm();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sim, cancelar' })).toBeNull());
    expect(screen.queryByText('Autorização cancelada.')).toBeNull();
  });

  it('chat ao vivo sem o pedido ligado: quem espera o responsável vê que falta a autorização', async () => {
    const room = {
      room_id: 'r1',
      fixture_id: 'f1',
      state: 'open',
      opens_at: '2026-11-18T18:00:00Z',
      closes_at: '2099-11-18T21:30:00Z',
      settings: { slow_mode_seconds: 0, strictness: 'standard', max_chars: 280 },
      messages: [],
      pinned: null,
      reactions: {},
      game_messages: [],
    };
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).endsWith('/v1/fans/me')
        ? teenMe('needs_guardian', [])
        : String(url).includes('/v1/chat/rooms/')
          ? new Response(JSON.stringify({ data: room }))
          : new Response('{}', { status: 404 }),
    );
    setup(<LiveChat eventId="f1" showSponsor={false} />, { fanToken: tokenFor('site') }, fetchImpl);
    expect(await screen.findByText(/falta a autorização de quem é responsável por você/)).toBeTruthy();
    expect(screen.queryByText(/menores de 13/)).toBeNull();
  });

  it('autorização revogada volta ao formulário (pode pedir de novo na hora)', () => {
    expect(
      guardianRequestStateOf({ ...granted, status: 'revoked' } as never, new Date('2099-01-06')),
    ).toEqual({
      step: 'form',
    });
  });

  it('getFanToken que nunca responde: depois do prazo, o aviso de erro em vez de "Carregando" para sempre', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchImpl = vi.fn(async () => new Response('{}'));
    setup(
      <FanGate need="read">
        <p>Sala do jogo</p>
      </FanGate>,
      { getFanToken: () => new Promise<string>(() => undefined) },
      fetchImpl,
    );
    expect(screen.getByText('Carregando…')).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(15_001);
    });
    expect(await screen.findByText('Não foi possível carregar os dados agora.')).toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('getFanToken que responde tarde: depois do prazo, tenta de novo e a sessão volta', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    const getFanToken = () => {
      calls += 1;
      return calls === 1 ? new Promise<string>(() => undefined) : Promise.resolve(tokenFor('site'));
    };
    setup(
      <FanGate need="read">
        <p>Sala do jogo</p>
      </FanGate>,
      { getFanToken },
    );
    await act(async () => {
      vi.advanceTimersByTime(15_001);
    });
    expect(await screen.findByText('Não foi possível carregar os dados agora.')).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(15_001);
    });
    expect(await screen.findByText('Sala do jogo')).toBeTruthy();
    expect(calls).toBe(2);
  });
});
