import { competitionScope } from '../../data-coverage/scope.js';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { teamColors } from '../../teams/colors.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  EventParams,
  EventQuery,
  EventsQuery,
  H2hQuery,
  LiveEventsQuery,
  LocaleQuery,
  type EventBroadcasts,
  type HeadToHead,
  type SupportedLocale,
} from '@galaxie/contracts';
import { asset, event, eventParticipant, participant, stage, venue, venueDisplay } from '@galaxie/db';
import { assertMarket, assertModule, assertSport } from '../../auth/authenticator.js';
import { getBroadcastSummaries } from '@galaxie/where-to-watch';
import { wtwTag } from './where-to-watch.js';
import { EDGE_EVENT_MICRO_SEC, EDGE_LIVE_MICRO_SEC } from '../../cache/edge.js';
import { sendCached } from '../../cache/http.js';
import { CACHE_TTL, STALE_SEC } from '../../cache/policy.js';
import { requireDb, type AppContext } from '../../context.js';
import { loadNarrationOverrides } from '../../events/narration-overrides.js';
import { problems } from '../../errors.js';
import { buildEvents, eventsTtl, type BuildContext } from '../../events/builder.js';
import { buildLineups, buildStats, buildTimeline } from '../../events/detail.js';
import { fightRank } from '../../events/fight.js';
import { buildIcs } from '../../events/ics.js';
import {
  activeMarkets,
  applyRelevance,
  applyRelevanceByMarket,
  relevanceSql,
  resolveMarket,
} from '../../events/relevance.js';
import { eventContextSummary } from './event-context.js';
import { effectiveMinReview, pairAllTime } from './semantic.js';
import {
  assertWindow,
  eventHead,
  filterConds,
  IN_PLAY,
  actuallyLiveCond,
  pageEventIds,
  sportScope,
  type EventFilters,
  type EventOrder,
} from '../../events/queries.js';
import { formatInstant, pickText, requestLocale } from '../../i18n.js';
import { scheduleWindow } from '../../time.js';
import { teamLogoId } from '../../assets/custom-logos.js';
import { assetUrl, parseInput } from '../../util.js';
import { loadTeamNames, teamNameOptions } from '../../teams/display-name.js';

const MODULE = { module: 'core_data' } as const;

export function localeOf(request: FastifyRequest, query: { locale?: SupportedLocale | undefined }) {
  return requestLocale(request, query.locale);
}

/** Garante que o esporte do recurso (guardado nos metadados do cache) está no plano do tenant. */
export function sportCheck(request: FastifyRequest) {
  return (meta: Record<string, string>) => {
    if (request.tenant && meta.sport) assertSport(request.tenant, meta.sport);
  };
}

export function buildCtx(
  ctx: AppContext,
  locale: SupportedLocale,
  tz: string,
  stakes: BuildContext['stakes'] = 'salient',
): BuildContext {
  return {
    db: requireDb(ctx),
    locale,
    tz,
    now: ctx.now(),
    assetsBaseUrl: ctx.assetsBaseUrl,
    customLogos: ctx.logos.enabled(),
    rules: ctx.rules,
    minReview: ctx.semantic?.minReviewStatus ?? 'approved',
    stakes,
  };
}

/** Variação do cache pela lista de stakes (a completa só com `?stakes=all`). */
export const stakesVary = (stakes: BuildContext['stakes'] | undefined) =>
  stakes === 'all' ? ['stakes:all'] : [];

/**
 * Lista paginada de eventos (agenda): usada por /v1/events e /v1/teams/{id}/events. Com `market`, preenche
 * `relevance` e habilita `relevance_min` / `order=relevance`.
 */
export async function eventPage(
  bctx: BuildContext,
  filters: EventFilters,
  options: { order: EventOrder; limit: number; cursor?: string | undefined },
  market: string | null = null,
) {
  const { ids, nextCursor } = await pageEventIds(
    bctx.db,
    market ? { ...filters, relevance: relevanceSql(market) } : filters,
    options,
  );
  const data = (await buildEvents(bctx, ids)).map((b) => b.dto);
  await applyRelevance(bctx, data, market);
  return {
    body: { data, next_cursor: nextCursor },
    tags: ['event', ...data.map((e) => `event:${e.id}`)],
    ttl: Math.min(CACHE_TTL.schedule, eventsTtl(data, bctx.now, CACHE_TTL.schedule)),
  };
}

/**
 * `include=broadcasts` (#676): exige o módulo where_to_watch e um mercado do plano (o pedido ou o único do
 * plano). Checado antes do cache, para a cópia guardada não ir a quem não tem o módulo.
 */
function wantsBroadcasts(
  request: FastifyRequest,
  include: readonly string[] | undefined,
  market: string | null,
): boolean {
  if (!include?.includes('broadcasts')) return false;
  if (request.tenant) assertModule(request.tenant, 'where_to_watch');
  if (!market)
    throw problems.invalidParams(
      [{ path: 'market', message: 'required with include=broadcasts' }],
      'Send `market` (ISO2) to include where to watch.',
    );
  if (request.tenant) assertMarket(request.tenant, market);
  return true;
}

/** Preenche `broadcasts` em cada evento (resumo em lote) e devolve as tags de purge. */
async function addBroadcasts(
  ctx: AppContext,
  db: ReturnType<typeof requireDb>,
  events: { id: string; broadcasts?: EventBroadcasts | undefined }[],
  market: string,
): Promise<string[]> {
  const ids = events.map((e) => e.id);
  const summaries = await getBroadcastSummaries(
    db,
    { eventIds: ids, country: market },
    ctx.wtwConfig?.() ?? null,
  );
  const logo = (l: { storageKey: string | null; sourceUrl: string | null } | null) =>
    l ? assetUrl(ctx.assetsBaseUrl, l.storageKey, l.sourceUrl) : null;
  for (const e of events) {
    const s = summaries.get(e.id);
    e.broadcasts = {
      country: market,
      status: s?.status ?? 'unknown',
      channels: (s?.channels ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        medium: c.medium,
        logo: logo(c.logo),
        logo_dark: c.logo?.darkStorageKey ? assetUrl(ctx.assetsBaseUrl, c.logo.darkStorageKey, null) : null,
      })),
    };
  }
  // `broadcaster`: um logo enviado no painel purga a lista, como o detalhe
  return [...ids.map(wtwTag), 'broadcaster'];
}

/** Rotas de eventos (docs/05 §3.2). Todas exigem o módulo core_data. */
export async function eventRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // ─── /v1/events ──────────────────────────────────────────────────────────────────────────────
  app.get('/v1/events', { config: MODULE }, async (request, reply) => {
    const query = parseInput(EventsQuery, request.query);
    const locale = localeOf(request, query);
    const tz = query.tz ?? 'UTC';
    const sports = sportScope(request, query.sport);
    const competitions = await competitionScope(request);
    const market = resolveMarket(request, query.market);
    const broadcasts = wantsBroadcasts(request, query.include, market);
    reply.header('content-language', locale);
    return sendCached(request, reply, ctx.cache, {
      ttl: CACHE_TTL.schedule,
      staleSec: STALE_SEC.schedule,
      edgeMicroSec: EDGE_EVENT_MICRO_SEC,
      vary: [
        locale,
        tz,
        `market:${market ?? ''}`,
        ...(sports ?? []),
        ...stakesVary(query.stakes),
        ...(broadcasts ? ['include:broadcasts'] : []),
      ],
      load: async () => {
        const bctx = buildCtx(ctx, locale, tz, query.stakes);
        const win = scheduleWindow(query, tz, bctx.now);
        assertWindow(win.start, win.end);
        const page = await eventPage(
          bctx,
          {
            start: win.start,
            end: win.end,
            sport: query.sport,
            sports,
            competitions,
            competition: query.competition,
            team: query.team,
            country: query.country,
            status: query.status,
            importanceMin: query.importance_min,
            relevanceMin: query.relevance_min,
          },
          { order: query.order, limit: query.limit, cursor: query.cursor },
          market,
        );
        if (!broadcasts || !market) return page;
        const tags = await addBroadcasts(ctx, bctx.db, page.body.data, market);
        return {
          ...page,
          tags: [...page.tags, ...tags],
          ttl: Math.min(page.ttl, CACHE_TTL.whereToWatch),
        };
      },
    });
  });

  // ─── /v1/events/live ─────────────────────────────────────────────────────────────────────────
  app.get('/v1/events/live', { config: MODULE }, async (request, reply) => {
    const query = parseInput(LiveEventsQuery, request.query);
    const locale = localeOf(request, query);
    const tz = query.tz ?? 'UTC';
    const sports = sportScope(request, query.sport);
    const competitions = await competitionScope(request);
    const market = resolveMarket(request, query.market);
    const broadcasts = wantsBroadcasts(request, query.include, market);
    reply.header('content-language', locale);
    return sendCached(request, reply, ctx.cache, {
      ttl: CACHE_TTL.live,
      staleSec: STALE_SEC.live,
      edgeMicroSec: EDGE_LIVE_MICRO_SEC,
      vary: [
        locale,
        tz,
        `market:${market ?? ''}`,
        ...(sports ?? []),
        ...stakesVary(query.stakes),
        ...(broadcasts ? ['include:broadcasts'] : []),
      ],
      load: async () => {
        const bctx = buildCtx(ctx, locale, tz, query.stakes);
        const rows = await bctx.db
          .select({ id: event.id })
          .from(event)
          .where(
            and(
              ...filterConds({
                sport: query.sport,
                sports,
                competitions,
                competition: query.competition,
                country: query.country,
                status: IN_PLAY,
              }),
              actuallyLiveCond(bctx.now),
            ),
          )
          .orderBy(desc(event.importance), asc(event.startsAt), asc(event.id))
          .limit(500);
        const data = (
          await buildEvents(
            bctx,
            rows.map((r) => r.id),
          )
        ).map((b) => b.dto);
        await applyRelevance(bctx, data, market);
        const extra = broadcasts && market ? await addBroadcasts(ctx, bctx.db, data, market) : [];
        return { body: { data }, tags: ['event', ...data.map((e) => `event:${e.id}`), ...extra] };
      },
    });
  });

  // ─── /v1/events/:id e /v1/events/:id.ics ─────────────────────────────────────────────────────
  app.get('/v1/events/:id', { config: MODULE }, async (request, reply) => {
    const raw = (request.params as { id?: string }).id ?? '';
    const ics = raw.toLowerCase().endsWith('.ics');
    const params = parseInput(EventParams, { id: ics ? raw.slice(0, -4) : raw });
    const query = parseInput(EventQuery, request.query);
    const locale = localeOf(request, query);
    const tz = query.tz ?? 'UTC';
    const market = ics ? null : resolveMarket(request, query.market);
    // relevância em todos os mercados ativos (config/geo + plano do tenant)
    const markets = ics ? [] : activeMarkets(request);
    // resumo do cenário/resumo de IA só para quem contratou live_intelligence (a resposta varia por isso)
    const withContext = !ics && !!request.tenant?.modules.includes('live_intelligence');
    reply.header('content-language', locale);
    return sendCached(request, reply, ctx.cache, {
      ttl: ics ? CACHE_TTL.schedule : CACHE_TTL.standings,
      staleSec: STALE_SEC.live,
      ...(ics ? {} : { edgeMicroSec: EDGE_EVENT_MICRO_SEC }),
      vary: [
        locale,
        ics ? 'ics' : tz,
        ...(market ? [`market:${market}`] : []),
        ...(markets.length ? [`markets:${markets.join(',')}`] : []),
        ...(withContext ? ['context'] : []),
        ...stakesVary(query.stakes),
      ],
      check: sportCheck(request),
      load: async () => {
        const bctx = buildCtx(ctx, locale, tz, query.stakes);
        const [built] = await buildEvents(bctx, [params.id]);
        if (!built) throw problems.notFound('Event');
        const e = built.dto;
        if (!ics) await applyRelevanceByMarket(bctx, [e], markets, market);
        const tags = [`event:${e.id}`, ...(e.competition ? [`competition:${e.competition.id}`] : [])];
        if (!ics) {
          if (withContext) {
            e.context = await eventContextSummary(bctx.db, e.id, locale, tz);
            tags.push(`event_context:${e.id}`);
          }
          return {
            body: e,
            tags,
            ttl: eventsTtl([e], bctx.now, CACHE_TTL.standings),
            meta: { sport: e.sport },
          };
        }
        const head = await eventHead(bctx.db, e.id);
        const [v] = e.venue
          ? await bctx.db
              .select({ name: venue.name, city: venue.city, curated: venue.curated })
              .from(venue)
              .where(eq(venue.id, e.venue.id))
          : [];
        const names = e.participants.map((p) => p.name);
        const title = names.length === 2 ? `${names[0]} × ${names[1]}` : (e.competition?.name ?? e.sport);
        const body = buildIcs(
          [
            {
              uid: `${e.id}@galaxiesports.com`,
              start: head.startsAt,
              end: head.endsAtExpected,
              summary: e.competition && names.length === 2 ? `${title} · ${e.competition.name}` : title,
              description:
                [e.competition?.name, e.stage?.name, e.derby?.name].filter(Boolean).join(' · ') || null,
              location: v ? Object.values(venueDisplay(v)).filter(Boolean).join(', ') : null,
              status:
                e.status === 'cancelled' || e.status === 'abandoned'
                  ? 'CANCELLED'
                  : e.status === 'postponed'
                    ? 'TENTATIVE'
                    : 'CONFIRMED',
              updatedAt: head.updatedAt,
              categories: [e.sport],
            },
          ],
          { now: head.updatedAt },
        );
        return {
          body,
          tags,
          contentType: 'text/calendar; charset=utf-8',
          headers: { 'content-disposition': `attachment; filename="${e.id}.ics"` },
          meta: { sport: e.sport },
        };
      },
    });
  });

  // ─── /v1/events/:id/timeline · lineups · stats ───────────────────────────────────────────────
  const detailRoute = (
    path: string,
    build: (ev: { id: string; sport: string }, locale: string) => Promise<unknown>,
    liveTtl: number,
    /** Partes a mais da chave do cache (ex.: a versão das frases do lance a lance). */
    extraVary?: () => Promise<string[]>,
  ) =>
    app.get(path, { config: MODULE }, async (request, reply) => {
      const params = parseInput(EventParams, request.params);
      const query = parseInput(LocaleQuery, request.query);
      const locale = localeOf(request, query);
      reply.header('content-language', locale);
      const extra = extraVary ? await extraVary() : [];
      return sendCached(request, reply, ctx.cache, {
        ttl: CACHE_TTL.standings,
        edgeMicroSec: EDGE_EVENT_MICRO_SEC,
        vary: [locale, ...extra],
        check: sportCheck(request),
        load: async () => {
          const db = requireDb(ctx);
          const head = await eventHead(db, params.id);
          const live = IN_PLAY.includes(head.status) || head.status === 'starting';
          return {
            body: await build(head, locale),
            tags: [`event:${head.id}`],
            ttl: live ? liveTtl : head.status === 'finished' ? CACHE_TTL.standings : CACHE_TTL.schedule,
            meta: { sport: head.sport },
          };
        },
      });
    });

  detailRoute(
    '/v1/events/:id/timeline',
    (ev, locale) =>
      buildTimeline(
        requireDb(ctx),
        ev,
        ctx.assetsBaseUrl,
        ctx.now(),
        ctx.logos.enabled(),
        teamNameOptions(ctx, locale),
        locale,
      ),
    CACHE_TTL.live,
    // frases editadas em Ajustes (#1167): a versão entra na chave para o jogo encerrado também trocar a frase
    async () => (ctx.db ? [`narr:${(await loadNarrationOverrides(ctx.db)).stamp}`] : []),
  );
  detailRoute(
    '/v1/events/:id/lineups',
    (ev, locale) =>
      buildLineups(requireDb(ctx), ev, ctx.assetsBaseUrl, ctx.logos.enabled(), teamNameOptions(ctx, locale)),
    60,
  );
  detailRoute(
    '/v1/events/:id/stats',
    (ev, locale) =>
      buildStats(
        requireDb(ctx),
        ev,
        ctx.assetsBaseUrl,
        locale,
        ctx.logos.enabled(),
        teamNameOptions(ctx, locale),
      ),
    30,
  );

  // ─── /v1/events/:id/card (MMA) ───────────────────────────────────────────────────────────────
  app.get('/v1/events/:id/card', { config: MODULE }, async (request, reply) => {
    const params = parseInput(EventParams, request.params);
    const query = parseInput(LocaleQuery, request.query);
    const locale = localeOf(request, query);
    const tz = query.tz ?? 'UTC';
    reply.header('content-language', locale);
    return sendCached(request, reply, ctx.cache, {
      ttl: CACHE_TTL.standings,
      vary: [locale, tz],
      check: sportCheck(request),
      load: async () => {
        const bctx = buildCtx(ctx, locale, tz);
        const db = bctx.db;
        const head = await eventHead(db, params.id);
        const [card] =
          head.sport === 'mma'
            ? await db
                .select({ id: stage.id, name: stage.name, label: stage.providerLabel })
                .from(event)
                .innerJoin(stage, eq(stage.id, event.stageId))
                .where(and(eq(event.id, head.id), eq(stage.kind, 'fight_card')))
            : [];
        if (!card) throw problems.notFound('Card');
        const rows = await db
          .select({ id: event.id, startsAt: event.startsAt })
          .from(event)
          .where(eq(event.stageId, card.id))
          .orderBy(desc(event.startsAt), desc(event.id));
        const fights = (
          await buildEvents(
            bctx,
            rows.map((r) => r.id),
          )
        )
          .map((b) => b.dto)
          // ordem de exibição; dentro do segmento, o bloco mais tardio primeiro (a ordem da consulta)
          .sort((a, b) => fightRank(a.fight) - fightRank(b.fight));
        const times = rows.map((r) => r.startsAt.getTime());
        return {
          body: {
            card: {
              id: card.id,
              name: pickText(card.name as Record<string, string>, locale, card.label ?? '')!,
              starts_at: formatInstant(new Date(Math.min(...times)), tz),
              ends_at: formatInstant(new Date(Math.max(...times)), tz),
            },
            fights,
          },
          tags: ['event', `event:${head.id}`, ...fights.map((f) => `event:${f.id}`)],
          ttl: eventsTtl(fights, bctx.now, CACHE_TTL.standings),
          meta: { sport: head.sport },
        };
      },
    });
  });

  // ─── /v1/events/:id/h2h ──────────────────────────────────────────────────────────────────────
  app.get('/v1/events/:id/h2h', { config: MODULE }, async (request, reply) => {
    const params = parseInput(EventParams, request.params);
    const query = parseInput(H2hQuery, request.query);
    const locale = localeOf(request, query);
    const tz = query.tz ?? 'UTC';
    reply.header('content-language', locale);
    return sendCached(request, reply, ctx.cache, {
      ttl: CACHE_TTL.standings,
      vary: [locale, tz],
      check: sportCheck(request),
      load: async () => {
        const bctx = buildCtx(ctx, locale, tz);
        const db = bctx.db;
        const head = await eventHead(db, params.id);
        const parts = await db
          .select({
            id: participant.id,
            name: participant.name,
            side: eventParticipant.side,
            logoKey: asset.storageKey,
            logoUrl: asset.sourceUrl,
            logoPalette: asset.palette,
          })
          .from(eventParticipant)
          .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
          .leftJoin(asset, eq(asset.id, teamLogoId(ctx.logos.enabled())))
          .where(eq(eventParticipant.eventId, head.id))
          .orderBy(
            sql`case ${eventParticipant.side} when 'home' then 0 when 'corner_red' then 0 when 'away' then 1 when 'corner_blue' then 1 else 2 end`,
          );
        const names = await loadTeamNames(
          db,
          parts.map((p) => p.id),
          teamNameOptions(ctx, locale),
        );
        const body: HeadToHead = {
          event_id: head.id,
          participants: parts.map((p) => ({
            id: p.id,
            ...names.of(p.id, p.name),
            logo: assetUrl(ctx.assetsBaseUrl, p.logoKey, p.logoUrl),
            colors: teamColors(p.logoPalette),
          })),
          summary: {
            scope: 'database',
            since: null,
            played: 0,
            draws: 0,
            teams: parts.map((p) => ({ id: p.id, wins: 0, goals: 0 })),
          },
          all_time: null,
          events: [],
        };
        if (parts.length === 2) {
          const [a, b] = [parts[0]!.id, parts[1]!.id];
          const history = await db
            .select({
              id: event.id,
              startsAt: event.startsAt,
              score: event.score,
              participantId: eventParticipant.participantId,
              side: eventParticipant.side,
              result: eventParticipant.result,
            })
            .from(event)
            .innerJoin(eventParticipant, eq(eventParticipant.eventId, event.id))
            .where(
              and(
                eq(event.status, 'finished'),
                // o jogo da página entra quando já terminou (senão a barra contradiz o próprio placar);
                // antes disso o confronto direto é só o histórico anterior
                ...(head.status === 'finished' ? [] : [ne(event.id, head.id)]),
                inArray(eventParticipant.participantId, [a, b]),
                sql`exists (select 1 from core.event_participant x where x.event_id = ${event.id} and x.participant_id = ${a}::uuid)`,
                sql`exists (select 1 from core.event_participant y where y.event_id = ${event.id} and y.participant_id = ${b}::uuid)`,
              ),
            )
            .orderBy(desc(event.startsAt), asc(event.id));
          const order: string[] = [];
          const goals = new Map<string, Map<string, number>>();
          // lutas (MMA) não têm placar: o vencedor vale como 1 × 0
          const winners = new Map<string, Map<string, boolean>>();
          const startedAt = new Map<string, Date>();
          for (const h of history) {
            if (!goals.has(h.id)) {
              startedAt.set(h.id, h.startsAt);
              goals.set(h.id, new Map());
              winners.set(h.id, new Map());
              order.push(h.id);
            }
            const g = h.side === 'home' ? h.score?.home : h.side === 'away' ? h.score?.away : null;
            if (g != null) goals.get(h.id)!.set(h.participantId, g);
            const w = (h.result as { winner?: unknown } | null)?.winner;
            if (typeof w === 'boolean') winners.get(h.id)!.set(h.participantId, w);
          }
          const stats = new Map(body.summary.teams.map((t) => [t.id, t]));
          const counted: string[] = [];
          for (const id of order) {
            const g = goals.get(id)!;
            const w = winners.get(id)!;
            if (head.sport === 'mma' && w.has(a) && w.has(b)) {
              body.summary.played += 1;
              counted.push(id);
              if (w.get(a) === w.get(b)) body.summary.draws += 1;
              else stats.get(w.get(a) ? a : b)!.wins += 1;
              continue;
            }
            const ga = g.get(a);
            const gb = g.get(b);
            if (ga === undefined || gb === undefined) continue;
            body.summary.played += 1;
            counted.push(id);
            stats.get(a)!.goals += ga;
            stats.get(b)!.goals += gb;
            if (ga === gb) body.summary.draws += 1;
            else stats.get(ga > gb ? a : b)!.wins += 1;
          }
          const oldest = counted.at(-1);
          if (oldest) body.summary.since = Number(formatInstant(startedAt.get(oldest)!, tz).slice(0, 4));
          body.all_time = await pairAllTime(db, a, b, locale, effectiveMinReview(ctx, undefined));
          body.events = (await buildEvents(bctx, order.slice(0, query.limit))).map((x) => x.dto);
        }
        return {
          body,
          // o histórico geral vem da base semântica: decisão do painel sobre clássico ou par purga aqui
          tags: [`event:${head.id}`, 'event', 'derby', 'head_to_head'],
          ttl: CACHE_TTL.standings,
          meta: { sport: head.sport },
        };
      },
    });
  });
}
