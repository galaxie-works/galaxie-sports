import { eq, sql } from 'drizzle-orm';
import { API_MODULES, apiKey, tenant, type ApiModule, type ApiPlan, type Database } from '@galaxie/db';
import { createApiKey, type CreatedKey } from '@galaxie/db/api-keys';
import {
  loadPlans,
  planTemplate,
  recordTenantCreated,
  transitionTenantState,
  type PlanCatalog,
} from '@galaxie/billing';

export { createApiKey, type CreatedKey };

/** Banco ou transação (as funções abaixo podem rodar dentro de `db.transaction`). */
export type DbOrTx = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

export interface TenantInput {
  slug: string;
  name: string;
  plan: ApiPlan;
  /** Padrão: módulos do plano (`config/catalog/plans.yaml`). */
  modules?: ApiModule[];
  markets?: string[];
  sports?: string[];
  /** Padrão: o do plano. */
  rateLimitPerMinute?: number;
  /** Padrão: a do banco (sem cota); o onboarding pelo modelo (`resolveTenantValues`) usa a do plano. */
  dailyRequestQuota?: number | null;
  /** Fim do trial (plano `trial`); null = sem prazo. */
  trialEndsAt?: Date | null;
}

let defaultPlans: PlanCatalog | undefined;

export function isModule(value: string): value is ApiModule {
  return (API_MODULES as readonly string[]).includes(value);
}

/**
 * Cria o tenant ou atualiza o existente com o mesmo slug (idempotente). Na criação, a máquina de estados (F3) nasce em
 * `draft` e vai a `trial` (com prazo) ou `active` (contrato), causa `provision`; na atualização o estado não muda.
 */
export async function upsertTenant(
  db: DbOrTx,
  input: TenantInput,
  actor = 'cli:tenant-create',
  plans: PlanCatalog = (defaultPlans ??= loadPlans()),
): Promise<{ id: string; created: boolean }> {
  // módulos e limite por minuto vêm do modelo do plano (#1447: antes, PLAN_MODULES e 120 fixos no código)
  const template = planTemplate(plans, input.plan);
  const values = {
    slug: input.slug,
    name: input.name,
    plan: input.plan,
    modules: input.modules ?? [...template.modules],
    markets: (input.markets ?? []).map((m) => m.toUpperCase()),
    sports: input.sports ?? [],
    rateLimitPerMinute: input.rateLimitPerMinute ?? template.rateLimitPerMinute,
    ...(input.dailyRequestQuota !== undefined ? { dailyRequestQuota: input.dailyRequestQuota } : {}),
    ...(input.trialEndsAt !== undefined ? { trialEndsAt: input.trialEndsAt } : {}),
  };
  const [row] = await db
    .insert(tenant)
    .values({ ...values, state: 'draft' })
    .onConflictDoUpdate({ target: tenant.slug, set: { ...values, updatedAt: sql`now()` } })
    .returning({ id: tenant.id, created: sql<boolean>`(xmax = 0)` });
  const t = row!;
  if (t.created) {
    const now = new Date();
    await recordTenantCreated(db, t.id, { cause: 'provision', actor, now });
    await transitionTenantState(db, t.id, input.trialEndsAt ? 'trial' : 'active', {
      cause: 'provision',
      actor,
      reason: 'criação pela CLI tenant:create (upsertTenant)',
      now,
    });
  }
  return t;
}

export async function revokeApiKey(db: Database, keyId: string, at = new Date()): Promise<void> {
  await db.update(apiKey).set({ revokedAt: at }).where(eq(apiKey.id, keyId));
}
