import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../../context.js';
import { catalogRoutes } from './catalog.js';
import { whereToWatchRoutes } from './where-to-watch.js';
import { broadcasterRoutes } from './broadcasters.js';
import { platformRoutes } from './platforms.js';
import { broadcastRoutes } from './broadcasts.js';
import { channelListRoutes } from './channel-list.js';
import { channelGuideRoutes } from './channel-guide.js';
import { screenRoutes } from './screens.js';
import { contextRoutes } from './context.js';
import { bracketRoutes } from './bracket.js';
import { eventContextRoutes } from './event-context.js';
import { eventRoutes } from './events.js';
import { teamRoutes } from './teams.js';
import { copyRoutes } from './copy.js';
import { multisportRoutes } from './multisport.js';
import { semanticRoutes } from './semantic.js';
import { navigationRoutes } from './navigation.js';
import { exploreRoutes } from './explore.js';
import { relatedRoutes } from './related.js';
import { searchRoutes } from './search.js';
import { equestrianRoutes } from './equestrian.js';
import { sidelinedRoutes } from './sidelined.js';
import { championRoutes } from './champions.js';
import { leadersRoutes } from './leaders.js';
import { teamStatisticsRoutes } from './team-statistics.js';
import { marketsRoutes } from './markets.js';
import { transferRoutes } from './transfers.js';
import { widgetViewRoutes } from './widget-views.js';

/**
 * Rotas /v1. Cada grupo é um módulo próprio:
 * - catálogo e contexto da competição (#30);
 * - eventos `/v1/events` (#31), cenário/resumo de IA `/v1/events/{id}/context` (#57) e
 *   times/pessoas `/v1/teams`, `/v1/people` (#32);
 * - onde assistir (com a biblioteca de emissoras `/v1/broadcasters`), semântica e multiesporte (abaixo).
 * O tempo real (`GET /v1/stream`, SSE, #35) é registrado à parte por `registerRealtime` (src/realtime).
 */
export async function v1Routes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await catalogRoutes(app, ctx);
  // artilharia e líderes da temporada `/v1/competitions/{id}/seasons/{season}/leaders` (#828)
  await leadersRoutes(app, ctx);
  await whereToWatchRoutes(app, ctx);
  await broadcasterRoutes(app, ctx);
  // grade de canais e ofertas `/v1/platforms` (operadoras e streamings) — módulo where_to_watch
  await platformRoutes(app, ctx);
  // lista de canais do cliente `/v1/channel-list` (casamento com os direitos) — módulo where_to_watch
  await channelListRoutes(app, ctx);
  await broadcastRoutes(app, ctx);
  // grade de esportes nos canais do cliente `/v1/widgets/{id}/channel-guide` (#834) — módulo where_to_watch
  await channelGuideRoutes(app, ctx);
  // Screen publicada para apps nativos `/v1/screens/{id}` (#2540)
  await screenRoutes(app, ctx);
  // sinal de visualização do widget `/v1/widgets/views` (#1138): mede a faixa de capacidade, fora do OpenAPI
  await widgetViewRoutes(app);
  await contextRoutes(app, ctx);
  // galeria de campeões `/v1/competitions/{id}/champions` (#831) — módulo core_data
  await championRoutes(app, ctx);
  // chaveamento do mata-mata `/v1/competitions/{id}/seasons/{season}/bracket` (#829) — módulo core_data
  await bracketRoutes(app, ctx);
  await eventRoutes(app, ctx);
  await eventContextRoutes(app, ctx);
  // palpite `/v1/events/{id}/predictions` (core_data) e odds `/v1/events/{id}/odds` (add-on odds, fechado)
  await marketsRoutes(app, ctx);
  // conteúdo relacionado `/v1/events/{id}/related` (#127) — módulo add-on related_content
  await relatedRoutes(app, ctx);
  await teamRoutes(app, ctx);
  // desfalques `/v1/events/{id}/sidelined` e `/v1/teams/{id}/sidelined` (#830) — módulo core_data
  await sidelinedRoutes(app, ctx);
  // estatísticas do time na temporada `/v1/teams/{id}/statistics` (#893)
  await teamStatisticsRoutes(app, ctx);
  // vai e vem do mercado `/v1/teams|competitions/{id}/transfers` (#832) — módulo core_data
  await transferRoutes(app, ctx);
  // semântica (#45, #43) e multiesporte (#75, #78) — módulos `semantic` e `multisport`
  await semanticRoutes(app, ctx);
  await copyRoutes(app, ctx);
  await multisportRoutes(app, ctx);
  // hipismo /v1/equestrian (issue 140) — módulo core_data
  await equestrianRoutes(app, ctx);
  // navegação por país e menu de esportes — módulo core_data
  await navigationRoutes(app, ctx);
  // busca global `/v1/search` (times, competições, jogos, pessoas, estádios, países) — módulo core_data
  await searchRoutes(app, ctx);
  // resumo da home "Explorar" (contadores por esporte e por país) — módulo core_data
  await exploreRoutes(app, ctx);
}
