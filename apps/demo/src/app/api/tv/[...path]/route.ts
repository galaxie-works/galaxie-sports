/**
 * Proxy público da API para o app de smart TV (#710). A TV não tem sessão: só as rotas exatas dos widgets da TV
 * (`lib/smarttv/policy.ts`), com a chave da demo injetada aqui, cache curto por URL, teto por IP e teto do proxy
 * inteiro. A chave nunca vem do navegador.
 */
import { API_URL, apiHeaders } from '@/lib/galaxie/server';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { isSameOriginRead } from '@/lib/security/same-origin';
import {
  TV_PROXY_CACHE_MS,
  TV_PROXY_GLOBAL_PER_MINUTE,
  TV_PROXY_REQUESTS_PER_MINUTE,
  clientIp,
  createBoundedLimiter,
  createMicroCache,
  isTvOwnPagesOnly,
  isTvProxyPathAllowed,
  isTvViewSignal,
} from '@/lib/smarttv/policy';

const FORWARD_REQUEST_HEADERS = ['accept', 'accept-language'];
const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'etag',
  'last-modified',
  'content-language',
];

const perIp = createBoundedLimiter(TV_PROXY_REQUESTS_PER_MINUTE);
const proxyWide = createBoundedLimiter(TV_PROXY_GLOBAL_PER_MINUTE, 1);
const cache = createMicroCache<{ body: ArrayBuffer; headers: [string, string][] }>(TV_PROXY_CACHE_MS);

async function refused(status: 404 | 429 | 502, retryAfter?: number) {
  const t = getDictionary(await getRequestLocale()).common;
  const title = status === 404 ? t.routeNotAllowed : status === 429 ? t.tooManyRequests : t.apiUnavailable;
  const headers: HeadersInit = retryAfter ? { 'retry-after': String(retryAfter) } : {};
  return Response.json({ title }, { status, headers });
}

export async function GET(request: Request, ctx: RouteContext<'/api/tv/[...path]'>) {
  const { path } = await ctx.params;
  if (isTvViewSignal(path))
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (!isTvProxyPathAllowed(path)) return refused(404);
  if (isTvOwnPagesOnly(path) && !isSameOriginRead(request)) return refused(404);
  const retryAfter = perIp(clientIp(request.headers));
  if (retryAfter) return refused(429, retryAfter);

  const target = new URL(`${API_URL}/${path.map(encodeURIComponent).join('/')}`);
  new URL(request.url).searchParams.forEach((v, k) => {
    if (k !== 'key') target.searchParams.append(k, v);
  });
  target.searchParams.sort();
  const lang = request.headers.get('accept-language') ?? '';
  const cacheKey = `${target.pathname}?${target.searchParams}|${lang}`;
  const hit = cache.get(cacheKey);
  if (hit) return new Response(hit.body, { status: 200, headers: hit.headers });

  const globalRetry = proxyWide('todas');
  if (globalRetry) return refused(429, globalRetry);

  const headers = apiHeaders();
  for (const h of FORWARD_REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }
  let upstream: Response;
  try {
    upstream = await fetch(target, { headers, signal: request.signal, cache: 'no-store' });
  } catch {
    return refused(502);
  }
  const out: [string, string][] = [];
  for (const h of FORWARD_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    // só para páginas daqui: nenhum cache no caminho pode servir a lista sem passar pela checagem
    if (v) out.push([h, h === 'cache-control' && isTvOwnPagesOnly(path) ? 'private, max-age=60' : v]);
  }
  const retry = upstream.headers.get('retry-after');
  if (upstream.status !== 200) {
    if (retry) out.push(['retry-after', retry]);
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }
  const body = await upstream.arrayBuffer();
  cache.set(cacheKey, { body, headers: out });
  return new Response(body, { status: 200, headers: out });
}
