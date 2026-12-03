import { MAX_WEBHOOKS_PER_TENANT } from '@galaxie/db/webhooks';
import { MAX_PUBLISHABLE_KEYS_PER_TENANT, MAX_WIDGET_THEMES_PER_TENANT } from '@galaxie/db/widgets';
import type { Catalog } from '../catalog/catalog.js';
import type { Entitlements } from './resolve.js';

/**
 * Limites por tenant que são decisão comercial (#1449): faixas do `core_data` no `modules.yaml`, lidas dos direitos. O
 * plano (`tiers` no plans.yaml) e a exceção do tenant (`tenant_override` tier) mudam o valor sem deploy.
 */
export const TENANT_LIMIT_TIERS = {
  webhooks: 'core_data.webhooks',
  widgetThemes: 'core_data.widget_themes',
  publishableKeys: 'core_data.publishable_keys',
} as const;
export type TenantLimit = keyof typeof TENANT_LIMIT_TIERS;

/** Os padrões que o `@galaxie/db` aplica quando o chamador não passa o limite (o teste confere com o yaml). */
export const TENANT_LIMIT_FALLBACKS: Record<TenantLimit, number> = {
  webhooks: MAX_WEBHOOKS_PER_TENANT,
  widgetThemes: MAX_WIDGET_THEMES_PER_TENANT,
  publishableKeys: MAX_PUBLISHABLE_KEYS_PER_TENANT,
};

/**
 * O limite efetivo do tenant: a faixa dos direitos; sem ela (tenant sem `core_data`, ou sem direitos), o padrão da
 * faixa no catálogo.
 */
export function tenantLimit(
  catalog: Pick<Catalog, 'modules'>,
  ent: Pick<Entitlements, 'tiers'> | null | undefined,
  limit: TenantLimit,
): number {
  const key = TENANT_LIMIT_TIERS[limit];
  return ent?.tiers[key] ?? catalog.modules.core_data?.tiers[key]?.default ?? TENANT_LIMIT_FALLBACKS[limit];
}
