import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  API_MODULES,
  DATA_MODULES,
  ENGAGE_MODULES,
  isValidModuleLimit,
  MODULE_LIMIT_KEYS,
  MODULE_LIMIT_MODULES,
  PLANS_WITHOUT_REALTIME,
} from '@galaxie/db/schema';
import {
  CATALOG_FILES,
  CatalogConfigError,
  catalogVersion,
  featuresFor,
  loadCatalog,
  meetsRequirement,
  moduleLimitDefs,
  parseCatalog,
  type CatalogFile,
} from './catalog.js';
import { defaultCatalogDir } from './paths.js';
import { isPlan, loadPlans, planTemplate, PlansConfigError, signupPlan } from './plans.js';

const realTexts = (): Record<CatalogFile, string> =>
  Object.fromEntries(
    CATALOG_FILES.map((f) => [f, readFileSync(join(defaultCatalogDir(), f), 'utf8')]),
  ) as Record<CatalogFile, string>;

/** Catálogo real com um arquivo trocado por uma transformação do texto. */
const withFile = (f: CatalogFile, edit: (s: string) => string) => {
  const t = realTexts();
  t[f] = edit(t[f]);
  return t;
};

const problemsOf = (texts: Record<CatalogFile, string>): string[] => {
  try {
    parseCatalog(texts);
  } catch (err) {
    if (err instanceof CatalogConfigError) return err.problems;
    throw err;
  }
  return [];
};

describe('config/catalog', () => {
  const catalog = loadCatalog();

  it('carrega e valida o catálogo real', () => {
    expect(Object.keys(catalog.modules).sort()).toEqual([...API_MODULES].sort());
    expect(Object.keys(catalog.plans)).toEqual([
      'trial',
      'core_data',
      'fan_experience',
      'live_intelligence',
      'enterprise',
    ]);
    expect(catalog.version).toMatch(/^sha256:[0-9a-f]{12}$/);
  });

  it('nenhum preço no catálogo: a repo é pública', () => {
    const dir = defaultCatalogDir();
    const files = readdirSync(dir).filter((f) => f.endsWith('.yaml'));
    expect(files.sort()).toEqual([...CATALOG_FILES].sort());
    for (const f of files) {
      const text = readFileSync(join(dir, f), 'utf8');
      // chave com cara de preço (em qualquer posição do nome) e símbolo de moeda seguido de número
      expect(text, f).not.toMatch(
        /^\s*[\w.-]*(price|preç|prec|amount|cost|custo|valor|currency|moeda)[\w.-]*\s*:/im,
      );
      expect(text, f).not.toMatch(/(US\$|R\$|\$\s*\d)/);
    }
  });

  describe('transição: o catálogo bate com as constantes que o código ainda usa', () => {
    it('módulos de dados e de engajamento', () => {
      const data = API_MODULES.filter((m) => catalog.modules[m].kind === 'data');
      const engage = API_MODULES.filter((m) => catalog.modules[m].kind === 'engage');
      expect(data.sort()).toEqual([...DATA_MODULES].sort());
      expect(engage.sort()).toEqual([...ENGAGE_MODULES].sort());
    });

    it('o Enterprise tem todos os módulos de dados (lista explícita: módulo novo não entra de graça)', () => {
      expect([...catalog.plans.enterprise!.modules].sort()).toEqual([...DATA_MODULES].sort());
    });

    it('faixas do engajamento: as chaves que o código lê, com os valores do yaml (#1446)', () => {
      const defs = moduleLimitDefs(catalog);
      expect(Object.keys(defs).sort()).toEqual([...MODULE_LIMIT_KEYS].sort());
      for (const key of MODULE_LIMIT_KEYS) {
        const t = catalog.modules[MODULE_LIMIT_MODULES[key]].tiers[key]!;
        expect(defs[key], key).toEqual({
          module: MODULE_LIMIT_MODULES[key],
          min: t.min,
          max: t.max,
          default: t.default,
          tiers: t.values ?? null,
        });
        expect(isValidModuleLimit(defs[key], defs[key].default), `${key} padrão válido`).toBe(true);
      }
      const engageTiers = ENGAGE_MODULES.flatMap((m) => Object.keys(catalog.modules[m].tiers));
      expect(engageTiers.sort()).toEqual([...MODULE_LIMIT_KEYS].sort());
    });

    it('catálogo sem uma faixa que o código lê não sobe', () => {
      const texts = withFile('modules.yaml', (s) =>
        s.replace('communities.max_communities: { min: 1', 'communities.outra: { min: 1'),
      );
      expect(texts['modules.yaml']).toContain('communities.outra');
      expect(() => parseCatalog(texts)).toThrow(
        /communities\.tiers sem a faixa communities\.max_communities/,
      );
    });

    it('tempo real fora do trial (PLANS_WITHOUT_REALTIME)', () => {
      for (const [p, plan] of Object.entries(catalog.plans)) {
        const f = featuresFor(catalog, p, plan.modules);
        const has = f.includes('realtime.sse') && f.includes('realtime.webhooks');
        expect(has, p).toBe(!PLANS_WITHOUT_REALTIME.includes(p));
      }
    });

    it('loadPlans lê o mesmo plans.yaml do catálogo', () => {
      expect(loadPlans()).toEqual(catalog.plans);
    });
  });

  it('features derivadas respeitam as dependências', () => {
    expect(featuresFor(catalog, 'enterprise', ['communities'])).not.toContain('communities.match_room');
    expect(featuresFor(catalog, 'enterprise', ['communities', 'live_chat'])).toContain(
      'communities.match_room',
    );
    expect(featuresFor(catalog, 'core_data', ['cosmos_ai'])).not.toContain('cosmos_ai.moderation');
    expect(featuresFor(catalog, 'core_data', ['cosmos_ai', 'live_chat'])).toContain('cosmos_ai.moderation');
  });

  it('módulo de engajamento (fora a Cosmos) exige plano a partir do Fan Experience (PL4)', () => {
    for (const m of ['live_chat', 'communities', 'gamification', 'shopping'] as const) {
      expect(meetsRequirement(catalog.modules[m].requires, 'core_data', []), m).toBe(false);
      expect(meetsRequirement(catalog.modules[m].requires, 'fan_experience', []), m).toBe(true);
    }
    expect(meetsRequirement(catalog.modules.cosmos_ai.requires, 'core_data', [])).toBe(true);
  });

  it('a versão não depende do fim de linha', () => {
    const lf = realTexts();
    const crlf = Object.fromEntries(
      Object.entries(lf).map(([k, v]) => [k, v.replace(/\r?\n/g, '\r\n')]),
    ) as Record<CatalogFile, string>;
    expect(catalogVersion(crlf)).toBe(catalogVersion(lf));
    expect(catalogVersion(withFile('capacity.yaml', (s) => s.replace('C1\n', 'C2\n')))).not.toBe(
      catalogVersion(lf),
    );
  });
});

describe('consistência do catálogo', () => {
  it('dependência circular entre módulos', () => {
    const p = problemsOf(
      withFile('modules.yaml', (s) =>
        s.replace(
          'communities.wall: {}',
          'communities.wall:\n        requires:\n          modules: [gamification]',
        ),
      ),
    );
    expect(p.some((x) => x.startsWith('dependência circular'))).toBe(true);
  });

  it('plano com módulo de engajamento', () => {
    const p = problemsOf(
      withFile('plans.yaml', (s) =>
        s.replace('modules: [core_data]\n    markets', 'modules: [core_data, live_chat]\n    markets'),
      ),
    );
    expect(p.some((x) => x.includes('inclui o módulo de engajamento live_chat'))).toBe(true);
  });

  it('plano com módulo inexistente', () => {
    const p = problemsOf(
      withFile('plans.yaml', (s) => s.replace('modules: [core_data]', 'modules: [core_data, nope]')),
    );
    expect(p.some((x) => x.includes('plans.yaml'))).toBe(true);
  });

  it('módulo sem feature', () => {
    const p = problemsOf(
      withFile('modules.yaml', (s) =>
        s.replace('    features:\n      shopping.links: {}', '    features: {}'),
      ),
    );
    expect(p).toContain('módulo shopping sem feature');
  });

  it('faixa do plano fora do aceito e de módulo fora do plano', () => {
    const p = problemsOf(
      withFile('plans.yaml', (s) =>
        s
          .replace('      where_to_watch.markets: 3', '      where_to_watch.markets: 0')
          .replace(
            '    selfService: true\n    # futebol de 1 país',
            '    selfService: true\n    tiers:\n      where_to_watch.markets: 2\n    # futebol de 1 país',
          ),
      ),
    );
    expect(p).toContain('plano fan_experience: faixa where_to_watch.markets = 0 fora do aceito');
    expect(p).toContain('plano core_data: faixa where_to_watch.markets de módulo fora do plano');
  });

  it('feature limitada a um plano que não tem o módulo', () => {
    const p = problemsOf(
      withFile('modules.yaml', (s) =>
        s.replace('where_to_watch.rest: {}', 'where_to_watch.rest:\n        plans: [core_data]'),
      ),
    );
    expect(p).toContain(
      'feature where_to_watch.rest limitada ao plano core_data, que não inclui o módulo where_to_watch',
    );
  });

  it('faixa de capacidade que não cresce', () => {
    const p = problemsOf(
      withFile('capacity.yaml', (s) => s.replace('viewsPerMonth: 10000000', 'viewsPerMonth: 1000')),
    );
    expect(p).toContain('capacity.yaml: C2.viewsPerMonth não cresce em relação à faixa anterior');
  });

  it('add-on apontando para faixa de outro módulo', () => {
    const p = problemsOf(
      withFile('addons.yaml', (s) =>
        s.replace('tier: where_to_watch.markets', 'tier: live_intelligence.enriched_games'),
      ),
    );
    expect(p).toContain(
      'add-on where_to_watch.extra_markets: faixa live_intelligence.enriched_games não é do módulo where_to_watch',
    );
  });

  it('campo desconhecido em plans.yaml reprova', () => {
    const p = problemsOf(
      withFile('plans.yaml', (s) =>
        s.replace(
          '    selfService: true\n    # futebol de 1 país',
          '    selfservice: true\n    # futebol de 1 país',
        ),
      ),
    );
    expect(p.some((x) => x.includes('plans.yaml'))).toBe(true);
  });

  it('valor fixo repetido, add-on fora do prefixo e feature com plano que o módulo não aceita', () => {
    expect(
      problemsOf(
        withFile('modules.yaml', (s) =>
          s.replace('values: [5000, 25000, 100000]', 'values: [5000, 5000, 100000]'),
        ),
      ),
    ).toContain('faixa live_chat.peak_connections: valor fixo repetido');
    expect(
      problemsOf(
        withFile('addons.yaml', (s) => s.replace('  where_to_watch.extra_markets:', '  odds.extra_markets:')),
      ),
    ).toContain('add-on odds.extra_markets fora do prefixo do módulo where_to_watch');
    expect(
      problemsOf(
        withFile('modules.yaml', (s) =>
          s.replace(
            '      shopping.links: {}',
            '      shopping.links:\n        requires:\n          plans: [trial]',
          ),
        ),
      ),
    ).toContain('feature shopping.links exige o plano trial, que o módulo shopping não aceita');
  });

  it('campo desconhecido reprova (sem erro de digitação passando calado)', () => {
    const p = problemsOf(
      withFile('modules.yaml', (s) =>
        s.replace('    kind: data\n    name: Odds', '    kind: data\n    nome: Odds\n    name: Odds'),
      ),
    );
    expect(p.some((x) => x.startsWith('modules.yaml modules.odds'))).toBe(true);
  });
});

it('o pacote importa o @galaxie/db só por subcaminhos (o índice traz o migrator, que o Next não empacota)', () => {
  const dir = join(import.meta.dirname, '..');
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  for (const f of files) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/from '@galaxie\/db'/);
});

describe('planos sem enum (#1447)', () => {
  const NEW_PLAN = `
  regional:
    name: Regional
    modules: [core_data, where_to_watch]
    rateLimitPerMinute: 200
    dailyRequestQuota: 250000
    selfService: true
`;
  const addPlan = (s: string) => s.replace('\n  live_intelligence:', `${NEW_PLAN}\n  live_intelligence:`);

  it('plano novo no plans.yaml carrega sem mudar o código, na ordem do arquivo', () => {
    const catalog = parseCatalog(withFile('plans.yaml', addPlan));
    expect(Object.keys(catalog.plans)).toEqual([
      'trial',
      'core_data',
      'fan_experience',
      'regional',
      'live_intelligence',
      'enterprise',
    ]);
    expect(catalog.plans.regional).toMatchObject({ rateLimitPerMinute: 200, dailyRequestQuota: 250000 });
    expect(isPlan(catalog.plans, 'regional')).toBe(true);
    expect(isPlan(catalog.plans, 'nope')).toBe(false);
    expect(isPlan(catalog.plans, 'toString')).toBe(false);
    expect(planTemplate(catalog.plans, 'regional').name).toBe('Regional');
    expect(() => planTemplate(catalog.plans, 'nope')).toThrow(PlansConfigError);
  });

  it('chave de plano fora do formato reprova', () => {
    const p = problemsOf(withFile('plans.yaml', (s) => addPlan(s).replace('  regional:', '  Regional-1:')));
    expect(p.some((x) => x.includes('plans.yaml inválido'))).toBe(true);
  });

  it('sem o plano trial reprova: ele é a tabela de limites do teste', () => {
    const p = problemsOf(withFile('plans.yaml', (s) => s.replace('\n  trial:', '\n  avaliacao:')));
    expect(p.some((x) => x.includes('sem o plano trial'))).toBe(true);
  });

  it('plano de cadastro: exatamente um, e vendável pela loja', () => {
    expect(signupPlan(loadCatalog().plans)).toBe('fan_experience');
    expect(problemsOf(withFile('plans.yaml', (s) => s.replace('signup: true', 'signup: false')))).toEqual([
      'config/catalog/plans.yaml precisa de exatamente um plano com signup: true (tem 0)',
    ]);
    expect(
      problemsOf(
        withFile('plans.yaml', (s) =>
          addPlan(s).replace('selfService: true\n\n  live', 'selfService: true\n    signup: true\n\n  live'),
        ),
      ),
    ).toEqual(['config/catalog/plans.yaml precisa de exatamente um plano com signup: true (tem 2)']);
  });

  it('feature citando plano que não existe reprova', () => {
    const p = problemsOf(
      withFile('modules.yaml', (s) =>
        s.replace('where_to_watch.rest: {}', 'where_to_watch.rest:\n        plans: [nope]'),
      ),
    );
    expect(p).toContain('feature where_to_watch.rest cita o plano nope, que não existe em plans.yaml');
  });
});
