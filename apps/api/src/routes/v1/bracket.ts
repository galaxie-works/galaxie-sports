import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { BracketParams, LocaleQuery } from '@galaxie/contracts';
import { competition, season } from '@galaxie/db';
import { sendCached } from '../../cache/http.js';
import { CACHE_TTL, STALE_SEC } from '../../cache/policy.js';
import { requireDb, type AppContext } from '../../context.js';
import { problems } from '../../errors.js';
import { parseInput, UUID_RE } from '../../util.js';
import { eventsTtl } from '../../events/builder.js';
import { loadSeasonBracket } from '../../competitions/bracket-load.js';
import { localeOf, sportCheck } from './events.js';
import { sportPreferenceOrder } from '../../sport-order.js';

const MODULE = { module: 'core_data' } as const;

/**
 * Chaveamento do mata-mata da temporada (#829): `GET /v1/competitions/{id}/seasons/{season}/bracket`.
 * Fases de mata-mata com os confrontos (ida e volta, jogo único ou série), agregado, pênaltis e vencedor,
 * na ordem do chaveamento. Cache como a agenda: curto com jogo ao vivo ou perto de começar (`eventsTtl`),
 * até 1 h sem jogo por perto; purgado por `competition:<id>` e `event`.
 */
export async function bracketRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/v1/competitions/:id/seasons/:season/bracket', { config: MODULE }, async (request, reply) => {
    const params = parseInput(BracketParams, request.params);
    const query = parseInput(LocaleQuery, request.query);
    const locale = localeOf(request, query);
    const tz = query.tz ?? 'UTC';
    reply.header('content-language', locale);
    return sendCached(request, reply, ctx.cache, {
      ttl: CACHE_TTL.standings,
      staleSec: STALE_SEC.standings,
      vary: [locale, tz],
      check: sportCheck(request),
      load: async () => {
        const db = requireDb(ctx);
        const [c] = await db
          .select({ id: competition.id, slug: competition.slug, sport: competition.sport })
          .from(competition)
          .where(UUID_RE.test(params.id) ? eq(competition.id, params.id) : eq(competition.slug, params.id))
          .orderBy(sportPreferenceOrder(competition.sport, request.tenant?.sports))
          .limit(1);
        if (!c) throw problems.notFound('Competition');
        const [s] = await db
          .select()
          .from(season)
          .where(
            and(
              eq(season.competitionId, c.id),
              params.season === 'current' ? eq(season.current, true) : eq(season.year, Number(params.season)),
            ),
          )
          .orderBy(desc(season.year))
          .limit(1);
        if (!s) throw problems.notFound('Season');

        const { body, matches } = await loadSeasonBracket(ctx, { competition: c, season: s }, locale, tz);
        const asEvents = matches.map((m) => ({ status: m.status, starts_at: m.startsAt.toISOString() }));
        return {
          body,
          tags: [`competition:${c.id}`, `standing:${s.id}`, 'event'],
          ttl: eventsTtl(asEvents, ctx.now(), CACHE_TTL.standings),
          meta: { sport: c.sport },
        };
      },
    });
  });
}
