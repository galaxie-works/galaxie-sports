import { isWidgetKind, type ApiModule, type WidgetKind } from '@galaxie/db';
import type { FastifyInstance } from 'fastify';
import { meterRequest } from '../../usage/meter.js';

/** Módulo dono de cada widget, para o uso por módulo; o que não está aqui é do `core_data`. */
const WIDGET_MODULE: Readonly<Partial<Record<WidgetKind, ApiModule>>> = {
  where_to_watch: 'where_to_watch',
  channel_guide: 'where_to_watch',
  ai_context: 'live_intelligence',
  live_chat: 'live_chat',
  community_feed: 'communities',
  fan_achievements: 'gamification',
  fan_cards: 'gamification',
  fan_campaigns: 'gamification',
  shop_the_game: 'shopping',
};

/**
 * Teto do que um sinal conta (por widget e no total): uma página real manda poucos; o resto é ruído ou abuso. Com o
 * balde próprio do sinal (6 por minuto por chave × IP, no `server.ts`), um IP soma no máximo 180 por minuto.
 */
const MAX_PER_KIND = 10;
const MAX_PER_SIGNAL = 30;

/** O que o sinal conta: um widget conhecido ou uma Screen aberta (uma visualização por abertura, docs/17 §7). */
export type ViewSignalKind = WidgetKind | 'screen';

/** Lê `v=match_card:2,standings:1,screen:1` em contagens por widget conhecido (ou Screen), com os tetos. */
export function parseViewSignal(raw: unknown): Map<ViewSignalKind, number> {
  const out = new Map<ViewSignalKind, number>();
  if (typeof raw !== 'string' || raw.length > 2_000) return out;
  let total = 0;
  for (const part of raw.split(',')) {
    const [kind, n] = part.split(':');
    if (kind !== 'screen' && !isWidgetKind(kind)) continue;
    const already = out.get(kind) ?? 0;
    const count = Math.min(MAX_PER_KIND - already, Math.max(0, Math.floor(Number(n ?? 1)) || 0));
    const take = Math.min(count, MAX_PER_SIGNAL - total);
    if (take <= 0) continue;
    out.set(kind, already + take);
    total += take;
  }
  return out;
}

/**
 * GET /v1/widgets/views?v=<widget>:<n>,… (#1138): o sinal leve do próprio widget, uma visualização por carga, que mede
 * as visualizações da faixa de capacidade enquanto a borda não manda o relatório por chave. Aceita a chave publicável;
 * fica fora da cota diária e do uso por rota (`meterBeacon`), mas no rate limit da chave. Não entra no OpenAPI: é do
 * widget, não do cliente.
 */
export async function widgetViewRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/v1/widgets/views',
    { config: { module: 'core_data', meterBeacon: true } },
    async (request, reply) => {
      const views = parseViewSignal((request.query as Record<string, unknown> | undefined)?.v);
      for (const [kind, n] of views)
        meterRequest(request, (m, tenantId) =>
          // a Screen é do core_data: os módulos dos widgets dentro dela já limitam o que ela mostra
          m.add(
            tenantId,
            (kind === 'screen' ? undefined : WIDGET_MODULE[kind]) ?? 'core_data',
            'widget_views',
            n,
          ),
        );
      return reply.header('cache-control', 'no-store').code(204).send();
    },
  );
}
