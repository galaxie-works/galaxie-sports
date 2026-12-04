import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TenantContext } from '../auth/authenticator.js';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Database } from '@galaxie/db';
import {
  coverageCacheKey,
  coversCompetition,
  loadCatalog,
  type Catalog,
  type CompetitionFacts,
  type CoverageScope,
  type InternationalScope,
} from '@galaxie/billing';
import { loadGeoConfig, type GeoConfig } from '@galaxie/geo';
import { problems } from '../errors.js';
import { UUID_RE } from '../util.js';

/**
 * Guarda da cobertura por pacotes (#1763, fase 2): de quais competições o tenant recebe dados. O escopo vem dos direitos
 * (`Entitlements.coverage`, no `TenantContext`); aqui ele vira ids de competição, uma vez por combinação de pacotes e
 * países (poucas combinações), com a lista de competições lida do banco a cada `FACTS_TTL_MS`.
 *
 * Tenant sem cobertura definida (null) ou com tudo: nada muda (sem filtro, sem 403, sem chave a mais no cache).
 */

/** Por quanto tempo a lista de competições (e o que se sabe delas) fica na memória. */
export const FACTS_TTL_MS = 10 * 60_000;

type Competition = CompetitionFacts & { id: string };

export interface CompetitionCoverageIndex {
  /** Ids das competições cobertas; null = todas. */
  idsFor(scope: CoverageScope | null | undefined): Promise<ReadonlySet<string> | null>;
  /** Id de uma competição por id ou slug (no esporte, quando dado); null = não existe. */
  resolveId(idOrSlug: string, sport?: string): Promise<string | null>;
  /** Competição do evento; null = evento inexistente ou sem competição. */
  eventCompetitionId(eventId: string): Promise<string | null>;
  /** Esportes e países de liga com alguma competição coberta (menu de navegação); null = todos. */
  coveredMap(
    scope: CoverageScope | null | undefined,
  ): Promise<{ sports: ReadonlySet<string>; countries: ReadonlySet<string> } | null>;
}

/** Lê do banco e do config/geo o que a guarda precisa saber de cada competição. */
async function loadFacts(db: Database, geo: GeoConfig): Promise<Competition[]> {
  const rows = await db.execute<{
    id: string;
    sport: string;
    slug: string;
    country_code: string | null;
  }>(sql`select id, sport, slug, country_code from core.competition`);
  return rows.map((r) => {
    const entry = geo.scopeEntries(r.sport).find((e) => e.slug === r.slug);
    return {
      id: r.id,
      sport: r.sport,
      slug: r.slug,
      countryCode: r.country_code,
      scope: (entry?.scope as InternationalScope | undefined) ?? null,
      confederations: entry?.confederations ?? [],
      countries: entry?.countries ?? [],
    };
  });
}

/**
 * Índice padrão: competições do banco + escopos de `config/geo/competition-scope.yaml` + confederação de cada país
 * (`config/geo/confederations.yaml`). A combinação de pacotes vira um conjunto de ids, guardado até a lista mudar.
 */
export function competitionCoverageIndex(
  db: Database,
  opts: { catalog?: Catalog; geo?: GeoConfig; now?: () => number; ttlMs?: number } = {},
): CompetitionCoverageIndex {
  let catalog = opts.catalog;
  let geo = opts.geo;
  const now = opts.now ?? Date.now;
  const ttl = opts.ttlMs ?? FACTS_TTL_MS;
  let facts: { at: number; value: Promise<Competition[]> } | null = null;
  let sets = new Map<string, ReadonlySet<string>>();
  const eventMemo = new Map<string, string>();

  const current = (): Promise<Competition[]> => {
    const t = now();
    if (facts && t - facts.at < ttl) return facts.value;
    geo ??= loadGeoConfig();
    const value = loadFacts(db, geo);
    // falha não fica guardada: a próxima requisição tenta de novo
    value.catch(() => {
      if (facts?.value === value) facts = null;
    });
    facts = { at: t, value };
    sets = new Map();
    return value;
  };

  return {
    async idsFor(scope) {
      if (!scope || scope.all) return null;
      const list = await current();
      const key = coverageCacheKey(scope);
      const hit = sets.get(key);
      if (hit) return hit;
      catalog ??= loadCatalog();
      const confederationOf = (code: string) => geo!.country(code)?.confederation ?? null;
      const ids = new Set(
        list.filter((c) => coversCompetition(catalog!, scope, c, confederationOf)).map((c) => c.id),
      );
      if (sets.size > 500) sets.clear();
      sets.set(key, ids);
      return ids;
    },
    async coveredMap(scope) {
      const ids = await this.idsFor(scope);
      if (!ids) return null;
      const list = await current();
      const sports = new Set<string>();
      const countries = new Set<string>();
      for (const c of list) {
        if (!ids.has(c.id)) continue;
        sports.add(c.sport);
        if (c.countryCode && c.countryCode !== 'WORLD') countries.add(c.countryCode);
      }
      return { sports, countries };
    },
    async eventCompetitionId(eventId) {
      if (!UUID_RE.test(eventId)) return null;
      const hit = eventMemo.get(eventId);
      if (hit !== undefined) return hit;
      const rows = await db.execute<{ competition_id: string | null }>(
        sql`select competition_id from core.event where id = ${eventId}::uuid`,
      );
      const value = rows[0]?.competition_id ?? null;
      // a competição de um evento não muda: memória simples, esvaziada quando enche (inexistente não fica guardado)
      if (eventMemo.size > 50_000) eventMemo.clear();
      if (value) eventMemo.set(eventId, value);
      return value;
    },
    async resolveId(idOrSlug, sport) {
      const list = await current();
      const found = UUID_RE.test(idOrSlug)
        ? list.find((c) => c.id === idOrSlug)
        : list.find((c) => c.slug === idOrSlug && (!sport || c.sport === sport));
      return found?.id ?? null;
    },
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Guarda da cobertura por pacotes (#1763); ausente sem banco (nada é filtrado). */
    competitionCoverage?: CompetitionCoverageIndex;
  }
}

/** A cobertura do tenant restringe alguma coisa? (null e `all` não) */
export function hasCoverageLimit(request: FastifyRequest): boolean {
  const c = request.tenant?.coverage;
  return Boolean(c && !c.all);
}

/**
 * Competições visíveis para o tenant, no molde de `sportScope`: null = todas (sem cobertura definida ou com tudo).
 * Listas filtram por aqui e o que está fora some do resultado, sem erro.
 */
export async function competitionScope(request: FastifyRequest): Promise<string[] | null> {
  if (!hasCoverageLimit(request)) return null;
  const index = request.server.competitionCoverage;
  if (!index) return null;
  const ids = await index.idsFor(request.tenant!.coverage);
  return ids ? [...ids] : null;
}

/**
 * Rota de um item (competição, ou o que pertence a uma): fora da cobertura → 403 COMPETITION_NOT_IN_PLAN. Competição
 * inexistente passa (a rota responde o 404 dela).
 */
export async function assertCompetition(
  request: FastifyRequest,
  idOrSlug: string,
  sport?: string,
): Promise<void> {
  if (!hasCoverageLimit(request)) return;
  const index = request.server.competitionCoverage;
  if (!index) return;
  const id = await index.resolveId(idOrSlug, sport);
  if (!id) return;
  const ids = await index.idsFor(request.tenant!.coverage);
  if (ids && !ids.has(id)) throw problems.competitionNotInPlan(idOrSlug);
}

/** Parte do `vary` do cache para a cobertura: vazio para quem vê tudo (a chave de hoje não muda). */
export function coverageVary(request: FastifyRequest): string | null {
  return hasCoverageLimit(request) ? `cov:${coverageCacheKey(request.tenant!.coverage!)}` : null;
}

/** Rotas de um item cuja competição se lê do parâmetro `:id` (a competição) ou do evento `:id`. */
const COMPETITION_ITEM_ROUTE = /^\/v1\/competitions\/:id(\/|$)/;
const EVENT_ITEM_ROUTE = /^\/v1\/events\/:id(\/|$)/;

/**
 * Guarda das rotas de um item (hook `preHandler` do servidor): `/v1/competitions/:id/...` e `/v1/events/:id/...` fora
 * da cobertura respondem 403 COMPETITION_NOT_IN_PLAN. As listas filtram com `competitionScope`.
 */
export async function guardCoverageItem(request: FastifyRequest): Promise<void> {
  if (!hasCoverageLimit(request)) return;
  const index = request.server.competitionCoverage;
  const route = request.routeOptions?.url ?? '';
  const id = (request.params as { id?: unknown } | undefined)?.id;
  if (!index || typeof id !== 'string') return;
  if (COMPETITION_ITEM_ROUTE.test(route)) return assertCompetition(request, id);
  if (EVENT_ITEM_ROUTE.test(route)) {
    const competitionId = await index.eventCompetitionId(id.replace(/\.ics$/i, ''));
    if (!competitionId) return;
    const ids = await index.idsFor(request.tenant!.coverage);
    if (ids && !ids.has(competitionId)) throw problems.competitionNotInPlan(competitionId);
  }
}

/**
 * O time (`core.participant`) joga alguma das competições cobertas? Pelo calendário: existe evento dele numa delas. Só
 * entra na consulta de quem tem recorte de cobertura.
 */
export function teamInCompetitionsCond(
  participantId: SQL | AnyColumn,
  competitionIds: readonly string[],
): SQL {
  return sql`exists (select 1 from core.event_participant ep join core.event e on e.id = ep.event_id
                     where ep.participant_id = ${participantId}
                       and e.competition_id = any(${competitionIds as string[]}::uuid[]))`;
}

/**
 * Corta da busca o que está fora da cobertura (#1763): competição fora do recorte, jogo de competição fora e time que
 * não joga nenhuma competição coberta. Pessoas, estádios e países ficam (cadastro, não dado de competição). Uma ida
 * ao banco por tipo, só com os ids da página.
 */
export async function filterSearchHits<H extends { result: { type: string; id: string } }>(
  db: Database,
  hits: H[],
  covered: readonly string[] | null,
): Promise<H[]> {
  if (!covered) return hits;
  const set = new Set(covered);
  const ids = (type: string) => hits.filter((h) => h.result.type === type).map((h) => h.result.id);
  const eventIds = ids('event');
  const teamIds = ids('team');
  const [eventRows, teamRows] = await Promise.all([
    eventIds.length
      ? db.execute<{ id: string }>(
          sql`select id from core.event where id = any(${eventIds}::uuid[])
                and competition_id = any(${covered as string[]}::uuid[])`,
        )
      : Promise.resolve([] as { id: string }[]),
    teamIds.length
      ? db.execute<{ id: string }>(
          sql`select p.id from core.participant p where p.id = any(${teamIds}::uuid[])
                and ${teamInCompetitionsCond(sql`p.id`, covered)}`,
        )
      : Promise.resolve([] as { id: string }[]),
  ]);
  const okEvents = new Set([...eventRows].map((r) => r.id));
  const okTeams = new Set([...teamRows].map((r) => r.id));
  return hits.filter((h) => {
    if (h.result.type === 'competition') return set.has(h.result.id);
    if (h.result.type === 'event') return okEvents.has(h.result.id);
    if (h.result.type === 'team') return okTeams.has(h.result.id);
    return true;
  });
}

/** Conjunto das competições cobertas do contexto (SSE, que vive além da requisição); null = todas. */
export async function coveredSetFor(
  server: FastifyInstance,
  ctx: Pick<TenantContext, 'coverage'>,
): Promise<ReadonlySet<string> | null> {
  const c = ctx.coverage;
  if (!c || c.all || !server.competitionCoverage) return null;
  return server.competitionCoverage.idsFor(c);
}
