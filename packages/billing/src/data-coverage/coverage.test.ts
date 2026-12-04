import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_FILES,
  CatalogConfigError,
  loadCatalog,
  parseCatalog,
  type CatalogFile,
} from '../catalog/catalog.js';
import { defaultCatalogDir } from '../catalog/paths.js';
import { resolveEntitlements, type EntitlementInputs, type TenantRow } from '../entitlements/resolve.js';
import {
  coverageCacheKey,
  coversCompetition,
  resolveCoverage,
  type CompetitionFacts,
  type CoverageScope,
  type TenantCoverageRow,
} from './coverage.js';

const catalog = loadCatalog();
const now = new Date('2026-12-03T12:00:00Z');

const CONFEDERATIONS: Record<string, string> = {
  BR: 'CONMEBOL',
  AR: 'CONMEBOL',
  MX: 'CONCACAF',
  US: 'CONCACAF',
  ES: 'UEFA',
  'GB-ENG': 'UEFA',
  PT: 'UEFA',
};
const confederationOf = (c: string) => CONFEDERATIONS[c] ?? null;

const comp = (over: Partial<CompetitionFacts> & Pick<CompetitionFacts, 'slug'>): CompetitionFacts => ({
  sport: 'football',
  countryCode: null,
  scope: null,
  confederations: [],
  countries: [],
  ...over,
});
const brasileirao = comp({ slug: 'brasileirao-serie-a', countryCode: 'BR' });
const paulista = comp({ slug: 'paulista', countryCode: 'BR' });
const premier = comp({ slug: 'premier-league', countryCode: 'GB-ENG' });
const primeira = comp({ slug: 'primeira-liga', countryCode: 'PT' });
const ligaMx = comp({ slug: 'liga-mx', countryCode: 'MX' });
const libertadores = comp({
  slug: 'conmebol-libertadores',
  countryCode: 'WORLD',
  scope: 'continental_clubs',
  confederations: ['CONMEBOL'],
});
const champions = comp({
  slug: 'uefa-champions-league',
  countryCode: 'WORLD',
  scope: 'continental_clubs',
  confederations: ['UEFA'],
});
const copaAmerica = comp({
  slug: 'copa-america',
  countryCode: 'WORLD',
  scope: 'national_teams',
  confederations: ['CONMEBOL'],
});
const worldCup = comp({
  slug: 'fifa-world-cup',
  countryCode: 'WORLD',
  scope: 'national_teams',
  confederations: ['FIFA'],
});
const leaguesCup = comp({
  slug: 'leagues-cup',
  countryCode: 'WORLD',
  scope: 'continental_clubs',
  countries: ['MX', 'US'],
});
const nbaFinals = comp({ slug: 'nba', sport: 'nba', countryCode: 'US' });

const row = (over: Partial<TenantCoverageRow> = {}): TenantCoverageRow => ({
  packages: [],
  extraCountries: 0,
  countries: [],
  ...over,
});
const chose = (...codes: string[]) =>
  codes.map((countryCode, i) => ({
    sport: 'football',
    countryCode,
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)),
  }));

const scopeOf = (plan: string, r: TenantCoverageRow | undefined, grants: string[] = []) => {
  const warnings: string[] = [];
  return { scope: resolveCoverage(catalog, plan, r, grants, warnings), warnings };
};
const covers = (s: CoverageScope | null, c: CompetitionFacts) =>
  coversCompetition(catalog, s, c, confederationOf);

describe('resolveCoverage', () => {
  it('tenant sem cobertura definida vê tudo (null)', () => {
    expect(scopeOf('core_data', undefined).scope).toBeNull();
    expect(scopeOf('core_data', row({ packages: null })).scope).toBeNull();
    expect(covers(null, premier)).toBe(true);
    expect(coverageCacheKey(null)).toBe('*');
  });

  it('plano com tudo (Live Intelligence) e plano sem coverage (Enterprise) cobrem tudo', () => {
    for (const plan of ['live_intelligence', 'enterprise', 'trial']) {
      const { scope } = scopeOf(plan, row());
      expect(scope?.all, plan).toBe(true);
      expect(covers(scope, nbaFinals)).toBe(true);
      expect(coverageCacheKey(scope)).toBe('*');
    }
  });

  it('Core Data: 1 país + copas continentais de clubes do continente dele', () => {
    const { scope, warnings } = scopeOf('core_data', row({ countries: chose('BR', 'AR') }));
    expect(scope).toEqual({ all: false, packages: [], countries: ['BR'], competitions: [] });
    expect(warnings).toEqual(['países de cobertura além do contratado (2 de 1): AR fora']);
    expect(covers(scope, brasileirao)).toBe(true);
    expect(covers(scope, paulista)).toBe(true);
    expect(covers(scope, libertadores)).toBe(true);
    expect(covers(scope, champions)).toBe(false);
    expect(covers(scope, copaAmerica)).toBe(false);
    expect(covers(scope, premier)).toBe(false);
    expect(covers(scope, nbaFinals)).toBe(false);
  });

  it('países extras pagos somam ao que o plano inclui', () => {
    const { scope, warnings } = scopeOf(
      'core_data',
      row({ extraCountries: 1, countries: chose('MX', 'GB-ENG') }),
    );
    expect(scope?.countries).toEqual(['GB-ENG', 'MX']);
    expect(warnings).toEqual([]);
    expect(covers(scope, ligaMx)).toBe(true);
    expect(covers(scope, leaguesCup)).toBe(true);
    expect(covers(scope, champions)).toBe(true);
    expect(covers(scope, libertadores)).toBe(false);
  });

  it('Fan Experience: 3 países', () => {
    const { scope } = scopeOf('fan_experience', row({ countries: chose('BR', 'AR', 'MX', 'ES') }));
    expect(scope?.countries).toEqual(['AR', 'BR', 'MX']);
  });

  it('pacotes de região e de esporte somam ao plano', () => {
    const { scope } = scopeOf(
      'core_data',
      row({ packages: ['football.europe_top5', 'sport.nba'], countries: chose('BR') }),
    );
    expect(scope?.packages).toEqual(['football.europe_top5', 'sport.nba']);
    expect(covers(scope, premier)).toBe(true);
    expect(covers(scope, champions)).toBe(true);
    expect(covers(scope, primeira)).toBe(false);
    expect(covers(scope, nbaFinals)).toBe(true);
    expect(coverageCacheKey(scope)).toBe('football.europe_top5,sport.nba|BR|');
  });

  it('região da confederação inteira e só as copas', () => {
    const sa = scopeOf('core_data', row({ packages: ['football.south_america'] })).scope;
    expect(covers(sa, comp({ slug: 'liga-profesional', countryCode: 'AR' }))).toBe(true);
    expect(covers(sa, copaAmerica)).toBe(true);
    expect(covers(sa, worldCup)).toBe(false);
    const uefa = scopeOf('core_data', row({ packages: ['football.uefa'] })).scope;
    expect(covers(uefa, champions)).toBe(true);
    expect(covers(uefa, premier)).toBe(false);
    const concacaf = scopeOf('core_data', row({ packages: ['football.north_central_america'] })).scope;
    expect(covers(concacaf, leaguesCup)).toBe(true);
  });

  it('futebol do mundo cobre todo o futebol e nada dos outros esportes', () => {
    const { scope } = scopeOf('core_data', row({ packages: ['football.world'] }));
    expect(covers(scope, worldCup)).toBe(true);
    expect(covers(scope, primeira)).toBe(true);
    expect(covers(scope, nbaFinals)).toBe(false);
  });

  it('liga avulsa por contrato', () => {
    const { scope } = scopeOf('core_data', row({ countries: chose('BR') }), ['football/primeira-liga']);
    expect(covers(scope, primeira)).toBe(true);
    expect(covers(scope, premier)).toBe(false);
  });

  it('pacote desconhecido e pacote de país solto viram aviso', () => {
    const { scope, warnings } = scopeOf(
      'core_data',
      row({ packages: ['football.mars', 'football.country'] }),
    );
    expect(scope?.packages).toEqual([]);
    expect(warnings).toEqual([
      'pacote de cobertura desconhecido: football.mars',
      'pacote de país football.country na lista de pacotes do tenant: use os países escolhidos',
    ]);
  });
});

describe('cobertura nos direitos', () => {
  const tenant: TenantRow = {
    id: '00000000-0000-7000-8000-000000000001',
    plan: 'core_data',
    modules: ['core_data'],
    markets: [],
    sports: [],
    rateLimitPerMinute: 120,
    dailyRequestQuota: 100_000,
    trialEndsAt: null,
    state: 'active',
    catalogVersion: null,
    capacityTier: null,
  };
  const base: EntitlementInputs = { tenant, moduleLimits: [], overrides: [], wallet: null };

  it('sem cobertura no banco: coverage null (o mesmo de hoje)', () => {
    expect(resolveEntitlements(catalog, base, { now }).coverage).toBeNull();
  });

  it('com cobertura e liga por contrato (vencida e revogada não valem)', () => {
    const grant = (competitionSlug: string, over: { validUntil?: Date; revokedAt?: Date | null } = {}) => ({
      sport: 'football',
      competitionSlug,
      validUntil: new Date('2027-01-01T00:00:00Z'),
      revokedAt: null,
      ...over,
    });
    const e = resolveEntitlements(
      catalog,
      {
        ...base,
        coverage: row({ countries: chose('BR') }),
        competitionGrants: [
          grant('primeira-liga'),
          grant('eredivisie', { validUntil: new Date('2026-11-01T00:00:00Z') }),
          grant('serie-a', { revokedAt: new Date('2026-12-01T00:00:00Z') }),
        ],
      },
      { now },
    );
    expect(e.coverage).toEqual({
      all: false,
      packages: [],
      countries: ['BR'],
      competitions: ['football/primeira-liga'],
    });
  });
});

describe('coverage.yaml', () => {
  const texts = (): Record<CatalogFile, string> =>
    Object.fromEntries(
      CATALOG_FILES.map((f) => [f, readFileSync(join(defaultCatalogDir(), f), 'utf8')]),
    ) as Record<CatalogFile, string>;
  const problemsOf = (edit: (t: Record<CatalogFile, string>) => void): string[] => {
    const t = texts();
    edit(t);
    try {
      parseCatalog(t);
    } catch (err) {
      if (err instanceof CatalogConfigError) return err.problems;
      throw err;
    }
    return [];
  };

  it('planos: Core Data com 1 país, Fan com 3, Live com tudo, Enterprise sem recorte', () => {
    expect(catalog.plans.core_data?.coverage).toEqual({ all: false, countries: 1, packages: [] });
    expect(catalog.plans.fan_experience?.coverage).toEqual({ all: false, countries: 3, packages: [] });
    expect(catalog.plans.live_intelligence?.coverage?.all).toBe(true);
    expect(catalog.plans.enterprise?.coverage).toBeUndefined();
  });

  it('plano com pacote que não existe reprova', () => {
    const p = problemsOf((t) => {
      t['plans.yaml'] = t['plans.yaml'].replace(
        '      countries: 1\n',
        '      countries: 1\n      packages: [football.mars]\n',
      );
    });
    expect(p).toContain('plano core_data: pacote de cobertura football.mars não existe em coverage.yaml');
  });

  it('plano com o pacote de país em packages reprova (o país entra por countries)', () => {
    const p = problemsOf((t) => {
      t['plans.yaml'] = t['plans.yaml'].replace(
        '      countries: 1\n',
        '      countries: 1\n      packages: [football.country]\n',
      );
    });
    expect(p).toContain(
      'plano core_data: o pacote de país football.country entra por countries, não por packages',
    );
  });

  it('pacote fora do prefixo do esporte e região vazia reprovam', () => {
    const p = problemsOf((t) => {
      t['coverage.yaml'] += '\n  basketball.empty:\n    name: Empty\n    sport: football\n    kind: region\n';
    });
    expect(p).toContain(
      'coverage.yaml: pacote basketball.empty fora do prefixo do esporte football (use football.<nome> ou sport.<nome>)',
    );
    expect(p).toContain(
      'coverage.yaml: pacote basketball.empty: região sem país, confederação nem competição',
    );
  });

  it('nenhum preço no arquivo de cobertura', () => {
    expect(texts()['coverage.yaml']).not.toMatch(/(price|preco|preço|amount)\s*:/i);
  });
});
