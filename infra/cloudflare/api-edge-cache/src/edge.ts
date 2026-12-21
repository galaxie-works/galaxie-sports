/**
 * Regras puras do Worker de cache de borda da API (#1257): o que passa direto, a chave de cache, o que a origem
 * deixou guardar e por quanto tempo, e os headers da cópia guardada e da resposta ao cliente. O handler (index.ts)
 * só junta estas peças à Cache API.
 *
 * A Cloudflare ignora o `Vary` (fora o Accept-Encoding) e guarda uma cópia por URL. A resposta da API depende da
 * chave (plano, módulos, operadora), do idioma e da origem da página (CORS e chave publicável). Por isso a chave de
 * cache daqui junta a URL normalizada, o SHA-256 da chave da API, o locale que a API de fato usaria e a origem.
 */

/** Marca da origem (apps/api/src/cache/edge.ts): TTL da cópia na borda, em segundos. */
export const EDGE_TTL_HEADER = 'x-galaxie-edge-ttl';
/** Teto da cópia, o mesmo da origem: uma chave revogada para de receber cópias em no máximo 15 min. */
export const EDGE_MAX_TTL_SEC = 15 * 60;
/** Versão do Worker no ar (o commit do deploy pelo workflow, #2204). */
export const EDGE_VERSION_HEADER = 'x-galaxie-edge-version';
/** Resultado do Worker na resposta ao cliente: HIT, MISS ou BYPASS. */
export const EDGE_STATUS_HEADER = 'x-galaxie-edge-cache';
/** Headers da cópia guardada que guardam o original (a Cache API lê `Cache-Control` e considera o `Vary`). */
export const ORIGIN_CACHE_CONTROL_HEADER = 'x-galaxie-origin-cache-control';
export const ORIGIN_VARY_HEADER = 'x-galaxie-origin-vary';
/**
 * Marcas internas da cópia (#2181): quando foi gravada (ms), quantos segundos ela vale fresca e quantos segundos
 * depois disso ainda pode ser servida velha enquanto a borda revalida (`stale-while-revalidate` da origem).
 */
export const STORED_AT_HEADER = 'x-galaxie-edge-stored-at';
export const FRESH_HEADER = 'x-galaxie-edge-fresh';
export const SWR_HEADER = 'x-galaxie-edge-swr';
/** Teto da janela de cópia velha: a origem emite no máximo 60 s; uma chave revogada sai em até 15 min + 60 s. */
export const EDGE_MAX_SWR_SEC = 60;

export const SECRET_KEY_HEADER = 'x-galaxie-key';
export const PUBLISHABLE_KEY_HEADER = 'x-galaxie-publishable-key';
/** Id do pacote do app (#703): a chave de app vale por ele, então ele entra na chave de cache como a origem. */
export const APP_ID_HEADER = 'x-galaxie-app-id';

/** Locales da API (packages/contracts/src/common.ts; o teste confere a cópia). */
export const SUPPORTED_LOCALES = [
  'pt-BR',
  'es-AR',
  'es-MX',
  'es-CO',
  'es-CL',
  'es-PE',
  'es-UY',
  'es-EC',
  'en',
] as const;
/**
 * Marca do locale na chave de cache quando nem `?locale` nem `Accept-Language` casam. A API então usa o padrão da
 * chave publicável ou do tenant (#1445) e, sem eles, pt-BR; a borda não sabe qual, mas a chave de cache já separa
 * por chave da API, então uma marca própria basta e nunca mistura essa resposta com a de quem pediu pt-BR.
 */
export const UNMATCHED_LOCALE = 'default';

/** Headers que valem só para a requisição que os recebeu: não vão para a cópia guardada. */
const PER_REQUEST_HEADERS = [
  'set-cookie',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'x-galaxie-quota-limit',
  'x-galaxie-quota-remaining',
  'x-galaxie-quota-warning',
];

/** Limite do `Cache-Tag` na Cloudflare: 16 KB somando as vírgulas. */
const CACHE_TAG_MAX = 16 * 1024 - 1;
const TAG_MAX_LENGTH = 1024;

const SUPPORTED = new Map(SUPPORTED_LOCALES.map((l) => [l.toLowerCase(), l as string]));

/** Accept-Language → tags por preferência (q), como `parseAcceptLanguage` da API. */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find(Boolean);
      return { tag: (tag ?? '').trim(), q: q ? Number(q) : 1, i };
    })
    .filter((x) => x.tag && x.tag !== '*' && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((x) => x.tag);
}

/**
 * Locale que a API usaria (`resolveLocale` de apps/api/src/i18n.ts): `?locale=` válido primeiro; depois o
 * Accept-Language, pela tag exata (es-AR) ou pelo idioma (es → primeiro es-*, en-US → en); sem nada que case,
 * `UNMATCHED_LOCALE` (o padrão é da chave/tenant, #1445). Reduz o
 * Accept-Language aos 9 valores que mudam a resposta: `es-AR,es;q=0.9` e `es-AR` caem na mesma cópia.
 */
export function resolveLocale(queryLocale: string | null, acceptLanguage: string | null): string {
  if (queryLocale && SUPPORTED_LOCALES.includes(queryLocale as (typeof SUPPORTED_LOCALES)[number]))
    return queryLocale;
  for (const tag of parseAcceptLanguage(acceptLanguage)) {
    const exact = SUPPORTED.get(tag.toLowerCase());
    if (exact) return exact;
    const lang = tag.split('-')[0]!.toLowerCase();
    const same = SUPPORTED.get(lang) ?? SUPPORTED_LOCALES.find((l) => l.toLowerCase().startsWith(`${lang}-`));
    if (same) return same;
  }
  return UNMATCHED_LOCALE;
}

/** Chave da API da requisição, com a mesma precedência da origem: a secreta vence a publicável. */
export function apiKeyOf(headers: Headers): { kind: 'secret' | 'publishable'; key: string } | undefined {
  const secret = headers.get(SECRET_KEY_HEADER)?.trim();
  if (secret) return { kind: 'secret', key: secret };
  const publishable = headers.get(PUBLISHABLE_KEY_HEADER)?.trim();
  if (publishable) return { kind: 'publishable', key: publishable };
  return undefined;
}

/**
 * Por que a requisição passa direto para a origem, sem olhar nem gravar a borda (ou `undefined` para usar a borda):
 * método que não é GET, fora de `/v1/`, SSE, token do torcedor (`Authorization`), chave na query (`?key=`, `?token=`
 * do SSE) e, principalmente, sem chave da API: sem chave nunca se guarda nem se serve cópia.
 */
export function bypassReason(request: Request): string | undefined {
  if (request.method !== 'GET') return 'method';
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/v1/')) return 'path';
  if (/(^|\/)stream(\/|$)/.test(url.pathname)) return 'stream';
  if (request.headers.has('authorization')) return 'authorization';
  if (url.searchParams.has('key') || url.searchParams.has('token')) return 'query-key';
  if (!apiKeyOf(request.headers)) return 'no-key';
  return undefined;
}

/**
 * Rotas da API cujo handler não lê o `?tz` (#2177): o fuso não muda a resposta, então não entra na chave e os
 * torcedores de fusos diferentes dividem a mesma cópia. Mesma grafia das rotas da API (`:param` = um segmento).
 * O teste tz-routes.test.ts confere a lista contra os handlers da API: cada rota existe, nenhuma lê o
 * `tz`, e nenhuma outra rota da API que case com estes padrões (uma rota fixa no lugar do `:param`) lê o `tz`.
 * Rota fora da lista mantém o `tz` na chave, como antes: esquecer uma só custa cópias a mais, nunca resposta errada.
 */
export const TZ_FREE_ROUTES: readonly string[] = [
  '/v1/competitions/:id/champions',
  '/v1/competitions/:id/transfers',
  '/v1/equestrian/athletes',
  '/v1/equestrian/athletes/:id',
  '/v1/equestrian/championships/:key',
  '/v1/equestrian/competitions',
  '/v1/equestrian/competitions/:id',
  '/v1/equestrian/horses',
  '/v1/equestrian/horses/:id',
  '/v1/equestrian/overview',
  '/v1/equestrian/rankings',
  '/v1/equestrian/results',
  '/v1/events/:id/sidelined',
  '/v1/multisport/games',
  '/v1/multisport/games/:slug',
  '/v1/multisport/games/:slug/medals',
  '/v1/multisport/games/:slug/nocs/:noc/athletes',
  '/v1/multisport/history/medals',
  '/v1/people/:id',
  '/v1/teams/:id',
  '/v1/teams/:id/career',
  '/v1/teams/:id/editorial',
  '/v1/teams/:id/photos',
  '/v1/teams/:id/rivals',
  '/v1/teams/:id/semantic',
  '/v1/teams/:id/sidelined',
  '/v1/teams/:id/squad',
  '/v1/teams/:id/statistics',
  '/v1/teams/:id/traits',
  '/v1/teams/:id/transfers',
  // não passa pela borda hoje (resposta `private`, sem a marca da origem); fica para a lista seguir a dos widgets
  '/v1/widgets/:id/shop',
];

/** Rota da API (`/v1/teams/:id`) → expressão do caminho (um `:param` casa um segmento não vazio). */
export function routePattern(route: string): RegExp {
  const body = route
    .split('/')
    .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${body}$`);
}

const TZ_FREE = TZ_FREE_ROUTES.map(routePattern);

/** O caminho é de uma rota que ignora o `?tz`? */
export function ignoresTimeZone(pathname: string): boolean {
  return TZ_FREE.some((re) => re.test(pathname));
}

const validTimeZones = new Set<string>();
const VALID_TIME_ZONES_MAX = 2_000;

/**
 * Fuso que a API aceita (`isTimeZone` de packages/contracts/src/common.ts): nome IANA que o Intl conhece, sem offset
 * fixo (`+01`, `-03:00`). Os válidos ficam guardados (com teto), porque criar o formatador custa caro.
 */
export function isTimeZone(tz: string): boolean {
  if (validTimeZones.has(tz)) return true;
  if (/^[+-]/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    return false;
  }
  if (validTimeZones.size < VALID_TIME_ZONES_MAX) validTimeZones.add(tz);
  return true;
}

/**
 * Query da chave, em ordem de nome (a ordem não muda a resposta da API; valores repetidos mantêm a ordem entre si).
 * Nas rotas que ignoram o fuso, um `tz` válido sai da chave. O inválido (vazio, offset, repetido) fica: a API
 * responde 400 a ele, e a borda não pode servir a cópia 200 de quem mandou um fuso válido.
 */
export function sortedQuery(url: URL): string {
  const tzs = url.searchParams.getAll('tz');
  const dropTz = tzs.length === 1 && isTimeZone(tzs[0]!) && ignoresTimeZone(url.pathname);
  const params = [...url.searchParams.entries()]
    .filter(([k]) => !(dropTz && k === 'tz'))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const q = new URLSearchParams(params).toString();
  return q ? `?${q}` : '';
}

/**
 * Origem da página, como a API a lê: `Origin` ou, na falta dele, a origem do `Referer`. Entra na chave porque o
 * `Access-Control-Allow-Origin` guardado é o da página que pediu, e a chave publicável só vale nas origens dela.
 */
export function pageOrigin(headers: Headers): string {
  const origin = headers.get('origin');
  if (origin) return origin;
  const referer = headers.get('referer');
  if (!referer) return '';
  try {
    return new URL(referer).origin;
  } catch {
    return '';
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * URL da chave de cache: o mesmo host, um prefixo que a API não usa, o tipo e o SHA-256 da chave da API (a chave
 * nunca fica em claro na borda), o locale, o hash da origem da página, o caminho e a query em ordem (sem o `tz` nas
 * rotas que não o leem, #2177).
 */
export async function cacheKeyUrl(request: Request): Promise<string> {
  const url = new URL(request.url);
  const apiKey = apiKeyOf(request.headers);
  if (!apiKey) throw new Error('requisição sem chave da API não tem chave de cache');
  const locale = resolveLocale(url.searchParams.get('locale'), request.headers.get('accept-language'));
  const keyHash = await sha256Hex(`${apiKey.kind}:${apiKey.key}`);
  // `Origin` presente ou só `Referer` não dividem cópia: a API só emite `Access-Control-Allow-Origin` com `Origin`.
  const originMode = request.headers.has('origin') ? 'o' : 'r';
  // chave de app (#703): o app não manda origem, então o id do pacote separa as cópias (sem ele, a chave fica a mesma
  // de antes e nenhuma cópia guardada se perde)
  const appId = request.headers.get(APP_ID_HEADER)?.trim();
  const originHash = (
    await sha256Hex(`${originMode}:${pageOrigin(request.headers)}${appId ? `|app:${appId}` : ''}`)
  ).slice(0, 32);
  const kind = apiKey.kind === 'secret' ? 's' : 'p';
  return `https://${url.hostname.toLowerCase()}/__edge-cache/${kind}-${keyHash}/${locale}/${originHash}${url.pathname}${sortedQuery(url)}`;
}

/**
 * TTL da cópia que a origem autorizou (s), ou `undefined` para não guardar: só 200 com a marca da origem, número
 * inteiro ≥ 1 (aplicado o teto), sem `Set-Cookie`, sem `no-store`/`private`/`no-cache` e sem `Vary: *`. A regra de
 * quem recebe a marca mora na origem; aqui só se confere de novo o que tornaria a cópia perigosa.
 */
export function edgeTtlOf(response: Response): number | undefined {
  if (response.status !== 200) return undefined;
  const raw = response.headers.get(EDGE_TTL_HEADER);
  if (!raw) return undefined;
  const ttl = Number(raw);
  if (!Number.isInteger(ttl) || ttl < 1) return undefined;
  if (response.headers.has('set-cookie')) return undefined;
  const cc = (response.headers.get('cache-control') ?? '').toLowerCase();
  const directives = cc.split(',').map((d) => d.trim().split('=')[0]);
  if (directives.some((d) => d === 'no-store' || d === 'private' || d === 'no-cache')) return undefined;
  if ((response.headers.get('vary') ?? '').split(',').some((v) => v.trim() === '*')) return undefined;
  return Math.min(ttl, EDGE_MAX_TTL_SEC);
}

/** Tag aceita pela Cloudflare: ASCII imprimível, sem espaço e sem vírgula, até 1.024 caracteres. */
export function isCdnTag(tag: string): boolean {
  return tag.length > 0 && tag.length <= TAG_MAX_LENGTH && /^[\x21-\x2b\x2d-\x7e]+$/.test(tag);
}

/**
 * Tags da resposta para o `Cache-Tag` da cópia: do `Cache-Tag` da origem, quando ele chega ao Worker (a
 * documentação diz que a Cloudflare o tira antes), ou do `surrogate-key` (separado por espaço). Sem tags, o Worker
 * não guarda: o purge por tag não alcançaria a cópia.
 */
export function tagsOf(headers: Headers): string[] {
  const raw = headers.get('cache-tag') ?? (headers.get('surrogate-key') ?? '').replace(/\s+/g, ',');
  const tags: string[] = [];
  let size = 0;
  for (const tag of new Set(raw.split(',').map((t) => t.trim()))) {
    if (!isCdnTag(tag)) continue;
    const add = tag.length + (tags.length ? 1 : 0);
    if (size + add > CACHE_TAG_MAX) break;
    tags.push(tag);
    size += add;
  }
  return tags;
}

/**
 * Headers da cópia guardada: sem os de uma requisição só (limite, cota, cookie), com o `Cache-Control` da borda
 * (o que a Cache API lê para o TTL), o `Cache-Tag` do purge e, à parte, o `Cache-Control` e o `Vary` originais,
 * que voltam no HIT. O `Vary` sai da cópia porque a Cache API o consideraria no `match` da chave sintética.
 */
export function storedHeaders(
  origin: Headers,
  ttl: number,
  tags: string[],
  storedAt = Date.now(),
  swr = 0,
): Headers {
  const h = new Headers(origin);
  for (const name of PER_REQUEST_HEADERS) h.delete(name);
  h.delete(EDGE_TTL_HEADER);
  h.delete(EDGE_STATUS_HEADER);
  const cc = origin.get('cache-control');
  if (cc) h.set(ORIGIN_CACHE_CONTROL_HEADER, cc);
  const vary = origin.get('vary');
  if (vary) h.set(ORIGIN_VARY_HEADER, vary);
  h.delete('vary');
  // a Cache API guarda a cópia pelo tempo fresco + a janela de cópia velha; quem decide o que é velho é o Worker
  h.set('cache-control', `public, max-age=${ttl + swr}`);
  h.set('cache-tag', tags.join(','));
  h.set(STORED_AT_HEADER, String(storedAt));
  h.set(FRESH_HEADER, String(ttl));
  h.set(SWR_HEADER, String(swr));
  return h;
}

/**
 * TTL mínimo da cópia para ganhar a janela de cópia velha. Os microcaches (placar ao vivo com 1 s, feed do chat com
 * 2 s) ficam sem ela: a origem limita a idade deles de propósito.
 */
export const EDGE_SWR_MIN_TTL_SEC = 60;

/**
 * Janela de cópia velha na borda: o `stale-while-revalidate` da origem, com o teto da borda e nunca maior que o TTL;
 * 0 para os microcaches (TTL abaixo de `EDGE_SWR_MIN_TTL_SEC`).
 */
export function edgeSwrOf(cacheControl: string | null, ttl: number): number {
  if (ttl < EDGE_SWR_MIN_TTL_SEC) return 0;
  return Math.min(swrOf(cacheControl), ttl);
}

/** `stale-while-revalidate` do `Cache-Control` da origem, em segundos inteiros, com o teto da borda (0 sem ele). */
export function swrOf(cacheControl: string | null): number {
  const m = /(?:^|,)\s*stale-while-revalidate\s*=\s*"?(\d+)"?/i.exec(cacheControl ?? '');
  if (!m) return 0;
  return Math.min(Number(m[1]), EDGE_MAX_SWR_SEC);
}

/**
 * Situação da cópia agora: `fresh` dentro do TTL, `stale` na janela de cópia velha (serve e revalida), `expired`
 * depois (vai à origem, como se não houvesse cópia). Cópia gravada antes das marcas (#2181) conta como fresca, sem
 * idade: a Cache API a tira no fim do TTL antigo.
 */
export function freshnessOf(
  headers: Headers,
  now: number,
): { state: 'fresh' | 'stale' | 'expired'; age: number | undefined } {
  const storedAt = Number(headers.get(STORED_AT_HEADER));
  const fresh = Number(headers.get(FRESH_HEADER));
  if (!headers.has(STORED_AT_HEADER) || !Number.isFinite(storedAt) || !Number.isFinite(fresh))
    return { state: 'fresh', age: undefined };
  const swr = Number(headers.get(SWR_HEADER)) || 0;
  const age = Math.max(0, Math.floor((now - storedAt) / 1000));
  if (age < fresh) return { state: 'fresh', age };
  if (age < fresh + swr) return { state: 'stale', age };
  return { state: 'expired', age };
}

/**
 * Headers da resposta ao cliente: os originais (no HIT e no STALE, restaurados da cópia), sem as marcas internas.
 * Com a idade da cópia, vai o `Age`: o navegador desconta do `max-age` e não guarda além do que a borda guardou
 * (#2198).
 */
export function servedHeaders(source: Headers, status: 'HIT' | 'STALE' | 'MISS', age?: number): Headers {
  const h = new Headers(source);
  if (status !== 'MISS') {
    const cc = h.get(ORIGIN_CACHE_CONTROL_HEADER);
    if (cc) h.set('cache-control', cc);
    const vary = h.get(ORIGIN_VARY_HEADER);
    if (vary) h.set('vary', vary);
  }
  for (const name of [
    ORIGIN_CACHE_CONTROL_HEADER,
    ORIGIN_VARY_HEADER,
    EDGE_TTL_HEADER,
    STORED_AT_HEADER,
    FRESH_HEADER,
    SWR_HEADER,
    'cache-tag',
  ])
    h.delete(name);
  if (age !== undefined) h.set('age', String(age));
  h.set(EDGE_STATUS_HEADER, status);
  return h;
}

/** If-None-Match casa com o ETag (lista, `*` e validador fraco), como `matchesEtag` da API. */
export function matchesEtag(header: string | null, etag: string | null): boolean {
  if (!header || !etag) return false;
  const strong = etag.replace(/^W\//, '');
  return header
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === strong);
}

/**
 * Cabeçalhos da requisição que segue para a origem: o IP e o país do cliente ficam explícitos (`x-real-ip`, que a
 * Cloudflare usa para o `CF-Connecting-IP` da sub-requisição da mesma zona, e `CF-IPCountry`, que o Shopping lê) e,
 * quando a resposta pode ir para a borda, sem os condicionais: a origem devolve o 200 inteiro, que se guarda, e o
 * 304 ao cliente sai daqui.
 */
export function originHeaders(
  request: Request,
  country: string | undefined,
  stripConditional: boolean,
): Headers {
  const h = new Headers(request.headers);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) h.set('x-real-ip', ip);
  if (country && !h.has('cf-ipcountry')) h.set('cf-ipcountry', country);
  if (stripConditional) {
    h.delete('if-none-match');
    h.delete('if-modified-since');
  }
  return h;
}
