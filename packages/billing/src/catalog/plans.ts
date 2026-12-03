import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { TRIAL_PLAN, type ApiModule, type ApiPlan } from '@galaxie/db/schema';
import { PlansFile, type PlanTemplate } from './schema.js';
import { defaultCatalogDir } from './paths.js';

/** Planos do catálogo, na ordem do `plans.yaml` (a ordem é a da escada de upgrade da loja). */
export type PlanCatalog = Record<ApiPlan, PlanTemplate>;

export class PlansConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlansConfigError';
  }
}

/** `config/catalog/plans.yaml` (ou `CATALOG_DIR`/plans.yaml). */
export function defaultPlansPath(): string {
  return `${defaultCatalogDir()}/plans.yaml`;
}

/**
 * Valida o conteúdo já interpretado do YAML. Plano é o que o yaml diz (#1447); o código só exige o `trial`, que também é
 * a tabela de limites das contas em teste, e um único plano de cadastro (`signup`).
 */
export function parsePlans(raw: unknown): PlanCatalog {
  const r = PlansFile.safeParse(raw);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ');
    throw new PlansConfigError(`config/catalog/plans.yaml inválido — ${issues}`);
  }
  if (!r.data.plans[TRIAL_PLAN])
    throw new PlansConfigError(
      `config/catalog/plans.yaml sem o plano ${TRIAL_PLAN} (tabela de limites do teste)`,
    );
  const signup = Object.entries(r.data.plans).filter(([, t]) => t.signup);
  if (signup.length !== 1)
    throw new PlansConfigError(
      `config/catalog/plans.yaml precisa de exatamente um plano com signup: true (tem ${signup.length})`,
    );
  if (!signup[0]![1].selfService)
    throw new PlansConfigError(
      `config/catalog/plans.yaml: o plano de cadastro ${signup[0]![0]} precisa de selfService`,
    );
  const plans: PlanCatalog = {};
  for (const [p, t] of Object.entries(r.data.plans)) {
    plans[p] = {
      ...t,
      modules: [...new Set(t.modules)] as ApiModule[],
      markets: t.markets.map((m) => m.toUpperCase()),
    };
  }
  return plans;
}

/** Lê e valida os modelos de plano (padrão: config/catalog/plans.yaml; `PLANS_CONFIG_PATH` sobrescreve). */
export function loadPlans(path = process.env.PLANS_CONFIG_PATH ?? defaultPlansPath()): PlanCatalog {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new PlansConfigError(`Não foi possível ler ${path}: ${(err as Error).message}`);
  }
  return parsePlans(parse(text));
}

/** O plano existe no catálogo carregado? (o tipo `ApiPlan` é `string`: quem recebe plano de fora confere aqui) */
export function isPlan(plans: PlanCatalog, plan: string): plan is ApiPlan {
  return Object.hasOwn(plans, plan);
}

/** O modelo do plano; lança `PlansConfigError` se o plano não está no catálogo. */
export function planTemplate(plans: PlanCatalog, plan: ApiPlan): PlanTemplate {
  if (!isPlan(plans, plan))
    throw new PlansConfigError(`plano ${plan} não existe em config/catalog/plans.yaml`);
  return plans[plan]!;
}

/** O plano com que a conta nasce no cadastro em autoatendimento (`signup: true`; `parsePlans` garante um só). */
export function signupPlan(plans: PlanCatalog): ApiPlan {
  return Object.keys(plans).find((p) => plans[p]!.signup)!;
}
