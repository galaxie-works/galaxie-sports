/**
 * Versão publicada de uma Screen para o embed HTML (`<galaxie-screen screen="<id>" event-id="…">`, docs/17 §6):
 * o script de `/embed.js` lê `/s/<id>.json` e desenha a Screen para o jogo da página. Público como `/e/<id>.json`:
 * sem segredo (nada do tenant, de quem publicou nem do rascunho), o id é opaco e a chave publicável fica no
 * atributo `key` da página. Screen arquivada, inexistente ou nunca publicada = 404.
 */
import { DEFAULT_THEMES, WIDGET_KINDS, parseScreen, screenLeaves, type WidgetKind } from '@galaxie/widgets';

import { parseRegistryParam } from '@/lib/builder/config';
import { builderDb, getPublishedScreen, getWidget, getWidgetTheme } from '@/lib/builder/store';
import { PUBLIC_API_URL } from '@/lib/galaxie/request';

const HEADERS = {
  // a página de qualquer portal lê a Screen (o conteúdo é público)
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
};

const notFound = () =>
  Response.json(
    { error: 'not_found' },
    { status: 404, headers: { ...HEADERS, 'cache-control': 'no-store' } },
  );

export async function GET(_request: Request, ctx: RouteContext<'/s/[id]'>) {
  const id = parseRegistryParam((await ctx.params).id);
  const db = builderDb();
  const published = id ? await getPublishedScreen(db, id) : null;
  // a versão foi conferida ao publicar; confere de novo (o formato pode ter mudado desde então)
  const parsed = published ? parseScreen(published.version.document) : null;
  if (!published || !parsed?.ok) return notFound();
  const { screen, version } = published;
  let doc = parsed.screen;

  // Screen de jogo que abre os jogos (#2545): só do mesmo cliente, de jogo e ainda no ar; senão sai do documento
  if (doc.eventScreenId) {
    const target = await getPublishedScreen(db, doc.eventScreenId);
    const ok =
      !!target &&
      target.screen.tenantId === screen.tenantId &&
      !target.screen.archivedAt &&
      (target.version.document as { context?: unknown } | null)?.context === 'event';
    if (!ok) {
      const { eventScreenId: _gone, ...rest } = doc;
      doc = rest;
    }
  }

  const brand = doc.brandThemeId ? await getWidgetTheme(db, screen.tenantId, doc.brandThemeId) : null;

  // tipo de cada widget salvo que a Screen usa, só os do mesmo cliente e ainda no ar
  const refKinds: Record<string, WidgetKind> = {};
  const refIds = [
    ...new Set(screenLeaves(doc).flatMap((b) => (b.type === 'widget_ref' ? [b.widgetId] : []))),
  ];
  for (const ref of await Promise.all(refIds.map((w) => getWidget(db, w))))
    if (
      ref &&
      ref.tenantId === screen.tenantId &&
      !ref.archivedAt &&
      (WIDGET_KINDS as readonly string[]).includes(ref.kind)
    )
      refKinds[ref.id] = ref.kind;

  return Response.json(
    {
      id: screen.id,
      version: version.version,
      theme: brand?.theme ?? DEFAULT_THEMES.light,
      refKinds,
      screen: doc,
      apiBaseUrl: PUBLIC_API_URL,
    },
    { headers: { ...HEADERS, 'cache-control': 'public, max-age=60, stale-while-revalidate=300' } },
  );
}
