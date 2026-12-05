import { describe, expect, it, vi } from 'vitest';

import { GalaxieAppClient, GalaxieAppError } from './galaxie';

const SITE = {
  tenant_id: 't',
  slug: 'clube',
  brand_name: 'Clube',
  logo_url: null,
  primary_color: '#000000',
  accent_color: null,
  login_url: 'https://clube.example.org/login',
  default_locale: 'pt-BR',
  modules: { gamification: false, shopping: false, live_chat: false },
};

const reply = (status: number, data?: unknown) =>
  new Response(data === undefined ? null : JSON.stringify({ data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('cliente da API do app', () => {
  it('manda a chave do app e guarda o site por um minuto (inclusive o "não tem")', async () => {
    let t = 0;
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { host: string };
      expect((init?.headers as Record<string, string>)['x-galaxie-app-key']).toBe('gs_app_x');
      return body.host === 'clube.example.com' ? reply(200, SITE) : reply(404);
    });
    const c = new GalaxieAppClient({ apiUrl: 'http://api', appKey: 'gs_app_x', fetchImpl, now: () => t });
    expect(await c.site('Clube.example.com')).toEqual(SITE);
    expect(await c.site('clube.example.com')).toEqual(SITE);
    expect(await c.site('nada.example.com')).toBeNull();
    expect(await c.site('nada.example.com')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    t = 61_000;
    await c.site('clube.example.com');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(String(fetchImpl.mock.calls[0]![0])).toBe('http://api/internal/community-app/sites/resolve');
  });

  it('código inválido e sessão vencida viram null; falha da API vira erro', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const path = String(url);
      if (path.endsWith('/sessions')) return reply(400);
      if (path.endsWith('/sessions/profiles')) return reply(401);
      if (path.endsWith('/sessions/token')) return reply(404);
      return reply(500);
    });
    const c = new GalaxieAppClient({ apiUrl: 'http://api', appKey: 'k', fetchImpl });
    expect(await c.redeem('h', 'gch_x')).toBeNull();
    expect(await c.profiles('h', 'gcs_x')).toBeNull();
    expect(await c.token('h', 'gcs_x', 'p')).toBeNull();
    await expect(c.site('h')).rejects.toBeInstanceOf(GalaxieAppError);
  });

  it('API fora do ar: 503', async () => {
    const c = new GalaxieAppClient({
      apiUrl: 'http://api',
      appKey: 'k',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(c.redeem('h', 'c')).rejects.toMatchObject({ status: 503 });
  });
});
