import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn();
vi.mock('@/lib/auth/server', () => ({
  auth: { api: { getSession: (...args: unknown[]) => getSession(...args) } },
  isAccessExpired: () => false,
}));

const { config, proxy, smartTvRedirect } = await import('./proxy');

const get = (path: string) => proxy(new NextRequest(new URL(path, 'http://demo.test')));
const admin = { user: { id: 'u1', role: 'admin', email: 'a@galaxie.test' }, session: { id: 's1' } };

describe('proxy por papel (APP_ROLE)', () => {
  beforeEach(() => getSession.mockResolvedValue(admin));
  afterEach(() => {
    vi.unstubAllEnvs();
    getSession.mockReset();
  });

  it('site responde 404 ao portal e ao painel, sem olhar a sessão', async () => {
    vi.stubEnv('APP_ROLE', 'site');
    for (const path of ['/settings', '/client/builder', '/pt-BR/settings/operations']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
    }
    const api = await get('/api/settings/operations');
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ title: 'Não encontrado' });
    expect(getSession).not.toHaveBeenCalled();
  });

  it('console responde 404 ao público e à demo', async () => {
    vi.stubEnv('APP_ROLE', 'console');
    for (const path of [
      '/',
      '/about',
      '/teams/1',
      '/docs',
      '/embed.js',
      '/r/x.json',
      '/api/internal/revalidate',
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
    }
  });

  it('cada um segue com o que é dele e com o que é dos dois', async () => {
    vi.stubEnv('APP_ROLE', 'site');
    expect((await get('/teams/1')).status).toBe(200);
    expect((await get('/login')).status).toBe(200);
    // as docs moram no site próprio (#1485)
    const docs = await get('/docs/realtime');
    expect(docs.status).toBe(307);
    expect(docs.headers.get('location')).toMatch(
      /^https:\/\/docs\.galaxiesports\.com(\/pt|\/es)?\/realtime$/,
    );
    vi.stubEnv('APP_ROLE', 'console');
    expect((await get('/settings')).status).toBe(200);
    expect((await get('/client/builder')).status).toBe(200);
    expect((await get('/login')).status).toBe(200);
    expect((await get('/api/version')).status).toBe(200);
  });

  it('a sessão continua valendo no console (mesmo cookie, mesmo banco)', async () => {
    vi.stubEnv('APP_ROLE', 'console');
    getSession.mockResolvedValue(null);
    const res = await get('/client');
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://demo.test/login?next=%2Fclient');
  });

  it('/docs-handoff segue sem prefixo de idioma, e sem sessão vai ao login (#1484)', async () => {
    const res = await get('/docs-handoff?return=%2Ferrors');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    getSession.mockResolvedValue(null);
    const anon = await get('/docs-handoff?return=%2Ferrors');
    expect(anon.status).toBe(307);
    expect(anon.headers.get('location')).toBe(
      'http://demo.test/login?next=%2Fdocs-handoff%3Freturn%3D%252Ferrors',
    );
  });

  it('/docs-logout é público e segue sem prefixo de idioma (#1699)', async () => {
    getSession.mockResolvedValue(null);
    const res = await get('/docs-logout');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('/community-handoff segue sem prefixo de idioma, e sem sessão vai ao login (#1026)', async () => {
    const res = await get('/community-handoff?return_to=%2Feu');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    getSession.mockResolvedValue(null);
    const anon = await get('/community-handoff?return_to=%2Feu');
    expect(anon.status).toBe(307);
    expect(anon.headers.get('location')).toBe(
      'http://demo.test/login?next=%2Fcommunity-handoff%3Freturn_to%3D%252Feu',
    );
  });

  it('sem APP_ROLE atende tudo, como antes', async () => {
    for (const path of ['/', '/teams/1', '/settings', '/client/builder'])
      expect((await get(path)).status, path).toBe(200);
  });

  it('página com idioma escolhido pelo cookie ou Accept-Language manda Vary (#2153)', async () => {
    for (const path of ['/', '/teams/1', '/settings']) {
      const res = await get(path);
      expect(res.headers.get('x-middleware-rewrite'), path).toMatch(/\/pt-BR/);
      expect(res.headers.get('vary'), path).toBe('Cookie, Accept-Language');
    }
    // a API não passa pela escolha de idioma
    expect((await get('/api/settings/operations')).headers.get('vary')).toBeNull();
  });

  it('404 em espanhol para quem navega em espanhol', async () => {
    vi.stubEnv('APP_ROLE', 'console');
    const res = await proxy(
      new NextRequest(new URL('http://demo.test/about'), { headers: { 'accept-language': 'es-AR' } }),
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('No encontrado');
  });
});

describe('links antigos de Ajustes (#1069)', () => {
  beforeEach(() => getSession.mockResolvedValue(admin));
  afterEach(() => getSession.mockReset());

  it.each([
    ['/ajustes/operacao', '/settings/status'],
    ['/ajustes/sistema?aba=history', '/settings/history'],
    ['/ajustes/sistema?tab=ai', '/settings/ai'],
    ['/ajustes/esportes?aba=related&q=espn', '/settings/videos?q=espn'],
    ['/ajustes/esportes?aba=related&filtro=blocked', '/settings/videos?filter=blocked'],
    ['/ajustes/esportes?aba=sports', '/settings/provider#sports'],
  ])('%s responde 301 para %s', async (from, to) => {
    const res = await get(from);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`http://demo.test${to}`);
  });

  it('as rotas novas seguem sem redirecionar', async () => {
    for (const path of [
      '/settings',
      '/settings/status',
      '/settings/videos',
      '/settings/lineups?tab=requests',
    ]) {
      expect((await get(path)).status, path).toBe(200);
    }
  });
});

describe('rotas em português de antes do #630', () => {
  beforeEach(() => getSession.mockResolvedValue(null));
  afterEach(() => {
    vi.unstubAllEnvs();
    getSession.mockReset();
  });

  it.each([
    ['/times/1?temporada=2025', '/teams/1?season=2025'],
    ['/pt-BR/eventos/abc', '/pt-BR/events/abc'],
    ['/en/hipismo/atletas/9', '/en/equestrian/athletes/9'],
    ['/es-AR/ajustes/usuarios/1', '/es/settings/users/1'],
    ['/sobre', '/about'],
    ['/exemplo/jogo?detalhes=escalacao&escalacao=campo', '/example/match?details=lineups&lineup=pitch'],
    [
      '/cliente/builder/novo?tipo=standings&esporte=basquete',
      '/client/builder/new?type=standings&sport=basketball',
    ],
    ['/api/feedback/anexo/2026-11/x.png?e=1&s=a', '/api/feedback/attachment/2026-11/x.png?e=1&s=a'],
    // slug da família e query num salto só
    ['/pt-BR/esportes/futebol?aba=jogos', '/pt-BR/sports/football?tab=matches'],
    ['/esportes/futebol-americano', '/sports/american-football'],
    ['/sports/basquete', '/sports/basketball'],
    ['/en/sports/automobilismo?temporada=2024', '/en/sports/motorsport?season=2024'],
    // só a query em português, no caminho novo
    [
      '/competitions/brasileirao?aba=jogos&temporada=2025&rodada=Rodada+3',
      '/competitions/brasileirao?tab=matches&season=2025&round=Rodada+3',
    ],
    ['/live?status=ao-vivo%2Cproximos&esporte=football', '/live?status=live%2Cupcoming&sport=football'],
    ['/schedule?pais=br&dia=2026-11-20', '/schedule?country=br&day=2026-11-20'],
    ['/login?voltar=%2Fteams%2F1&motivo=expirado', '/login?next=%2Fteams%2F1&reason=expired'],
  ])('%s responde 301 para %s, sem olhar a sessão', async (from, to) => {
    const res = await get(from);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`http://demo.test${to}`);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('em qualquer papel: o caminho antigo pode ser do outro serviço', async () => {
    vi.stubEnv('APP_ROLE', 'console');
    expect((await get('/times/1')).status).toBe(301);
    vi.stubEnv('APP_ROLE', 'site');
    expect((await get('/cliente')).status).toBe(301);
  });

  it('POST antigo repete o método (308)', async () => {
    const res = await proxy(
      new NextRequest(new URL('/api/ajustes/revisao/lote', 'http://demo.test'), { method: 'POST' }),
    );
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('http://demo.test/api/settings/review/batch');
  });

  it('a query das rotas de API não se traduz (o proxy da API repassa os parâmetros como vieram)', async () => {
    getSession.mockResolvedValue(admin);
    expect((await get('/api/galaxie/v1/teams?tipo=x&data=1')).status).toBe(200);
  });

  it.each([
    ['/pt-BR/esportes/nba', '/pt-BR/sports/basketball#nba'],
    ['/en/esportes/formula-1', '/en/sports/motorsport'],
    ['/es-AR/sports/nba', '/es/sports/basketball#nba'],
    ['/esportes/nba?temporada=2025&aba=jogos', '/sports/basketball?season=2025&tab=matches#nba'],
  ])('esporte da API (%s) chega à família num salto só', async (from, to) => {
    const res = await get(from);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`http://demo.test${to}`);
  });
});

describe('espanhol neutro: es-AR saiu da interface (#2207)', () => {
  beforeEach(() => getSession.mockResolvedValue(null));
  afterEach(() => getSession.mockReset());

  it.each([
    ['/es-AR', '/es'],
    ['/es-AR/teams/1?season=2025', '/es/teams/1?season=2025'],
    ['/es-ar/schedule', '/es/schedule'],
  ])('%s responde 301 para %s, sem olhar a sessão', async (from, to) => {
    const res = await get(from);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`http://demo.test${to}`);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('POST em /es-AR repete o método (308)', async () => {
    const res = await proxy(new NextRequest(new URL('/es-AR/login', 'http://demo.test'), { method: 'POST' }));
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('http://demo.test/es/login');
  });

  it('cookie gravado em es-AR e navegador em qualquer espanhol abrem o es', async () => {
    const cookie = await proxy(
      new NextRequest(new URL('/about', 'http://demo.test'), { headers: { cookie: 'galaxie-idioma=es-AR' } }),
    );
    expect(cookie.headers.get('x-middleware-rewrite')).toBe('http://demo.test/es/about');
    for (const lang of ['es-AR', 'es-MX', 'es-CO', 'es']) {
      const res = await proxy(
        new NextRequest(new URL('/about', 'http://demo.test'), { headers: { 'accept-language': lang } }),
      );
      expect(res.headers.get('x-middleware-rewrite'), lang).toBe('http://demo.test/es/about');
    }
  });
});

describe('página do responsável no idioma do pedido (#1983)', () => {
  afterEach(() => getSession.mockReset());
  const open = (path: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest(new URL(path, 'http://demo.test'), { headers }));

  it('`?lang=` do e-mail vale mais que o navegador e o cookie, sem virar a preferência gravada', async () => {
    getSession.mockResolvedValue(null);
    const res = await open('/guardian?lang=es', {
      'accept-language': 'en-US',
      cookie: 'galaxie-idioma=pt-BR',
    });
    expect(res.headers.get('x-middleware-rewrite')).toBe('http://demo.test/es/guardian?lang=es');
    expect(res.headers.get('set-cookie') ?? '').not.toContain('galaxie-idioma');
    const pt = await open('/guardian?lang=pt', { 'accept-language': 'en-US' });
    expect(pt.headers.get('x-middleware-rewrite')).toBe('http://demo.test/pt-BR/guardian?lang=pt');
  });

  it('sem `lang` conhecido (ou `fr`, que a página troca sozinha) segue o navegador', async () => {
    getSession.mockResolvedValue(null);
    for (const lang of ['fr', 'xx', ''])
      expect(
        (await open(`/guardian?lang=${lang}`, { 'accept-language': 'en-US' })).headers.get(
          'x-middleware-rewrite',
        ),
        lang,
      ).toBe(`http://demo.test/en/guardian?lang=${lang}`);
  });
});

describe('idioma na URL das demais páginas (#2153)', () => {
  afterEach(() => getSession.mockReset());
  const open = (path: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest(new URL(path, 'http://demo.test'), { headers }));

  it('`?lang=` dá o idioma da página; sem preferência gravada, vira a do cookie', async () => {
    getSession.mockResolvedValue(admin);
    const res = await open('/about?lang=es', { 'accept-language': 'en-US' });
    expect(res.headers.get('x-middleware-rewrite')).toBe('http://demo.test/es/about?lang=es');
    expect(res.headers.get('set-cookie') ?? '').toContain('galaxie-idioma=es');
  });

  it('com preferência gravada, vale só para a página', async () => {
    getSession.mockResolvedValue(null);
    const res = await open('/terms?lang=en', { cookie: 'galaxie-idioma=pt-BR' });
    expect(res.headers.get('x-middleware-rewrite')).toBe('http://demo.test/en/terms?lang=en');
    expect(res.headers.get('set-cookie') ?? '').not.toContain('galaxie-idioma');
  });

  it('a mesma URL em idiomas diferentes avisa o cache pelo Vary', async () => {
    getSession.mockResolvedValue(null);
    const res = await open('/terms', { 'accept-language': 'es-AR' });
    expect(res.headers.get('x-middleware-rewrite')).toBe('http://demo.test/es/terms');
    expect(res.headers.get('vary')).toContain('Accept-Language');
  });
});

describe('app de smart TV (#710)', () => {
  const at = (url: string) => new NextRequest(new URL(url), { headers: { host: new URL(url).host } });

  it('o endereço da TV abre na tela da TV', () => {
    const res = smartTvRedirect(at('https://smarttv.exemplo.test/'), 'smarttv.exemplo.test');
    expect(res?.status).toBe(307);
    expect(res?.headers.get('location')).toBe('https://smarttv.exemplo.test/tv');
  });

  it('no endereço da TV, outras páginas voltam à TV e outras APIs não respondem', () => {
    const tv = 'smarttv.exemplo.test';
    expect(smartTvRedirect(at('https://smarttv.exemplo.test/login?x=1'), tv)?.headers.get('location')).toBe(
      'https://smarttv.exemplo.test/tv',
    );
    expect(smartTvRedirect(at('https://smarttv.exemplo.test/api/galaxie/v1/search'), tv)?.status).toBe(404);
    expect(smartTvRedirect(at('https://smarttv.exemplo.test/tv'), tv)).toBeNull();
    expect(smartTvRedirect(at('https://smarttv.exemplo.test/api/tv/v1/events'), tv)).toBeNull();
    expect(smartTvRedirect(at('https://smarttv.exemplo.test/icon.png'), tv)).toBeNull();
  });

  it('outro endereço ou sem SMARTTV_DOMAIN: segue', () => {
    expect(smartTvRedirect(at('https://plataforma.exemplo.test/'), 'smarttv.exemplo.test')).toBeNull();
    expect(smartTvRedirect(at('https://smarttv.exemplo.test/'), undefined)).toBeNull();
  });

  it('a tela da TV e o proxy dela são públicos', async () => {
    expect((await get('/tv')).headers.get('location') ?? '').not.toContain('/login');
  });

  it('as maquetes de fundo não passam pelo proxy (na TV ele mandaria a imagem para /tv)', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test('/smarttv/arena.jpg')).toBe(false);
    expect(matcher.test('/tv')).toBe(true);
    expect(matcher.test('/smarttv/settings')).toBe(true);
  });
});
