/**
 * Proxy público da API para o app de smart TV (#710). A TV não tem sessão: só leituras de jogo, campeonato e canal
 * (`lib/smarttv/policy.ts`), com a chave da demo injetada aqui e teto por IP. A chave nunca vem do navegador.
 */
import { API_URL, apiHeaders } from '@/lib/galaxie/server';
import { createRateLimiter } from '@/lib/galaxie/proxy-policy';
import { TV_PROXY_REQUESTS_PER_MINUTE, clientIp, isTvProxyPathAllowed } from '@/lib/smarttv/policy';

const FORWARD_REQUEST_HEADERS = ['accept', 'accept-language', 'if-none-match'];
const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'etag',
  'last-modified',
  'content-language',
  'retry-after',
];

const take = createRateLimiter(TV_PROXY_REQUESTS_PER_MINUTE);

export async function GET(request: Request, ctx: RouteContext<'/api/tv/[...path]'>) {
  const { path } = await ctx.params;
  if (!isTvProxyPathAllowed(path)) return Response.json({ title: 'Not found' }, { status: 404 });
  const retryAfter = take(clientIp(request.headers));
  if (retryAfter)
    return Response.json(
      { title: 'Too many requests' },
      { status: 429, headers: { 'retry-after': String(retryAfter) } },
    );

  const target = new URL(`${API_URL}/${path.map(encodeURIComponent).join('/')}`);
  new URL(request.url).searchParams.forEach((v, k) => {
    if (k !== 'key') target.searchParams.append(k, v);
  });
  const headers = apiHeaders();
  for (const h of FORWARD_REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, { headers, signal: request.signal, cache: 'no-store' });
  } catch {
    return Response.json({ title: 'API unavailable' }, { status: 502 });
  }
  const out = new Headers();
  for (const h of FORWARD_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
