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

  it('grava a marca e manda ao login do cliente com a mesma marca no caminho de volta', async () => {
    const res = await GET(req('?return_to=/comunidades?x=1', 'same-origin'));
    expect(res.status).toBe(303);
    const nonce = res.headers
      .getSetCookie()
      .join('\n')
      .match(/gca_login=([0-9a-f]{32});.*HttpOnly/i)?.[1];
    expect(nonce).toBeDefined();
    const back = new URL(res.headers.get('location')!);
    expect(`${back.origin}${back.pathname}`).toBe('https://clube.example.com/entrar-app');
    expect(back.searchParams.get('return_to')).toBe(`/comunidades?x=1&gca_login=${nonce}`);
  });

  it('caminho de outro site vira /, com a marca', async () => {
    const res = await GET(req('?return_to=//evil.com', 'cross-site'));
    expect(new URL(res.headers.get('location')!).searchParams.get('return_to')).toMatch(
      /^\/\?gca_login=[0-9a-f]{32}$/,
    );
  });

  it('host sem app: volta à capa', async () => {
    client.site.mockResolvedValue(null);
    expect((await GET(req('', 'same-origin'))).headers.get('location')).toBe(
      'https://clube.comunidade.example.com/',
    );
  });
});
