/**
 * Cobertura da marca em Planos e módulos (#1763, fase 3), só no servidor: o que o plano inclui, os pacotes assinados,
 * os países escolhidos e o preço de cada pacote à venda no ciclo da assinatura (ou nos dois, sem assinatura). Preço é
 * dado (`billing.price`), nunca código: pacote sem preço cadastrado aparece sem botão.
 */
import {
  allowedCountries,
  countryPackage,
  coverageItemKey,
  liveSubscriptionOf,
  loadActivePrices,
  pickPrice,
  purchasablePackages,
} from '@galaxie/billing';
import { country, organization, tenant, tenantCoverageCountry } from '@galaxie/db/schema';
import { asc, eq } from 'drizzle-orm';

import { builderDb } from '@/lib/builder/store';
import { catalog } from '@/lib/client/entitlements';

export interface CoveragePackageView {
  key: string;
  name: string;
  kind: 'country' | 'region' | 'sport';
  sport: string;
  subscribed: boolean;
  /** Preço por ciclo, na menor unidade; null = sem preço cadastrado. */
  price: { amountMinor: number; currency: 'usd' | 'brl'; interval: 'month' | 'year' } | null;
}

export interface CoverageSummary {
  /** O plano cobre tudo (Live Intelligence, Enterprise): nada a escolher. */
  all: boolean;
  /** A marca já tem cobertura definida (escolheu país ou comprou pacote). */
  defined: boolean;
  /** Países que pode escolher (o plano mais os comprados). */
  allowed: number;
  extraCountries: number;
  countries: string[];
  countryOptions: { code: string; name: string }[];
  packages: CoveragePackageView[];
  hasSubscription: boolean;
}

const pick = (name: Record<string, string> | null, locale: string) =>
  name?.[locale] ?? name?.en ?? name?.['pt-BR'] ?? Object.values(name ?? {})[0] ?? '';

export async function readCoverageSummary(
  tenantId: string,
  organizationId: string,
  locale: string,
): Promise<CoverageSummary | null> {
  const db = builderDb();
  const cat = catalog();
  const [t] = await db
    .select({ plan: tenant.plan, coverage: tenant.coverage, extra: tenant.coverageExtraCountries })
    .from(tenant)
    .where(eq(tenant.id, tenantId));
  if (!t) return null;
  const allowed = allowedCountries(cat, t.plan, t.extra);
  if (allowed === null)
    return {
      all: true,
      defined: t.coverage !== null,
      allowed: 0,
      extraCountries: 0,
      countries: [],
      countryOptions: [],
      packages: [],
      hasSubscription: false,
    };

  const [org] = await db
    .select({ country: organization.country, currency: organization.currency })
    .from(organization)
    .where(eq(organization.id, organizationId));
  const [live, rows, chosen, countries] = await Promise.all([
    liveSubscriptionOf(db, organizationId),
    loadActivePrices(db),
    db
      .select({ code: tenantCoverageCountry.countryCode })
      .from(tenantCoverageCountry)
      .where(eq(tenantCoverageCountry.tenantId, tenantId))
      .orderBy(asc(tenantCoverageCountry.createdAt)),
    db.select({ code: country.code, name: country.name }).from(country),
  ]);
  const currency = live?.currency ?? org?.currency ?? 'usd';
  const interval = live?.interval ?? 'month';
  const market = org?.country ?? 'ZZ';
  const subscribed = new Set(t.coverage ?? []);
  const cp = countryPackage(cat)?.[0];

  const packages = purchasablePackages(cat, t.plan).map((key): CoveragePackageView => {
    const def = cat.coverage[key]!;
    const row =
      pickPrice(rows, 'addon', coverageItemKey(key), { market, currency, interval }) ??
      pickPrice(rows, 'addon', coverageItemKey(key), { market, currency: 'usd', interval });
    return {
      key,
      name: def.name,
      kind: def.kind,
      sport: def.sport,
      subscribed: key === cp ? t.extra > 0 : subscribed.has(key),
      price:
        row && row.amountMinor > 0
          ? { amountMinor: row.amountMinor, currency: row.currency, interval: interval as 'month' | 'year' }
          : null,
    };
  });

  return {
    all: false,
    defined: t.coverage !== null,
    allowed,
    extraCountries: t.extra,
    countries: chosen.map((c) => c.code),
    countryOptions: countries
      .filter((c) => c.code !== 'WORLD' && /^[A-Z]{2}(-[A-Z]{3})?$/.test(c.code))
      .map((c) => ({ code: c.code, name: pick(c.name as Record<string, string> | null, locale) || c.code }))
      .sort((a, b) => a.name.localeCompare(b.name, locale)),
    packages,
    hasSubscription: Boolean(live && ['active', 'trialing'].includes(live.status)),
  };
}
