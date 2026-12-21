/**
 * Registry dos widgets para o CLI do shadcn: `npx shadcn@latest add <SITE_URL>/r/<id>.json`.
 * Público (o CLI baixa sem sessão; ver `lib/public-routes.ts`): devolve o registry-item do widget salvo
 * (`buildRegistryItem` de `@galaxie/widgets/registry`), com o tema, o idioma, o mercado e a entidade padrão
 * dele; o id de uma Screen publicada devolve o item da Screen (#2540). Não há segredo no JSON: o id é opaco
 * (UUID v7) e a chave publicável não vai junto (o componente lê `NEXT_PUBLIC_GALAXIE_PUBLISHABLE_KEY` no app da
 * operadora). Widget arquivado, Screen não publicada ou inexistente = 404.
 */
import { buildRegistryItem, buildScreenRegistryItem, publicWidgetOptions } from '@galaxie/widgets/registry';

import {
  REGISTRY_BASE_URL,
  isWidgetLocale,
  parseRegistryParam,
  registryFileName,
} from '@/lib/builder/config';
import { builderDb, getPublishedScreen, getWidget } from '@/lib/builder/store';
import { PUBLIC_API_URL } from '@/lib/galaxie/request';

const HEADERS = {
  // O CLI e ferramentas de registry podem ler de outra origem; o conteúdo é público.
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
};

const problem = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { ...HEADERS, 'cache-control': 'no-store' } });

const CONTEXTS = ['event', 'competition', 'team'] as const;

/**
 * Screen publicada (#2540): o item instala um componente que monta o `<galaxie-screen>` do embed. Sem nada do cliente
 * (nem nome nem documento): o nome do arquivo é neutro e a Screen vem do embed, pela chave da página.
 */
async function screenItem(db: ReturnType<typeof builderDb>, id: string) {
  const published = await getPublishedScreen(db, id);
  const doc = published?.version.document as { context?: unknown; locale?: unknown } | null | undefined;
  const context = doc?.context;
  if (!published || !(CONTEXTS as readonly unknown[]).includes(context)) return problem(404, 'not_found');
  const item = buildScreenRegistryItem({
    screenId: published.screen.id,
    context: context as (typeof CONTEXTS)[number],
    name: `galaxie-screen-${published.screen.id.slice(-8)}`,
    embedBaseUrl: REGISTRY_BASE_URL,
    // instruções no idioma da Screen
    locale: isWidgetLocale(doc?.locale) ? doc.locale : undefined,
  });
  return Response.json(item, {
    headers: { ...HEADERS, 'cache-control': 'public, max-age=60, stale-while-revalidate=300' },
  });
}

export async function GET(_request: Request, ctx: RouteContext<'/r/[id]'>) {
  const id = parseRegistryParam((await ctx.params).id);
  if (!id) return problem(404, 'not_found');
  const db = builderDb();
  const widget = await getWidget(db, id);
  if (!widget) return screenItem(db, id);
  if (widget.archivedAt) return problem(404, 'not_found');
  const { theme, locale, market, defaults, standings, liveList, options } = widget.config;
  try {
    const item = buildRegistryItem({
      kind: widget.kind,
      // nome neutro: o nome dado no Builder pode trazer a marca do cliente e esta rota é pública (#2155)
      name: registryFileName(widget),
      theme,
      apiBaseUrl: PUBLIC_API_URL,
      locale: isWidgetLocale(locale) ? locale : undefined,
      market,
      defaults,
      standings,
      liveList,
      // sem os canais escolhidos na grade: o arquivo instalado não carrega a lista do cliente
      options: publicWidgetOptions(widget.kind, options),
      widgetId: widget.id,
    });
    return Response.json(item, {
      headers: { ...HEADERS, 'cache-control': 'public, max-age=60, stale-while-revalidate=300' },
    });
  } catch (err) {
    // Configuração gravada que o gerador recusa (tema ou mercado inválido): não serve um item quebrado.
    console.error('[registry] widget com configuração inválida', id, err);
    return problem(422, 'invalid_widget');
  }
}
