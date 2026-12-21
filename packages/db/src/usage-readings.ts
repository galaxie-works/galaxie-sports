/**
 * Uso consolidado do mês (`api.module_usage_monthly`) de todas as marcas da organização da marca pedida, cada leitura
 * com a sua marca (#1965): as faixas dos módulos são da marca e a capacidade é da organização, então quem avalia
 * (`assessUsage`) precisa das duas. Marca sem organização (legado) traz só o uso dela. Uma consulta só para o aviso por
 * e-mail, o fechamento do mês e o painel do cliente.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from './client.js';
import { moduleUsageMonthly, tenant, type ApiModule, type ModuleUsageMetric } from './schema/index.js';

export interface TenantUsageReading {
  tenantId: string;
  module: ApiModule;
  metric: ModuleUsageMetric;
  value: number;
}

/** `month` = `YYYY-MM` (UTC). */
export async function organizationUsageReadings(
  db: Pick<Database, 'select'>,
  tenantId: string,
  month: string,
): Promise<TenantUsageReading[]> {
  const own = alias(tenant, 'own');
  return db
    .select({
      tenantId: moduleUsageMonthly.tenantId,
      module: moduleUsageMonthly.module,
      metric: moduleUsageMonthly.metric,
      value: moduleUsageMonthly.value,
    })
    .from(moduleUsageMonthly)
    .where(
      and(
        eq(moduleUsageMonthly.month, `${month}-01`),
        inArray(
          moduleUsageMonthly.tenantId,
          db
            .select({ id: tenant.id })
            .from(own)
            .innerJoin(tenant, or(eq(tenant.id, own.id), eq(tenant.organizationId, own.organizationId)))
            .where(eq(own.id, tenantId)),
        ),
      ),
    );
}
