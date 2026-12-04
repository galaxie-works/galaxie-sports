import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Database } from '@galaxie/db';
import { loadCatalog, type CoverageScope } from '@galaxie/billing';
import { loadGeoConfig } from '@galaxie/geo';
import { cacheKeyFor } from '../cache/http.js';
import { ProblemError } from '../errors.js';
import type { RealtimeChange } from '@galaxie/contracts';
import { scopeChange } from '../realtime/changes.js';
import {
  assertCompetition,
  competitionCoverageIndex,
  competitionScope,
  coverageVary,
  guardCoverageItem,
  type CompetitionCoverageIndex,
} from './scope.js';

const BRA = '00000000-0000-7000-8000-000000000001';
const PAULISTA = '00000000-0000-7000-8000-000000000002';
const LIBERTADORES = '00000000-0000-7000-8000-000000000003';
const PREMIER = '00000000-0000-7000-8000-000000000004';
const NBA = '00000000-0000-7000-8000-000000000005';
const EVENT_BRA = '00000000-0000-7000-8000-0000000000e1';
const EVENT_PREMIER = '00000000-0000-7000-8000-0000000000e2';

const competitions = [
  { id: BRA, sport: 'football', slug: 'brasileirao-serie-a', country_code: 'BR' },
  { id: PAULISTA, sport: 'football', slug: 'paulista', country_code: 'BR' },
  { id: LIBERTADORES, sport: 'football', slug: 'conmebol-libertadores', country_code: 'WORLD' },
  { id: PREMIER, sport: 'football', slug: 'premier-league', country_code: 'GB-ENG' },
  { id: NBA, sport: 'nba', slug: 'nba', country_code: 'US' },
];
const events: Record<string, string> = { [EVENT_BRA]: BRA, [EVENT_PREMIER]: PREMIER };

/** Banco falso: só as duas leituras que o índice faz. */
function fakeDb(): Database {
  return {
    execute: async (q: { queryChunks?: unknown[] }) => {
      const text = JSON.stringify(q);
      if (text.includes('core.competition')) return competitions;
      const id = Object.keys(events).find((e) => text.includes(e));
      return id ? [{ competition_id: events[id] }] : [];
    },
  } as unknown as Database;
}

const index: CompetitionCoverageIndex = competitionCoverageIndex(fakeDb(), {
  catalog: loadCatalog(),
  geo: loadGeoConfig(),
});

const brOnly: CoverageScope = { all: false, packages: [], countries: ['BR'], competitions: [] };

function req(coverage: CoverageScope | null | undefined, route = '/v1/events', params = {}): FastifyRequest {
  return {
    tenant: coverage === undefined ? null : { coverage },
    server: { competitionCoverage: index },
    routeOptions: { url: route },
    params,
    url: route,
    method: 'GET',
    query: {},
  } as unknown as FastifyRequest;
}

describe('cobertura na API', () => {
  it('tenant sem cobertura definida ou com tudo: sem filtro, sem chave a mais no cache', async () => {
    for (const c of [undefined, null, { ...brOnly, all: true }]) {
      expect(await competitionScope(req(c))).toBeNull();
      expect(coverageVary(req(c))).toBeNull();
      await expect(assertCompetition(req(c), PREMIER)).resolves.toBeUndefined();
    }
    // a chave de cache de quem vê tudo é a mesma de antes da cobertura
    expect(cacheKeyFor(req(null), ['pt-BR'])).toBe(cacheKeyFor(req(undefined), ['pt-BR']));
  });

  it('Core Data com Brasil: liga, estadual e Libertadores; nada da Inglaterra nem da NBA', async () => {
    const ids = await competitionScope(req(brOnly));
    expect(new Set(ids)).toEqual(new Set([BRA, PAULISTA, LIBERTADORES]));
    expect(coverageVary(req(brOnly))).toBe('cov:|BR|');
    expect(cacheKeyFor(req(brOnly), ['pt-BR'])).not.toBe(cacheKeyFor(req(null), ['pt-BR']));
  });

  it('rota de competição fora da cobertura: 403 COMPETITION_NOT_IN_PLAN (por id ou slug)', async () => {
    await expect(assertCompetition(req(brOnly), BRA)).resolves.toBeUndefined();
    await expect(assertCompetition(req(brOnly), 'premier-league')).rejects.toMatchObject({
      status: 403,
      code: 'COMPETITION_NOT_IN_PLAN',
    });
    // competição que não existe segue para o 404 da rota
    await expect(assertCompetition(req(brOnly), 'nao-existe')).resolves.toBeUndefined();
  });

  it('hook das rotas de item: competição e evento (com .ics)', async () => {
    await expect(
      guardCoverageItem(req(brOnly, '/v1/competitions/:id/seasons/:season/standings', { id: PREMIER })),
    ).rejects.toBeInstanceOf(ProblemError);
    await expect(
      guardCoverageItem(req(brOnly, '/v1/events/:id', { id: EVENT_BRA })),
    ).resolves.toBeUndefined();
    await expect(
      guardCoverageItem(req(brOnly, '/v1/events/:id', { id: `${EVENT_PREMIER}.ics` })),
    ).rejects.toMatchObject({ code: 'COMPETITION_NOT_IN_PLAN' });
    // outras rotas não passam pela guarda
    await expect(guardCoverageItem(req(brOnly, '/v1/teams/:id', { id: PREMIER }))).resolves.toBeUndefined();
  });

  it('tempo real: mudança de competição fora não sai; sem competição sai', () => {
    const base = {
      id: 1,
      topic: 'event.status_changed',
      event_id: EVENT_PREMIER,
      sport: 'football',
      data: {},
      occurred_at: '2026-12-04T00:00:00Z',
    } as unknown as RealtimeChange;
    const tenant = { modules: ['core_data'] as const, markets: [], sports: [] } as never;
    const filter = { topics: new Set(['event.status_changed']) } as never;
    const covered = new Set([BRA]);
    expect(scopeChange({ ...base, competition_id: PREMIER }, filter, tenant, covered)).toBeUndefined();
    expect(scopeChange({ ...base, competition_id: BRA }, filter, tenant, covered)).toBeDefined();
    expect(scopeChange({ ...base, competition_id: PREMIER }, filter, tenant, null)).toBeDefined();
    expect(scopeChange({ ...base, competition_id: null }, filter, tenant, covered)).toBeDefined();
  });
});
