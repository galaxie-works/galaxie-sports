import type { ApiPlan } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import type { CoverageDef, InternationalScope } from '../catalog/schema.js';

/**
 * Cobertura de dados por pacotes (#1763, épico #1136): de onde vêm os dados que o tenant recebe. O plano inclui uma parte
 * (`coverage` em plans.yaml), o tenant soma pacotes (`api.tenant.coverage`) e escolhe os países do pacote de país
 * (`api.tenant_coverage_country`). Liga avulsa só por contrato (`billing.tenant_competition_grant`).
 *
 * Tenant sem cobertura definida (`api.tenant.coverage` nulo) vê tudo: a resolução devolve `null` e a API não filtra.
 */

/** O que o banco diz da cobertura do tenant. */
export type TenantCoverageRow = {
  /** Pacotes que o tenant soma ao plano; null = sem cobertura definida (vê tudo). */
  packages: string[] | null;
  /** Países a mais que o tenant paga no pacote de país (quantidade do item na assinatura). */
  extraCountries: number;
  /** Países escolhidos (país da liga), na ordem da escolha. */
  countries: { sport: string; countryCode: string; createdAt: Date }[];
};

/** Escopo resolvido. Em `Entitlements.coverage`; null lá = sem cobertura definida (tudo). */
export type CoverageScope = {
  /** Cobre todas as competições (plano com `coverage.all` ou sem `coverage`). */
  all: boolean;
  /** Pacotes que valem: os do plano e os do tenant, em ordem alfabética. */
  packages: string[];
  /** Países escolhidos no pacote de país que valem (dentro do que o plano e os extras permitem), em ordem alfabética. */
  countries: string[];
  /** Ligas avulsas por contrato (`billing.tenant_competition_grant`): `<esporte>/<slug>`, em ordem alfabética. */
  competitions: string[];
};

/** O pacote de país do catálogo (`kind: country`; `parseCatalog` aceita no máximo um). */
export function countryPackage(catalog: Pick<Catalog, 'coverage'>): [string, CoverageDef] | null {
  const found = Object.entries(catalog.coverage).find(([, d]) => d.kind === 'country');
  return found ?? null;
}

/**
 * Junta plano, pacotes do tenant, países escolhidos e ligas por contrato. Devolve null para o tenant sem cobertura
 * definida. Avisos (pacote desconhecido, país a mais que o contratado) vão para `warnings`.
 */
export function resolveCoverage(
  catalog: Pick<Catalog, 'coverage' | 'plans'>,
  plan: ApiPlan,
  row: TenantCoverageRow | undefined,
  competitionGrants: readonly string[],
  warnings: string[],
): CoverageScope | null {
  if (!row || row.packages === null) return null;
  const planCoverage = catalog.plans[plan]?.coverage;
  const competitions = [...new Set(competitionGrants)].sort();
  // plano sem `coverage` (Enterprise, trial legado, plano fora do catálogo): cobre tudo
  if (!planCoverage || planCoverage.all) return { all: true, packages: [], countries: [], competitions };

  const packages = new Set<string>();
  for (const k of [...planCoverage.packages, ...row.packages]) {
    if (!catalog.coverage[k]) {
      warnings.push(`pacote de cobertura desconhecido: ${k}`);
      continue;
    }
    if (catalog.coverage[k].kind === 'country') {
      // o pacote de país vale pelos países escolhidos, não como pacote solto
      warnings.push(`pacote de país ${k} na lista de pacotes do tenant: use os países escolhidos`);
      continue;
    }
    packages.add(k);
  }

  const cp = countryPackage(catalog);
  const allowed = planCoverage.countries + Math.max(0, row.extraCountries);
  const chosen = cp
    ? [...row.countries]
        .filter((c) => c.sport === cp[1].sport)
        .sort(
          (a, b) =>
            a.createdAt.getTime() - b.createdAt.getTime() || a.countryCode.localeCompare(b.countryCode),
        )
        .map((c) => c.countryCode.toUpperCase())
    : [];
  const unique = [...new Set(chosen)];
  if (unique.length > allowed)
    warnings.push(
      `países de cobertura além do contratado (${unique.length} de ${allowed}): ${unique.slice(allowed).join(', ')} fora`,
    );
  const countries = unique.slice(0, allowed).sort();

  return { all: false, packages: [...packages].sort(), countries, competitions };
}

/** O que a guarda precisa saber de uma competição para decidir se o tenant a cobre. */
export type CompetitionFacts = {
  sport: string;
  slug: string;
  /** País da liga (`core.competition.country_code`); WORLD ou null nas internacionais. */
  countryCode: string | null;
  /** Escopo da copa internacional (`config/geo/competition-scope.yaml`); null = doméstica. */
  scope: InternationalScope | null;
  /** Confederações participantes da copa internacional (FIFA = global). */
  confederations: readonly string[];
  /** Países participantes além das confederações (convidados, recortes). */
  countries: readonly string[];
};

/** Confederação do país (`core.country.confederation`); null quando não se sabe. */
export type ConfederationOf = (countryCode: string) => string | null;

/** A competição é doméstica de um país (não é copa internacional mapeada nem WORLD)? */
function domesticCountry(c: CompetitionFacts): string | null {
  if (c.scope) return null;
  if (!c.countryCode || c.countryCode === 'WORLD') return null;
  return c.countryCode;
}

/** A copa internacional entra por estas confederações (ou pelos países participantes)? */
function internationalMatches(
  c: CompetitionFacts,
  scopes: readonly InternationalScope[],
  confederations: ReadonlySet<string>,
  confederationOf: ConfederationOf,
): boolean {
  if (!c.scope || !scopes.includes(c.scope)) return false;
  if (c.confederations.some((f) => confederations.has(f))) return true;
  return c.countries.some((p) => {
    const conf = confederationOf(p);
    return conf !== null && confederations.has(conf);
  });
}

/** O pacote cobre a competição? (para o pacote de país, `chosen` são os países escolhidos) */
export function packageCovers(
  def: CoverageDef,
  c: CompetitionFacts,
  confederationOf: ConfederationOf,
  chosen: readonly string[] = [],
): boolean {
  if (def.sport !== c.sport) return false;
  if (def.exclude.includes(c.slug)) return false;
  if (def.include.includes(c.slug)) return true;
  if (def.kind === 'sport') return true;
  const domestic = domesticCountry(c);
  if (def.kind === 'country') {
    if (domestic) return chosen.includes(domestic);
    const confs = new Set(chosen.map(confederationOf).filter((x): x is string => x !== null));
    if (internationalMatches(c, def.internationalScopes, confs, confederationOf)) return true;
    return Boolean(
      c.scope && def.internationalScopes.includes(c.scope) && c.countries.some((p) => chosen.includes(p)),
    );
  }
  // region
  if (domestic) {
    if (def.domesticCountries.includes(domestic)) return true;
    const conf = confederationOf(domestic);
    return conf !== null && def.domesticConfederations.includes(conf);
  }
  return internationalMatches(c, def.internationalScopes, new Set(def.confederations), confederationOf);
}

/**
 * A cobertura inclui a competição? `scope` null (sem cobertura definida) ou `all` = sim. A guarda da API (fase 2)
 * resolve isto uma vez por versão do catálogo e da cobertura, em ids de competição.
 */
export function coversCompetition(
  catalog: Pick<Catalog, 'coverage'>,
  scope: CoverageScope | null,
  c: CompetitionFacts,
  confederationOf: ConfederationOf,
): boolean {
  if (!scope || scope.all) return true;
  if (scope.competitions.includes(`${c.sport}/${c.slug}`)) return true;
  for (const k of scope.packages) {
    const def = catalog.coverage[k];
    if (def && packageCovers(def, c, confederationOf)) return true;
  }
  const cp = countryPackage(catalog);
  return Boolean(cp && scope.countries.length && packageCovers(cp[1], c, confederationOf, scope.countries));
}

/**
 * Chave curta da cobertura para o `vary` do cache da API: pacotes, países e as ligas por contrato (raras, só
 * Enterprise); nunca a lista de ligas que os pacotes resolvem. `*` = tudo.
 */
export function coverageCacheKey(scope: CoverageScope | null): string {
  if (!scope || scope.all) return '*';
  return [scope.packages.join(','), scope.countries.join(','), scope.competitions.join(',')].join('|');
}
