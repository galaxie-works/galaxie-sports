import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = { site: vi.fn() };

vi.mock('@/lib/galaxie', async (orig) => ({
  ...(await orig<typeof import('@/lib/galaxie')>()),
  galaxie: () => client,
}));

const { GET } = await import('./route');

const req = (query: string, fetchSite?: string) =>
  new Request(`http://interno:3100/login${query}`, {
    headers: {
      host: 'clube.comunidade.example.com',
      ...(fetchSite ? { 'sec-fetch-site': fetchSite } : {}),
    },
  });

describe('/login', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    client.site.mockResolvedValue({ slug: 'clube', login_url: 'https://clube.example.com/entrar-app' });
  });

  it('pedido do próprio app: grava a marca e vai ao login do cliente com o caminho de volta', async () => {
    const res = await GET(req('?return_to=/comunidades', 'same-origin'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://clube.example.com/entrar-app?return_to=%2Fcomunidades');
    expect(res.headers.getSetCookie().join('\n')).toMatch(/gca_login=[0-9a-f]{32};.*HttpOnly/i);
  });

  it('endereço digitado também grava; caminho de outro site vira /', async () => {
    const res = await GET(req('?return_to=//evil.com', 'none'));
    expect(res.headers.get('location')).toBe('https://clube.example.com/entrar-app?return_to=%2F');
    expect(res.headers.getSetCookie().join('\n')).toContain('gca_login=');
  });

  it('aberto por outro site (ou sem Sec-Fetch-Site): vai ao login, mas sem a marca', async () => {
    for (const site of ['cross-site', undefined]) {
      const res = await GET(req('?return_to=/', site));
      expect(res.headers.get('location')).toMatch(/^https:\/\/clube\.example\.com\/entrar-app/);
      expect(res.headers.getSetCookie().join('\n')).not.toContain('gca_login=');
    }
  });

  it('host sem app: volta à capa', async () => {
    client.site.mockResolvedValue(null);
    expect((await GET(req('', 'same-origin'))).headers.get('location')).toBe(
      'https://clube.comunidade.example.com/',
    );
  });
});
