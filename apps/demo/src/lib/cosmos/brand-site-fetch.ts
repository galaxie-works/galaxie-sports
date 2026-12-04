/**
 * Busca do site da marca para o tema da Cosmos (#1377), só no servidor: a página e até cinco folhas de estilo, pelo
 * `net-guard` (DNS conferido na conexão e a cada redirecionamento: endereço interno, privado ou de metadados da nuvem
 * é recusado), com prazo e teto de tamanho. Volta o resumo que vai ao modelo (`siteDigest`); o HTML não sai daqui.
 */
import {
  SITE_HTML_MAX_BYTES,
  SITE_STYLESHEET_MAX_BYTES,
  siteDigest,
  stylesheetLinks,
  type SiteDigest,
} from '@galaxie/cosmos';
import { guardedFetch, isNotPublicError, isPublicHttpUrl, type GuardedFetch } from '@galaxie/net-guard';

export type BrandSiteError = 'site_blocked' | 'site_unreachable' | 'site_not_html';

export type BrandSiteResult =
  { ok: true; url: string; digest: SiteDigest } | { ok: false; error: BrandSiteError };

const PAGE_TIMEOUT_MS = 10_000;
const STYLESHEET_TIMEOUT_MS = 6_000;
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; GalaxieSportsCosmos/1.0; +https://galaxiesports.com)',
  accept: 'text/html,application/xhtml+xml;q=0.9,text/css;q=0.8,*/*;q=0.1',
};

/** Corpo em texto até `max` bytes; o que passa é cortado (o resumo só precisa do começo). */
async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(total, max));
  let at = 0;
  for (const c of chunks) {
    const part = c.subarray(0, Math.max(0, all.length - at));
    all.set(part, at);
    at += part.byteLength;
    if (at >= all.length) break;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(all);
}

export async function fetchBrandSite(
  url: string,
  deps: { fetch?: GuardedFetch; signal?: AbortSignal } = {},
): Promise<BrandSiteResult> {
  // filtro estático antes de qualquer conexão (nome interno, IP literal privado, usuário e senha na URL)
  if (!isPublicHttpUrl(url)) return { ok: false, error: 'site_blocked' };
  const get = deps.fetch ?? guardedFetch();
  const timed = (ms: number) =>
    deps.signal ? AbortSignal.any([deps.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  let res: Response;
  try {
    res = await get(url, { headers: HEADERS, signal: timed(PAGE_TIMEOUT_MS) });
  } catch (err) {
    return { ok: false, error: isNotPublicError(err) ? 'site_blocked' : 'site_unreachable' };
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return { ok: false, error: 'site_unreachable' };
  }
  if (!/html/i.test(res.headers.get('content-type') ?? '')) {
    await res.body?.cancel().catch(() => {});
    return { ok: false, error: 'site_not_html' };
  }
  const finalUrl = res.url || url;
  const html = await readCapped(res, SITE_HTML_MAX_BYTES).catch(() => '');
  if (!html) return { ok: false, error: 'site_unreachable' };
  // folhas de estilo em paralelo; a que falha (ou aponta para endereço interno) fica de fora
  const css = await Promise.all(
    stylesheetLinks(html, finalUrl).map(async (href) => {
      try {
        const r = await get(href, { headers: HEADERS, signal: timed(STYLESHEET_TIMEOUT_MS) });
        if (!r.ok) {
          await r.body?.cancel().catch(() => {});
          return '';
        }
        return await readCapped(r, SITE_STYLESHEET_MAX_BYTES);
      } catch {
        return '';
      }
    }),
  );
  return { ok: true, url: finalUrl, digest: siteDigest({ url: finalUrl, html, css }) };
}
