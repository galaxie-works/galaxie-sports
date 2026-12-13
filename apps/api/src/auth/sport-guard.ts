import type { FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Database } from '@galaxie/db';
import { problems } from '../errors.js';
import { UUID_RE } from '../util.js';
import { assertSport, type TenantContext } from './authenticator.js';

/**
 * Esportes do plano nas rotas de dado esportivo (#2000). Só age para o tenant com esportes contratados (lista vazia = todos,
 * nada muda nem custa nada). Hook `preHandler` do servidor, antes do cache da resposta:
 *
 * - `?sport=` fora do plano: 403 em qualquer rota `/v1` (menos o multiesporte, onde é a modalidade dos Jogos);
 * - rota de um item cujo esporte se lê do recurso: `/v1/competitions/:id…`, `/v1/teams/:id…`, `/v1/events/:id…` e
 *   `?event_id=` (transmissões);
 * - rota de um esporte fixo: `/v1/sports/<esporte>/…` e `/v1/equestrian/…`.
 *
 * As listas filtram pelos esportes do plano (`sportScope`); a chave do cache leva os esportes do tenant (`cacheKeyFor`).
 */

type Table = 'competition' | 'participant' | 'event';

/** Rota de um item → parâmetro e tabela de onde sai o esporte do recurso. */
const ITEM_ROUTES: { route: RegExp; param: string; table: Table; slug: boolean }[] = [
  { route: /^\/v1\/competitions\/:id(\/|$)/, param: 'id', table: 'competition', slug: true },
  { route: /^\/v1\/teams\/:id(\/|$)/, param: 'id', table: 'participant', slug: false },
  { route: /^\/v1\/events\/:id(\/|$)/, param: 'id', table: 'event', slug: false },
  { route: /^\/v1\/events\/:eventId(\/|$)/, param: 'eventId', table: 'event', slug: false },
];

/** Parâmetros de query que apontam um recurso (`/v1/broadcasts?event_id=`). */
const QUERY_ITEMS: { name: string; table: Table }[] = [{ name: 'event_id', table: 'event' }];

/** Rota de um esporte fixo → o esporte (do caminho ou fixo). */
const FIXED_SPORT_ROUTES: { route: RegExp; sport: (m: RegExpExecArray) => string }[] = [
  // `/v1/sports` (a lista) não entra: só o que vem depois de um esporte no caminho
  { route: /^\/v1\/sports\/([a-z0-9-]+)\//, sport: (m) => m[1]! },
  { route: /^\/v1\/equestrian(\/|$)/, sport: () => 'equestrian' },
];

const MULTISPORT_ROUTE = /^\/v1\/multisport(\/|$)/;

/** A rota está coberta pela guarda (item ou esporte fixo)? Usado pelo teste que percorre o registro de rotas. */
export function sportGuardCovers(route: string): boolean {
  return ITEM_ROUTES.some((r) => r.route.test(route)) || FIXED_SPORT_ROUTES.some((r) => r.route.test(route));
}

/** Esportes dos recursos com este id (ou slug, na competição: o slug se repete entre esportes). */
async function resourceSports(db: Database, table: Table, id: string, slug: boolean): Promise<string[]> {
  const isUuid = UUID_RE.test(id);
  if (!isUuid && !slug) return [];
  const rel = sql.raw(`core.${table}`);
  const rows = await db.execute<{ sport: string }>(
    isUuid
      ? sql`select sport from ${rel} where id = ${id}::uuid`
      : sql`select sport from ${rel} where slug = ${id}`,
  );
  return [...rows].map((r) => r.sport);
}

/**
 * O recurso é de um esporte do plano? Inexistente passa (a rota responde o 404 dela); slug repetido entre esportes: basta
 * um do plano. Também para as rotas que só descobrem o recurso no handler (`/v1/broadcasts/:id`).
 */
export async function assertResourceSport(
  db: Database,
  tenant: Pick<TenantContext, 'sports'>,
  table: Table,
  id: string,
  slug = false,
): Promise<void> {
  if (!tenant.sports.length) return;
  const sports = await resourceSports(db, table, id, slug);
  if (sports.length && !sports.some((s) => tenant.sports.includes(s)))
    throw problems.sportNotInPlan(sports[0]!);
}

/** Valores de `?sport=` (string, lista separada por vírgula ou repetida). */
function requestedSports(query: unknown): string[] {
  const raw = (query as { sport?: unknown } | undefined)?.sport;
  const values = Array.isArray(raw) ? raw : [raw];
  return values
    .filter((v): v is string => typeof v === 'string')
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
}

export function sportGuard(db: Database) {
  return async function guardSport(request: FastifyRequest): Promise<void> {
    const tenant = request.tenant;
    if (!tenant || !tenant.sports.length) return;
    const route = request.routeOptions?.url ?? '';
    if (!route.startsWith('/v1/')) return;

    // no multiesporte, `?sport=` é a modalidade dos Jogos (código da disciplina), não um esporte do catálogo
    if (!MULTISPORT_ROUTE.test(route)) for (const s of requestedSports(request.query)) assertSport(tenant, s);

    for (const { route: re, sport } of FIXED_SPORT_ROUTES) {
      const m = re.exec(route);
      if (m) assertSport(tenant, sport(m));
    }

    const params = (request.params ?? {}) as Record<string, unknown>;
    const item = ITEM_ROUTES.find((r) => r.route.test(route));
    const id = item ? params[item.param] : undefined;
    if (item && typeof id === 'string')
      await assertResourceSport(db, tenant, item.table, id.replace(/\.ics$/i, ''), item.slug);

    const query = (request.query ?? {}) as Record<string, unknown>;
    for (const q of QUERY_ITEMS) {
      const v = query[q.name];
      if (typeof v === 'string') await assertResourceSport(db, tenant, q.table, v);
    }
  };
}
