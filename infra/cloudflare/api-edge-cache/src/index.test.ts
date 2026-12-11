import { describe, expect, it, vi } from 'vitest';
import { handle, type Deps, type EdgeCache } from './index.js';

const API = 'https://api.galaxiesports.com';
const KEY = 'chave-de-teste';

/** Cache API em memória: guarda por URL, como o `caches.default` (sem TTL; o teste não precisa). */
class MemoryCache implements EdgeCache {
  readonly entries = new Map<string, { body: string; init: ResponseInit; headers: Headers }>();
  async match(request: Request): Promise<Response | undefined> {
    const e = this.entries.get(request.url);
    return e ? new Response(e.body, { ...e.init, headers: e.headers }) : undefined;
  }
  async put(request: Request, response: Response): Promise<void> {
    this.entries.set(request.url, {
      body: await response.text(),
      init: { status: response.status },
      headers: new Headers(response.headers),
    });
  }
  async delete(request: Request): Promise<boolean> {
    return this.entries.delete(request.url);
  }
}

function setup(originResponse: (request: Request) => Response | Promise<Response>) {
  const cache = new MemoryCache();
  const pending: Promise<unknown>[] = [];
  const seen: Request[] = [];
  const clock = { now: 1_000_000 };
  const deps: Deps = {
    cache,
    fetch: vi.fn(async (request: Request) => {
      seen.push(request);
      return originResponse(request);
    }),
    waitUntil: (p) => pending.push(p),
    now: () => clock.now,
    inflight: new Map(),
  };
  const run = async (request: Request) => {
    const res = await handle(request, deps);
    await Promise.all(pending);
    return res;
  };
  return { cache, seen, run, deps, clock, pending };
}

const catalog = () =>
  new Response(JSON.stringify({ data: [1] }), {
    headers: {
      'content-type': 'application/json',
      etag: '"v1"',
      'cache-control': 'public, max-age=300, s-maxage=86400, stale-while-revalidate=60',
      vary: 'Accept-Language, x-galaxie-key, x-galaxie-publishable-key, Origin',
      'surrogate-key': 'competition competition:1',
      'x-galaxie-edge-ttl': '900',
      'x-ratelimit-remaining': '59',
    },
  });

const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${API}${path}`, { headers: { 'x-galaxie-key': KEY, ...headers } });

describe('Worker de cache de borda', () => {
  it('MISS guarda a resposta marcada; HIT serve da borda sem ir à origem', async () => {
    const { cache, seen, run } = setup(catalog);
    const first = await run(get('/v1/competitions'));
    expect(first.status).toBe(200);
    expect(first.headers.get('x-galaxie-edge-cache')).toBe('MISS');
    expect(first.headers.get('x-galaxie-edge-ttl')).toBeNull();
    expect(cache.entries.size).toBe(1);
    const stored = [...cache.entries.values()][0]!;
    expect(stored.headers.get('cache-tag')).toBe('competition,competition:1');
    expect(stored.headers.get('cache-control')).toBe('public, max-age=960');
    expect(stored.headers.get('x-ratelimit-remaining')).toBeNull();

    const second = await run(get('/v1/competitions'));
    expect(second.headers.get('x-galaxie-edge-cache')).toBe('HIT');
    expect(await second.json()).toEqual({ data: [1] });
    expect(second.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=86400, stale-while-revalidate=60',
    );
    expect(second.headers.get('cache-tag')).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it('a cópia de uma chave nunca serve outra chave, outro idioma ou quem não tem chave', async () => {
    const { seen, run } = setup(catalog);
    await run(get('/v1/competitions'));
    await run(get('/v1/competitions', { 'x-galaxie-key': `${KEY}-outra` }));
    await run(get('/v1/competitions', { 'accept-language': 'en' }));
    const anon = await run(new Request(`${API}/v1/competitions`));
    expect(anon.headers.get('x-galaxie-edge-cache')).toBeNull();
    expect(seen).toHaveLength(4);
  });

  it('sem chave passa direto e não grava nada', async () => {
    const { cache, run } = setup(catalog);
    await run(new Request(`${API}/v1/competitions`));
    expect(cache.entries.size).toBe(0);
  });

  it('resposta sem marca (ao vivo, agenda, erro) não é guardada', async () => {
    const live = () =>
      new Response('{}', {
        headers: { 'cache-control': 'public, max-age=10, s-maxage=10', 'surrogate-key': 'event' },
      });
    const { cache, seen, run } = setup(live);
    await run(get('/v1/events/1'));
    await run(get('/v1/events/1'));
    expect(cache.entries.size).toBe(0);
    expect(seen).toHaveLength(2);

    const forbidden = setup(
      () => new Response('{}', { status: 403, headers: { 'x-galaxie-edge-ttl': '900' } }),
    );
    await forbidden.run(get('/v1/events/1'));
    expect(forbidden.cache.entries.size).toBe(0);
  });

  it('sem tags não guarda: o purge não alcançaria a cópia', async () => {
    const noTags = () =>
      new Response('{}', {
        headers: { 'cache-control': 'public, max-age=300', 'x-galaxie-edge-ttl': '900' },
      });
    const { cache, run } = setup(noTags);
    await run(get('/v1/competitions'));
    expect(cache.entries.size).toBe(0);
  });

  it('If-None-Match: 304 da borda e da origem; a origem recebe a requisição sem o condicional', async () => {
    const { seen, run } = setup(catalog);
    const miss = await run(get('/v1/competitions', { 'if-none-match': '"v1"' }));
    expect(miss.status).toBe(304);
    expect(seen[0]!.headers.get('if-none-match')).toBeNull();
    const hit = await run(get('/v1/competitions', { 'if-none-match': 'W/"v1"' }));
    expect(hit.status).toBe(304);
    expect(hit.headers.get('etag')).toBe('"v1"');
    expect(seen).toHaveLength(1);
  });

  it('SSE, escrita e token do torcedor passam direto, com IP e país do cliente', async () => {
    const { cache, seen, run } = setup(() => new Response('ok'));
    const sse = new Request(`${API}/v1/stream`, {
      headers: { 'x-galaxie-key': KEY, 'cf-connecting-ip': '203.0.113.7' },
    });
    Object.defineProperty(sse, 'cf', { value: { country: 'BR' } });
    await run(sse);
    expect(seen[0]!.headers.get('x-real-ip')).toBe('203.0.113.7');
    expect(seen[0]!.headers.get('cf-ipcountry')).toBe('BR');
    await run(
      new Request(`${API}/v1/fans/me`, { method: 'POST', body: '{}', headers: { 'x-galaxie-key': KEY } }),
    );
    expect(await seen[1]!.text()).toBe('{}');
    await run(get('/v1/competitions', { authorization: 'Bearer gft_x' }));
    expect(cache.entries.size).toBe(0);
  });

  it('falha da Cache API vira MISS, sem derrubar a requisição', async () => {
    const { deps } = setup(catalog);
    deps.cache = {
      match: () => Promise.reject(new Error('cache fora')),
      put: () => Promise.reject(new Error('cache fora')),
      delete: () => Promise.reject(new Error('cache fora')),
    };
    const res = await handle(get('/v1/competitions'), deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-galaxie-edge-cache')).toBe('MISS');
  });

  it('HIT manda o Age: o navegador não guarda além do que a borda guardou (#2198)', async () => {
    const { clock, run } = setup(catalog);
    await run(get('/v1/competitions'));
    clock.now += 120_000;
    const hit = await run(get('/v1/competitions'));
    expect(hit.headers.get('x-galaxie-edge-cache')).toBe('HIT');
    expect(hit.headers.get('age')).toBe('120');
    for (const name of ['x-galaxie-edge-stored-at', 'x-galaxie-edge-fresh', 'x-galaxie-edge-swr'])
      expect(hit.headers.get(name)).toBeNull();
  });

  it('cópia vencida na janela do stale-while-revalidate: serve a velha e revalida em segundo plano (#2181)', async () => {
    let version = 1;
    const origin = () => {
      const res = catalog();
      return new Response(JSON.stringify({ data: [version] }), { headers: res.headers });
    };
    const { cache, seen, clock, run } = setup(origin);
    await run(get('/v1/competitions'));
    version = 2;
    clock.now += 930_000; // 900 s frescos + 30 s na janela de 60 s
    const stale = await run(get('/v1/competitions'));
    expect(stale.headers.get('x-galaxie-edge-cache')).toBe('STALE');
    expect(await stale.json()).toEqual({ data: [1] });
    expect(stale.headers.get('age')).toBe('930');
    expect(seen).toHaveLength(2);
    const stored = [...cache.entries.values()][0]!;
    expect(stored.body).toBe(JSON.stringify({ data: [2] }));

    const fresh = await run(get('/v1/competitions'));
    expect(fresh.headers.get('x-galaxie-edge-cache')).toBe('HIT');
    expect(await fresh.json()).toEqual({ data: [2] });
    expect(seen).toHaveLength(2);
  });

  it('passada a janela, a cópia velha não é servida: vai à origem', async () => {
    const { seen, clock, run } = setup(catalog);
    await run(get('/v1/competitions'));
    clock.now += 961_000;
    const res = await run(get('/v1/competitions'));
    expect(res.headers.get('x-galaxie-edge-cache')).toBe('MISS');
    expect(seen).toHaveLength(2);
  });

  it('revalidação que a origem não deixa guardar (chave revogada) apaga a cópia', async () => {
    let revoked = false;
    const { cache, clock, run } = setup(() => (revoked ? new Response('{}', { status: 401 }) : catalog()));
    await run(get('/v1/competitions'));
    revoked = true;
    clock.now += 910_000;
    const stale = await run(get('/v1/competitions'));
    expect(stale.headers.get('x-galaxie-edge-cache')).toBe('STALE');
    expect(cache.entries.size).toBe(0);
    const next = await run(get('/v1/competitions'));
    expect(next.status).toBe(401);
  });

  it('várias requisições da mesma chave sem cópia: uma ida à origem só (#2181)', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { seen, deps, pending } = setup(async () => {
      await gate;
      return catalog();
    });
    const all = Promise.all([1, 2, 3].map(() => handle(get('/v1/competitions'), deps)));
    await new Promise((r) => setTimeout(r, 0));
    release();
    const responses = await all;
    await Promise.all(pending);
    expect(seen).toHaveLength(1);
    expect(responses.map((r) => r.headers.get('x-galaxie-edge-cache'))).toEqual(['MISS', 'HIT', 'HIT']);
    for (const r of responses) expect(await r.json()).toEqual({ data: [1] });
    expect(responses[1]!.headers.get('x-ratelimit-remaining')).toBeNull();
  });

  it('quem esperou uma ida que não pode ser guardada vai à origem sozinho', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { seen, deps } = setup(async () => {
      await gate;
      return new Response('{}', { status: 503 });
    });
    const all = Promise.all([1, 2].map(() => handle(get('/v1/competitions'), deps)));
    await new Promise((r) => setTimeout(r, 0));
    release();
    const responses = await all;
    expect(responses.map((r) => r.status)).toEqual([503, 503]);
    expect(seen).toHaveLength(2);
  });
});
