import {
  EDGE_VERSION_HEADER,
  bypassReason,
  cacheKeyUrl,
  edgeTtlOf,
  freshnessOf,
  matchesEtag,
  originHeaders,
  servedHeaders,
  storedHeaders,
  edgeSwrOf,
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
   * Idas à origem em voo por chave de cache, no isolate (#2181): N requisições da mesma chave esperam uma ida só.
   * Padrão: o mapa do módulo.
   */
  inflight?: Map<string, Promise<OriginResult>>;
  /**
   * Chaves que já deram cópia neste isolate. Só elas juntam as idas à origem: numa chave que a origem nunca deixa
   * guardar (ao vivo, agenda), juntar só faria cada requisição esperar a de outra. Padrão: o mapa do módulo.
   */
  cacheable?: Map<string, true>;
  /** Prazos (ms) da espera de quem segue outra ida e da ida no mapa; padrão `FOLLOW_WAIT_MS` e `INFLIGHT_MAX_MS`. */
  followWaitMs?: number;
  inflightMaxMs?: number;
}

const moduleInflight = new Map<string, Promise<OriginResult>>();
const moduleCacheable = new Map<string, true>();
/** Quantas chaves guardáveis o isolate lembra (as mais antigas saem primeiro). */
const CACHEABLE_MAX = 10_000;
/** Quem espera a ida de outra requisição espera no máximo isto; depois vai à origem sozinho. */
export const FOLLOW_WAIT_MS = 10_000;
/** A ida em voo sai do mapa no máximo depois disto, mesmo que nunca termine (cliente que caiu, origem parada). */
export const INFLIGHT_MAX_MS = 30_000;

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

const toOrigin = (request: IncomingRequest): Request =>
  new Request(request, { headers: originHeaders(request, request.cf?.country, true) });

function rememberCacheable(deps: Deps, url: string): void {
  const map = deps.cacheable ?? moduleCacheable;
  map.delete(url);
  map.set(url, true);
  if (map.size > CACHEABLE_MAX) map.delete(map.keys().next().value as string);
}

/** Busca na origem e, se a origem marcou a resposta para a borda, grava a cópia (com a hora e a janela de cópia velha). */
async function fromOrigin(request: IncomingRequest, key: Request, deps: Deps): Promise<OriginResult> {
  const response = await deps.fetch(toOrigin(request));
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
    edgeSwrOf(response.headers.get('cache-control'), ttl),
  );
  rememberCacheable(deps, key.url);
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

/**
 * Uma ida à origem por chave no isolate: quem chega com outra em voo para a mesma chave espera por ela. A ida fica
 * no `waitUntil` (o cliente de quem foi buscar pode cair sem cancelá-la) e sai do mapa ao terminar ou no prazo.
 */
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
    clearTimeout(timer);
    if (inflight.get(key.url) === result) inflight.delete(key.url);
  };
  const timer = setTimeout(release, deps.inflightMaxMs ?? INFLIGHT_MAX_MS);
  deps.waitUntil(result.then(release, release));
  return { leader: true, result };
}

/** Resposta que diz que a cópia não vale mais: chave recusada, recurso sumido, ou 200 que a origem não deixa guardar. */
function invalidates(response: Response): boolean {
  return [401, 403, 404, 410].includes(response.status) || response.ok;
}

/**
 * Revalida a cópia velha em segundo plano. Se a origem não deixar mais guardar (chave revogada, recurso sumido),
 * apaga a cópia; com erro passageiro (5xx, 429, rede), a cópia fica até o fim da janela.
 */
function revalidate(request: IncomingRequest, key: Request, deps: Deps): void {
  const { leader, result } = coalesced(request, key, deps);
  if (!leader) return;
  deps.waitUntil(
    result
      .then(async ({ response, copy }) => {
        if (copy) return;
        void response.body?.cancel();
        if (invalidates(response)) await deps.cache.delete(key);
      })
      .catch(() => undefined),
  );
}

/** Espera a ida de outra requisição, no máximo `FOLLOW_WAIT_MS`; falha ou prazo vencido → `undefined`. */
async function follow(result: Promise<OriginResult>, waitMs: number): Promise<OriginResult | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs);
  });
  try {
    return await Promise.race([result, timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cache de borda da API (#1257), na rota `/v1/*` do host da API (a rota fica no `wrangler.toml`):
 * 1. passa direto (sem olhar nem gravar a borda) o que não é GET, o SSE, o token do torcedor e o que vem sem chave;
 * 2. procura a cópia pela chave URL + SHA-256 da chave da API + locale + origem da página;
 * 3. cópia fresca: HIT, com o `Age` (#2198). Cópia velha, dentro do `stale-while-revalidate` da origem: serve
 *    (STALE) e revalida em segundo plano (#2181);
 * 4. sem cópia, busca na origem (com o IP e o país do cliente) e guarda só o que a origem marcou com
 *    `x-galaxie-edge-ttl`, com o `Cache-Tag` para o purge por tag. Numa chave que já deu cópia (vencida, purgada),
 *    as requisições que chegam com a ida em voo esperam por ela em vez de ir à origem também (#2181).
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

  const joins = cached !== undefined || (deps.cacheable ?? moduleCacheable).has(key.url);
  const inflight = deps.inflight ?? moduleInflight;
  if (joins || inflight.has(key.url)) {
    const { leader, result } = coalesced(request, key, deps);
    if (leader) {
      const { response } = await result;
      return respond(
        request,
        response.body,
        response.status,
        servedHeaders(response.headers, 'MISS'),
        response.statusText,
      );
    }
    // quem esperou a ida de outro recebe a cópia recém-gravada; sem cópia (erro, sem marca, prazo), vai sozinho
    const done = await follow(result, deps.followWaitMs ?? FOLLOW_WAIT_MS);
    if (done?.copy)
      return respond(request, done.copy.body.slice(0), 200, servedHeaders(done.copy.headers, 'HIT', 0));
  }

  const own = await fromOrigin(request, key, deps);
  return respond(
    request,
    own.response.body,
    own.response.status,
    servedHeaders(own.response.headers, 'MISS'),
    own.response.statusText,
  );
}

/** Env do Worker: `EDGE_VERSION` vem do deploy pelo workflow (`--var`, o commit publicado, #2204). */
export interface Env {
  EDGE_VERSION?: string;
}

/**
 * Marca a resposta com a versão do Worker no ar (`x-galaxie-edge-version`), para saber qual commit está publicado.
 * Sem a var (deploy à mão sem ela), a resposta sai como veio.
 */
export function withVersion(response: Response, version: string | undefined): Response {
  if (!version) return response;
  const marked = new Response(response.body, response);
  marked.headers.set(EDGE_VERSION_HEADER, version);
  return marked;
}

export default {
  async fetch(request: IncomingRequest, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    const cache = (globalThis as unknown as { caches: { default: EdgeCache } }).caches.default;
    const response = await handle(request, {
      cache,
      fetch: (r) => fetch(r),
      waitUntil: (p) => ctx.waitUntil(p),
    });
    return withVersion(response, env?.EDGE_VERSION);
  },
};
