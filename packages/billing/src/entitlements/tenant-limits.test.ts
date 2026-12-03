import { describe, expect, it } from 'vitest';
import { loadCatalog, parseCatalog, CATALOG_FILES, type CatalogFile } from '../catalog/catalog.js';
import { defaultCatalogDir } from '../catalog/paths.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TENANT_LIMIT_FALLBACKS,
  TENANT_LIMIT_TIERS,
  tenantLimit,
  type TenantLimit,
} from './tenant-limits.js';

describe('limites por tenant vindos dos direitos (#1449)', () => {
  const catalog = loadCatalog();
  const limits = Object.keys(TENANT_LIMIT_TIERS) as TenantLimit[];

  it('o padrão da faixa no yaml é o mesmo teto que valia fixo no código (ninguém perde nada)', () => {
    for (const l of limits)
      expect(catalog.modules.core_data.tiers[TENANT_LIMIT_TIERS[l]]?.default, l).toBe(
        TENANT_LIMIT_FALLBACKS[l],
      );
  });

  it('vale a faixa dos direitos; sem ela, o padrão do catálogo', () => {
    expect(tenantLimit(catalog, { tiers: { 'core_data.webhooks': 12 } }, 'webhooks')).toBe(12);
    expect(tenantLimit(catalog, { tiers: {} }, 'webhooks')).toBe(5);
    expect(tenantLimit(catalog, null, 'publishableKeys')).toBe(20);
    expect(tenantLimit(catalog, undefined, 'widgetThemes')).toBe(50);
  });

  it('catálogo sem uma dessas faixas não sobe', () => {
    const texts = Object.fromEntries(
      CATALOG_FILES.map((f) => [f, readFileSync(join(defaultCatalogDir(), f), 'utf8')]),
    ) as Record<CatalogFile, string>;
    texts['modules.yaml'] = texts['modules.yaml'].replace('core_data.webhooks:', 'core_data.ganchos:');
    expect(() => parseCatalog(texts)).toThrow(/core_data\.tiers sem a faixa core_data\.webhooks/);
  });
});
