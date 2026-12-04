import * as z from 'zod';
import {
  API_MODULES,
  CAPACITY_TIERS,
  PLAN_ID_RE,
  MODULE_USAGE_METRICS,
  type CapacityTier,
  type ModuleUsageMetric,
} from '@galaxie/db/schema';

/**
 * Formato dos arquivos de `config/catalog/` (plataforma comercial F1). Só estrutura: preço, moeda e ids do Stripe
 * ficam no banco (`billing.price`), porque esta repo é pública.
 */

const moduleId = z.enum(API_MODULES);
/** Plano: chave de `plans.yaml` (#1447, sem enum). Que o plano existe, confere o `checkConsistency`. */
const planId = z.string().regex(PLAN_ID_RE, 'chave de plano em snake_case');
/** Chave de faixa ou feature: `<modulo>.<nome>` em snake_case. */
const dottedKey = z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'chave no formato modulo.nome');

/** O que o tenant precisa ter para contratar um módulo ou ligar uma feature. */
export const Requirement = z
  .object({
    /** Um destes planos de dados. */
    plans: z.array(planId).min(1).optional(),
    /** Todos estes módulos. */
    modules: z.array(moduleId).min(1).optional(),
    /** Pelo menos um destes módulos. */
    anyModule: z.array(moduleId).min(2).optional(),
  })
  .strict();
export type Requirement = z.output<typeof Requirement>;

export const TierDef = z
  .object({
    min: z.number().int().nonnegative(),
    max: z.number().int().positive(),
    default: z.number().int().nonnegative(),
    /** Valores fixos aceitos (ex.: pico do chat); sem a lista, qualquer inteiro entre min e max. */
    values: z.array(z.number().int().nonnegative()).min(2).optional(),
    /**
     * Medida de uso do mês que esta faixa limita (`api.module_usage_monthly.metric`): a avaliação de uso compara as duas
     * (aviso em 80%, excedente acima). Sem `metric`, a faixa não é medida no uso (ex.: teto contado no cadastro).
     */
    metric: z
      .enum(Object.keys(MODULE_USAGE_METRICS) as [ModuleUsageMetric, ...ModuleUsageMetric[]])
      .optional(),
  })
  .strict();
export type TierDef = z.output<typeof TierDef>;

export const FeatureDef = z
  .object({
    /** Só estes planos ligam a feature; sem a lista, ela vem com o módulo. */
    plans: z.array(planId).min(1).optional(),
    requires: Requirement.optional(),
  })
  .strict();
export type FeatureDef = z.output<typeof FeatureDef>;

export const MODULE_STATUSES = ['available', 'contract', 'soon', 'closed'] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];

export const ModuleDef = z
  .object({
    kind: z.enum(['data', 'engage']),
    name: z.string().min(1),
    status: z.enum(MODULE_STATUSES),
    trialDays: z.number().int().positive().nullable(),
    requires: Requirement.optional(),
    tiers: z.record(dottedKey, TierDef).default({}),
    features: z.record(
      dottedKey,
      FeatureDef.nullable().transform((f) => f ?? {}),
    ),
  })
  .strict();
export type ModuleDef = z.output<typeof ModuleDef>;

export const ModulesFile = z.object({ modules: z.partialRecord(moduleId, ModuleDef) }).strict();

/** Modelo de plano de dados (`config/catalog/plans.yaml`), copiado para o tenant no onboarding. */
export const PlanTemplate = z
  .object({
    name: z.string().min(1),
    modules: z.array(moduleId).min(1),
    markets: z.array(z.string().regex(/^[A-Za-z]{2}$/, 'país ISO2')).default([]),
    sports: z.array(z.string().regex(/^[a-z0-9-]+$/, 'slug de esporte')).default([]),
    rateLimitPerMinute: z.number().int().positive(),
    dailyRequestQuota: z.number().int().positive().nullable().default(null),
    defaultKeyEnv: z.enum(['live', 'test']).default('live'),
    /**
     * Plano com prazo (o `trial` legado): a conta nasce no estado trial com o prazo de `TRIAL_DAYS` (Ajustes › Clientes ›
     * Cadastros e trials; decisão do Wagner de 03/12: o painel manda nos dias, não o catálogo).
     */
    trial: z.boolean().default(false),
    /** O cliente contrata sozinho, pela loja; false = só por contrato. */
    selfService: z.boolean().default(false),
    /** O plano com que a conta nasce no cadastro em autoatendimento (PL3): exatamente um plano, e `selfService`. */
    signup: z.boolean().default(false),
    /** Faixas que o plano fixa para os módulos dele (`modulo.faixa` → valor). */
    tiers: z.record(dottedKey, z.number().int().nonnegative()).default({}),
  })
  .strict();
export type PlanTemplate = z.output<typeof PlanTemplate>;

export const PlansFile = z.object({ plans: z.record(planId, PlanTemplate) }).strict();

// Uma definição só (#1446): a do `@galaxie/db`, que também é a do check constraint `organization_capacity_tier`.
export { CAPACITY_TIERS, type CapacityTier };

export const CapacityDef = z
  .object({
    /** null = sem teto no catálogo (sob reserva, por contrato). */
    viewsPerMonth: z.number().int().positive().nullable(),
    peakConcurrent: z.number().int().positive().nullable(),
    chatWriters: z.number().int().positive().nullable(),
    selfService: z.boolean(),
  })
  .strict();
export type CapacityDef = z.output<typeof CapacityDef>;

export const CapacityFile = z
  .object({
    default: z.enum(CAPACITY_TIERS),
    tiers: z.partialRecord(z.enum(CAPACITY_TIERS), CapacityDef),
  })
  .strict();

export const AddonDef = z
  .object({
    module: moduleId,
    billing: z.enum(['recurring', 'metered']),
    unit: z.string().regex(/^[a-z_]+$/),
    tier: dottedKey,
    status: z.enum(['proposed', 'decided']),
  })
  .strict();
export type AddonDef = z.output<typeof AddonDef>;

export const AddonsFile = z.object({ addons: z.record(dottedKey, AddonDef) }).strict();
