import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* Ponte da demo para o App da Comunidade (#1026): sessão, perfil de torcedor, token e código de uso único. */

const session = vi.fn();
vi.mock('@/lib/auth/server', () => ({
  auth: { api: { getSession: (...a: unknown[]) => session(...a) } },
  isAccessExpired: () => false,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));

let handoffStatus = 201;
const upstream = vi.fn(async (url: string, _init?: RequestInit) => {
  if (url.endsWith('/v1/fans/tokens'))
    return Response.json(
      { data: { token: 'gft_abc.def', expires_at: '2026-12-03T22:00:00.000Z' } },
      { status: 201 },
    );
  if (url.endsWith('/v1/community-app/handoffs'))
    return handoffStatus === 201
      ? Response.json(
          {
            data: {
              code: 'gch_x',
              expires_at: '2026-12-03T21:01:00.000Z',
              url: 'https://demo.comunidade.test/entrar?code=gch_x',
              profiles: 1,
            },
          },
          { status: 201 },
        )
      : Response.json({ title: 'no' }, { status: handoffStatus });
  return new Response(null, { status: 404 });
});

let route: typeof import('./route');
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('GALAXIE_API_URL', 'http://api.test');
  vi.stubEnv('GALAXIE_DEMO_KEY', 'gs_demo_chave');
  vi.stubGlobal('fetch', upstream);
  upstream.mockClear();
  session.mockReset();
  handoffStatus = 201;
  route = await import('./route');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const get = (qs = '') => route.GET(new NextRequest(`http://demo.test/community-handoff${qs}`));
const user = (over: Record<string, unknown> = {}) => ({
  user: {
    id: 'u_1',
    name: 'Nome Real',
    email: 'pessoa@exemplo.test',
    locale: 'pt-BR',
    fanNickname: 'Tricolor_77',
    fanAgeBand: '18plus',
    fanCountry: 'BR',
    ...over,
  },
});

describe('GET /community-handoff', () => {
  it('troca o token por um código e redireciona para o app, com o return_to e sem cache', async () => {
    session.mockResolvedValue(user());
    const res = await get('?return_to=%2Fc%2Fabc');
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://demo.comunidade.test/entrar?code=gch_x');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const [url, init] = upstream.mock.calls[1]!;
    expect(url).toBe('http://api.test/v1/community-app/handoffs');
    expect(new Headers(init!.headers).get('x-galaxie-key')).toBe('gs_demo_chave');
    expect(JSON.parse(String(init!.body))).toEqual({ tokens: ['gft_abc.def'], return_to: '/c/abc' });
  });

  it('descarta um return_to que sai do app', async () => {
    session.mockResolvedValue(user());
    await get('?return_to=%2F%2Fevil.test');
    expect(JSON.parse(String(upstream.mock.calls[1]![1]!.body))).toEqual({ tokens: ['gft_abc.def'] });
  });

  it('sem sessão vai ao login e volta para cá', async () => {
    session.mockResolvedValue(null);
    const res = await get('?return_to=%2Feu');
    expect(res.headers.get('location')).toBe(
      'http://demo.test/login?next=%2Fcommunity-handoff%3Freturn_to%3D%252Feu',
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  it('sem perfil de torcedor volta à demo com o diálogo do perfil', async () => {
    session.mockResolvedValue(user({ fanNickname: null }));
    const res = await get();
    expect(res.headers.get('location')).toBe('http://demo.test/?fan-profile=1');
    expect(upstream).not.toHaveBeenCalled();
  });

  it('menor de 13 não entra no app', async () => {
    session.mockResolvedValue(user({ fanAgeBand: 'under13' }));
    const res = await get();
    expect(res.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('site do app não configurado: 409, sem redirecionar', async () => {
    session.mockResolvedValue(user());
    handoffStatus = 409;
    const res = await get();
    expect(res.status).toBe(409);
    expect(res.headers.get('location')).toBeNull();
  });
});
