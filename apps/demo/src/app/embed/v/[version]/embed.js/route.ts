/**
 * `embed.js` de versão fixa (#2185): `<script src="<SITE_URL>/embed/v/<versão>/embed.js" integrity="sha384-…"
 * crossorigin="anonymous" async>`. Os bytes de uma versão nunca mudam, então o cache é de um ano e `immutable`.
 * A versão atual sai da memória; as anteriores, de `ops.embed_script_version` (as últimas `EMBED_KEEP_VERSIONS`).
 * Versão que não existe ou já saiu da lista: 404, e o snippet com `integrity` não roda nada no lugar.
 */
import { connection } from 'next/server';
import { EMBED_SCRIPT, EMBED_VERSION } from '@galaxie/widgets/embed-script';
import { EMBED_INTEGRITY } from '@galaxie/widgets/embed-meta';

import { builderDb } from '@/lib/builder/store';
import { ensurePublished, findRelease, hasEmbedDb, EMBED_VERSION_RE } from '@/lib/embed/versions';

const BASE_HEADERS = {
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'cross-origin',
};

function script(body: string, version: string, integrity: string, request: Request) {
  const etag = `"${version}"`;
  const headers = {
    ...BASE_HEADERS,
    'content-type': 'application/javascript; charset=utf-8',
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
    'x-galaxie-embed-integrity': integrity,
  };
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}

const notFound = () =>
  new Response('/* embed version not found: see /embed/versions.json */\n', {
    status: 404,
    headers: {
      ...BASE_HEADERS,
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'public, max-age=60',
    },
  });

export async function GET(request: Request, ctx: RouteContext<'/embed/v/[version]/embed.js'>) {
  await connection();
  const { version } = await ctx.params;
  const current = { version: EMBED_VERSION, script: EMBED_SCRIPT, integrity: EMBED_INTEGRITY };
  if (version === EMBED_VERSION) {
    if (hasEmbedDb()) void ensurePublished(builderDb, current);
    return script(EMBED_SCRIPT, EMBED_VERSION, EMBED_INTEGRITY, request);
  }
  if (!EMBED_VERSION_RE.test(version) || !hasEmbedDb()) return notFound();
  const release = await findRelease(builderDb(), version).catch(() => null);
  return release ? script(release.script, release.version, release.integrity, request) : notFound();
}
