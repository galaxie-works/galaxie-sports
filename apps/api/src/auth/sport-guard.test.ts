import type { FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@galaxie/db';
import { buildServer } from '../server.js';
import { anySportCheck, clearSportsMemo, sportGuard, sportGuardCovers } from './sport-guard.js';

const COMP = '0190a0b0-0000-7000-8000-000000000001';

function fakeDb(sports: string[]) {
  const execute = vi.fn(async () => sports.map((sport) => ({ sport })));
  return { db: { execute } as unknown as Database, execute };
}

function req(route: string, opts: { sports?: string[]; params?: object; query?: object } = {}) {
  return {
    tenant: { sports: opts.sports ?? ['football'] },
    routeOptions: { url: route },
    params: opts.params ?? {},
    query: opts.query ?? {},
  } as unknown as FastifyRequest;
}

const NOT_IN_PLAN = { status: 403, code: 'MODULE_NOT_IN_PLAN' };

describe('sportGuard (#2000)', () => {
  beforeEach(() => clearSportsMemo());

  it('tenant sem recorte de esportes: nada é conferido nem consultado', async () => {
    const { db, execute } = fakeDb(['basketball']);
    const guard = sportGuard(db);
    await guard(req('/v1/competitions/:id', { sports: [], params: { id: COMP }, query: { sport: 'golf' } }));
    await guard(req('/v1/equestrian/athletes', { sports: [] }));
    expect(execute).not.toHaveBeenCalled();
  });

  it('?sport= fora do plano: 403; dentro: passa; no multiesporte é a modalidade dos Jogos', async () => {
    const guard = sportGuard(fakeDb([]).db);
    await expect(guard(req('/v1/competitions', { query: { sport: 'basketball' } }))).rejects.toMatchObject(
      NOT_IN_PLAN,
    );
    await expect(guard(req('/v1/events', { query: { sport: 'football,basketball' } }))).rejects.toMatchObject(
      NOT_IN_PLAN,
    );
    await guard(req('/v1/competitions', { query: { sport: 'football' } }));
    await guard(req('/v1/multisport/games/:slug/schedule', { query: { sport: 'ATH' } }));
  });

  it('rota de esporte fixo: hipismo e /v1/sports/<esporte>/…', async () => {
    const guard = sportGuard(fakeDb([]).db);
    await expect(guard(req('/v1/equestrian/athletes'))).rejects.toMatchObject(NOT_IN_PLAN);
    await expect(guard(req('/v1/sports/formula-1/legends'))).rejects.toMatchObject(NOT_IN_PLAN);
    await guard(req('/v1/sports/formula-1/legends', { sports: ['formula-1'] }));
    await guard(req('/v1/sports'));
  });

  it('item: o esporte sai do recurso; inexistente passa; slug repetido basta um do plano', async () => {
    const params = { id: COMP };
    await expect(
      sportGuard(fakeDb(['basketball']).db)(req('/v1/competitions/:id/seasons/:season/leaders', { params })),
    ).rejects.toMatchObject(NOT_IN_PLAN);
    await expect(
      sportGuard(fakeDb(['basketball']).db)(req('/v1/teams/:id/semantic', { params })),
    ).rejects.toMatchObject(NOT_IN_PLAN);
    await expect(
      sportGuard(fakeDb(['basketball']).db)(
        req('/v1/events/:eventId/presence', { params: { eventId: COMP } }),
      ),
    ).rejects.toMatchObject(NOT_IN_PLAN);
    await expect(
      sportGuard(fakeDb(['basketball']).db)(req('/v1/broadcasts', { query: { event_id: COMP } })),
    ).rejects.toMatchObject(NOT_IN_PLAN);
    clearSportsMemo();
    await sportGuard(fakeDb([]).db)(req('/v1/competitions/:id', { params }));
    await sportGuard(fakeDb(['basketball', 'football']).db)(
      req('/v1/competitions/:id', { params: { id: 'serie-a' } }),
    );
    // o esporte do recurso fica na memória: a segunda requisição não consulta o banco
    const memo = fakeDb(['football']);
    await sportGuard(memo.db)(req('/v1/competitions/:id', { params }));
    await sportGuard(memo.db)(req('/v1/competitions/:id', { params }));
    expect(memo.execute).toHaveBeenCalledTimes(1);
    // time só por UUID: slug não consulta (a rota responde o 404 ou resolve pelo perfil)
    const { db, execute } = fakeDb(['basketball']);
    await sportGuard(db)(req('/v1/teams/:id', { params: { id: 'flamengo' } }));
    expect(execute).not.toHaveBeenCalled();
  });
});

/**
 * Todas as rotas GET `/v1` precisam estar numa destas situações (#2000). Rota nova fora delas derruba o teste: decida se
 * ela entrega dado de um esporte e, se sim, filtre (`sportScope`) ou confira (`assertSport`) antes de pôr aqui.
 */
const FILTERED_LISTS = new Set([
  '/v1/brackets', // community-bracket-routes: assertSport no esporte da competição
  '/v1/brackets/:contestId',
  '/v1/broadcasts', // ?event_id= conferido pela guarda
  '/v1/broadcasts/:id', // assertResourceSport no evento da transmissão
  '/v1/competitions',
  '/v1/countries/:code/competitions',
  '/v1/derbies',
  '/v1/derbies/:slug', // sportCheck pelo arquivo do clássico
  '/v1/derbies/upcoming',
  '/v1/events',
  '/v1/events/live',
  '/v1/explore/agenda',
  '/v1/explore/summary',
  '/v1/navigation',
  '/v1/people/:id', // anySportCheck pelos esportes dos times da pessoa
  '/v1/people/:id/overview',
  '/v1/search',
  '/v1/sports',
  '/v1/teams',
  '/v1/widgets/:id/channel-guide',
]);

/** Fora do recorte por esporte, com o motivo. */
const NOT_SPORT_DATA: [RegExp, string][] = [
  [/^\/v1\/account(\/|$)/, 'conta do próprio tenant'],
  [
    /^\/v1\/(achievements|campaigns|game|rankings|predictions|pickem|trivia|polls)(\/|$)/,
    'gamificação (módulo próprio); as rotas do torcedor não têm tenant de chave, ver #2499',
  ],
  [/^\/v1\/(chat|communities|community-app|posts|fans)(\/|$)/, 'engajamento (módulos próprios)'],
  [/^\/v1\/(broadcasters|platforms|channel-list)(\/|$)/, 'canais e plataformas, sem esporte'],
  [/^\/v1\/(countries|countries\/:code|venues\/:id)$/, 'cadastro sem esporte'],
  [/^\/v1\/(copy|glossary)$/, 'textos editoriais'],
  [/^\/v1\/(shop\/:kind\/:id|widgets\/:id\/shop|widgets\/views)$/, 'loja e métricas de widget'],
  [/^\/v1\/multisport(\/|$)/, 'módulo multisport (os Jogos têm todos os esportes)'],
  [/^\/v1\/screens\/:id$/, 'layout da Screen (#2540); os dados vêm dos widgets dela, que passam pela guarda'],
];

describe('anySportCheck (#2000)', () => {
  const check = (sports: string[]) => anySportCheck({ tenant: { sports } } as unknown as FastifyRequest);
  it('passa se algum esporte da pessoa é do plano, ou sem recorte, ou sem esporte conhecido', () => {
    expect(() => check(['basketball'])({ sports: 'basketball,football' })).not.toThrow();
    expect(() => check([])({ sports: 'football' })).not.toThrow();
    expect(() => check(['basketball'])({})).not.toThrow();
  });
  it('recusa com 403 quando nenhum é do plano', () => {
    expect(() => check(['basketball'])({ sports: 'football,volleyball' })).toThrow(
      expect.objectContaining({ status: 403, code: 'MODULE_NOT_IN_PLAN' }),
    );
  });
});

describe('registro de rotas (#2000)', () => {
  it('toda rota GET /v1 é conferida pela guarda, filtra pelos esportes do plano ou está fora com motivo', async () => {
    const routes = new Set<string>();
    const app = buildServer();
    app.addHook('onRoute', (r) => {
      const methods = [r.method].flat();
      if (methods.includes('GET') && r.url.startsWith('/v1/')) routes.add(r.url);
    });
    await app.ready();
    await app.close();
    expect(routes.size).toBeGreaterThan(50);
    const unclassified = [...routes].filter(
      (r) => !sportGuardCovers(r) && !FILTERED_LISTS.has(r) && !NOT_SPORT_DATA.some(([re]) => re.test(r)),
    );
    expect(unclassified).toEqual([]);
    // a lista não guarda rota que sumiu
    expect([...FILTERED_LISTS].filter((r) => !routes.has(r))).toEqual([]);
  });
});
