/**
 * Script do embed HTML dos widgets (`<script src="<SITE_URL>/embed.js" async>`): registra
 * `<galaxie-widget>`. O conteúdo vem empacotado de `@galaxie/widgets` (`scripts/build-embed.mjs`), com o
 * React junto, então a página do portal não precisa de build nem de framework. Público e igual para todos.
 *
 * URL mutável de propósito (cache curto, a correção chega no mesmo dia). Quem exige SRI usa a de versão fixa,
 * `/embed/v/<versão>/embed.js` com `integrity` (#2185): a primeira requisição deste processo grava a versão atual
 * em `ops.embed_script_version`, sem atrasar a resposta.
 */
import { EMBED_SCRIPT, EMBED_VERSION } from '@galaxie/widgets/embed-script';
import { EMBED_INTEGRITY } from '@galaxie/widgets/embed-meta';

import { builderDb } from '@/lib/builder/store';
import { ensurePublished } from '@/lib/embed/versions';

const ETAG = `"${EMBED_VERSION}"`;

const HEADERS = {
  'content-type': 'application/javascript; charset=utf-8',
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'cross-origin',
  etag: ETAG,
  // versão e hash SRI do que está no ar, para quem quer fixar a versão (#2185)
  'x-galaxie-embed-version': EMBED_VERSION,
  'x-galaxie-embed-integrity': EMBED_INTEGRITY,
  // URL fixa: cache curto, revalidado pelo ETag, para uma correção chegar aos portais no mesmo dia
  'cache-control': 'public, max-age=3600, stale-while-revalidate=86400',
};

export function GET(request: Request) {
  if (process.env.DEMO_DATABASE_URL || process.env.DATABASE_URL)
    void ensurePublished(builderDb, {
      version: EMBED_VERSION,
      script: EMBED_SCRIPT,
      integrity: EMBED_INTEGRITY,
    });
  if (request.headers.get('if-none-match') === ETAG)
    return new Response(null, { status: 304, headers: HEADERS });
  return new Response(EMBED_SCRIPT, { headers: HEADERS });
}
