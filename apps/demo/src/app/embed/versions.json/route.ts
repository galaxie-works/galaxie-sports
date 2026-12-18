/**
 * Versões do `embed.js` com o hash SRI de cada uma (#2185): a atual primeiro, e as guardadas para quem fixou uma
 * anterior. Público como o próprio script; é daqui (e do Builder) que sai o `integrity` do snippet de versão fixa.
 */
import { connection } from 'next/server';
import { EMBED_SCRIPT, EMBED_VERSION } from '@galaxie/widgets/embed-script';
import { EMBED_INTEGRITY } from '@galaxie/widgets/embed-meta';

import { builderDb } from '@/lib/builder/store';
import { ensurePublished, hasEmbedDb, listReleases } from '@/lib/embed/versions';
import { REGISTRY_BASE_URL } from '@/lib/builder/config';

const url = (version: string) => `${REGISTRY_BASE_URL.replace(/\/+$/, '')}/embed/v/${version}/embed.js`;

export async function GET() {
  // na hora do pedido: prerenderizada no build, a lista ficaria parada no que o build viu (e sem banco)
  await connection();
  let stored: Awaited<ReturnType<typeof listReleases>> = [];
  if (hasEmbedDb()) {
    // quem consulta a lista vai fixar a atual: ela precisa estar guardada antes de sair daqui
    await ensurePublished(builderDb, {
      version: EMBED_VERSION,
      script: EMBED_SCRIPT,
      integrity: EMBED_INTEGRITY,
    });
    stored = await listReleases(builderDb()).catch(() => []);
  }
  const versions = [
    {
      version: EMBED_VERSION,
      integrity: EMBED_INTEGRITY,
      current: true,
      url: url(EMBED_VERSION),
      published_at: null as string | null,
    },
    ...stored
      .filter((r) => r.version !== EMBED_VERSION)
      .map((r) => ({
        version: r.version,
        integrity: r.integrity,
        current: false,
        url: url(r.version),
        published_at: r.publishedAt.toISOString(),
      })),
  ];
  const own = stored.find((r) => r.version === EMBED_VERSION);
  if (own) versions[0]!.published_at = own.publishedAt.toISOString();
  return Response.json(
    { latest: `${REGISTRY_BASE_URL.replace(/\/+$/, '')}/embed.js`, versions },
    {
      headers: {
        'access-control-allow-origin': '*',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    },
  );
}
