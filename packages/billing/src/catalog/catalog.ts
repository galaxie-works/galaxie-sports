import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  API_MODULES,
  MODULE_LIMIT_KEYS,
  MODULE_LIMIT_MODULES,
  type ApiModule,
  type ApiPlan,
  type ModuleLimitDef,
  type ModuleLimitDefs,
  type ModuleLimitKey,
  type ModuleUsageMetric,
} from '@galaxie/db/schema';
import { TENANT_LIMIT_TIERS } from '../entitlements/tenant-limits.js';
import { defaultCatalogDir } from './paths.js';
import { parsePlans, PlansConfigError, type PlanCatalog } from './plans.js';
import {
  AddonsFile,
  CAPACITY_TIERS,
  CapacityFile,
  CoverageFile,
  ModulesFile,
  type AddonDef,
  type CapacityDef,
  type CapacityTier,
  type CoverageDef,
  type ModuleDef,
  type Requirement,
} from './schema.js';

/** Arquivos do catálogo, na ordem em que entram no hash da versão. */
export const CATALOG_FILES = [
  'modules.yaml',
  'plans.yaml',
  'capacity.yaml',
  'addons.yaml',
  'coverage.yaml',
] as const;
export type CatalogFile = (typeof CATALOG_FILES)[number];

export type Catalog = {
  modules: Record<ApiModule, ModuleDef>;
  plans: PlanCatalog;
  capacity: { default: CapacityTier; tiers: Record<CapacityTier, CapacityDef> };
  addons: Record<string, AddonDef>;
  /** Pacotes de cobertura (#1763): de onde vêm os dados (esporte, país da liga, região). */
  coverage: Record<string, CoverageDef>;
  /** `sha256:<12 hex>` do conteúdo dos arquivos: o tenant guarda a versão que assinou. */
  version: string;
};

export class CatalogConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`config/catalog inválido:\n- ${problems.join('\n- ')}`);
    this.name = 'CatalogConfigError';
  }
}

function zodProblems(file: string, issues: { path: PropertyKey[]; message: string }[]): string[] {
  return issues.map((i) => `${file} ${i.path.map(String).join('.') || '(raiz)'}: ${i.message}`);
}

/** Versão do catálogo: hash do conteúdo dos arquivos (fim de linha normalizado, para Windows e Linux darem o mesmo). */
export function catalogVersion(texts: Record<CatalogFile, string>): string {
  const h = createHash('sha256');
  for (const f of CATALOG_FILES) h.update(`${f}\n${texts[f].replace(/\r\n/g, '\n')}\n`);
  return `sha256:${h.digest('hex').slice(0, 12)}`;
}

/** Valida os arquivos já lidos e confere a consistência entre eles. Lança `CatalogConfigError` com todos os problemas. */
export function parseCatalog(texts: Record<CatalogFile, string>): Catalog {
  const problems: string[] = [];
  const raw = (f: CatalogFile): unknown => {
    try {
      return parse(texts[f]);
    } catch (err) {
      problems.push(`${f}: YAML inválido (${(err as Error).message})`);
      return undefined;
    }
  };

  const modulesR = ModulesFile.safeParse(raw('modules.yaml'));
  if (!modulesR.success) problems.push(...zodProblems('modules.yaml', modulesR.error.issues));
  let plans: PlanCatalog | undefined;
  try {
    plans = parsePlans(raw('plans.yaml'));
  } catch (err) {
    if (!(err instanceof PlansConfigError)) throw err;
    problems.push(err.message);
  }
  const capacityR = CapacityFile.safeParse(raw('capacity.yaml'));
  if (!capacityR.success) problems.push(...zodProblems('capacity.yaml', capacityR.error.issues));
  const addonsR = AddonsFile.safeParse(raw('addons.yaml'));
  if (!addonsR.success) problems.push(...zodProblems('addons.yaml', addonsR.error.issues));
  const coverageR = CoverageFile.safeParse(raw('coverage.yaml'));
  if (!coverageR.success) problems.push(...zodProblems('coverage.yaml', coverageR.error.issues));
  if (
    problems.length ||
    !modulesR.success ||
    !plans ||
    !capacityR.success ||
    !addonsR.success ||
    !coverageR.success
  )
    throw new CatalogConfigError(problems);

  const missingModules = API_MODULES.filter((m) => !modulesR.data.modules[m]);
  if (missingModules.length) problems.push(`modules.yaml sem o(s) módulo(s): ${missingModules.join(', ')}`);
  const missingCapacity = CAPACITY_TIERS.filter((c) => !capacityR.data.tiers[c]);
  if (missingCapacity.length) problems.push(`capacity.yaml sem a(s) faixa(s): ${missingCapacity.join(', ')}`);
  // as faixas que o código lê (pico do chat, teto de Comunidades...) precisam estar no módulo dono (#1446)
  for (const key of MODULE_LIMIT_KEYS) {
    const module = MODULE_LIMIT_MODULES[key];
    if (modulesR.data.modules[module] && !modulesR.data.modules[module].tiers[key])
      problems.push(`modules.yaml: ${module}.tiers sem a faixa ${key}`);
  }
  // limites por tenant lidos dos direitos (#1449): webhooks, temas e chaves publicáveis
  for (const key of Object.values(TENANT_LIMIT_TIERS))
    if (modulesR.data.modules.core_data && !modulesR.data.modules.core_data.tiers[key])
      problems.push(`modules.yaml: core_data.tiers sem a faixa ${key}`);
  if (problems.length) throw new CatalogConfigError(problems);

  const catalog: Catalog = {
    modules: modulesR.data.modules as Record<ApiModule, ModuleDef>,
    plans,
    capacity: {
      default: capacityR.data.default,
      tiers: capacityR.data.tiers as Record<CapacityTier, CapacityDef>,
    },
    addons: addonsR.data.addons,
    coverage: coverageR.data.packages,
    version: catalogVersion(texts),
  };
  problems.push(...checkConsistency(catalog));
  if (problems.length) throw new CatalogConfigError(problems);
  return catalog;
}

/** Lê `config/catalog/*.yaml` (ou `CATALOG_DIR`) e valida. */
export function loadCatalog(dir = defaultCatalogDir()): Catalog {
  const texts = {} as Record<CatalogFile, string>;
  const problems: string[] = [];
  for (const f of CATALOG_FILES) {
    try {
      texts[f] = readFileSync(join(dir, f), 'utf8');
    } catch (err) {
      problems.push(`não foi possível ler ${join(dir, f)}: ${(err as Error).message}`);
    }
  }
  if (problems.length) throw new CatalogConfigError(problems);
  return parseCatalog(texts);
}

/** Todas as faixas definidas pelos módulos, com o módulo dono. */
export function tierIndex(
  catalog: Pick<Catalog, 'modules'>,
): Map<string, { module: ApiModule; def: ModuleDef['tiers'][string] }> {
  const idx = new Map<string, { module: ApiModule; def: ModuleDef['tiers'][string] }>();
  for (const m of API_MODULES)
    for (const [k, def] of Object.entries(catalog.modules[m].tiers)) idx.set(k, { module: m, def });
  return idx;
}

/**
 * As faixas que o tenant ajusta (`api.tenant_module_limit`), com os valores do `modules.yaml` (#1446). A lista de chaves
 * é a do código (`MODULE_LIMIT_KEYS`); `parseCatalog` já recusou um catálogo sem alguma delas.
 */
export function moduleLimitDefs(catalog: Pick<Catalog, 'modules'>): ModuleLimitDefs {
  const out = {} as Record<ModuleLimitKey, ModuleLimitDef>;
  for (const key of MODULE_LIMIT_KEYS) {
    const module = MODULE_LIMIT_MODULES[key];
    const t = catalog.modules[module]?.tiers[key];
    if (!t) throw new CatalogConfigError([`modules.yaml: ${module}.tiers sem a faixa ${key}`]);
    out[key] = { module, min: t.min, max: t.max, default: t.default, tiers: t.values ?? null };
  }
  return out;
}

/**
 * Qual medida de uso alimenta cada faixa (`metric` da faixa no `modules.yaml`). Faixa sem `metric` (ex.:
 * `communities.max_communities`, contada no cadastro e não no uso) fica de fora da avaliação do mês.
 */
export function tierUsage(
  catalog: Pick<Catalog, 'modules'>,
): Record<string, { module: ApiModule; metric: ModuleUsageMetric }> {
  const out: Record<string, { module: ApiModule; metric: ModuleUsageMetric }> = {};
  for (const [key, { module, def }] of tierIndex(catalog))
    if (def.metric) out[key] = { module, metric: def.metric };
  return out;
}

/** Valor aceito para a faixa? (dentro de min e max e, quando há valores fixos, um deles). */
export function isValidTierValue(def: ModuleDef['tiers'][string], value: number): boolean {
  if (!Number.isInteger(value) || value < def.min || value > def.max) return false;
  return def.values ? def.values.includes(value) : true;
}

function requirementModules(r: Requirement | undefined): ApiModule[] {
  return [...(r?.modules ?? []), ...(r?.anyModule ?? [])];
}

/** Regras entre os arquivos: o que o Zod sozinho não enxerga. Devolve a lista de problemas (vazia = ok). */
export function checkConsistency(catalog: Omit<Catalog, 'version'>): string[] {
  const problems: string[] = [];
  const featureOwner = new Map<string, ApiModule>();
  const tiers = tierIndex(catalog);

  for (const m of API_MODULES) {
    const def = catalog.modules[m];
    const features = Object.entries(def.features);
    if (!features.length) problems.push(`módulo ${m} sem feature`);
    if (requirementModules(def.requires).includes(m)) problems.push(`módulo ${m} exige a si mesmo`);
    if (def.kind === 'data' && def.requires?.plans)
      problems.push(`módulo de dados ${m} não pode exigir plano: ele entra pelo plano`);
    for (const p of def.requires?.plans ?? [])
      if (!catalog.plans[p]) problems.push(`módulo ${m} exige o plano ${p}, que não existe em plans.yaml`);

    for (const [key, t] of Object.entries(def.tiers)) {
      if (!key.startsWith(`${m}.`)) problems.push(`faixa ${key} fora do prefixo do módulo ${m}`);
      if (t.min > t.max) problems.push(`faixa ${key}: min maior que max`);
      if (t.values?.some((v) => v < t.min || v > t.max))
        problems.push(`faixa ${key}: valor fixo fora de min e max`);
      if (t.values && new Set(t.values).size !== t.values.length)
        problems.push(`faixa ${key}: valor fixo repetido`);
      if (!isValidTierValue(t, t.default))
        problems.push(`faixa ${key}: padrão ${t.default} não é um valor aceito`);
    }

    for (const [key, f] of features) {
      const other = featureOwner.get(key);
      if (other) problems.push(`feature ${key} repetida em ${other} e ${m}`);
      featureOwner.set(key, m);
      if (requirementModules(f.requires).includes(m))
        problems.push(`feature ${key} exige o próprio módulo ${m}`);
      const modulePlans = def.requires?.plans;
      for (const p of f.requires?.plans ?? [])
        if (modulePlans && !modulePlans.includes(p))
          problems.push(`feature ${key} exige o plano ${p}, que o módulo ${m} não aceita`);
      for (const p of [...(f.plans ?? []), ...(f.requires?.plans ?? [])])
        if (!catalog.plans[p])
          problems.push(`feature ${key} cita o plano ${p}, que não existe em plans.yaml`);
      for (const p of f.plans ?? [])
        if (catalog.plans[p] && !catalog.plans[p].modules.includes(m))
          problems.push(`feature ${key} limitada ao plano ${p}, que não inclui o módulo ${m}`);
    }
  }

  // dependência circular entre módulos (pelas exigências do módulo e das features dele)
  const edges = new Map<ApiModule, ApiModule[]>();
  for (const m of API_MODULES) {
    const def = catalog.modules[m];
    edges.set(m, [
      ...requirementModules(def.requires),
      ...Object.values(def.features).flatMap((f) => requirementModules(f.requires)),
    ]);
  }
  const state = new Map<ApiModule, 'visiting' | 'done'>();
  const visit = (m: ApiModule, path: ApiModule[]): void => {
    if (state.get(m) === 'done') return;
    if (state.get(m) === 'visiting') {
      problems.push(`dependência circular: ${[...path.slice(path.indexOf(m)), m].join(' → ')}`);
      return;
    }
    state.set(m, 'visiting');
    for (const n of edges.get(m) ?? []) visit(n, [...path, m]);
    state.set(m, 'done');
  };
  for (const m of API_MODULES) visit(m, []);

  for (const [p, plan] of Object.entries(catalog.plans)) {
    for (const m of plan.modules) {
      if (catalog.modules[m].kind !== 'data')
        problems.push(`plano ${p} inclui o módulo de engajamento ${m}: engajamento é contratado à parte`);
    }
    for (const [key, value] of Object.entries(plan.tiers)) {
      const t = tiers.get(key);
      if (!t) problems.push(`plano ${p}: faixa ${key} não existe em modules.yaml`);
      else if (!plan.modules.includes(t.module))
        problems.push(`plano ${p}: faixa ${key} de módulo fora do plano`);
      else if (!isValidTierValue(t.def, value))
        problems.push(`plano ${p}: faixa ${key} = ${value} fora do aceito`);
    }
  }

  for (const [key, a] of Object.entries(catalog.addons)) {
    if (!key.startsWith(`${a.module}.`)) problems.push(`add-on ${key} fora do prefixo do módulo ${a.module}`);
    const t = tiers.get(a.tier);
    if (!t) problems.push(`add-on ${key}: faixa ${a.tier} não existe em modules.yaml`);
    else if (t.module !== a.module)
      problems.push(`add-on ${key}: faixa ${a.tier} não é do módulo ${a.module}`);
  }

  problems.push(...checkCoverage(catalog));

  let prev: CapacityDef | undefined;
  for (const c of CAPACITY_TIERS) {
    const cur = catalog.capacity.tiers[c];
    if (prev && cur) {
      for (const k of ['viewsPerMonth', 'peakConcurrent', 'chatWriters'] as const) {
        const a = prev[k];
        const b = cur[k];
        if (a === null && b !== null)
          problems.push(`capacity.yaml: ${c}.${k} tem teto depois de uma faixa sem teto`);
        if (a !== null && b !== null && b <= a)
          problems.push(`capacity.yaml: ${c}.${k} não cresce em relação à faixa anterior`);
      }
    }
    prev = cur;
  }
  return problems;
}

/** Regras dos pacotes de cobertura e da cobertura dos planos (#1763). */
function checkCoverage(catalog: Omit<Catalog, 'version'>): string[] {
  const problems: string[] = [];
  const countryPackages = Object.entries(catalog.coverage).filter(([, d]) => d.kind === 'country');
  for (const [key, d] of Object.entries(catalog.coverage)) {
    const where = `coverage.yaml: pacote ${key}`;
    const prefix = key.slice(0, key.indexOf('.'));
    const sportPrefix = d.sport.replace(/-/g, '_');
    if (prefix !== 'sport' && prefix !== sportPrefix)
      problems.push(
        `${where} fora do prefixo do esporte ${d.sport} (use ${sportPrefix}.<nome> ou sport.<nome>)`,
      );
    if (prefix === 'sport' && d.kind !== 'sport')
      problems.push(`${where}: prefixo sport. só para o esporte inteiro`);
    const regional =
      d.domesticCountries.length +
      d.domesticConfederations.length +
      d.confederations.length +
      d.include.length;
    if (d.kind === 'sport' && (regional || d.internationalScopes.length || d.exclude.length))
      problems.push(
        `${where}: pacote de esporte inteiro não tem recorte de país, confederação ou competição`,
      );
    if (d.kind === 'region' && !regional)
      problems.push(`${where}: região sem país, confederação nem competição`);
    if (d.kind === 'region' && d.confederations.length && !d.internationalScopes.length)
      problems.push(`${where}: confederações sem internationalScopes (que copas entram?)`);
    if (
      d.kind === 'country' &&
      (d.domesticCountries.length || d.domesticConfederations.length || d.confederations.length)
    )
      problems.push(`${where}: o pacote de país não fixa países nem confederações (o cliente escolhe)`);
    const both = d.include.filter((c) => d.exclude.includes(c));
    if (both.length) problems.push(`${where}: competição em include e exclude: ${both.join(', ')}`);
  }
  if (countryPackages.length > 1)
    problems.push(
      `coverage.yaml: só um pacote de país (kind: country) por enquanto; há ${countryPackages.map(([k]) => k).join(', ')}`,
    );
  for (const [p, plan] of Object.entries(catalog.plans)) {
    const c = plan.coverage;
    if (!c) continue;
    for (const k of c.packages) {
      if (!catalog.coverage[k])
        problems.push(`plano ${p}: pacote de cobertura ${k} não existe em coverage.yaml`);
      else if (catalog.coverage[k].kind === 'country')
        problems.push(`plano ${p}: o pacote de país ${k} entra por countries, não por packages`);
    }
    if (c.countries > 0 && !countryPackages.length)
      problems.push(`plano ${p}: inclui países, mas coverage.yaml não tem pacote de país`);
    if (c.all && (c.countries || c.packages.length))
      problems.push(`plano ${p}: coverage.all já cobre tudo; tire countries e packages`);
  }
  return problems;
}

/** A exigência está cumprida por este plano e estes módulos? */
export function meetsRequirement(
  r: Requirement | undefined,
  plan: ApiPlan,
  modules: readonly ApiModule[],
): boolean {
  if (!r) return true;
  if (r.plans && !r.plans.includes(plan)) return false;
  if (r.modules && !r.modules.every((m) => modules.includes(m))) return false;
  if (r.anyModule && !r.anyModule.some((m) => modules.includes(m))) return false;
  return true;
}

/** Features ligadas por um plano e uma lista de módulos (em ordem alfabética). */
export function featuresFor(
  catalog: Pick<Catalog, 'modules'>,
  plan: ApiPlan,
  modules: readonly ApiModule[],
): string[] {
  const out: string[] = [];
  for (const m of modules) {
    for (const [key, f] of Object.entries(catalog.modules[m].features)) {
      if (f.plans && !f.plans.includes(plan)) continue;
      if (!meetsRequirement(f.requires, plan, modules)) continue;
      out.push(key);
    }
  }
  return out.sort();
}
