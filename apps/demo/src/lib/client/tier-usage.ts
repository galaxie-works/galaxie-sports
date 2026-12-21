/**
 * Uso do mês contra as faixas contratadas, por marca (plataforma comercial F6, #1138; doc 04: "o cliente vê o uso e a
 * projeção"). Só no servidor: lê o uso consolidado (`api.module_usage_monthly`, a cada 5 min) e resolve os direitos e
 * a avaliação com as mesmas funções do aviso por e-mail e do fechamento do mês. A capacidade é da organização: soma o
 * uso de todas as marcas dela (#1965). Nada desliga: a faixa é aviso e
 * excedente no fechamento.
 */
import {
  assessUsage,
  entitlements,
  isCapacityKey,
  projectedUsage,
  tierUsage,
  type UsageLevel,
} from '@galaxie/billing';
import { MODULE_USAGE_METRICS, type ApiModule, type ModuleUsageMetric } from '@galaxie/db/schema';
import { organizationUsageReadings, type TenantUsageReading } from '@galaxie/db/usage-readings';

import { builderDb } from '@/lib/builder/store';
import { catalog } from '@/lib/client/entitlements';

/** Faixas de capacidade e a medida de cada uma (as de módulo vêm do catálogo). */
const CAPACITY: Record<string, ModuleUsageMetric> = {
  'capacity.viewsPerMonth': 'widget_views',
  'capacity.peakConcurrent': 'peak_connections',
};

/** Medidas distintas que não crescem com os dias. */
const NOT_PROJECTED = new Set<ModuleUsageMetric>(['active_markets']);

export interface TierUsageRow {
  key: string;
  /** Módulo da faixa; null = faixa de capacidade da organização. */
  module: ApiModule | null;
  metric: ModuleUsageMetric | null;
  used: number;
  limit: number | null;
  level: UsageLevel;
  overage: number;
  /** Uso projetado até o fim do mês e o excedente que ele daria. */
  projected: number;
  projectedOverage: number;
}

export interface TierUsageView {
  /** Mês corrente, `YYYY-MM` (UTC). */
  month: string;
  rows: TierUsageRow[];
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/**
 * A capacidade soma as marcas da organização: quem só alcança uma marca não vê o número quando há uso de outra (daria
 * para achar o da outra por subtração). Sem uso de outra marca, o número é o da própria marca e aparece para todos.
 */
export const showsCapacity = (
  readings: readonly Pick<TenantUsageReading, 'tenantId'>[],
  tenantId: string,
  seesOrganization: boolean,
): boolean => seesOrganization || readings.every((r) => r.tenantId === tenantId);

/**
 * Uso das faixas da marca no mês corrente; null = sem direitos (tenant inexistente) ou faixa nenhuma a mostrar.
 * `seesOrganization`: quem pede responde pela cobrança da organização (`canManageBilling`).
 */
export async function getTierUsage(
  tenantId: string,
  { seesOrganization, now = new Date() }: { seesOrganization: boolean; now?: Date },
): Promise<TierUsageView | null> {
  if (!isUuid(tenantId)) return null;
  const c = catalog();
  const ent = await entitlements({ db: builderDb(), catalog: c }, tenantId);
  if (!ent) return null;
  const month = now.toISOString().slice(0, 7);
  const readings = await organizationUsageReadings(builderDb(), tenantId, month);
  const usage = tierUsage(c);
  const capacity = showsCapacity(readings, tenantId, seesOrganization);
  const checks = assessUsage(ent, readings, usage, tenantId).filter((c) => capacity || !isCapacityKey(c.key));
  if (!checks.length) return null;
  return {
    month,
    rows: checks.map((check) => {
      const metric = CAPACITY[check.key] ?? usage[check.key]?.metric ?? null;
      // pico e países não se projetam: o pico é o maior visto e os países saturam cedo (não crescem com os dias)
      const aggregate =
        metric && (MODULE_USAGE_METRICS[metric] === 'max' || NOT_PROJECTED.has(metric)) ? 'max' : 'sum';
      const projected = projectedUsage(check.used, aggregate, now);
      return {
        key: check.key,
        module: usage[check.key]?.module ?? null,
        metric,
        used: check.used,
        limit: check.limit,
        level: check.level,
        overage: check.overage,
        projected,
        projectedOverage: check.limit === null ? 0 : Math.max(0, projected - check.limit),
      };
    }),
  };
}
