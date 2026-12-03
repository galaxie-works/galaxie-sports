/**
 * Página de docs "Módulos e planos" lendo o catálogo (#1448): planos, nomes e módulos de cada plano vêm de
 * `config/catalog/` (`@galaxie/billing`); só as rotas de cada módulo e os textos ficam aqui e no i18n, porque rota é
 * contrato do código. Só no servidor.
 */
import type { Catalog } from '@galaxie/billing';
import type { ApiModule } from '@galaxie/db/schema';

import { catalog as loadedCatalog } from '@/lib/client/entitlements';

/** Rotas de cada módulo de dados (as que a página mostra) e a chave do texto em `t.docs.modules.list`. */
export const MODULE_DOCS = {
  core_data: {
    text: 'coreData',
    routes: [
      'GET /v1/sports',
      'GET /v1/navigation',
      'GET /v1/competitions/{id}',
      'GET /v1/competitions/{id}/context',
      'GET /v1/events',
      'GET /v1/events/{id}',
      'GET /v1/events/{id}/predictions',
      'GET /v1/teams/{id}/overview',
      'GET /v1/people/{id}',
      'GET /v1/people/{id}/overview',
      'GET /v1/stream',
      'GET /mirror/{sport}/{endpoint}',
    ],
  },
  where_to_watch: { text: 'whereToWatch', routes: ['GET /v1/events/{id}/where-to-watch'] },
  semantic: {
    text: 'semantic',
    routes: [
      'GET /v1/teams/{id}/semantic',
      'GET /v1/teams/{id}/rivals',
      'GET /v1/teams/{id}/editorial',
      'GET /v1/derbies',
      'GET /v1/derbies/{slug}',
      'GET /v1/glossary',
      'GET /v1/copy',
    ],
  },
  live_intelligence: { text: 'liveIntelligence', routes: ['GET /v1/events/{id}/context'] },
  multisport: {
    text: 'multisport',
    routes: [
      'GET /v1/multisport/games',
      'GET /v1/multisport/games/{slug}/medals',
      'GET /v1/multisport/history/medals',
    ],
  },
} as const satisfies Partial<Record<ApiModule, { text: string; routes: readonly string[] }>>;

export type DocModule = keyof typeof MODULE_DOCS;
export type DocModuleText = (typeof MODULE_DOCS)[DocModule]['text'];

/**
 * Módulos de dados que a página documenta: os `available` do catálogo, na ordem do `modules.yaml`. Módulo por contrato
 * ou fechado (odds, conteúdo relacionado) não aparece até o status mudar no yaml; o teste exige texto e rotas para
 * todo módulo `available`.
 */
export function docModules(c: Pick<Catalog, 'modules'> = loadedCatalog()) {
  return (Object.entries(c.modules) as [ApiModule, Catalog['modules'][ApiModule]][])
    .filter(([id, def]) => def.kind === 'data' && def.status === 'available' && id in MODULE_DOCS)
    .map(([id, def]) => ({ id, name: def.name, ...MODULE_DOCS[id as DocModule] }));
}

/** Módulos de dados que a página não sabe documentar (o teste exige vazio). */
export function undocumentedModules(c: Pick<Catalog, 'modules'>): ApiModule[] {
  return (Object.entries(c.modules) as [ApiModule, Catalog['modules'][ApiModule]][])
    .filter(([id, def]) => def.kind === 'data' && def.status === 'available' && !(id in MODULE_DOCS))
    .map(([id]) => id);
}

/**
 * Planos do catálogo, na ordem do `plans.yaml`: nome, id e módulos. Plano com todos os módulos de dados mostra
 * `modules: null` (a página escreve "todos os módulos"); nos demais, só os módulos que não estão fechados.
 */
export function docPlans(c: Pick<Catalog, 'modules' | 'plans'> = loadedCatalog()) {
  const data = Object.entries(c.modules).filter(([, d]) => d.kind === 'data');
  return Object.entries(c.plans).map(([id, p]) => {
    const all = data.every(([m]) => p.modules.includes(m as ApiModule));
    return {
      id,
      name: p.name,
      modules: all ? null : p.modules.filter((m) => c.modules[m]?.status !== 'closed'),
    };
  });
}
