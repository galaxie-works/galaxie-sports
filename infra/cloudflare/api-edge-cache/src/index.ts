import {
  bypassReason,
  cacheKeyUrl,
  edgeTtlOf,
  freshnessOf,
  matchesEtag,
  originHeaders,
  servedHeaders,
  storedHeaders,
  swrOf,
  tagsOf,
} from './edge.js';

/** A parte da Cache API dos Workers que o handler usa (`caches.default`). */
export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
}

/** Ida à origem já resolvida: a resposta de quem foi buscar e, se a borda pode guardá-la, o corpo e os headers da cópia. */
interface OriginResult {
  response: Response;
  copy?: { body: ArrayBuffer; headers: Headers } | undefined;
}

export interface Deps {
  cache: EdgeCache;
  fetch: (request: Request) => Promise<Response>;
  waitUntil: (promise: Promise<unknown>) => void;
  /** Relógio (ms); padrão `Date.now`. */
  now?: () => number;
  /**
   * Idas à origem em voo por chave de cache, no isolate (#2181): N requisições da mesma chave sem cópia esperam uma
   * ida só. Padrão: o mapa do módulo.
   */
  inflight?: Map<string, Promise<OriginResult>>;
}

const moduleInflight = new Map<string, Promise<OriginResult>>();

/** Requisição que chega ao Worker, com o `cf` do runtime (país do cliente). */
type IncomingRequest = Request & { cf?: { country?: string } };

/** 304 quando o If-None-Match do cliente casa com o ETag da resposta (da borda ou da origem). */
function respond(
  request: Request,
  body: BodyInit | null,
  status: number,
  headers: Headers,
  statusText = '',
): Response {
  if (matchesEtag(request.headers.get('if-none-match'), headers.get('etag'))) {
    if (body instanceof ReadableStream) void body.cancel();
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { status, statusText, headers });
}

/** Busca na origem e, se a origem marcou a resposta para a borda, grava a cópia (com a hora e a janela de cópia velha). */
async function fromOrigin(request: IncomingRequest, key: Request, deps: Deps): Promise<OriginResult> {
  const response = await deps.fetch(
    new Request(request, { headers: originHeaders(request, request.cf?.country, true) }),
  );
  const ttl = edgeTtlOf(response);
  const tags = ttl ? tagsOf(response.headers) : [];
  if (!ttl || !tags.length) return { response };
  const body = await response.arrayBuffer();
  const now = (deps.now ?? Date.now)();
  const headers = storedHeaders(
    response.headers,
    ttl,
    tags,
    now,
    swrOf(response.headers.get('cache-control')),
  );
  deps.waitUntil(
    deps.cache.put(key, new Response(body.slice(0), { status: 200, headers })).catch(() => undefined),
  );
  return {
    response: new Response(body.slice(0), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    }),
    copy: { body, headers },
  };
}

/** Uma ida à origem por chave no isolate: quem chega com outra em voo para a mesma chave espera por ela. */
function coalesced(
  request: IncomingRequest,
  key: Request,
  deps: Deps,
): { leader: boolean; result: Promise<OriginResult> } {
  const inflight = deps.inflight ?? moduleInflight;
  const pending = inflight.get(key.url);
  if (pending) return { leader: false, result: pending };
  const result = fromOrigin(request, key, deps);
  inflight.set(key.url, result);
  const release = () => {
    if (inflight.get(key.url) === result) inflight.delete(key.url);
  };
  result.then(release, release);
  return { leader: true, result };
}

/** Revalida a cópia velha em segundo plano; se a origem não deixar mais guardar (chave revogada, erro), apaga a cópia. */
function revalidate(request: IncomingRequest, key: Request, deps: Deps): void {
  const { leader, result } = coalesced(request, key, deps);
  if (!leader) return;
  deps.waitUntil(
    result
      .then(async ({ response, copy }) => {
        if (copy) return;
        void response.body?.cancel();
        await deps.cache.delete(key);
      })
      .catch(() => undefined),
  );
}

/**
 * Cache de borda da API (#1257), na rota `/v1/*` do host da API (a rota fica no `wrangler.toml`):
 * 1. passa direto (sem olhar nem gravar a borda) o que não é GET, o SSE, o token do torcedor e o que vem sem chave;
 * 2. procura a cópia pela chave URL + SHA-256 da chave da API + locale + origem da página;
 * 3. cópia fresca: HIT, com o `Age` (#2198). Cópia velha, dentro do `stale-while-revalidate` da origem: serve
 *    (STALE) e revalida em segundo plano (#2181);
 * 4. sem cópia, busca na origem (com o IP e o país do cliente) e guarda só o que a origem marcou com
 *    `x-galaxie-edge-ttl`, com o `Cache-Tag` para o purge por tag. Requisições da mesma chave que chegam com a ida
 *    em voo esperam por ela em vez de ir à origem também (#2181).
 * Falha da Cache API nunca derruba a requisição: vira MISS.
 */
export async function handle(request: IncomingRequest, deps: Deps): Promise<Response> {
  const bypass = bypassReason(request);
  if (bypass)
    return deps.fetch(new Request(request, { headers: originHeaders(request, request.cf?.country, false) }));

  const key = new Request(await cacheKeyUrl(request), { method: 'GET' });
  const cached = await deps.cache.match(key).catch(() => undefined);
  if (cached) {
    const { state, age } = freshnessOf(cached.headers, (deps.now ?? Date.now)());
    if (state === 'fresh')
      return respond(request, cached.body, cached.status, servedHeaders(cached.headers, 'HIT', age));
    if (state === 'stale') {
      revalidate(request, key, deps);
      return respond(request, cached.body, cached.status, servedHeaders(cached.headers, 'STALE', age));
    }
    void cached.body?.cancel();
  }

  const { leader, result } = coalesced(request, key, deps);
  const { response, copy } = await result;
  if (leader)
    return respond(
      request,
      response.body,
      response.status,
      servedHeaders(response.headers, 'MISS'),
      response.statusText,
    );
  // quem esperou a ida de outro recebe a cópia recém-gravada; sem cópia (erro, sem marca), vai à origem sozinho
  if (copy) return respond(request, copy.body.slice(0), 200, servedHeaders(copy.headers, 'HIT', 0));
  const own = await deps.fetch(
    new Request(request, { headers: originHeaders(request, request.cf?.country, true) }),
  );
  return respond(request, own.body, own.status, servedHeaders(own.headers, 'MISS'), own.statusText);
}

export default {
  async fetch(request: IncomingRequest, _env: unknown, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    const cache = (globalThis as unknown as { caches: { default: EdgeCache } }).caches.default;
    return handle(request, { cache, fetch: (r) => fetch(r), waitUntil: (p) => ctx.waitUntil(p) });
  },
};
