import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import {
  catalogVersion,
  moduleTrial,
  organization,
  tenant,
  tenantCompetitionGrant,
  tenantCoverageCountry,
  tenantModuleLimit,
  tenantOverride,
  wallet,
} from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import type { CapacityTier } from '../catalog/schema.js';
import {
  resolveEntitlements,
  type EntitlementInputs,
  type Entitlements,
  type ResolveOptions,
} from './resolve.js';

/**
 * Lê do banco o que a resolução precisa; null = tenant não existe. A faixa de capacidade é da organização (PL23,
 * `billing.organization.capacity_tier`); a coluna da marca só vale para a marca que ainda não tem organização.
 */
export async function loadEntitlementInputs(
  db: Database,
  tenantId: string,
  now = new Date(),
): Promise<EntitlementInputs | null> {
  const [t] = await db
    .select({
      id: tenant.id,
      plan: tenant.plan,
      modules: tenant.modules,
      markets: tenant.markets,
      sports: tenant.sports,
      rateLimitPerMinute: tenant.rateLimitPerMinute,
      dailyRequestQuota: tenant.dailyRequestQuota,
      trialEndsAt: tenant.trialEndsAt,
      state: tenant.state,
      catalogVersion: tenant.catalogVersion,
      capacityTier: sql<string | null>`coalesce(${organization.capacityTier}, ${tenant.capacityTier})`,
      organizationId: tenant.organizationId,
      coverage: tenant.coverage,
      coverageExtraCountries: tenant.coverageExtraCountries,
    })
    .from(tenant)
    .leftJoin(organization, eq(organization.id, tenant.organizationId))
    .where(eq(tenant.id, tenantId))
    .limit(1);
  if (!t) return null;
  const { coverage, coverageExtraCountries, ...tenantRow } = t;
  const [moduleLimits, overrides, wallets, moduleTrials, coverageCountries, competitionGrants] =
    await Promise.all([
      db
        .select({ key: tenantModuleLimit.key, value: tenantModuleLimit.value })
        .from(tenantModuleLimit)
        .where(eq(tenantModuleLimit.tenantId, tenantId)),
      db
        .select({
          id: tenantOverride.id,
          kind: tenantOverride.kind,
          key: tenantOverride.key,
          value: tenantOverride.value,
          validUntil: tenantOverride.validUntil,
          revokedAt: tenantOverride.revokedAt,
          createdAt: tenantOverride.createdAt,
        })
        .from(tenantOverride)
        .where(
          and(
            eq(tenantOverride.tenantId, tenantId),
            isNull(tenantOverride.revokedAt),
            gt(tenantOverride.validUntil, now),
          ),
        ),
      db
        .select({ available: wallet.available, status: wallet.status })
        .from(wallet)
        .where(eq(wallet.tenantId, tenantId))
        .limit(1),
      // testes de módulo em curso (F3, decisão 9): o prazo que a loja mostra e que o cache respeita
      db
        .select({ module: moduleTrial.module, endsAt: moduleTrial.endsAt })
        .from(moduleTrial)
        .where(and(eq(moduleTrial.tenantId, tenantId), gt(moduleTrial.endsAt, now))),
      // países do pacote de país (#1763): só interessam ao tenant com cobertura definida
      coverage === null
        ? Promise.resolve([])
        : db
            .select({
              sport: tenantCoverageCountry.sport,
              countryCode: tenantCoverageCountry.countryCode,
              createdAt: tenantCoverageCountry.createdAt,
            })
            .from(tenantCoverageCountry)
            .where(eq(tenantCoverageCountry.tenantId, tenantId)),
      // ligas avulsas por contrato vigentes (#1763)
      coverage === null
        ? Promise.resolve([])
        : db
            .select({
              sport: tenantCompetitionGrant.sport,
              competitionSlug: tenantCompetitionGrant.competitionSlug,
              validUntil: tenantCompetitionGrant.validUntil,
              revokedAt: tenantCompetitionGrant.revokedAt,
            })
            .from(tenantCompetitionGrant)
            .where(
              and(
                eq(tenantCompetitionGrant.tenantId, tenantId),
                isNull(tenantCompetitionGrant.revokedAt),
                gt(tenantCompetitionGrant.validUntil, now),
              ),
            ),
    ]);
  return {
    tenant: { ...tenantRow, capacityTier: (tenantRow.capacityTier ?? null) as CapacityTier | null },
    moduleLimits,
    overrides,
    wallet: wallets[0] ?? null,
    moduleTrials,
    coverage: { packages: coverage, extraCountries: coverageExtraCountries, countries: coverageCountries },
    competitionGrants,
  };
}

/** Cache chave-valor (o Valkey da API, pelo ioredis, cabe aqui). */
export interface EntitlementsCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/** A versão do catálogo entra na chave: depois de um deploy que muda o catálogo, o cache antigo não é lido. */
export const entitlementsCacheKey = (catalogVersion: string, tenantId: string): string =>
  `billing:entitlements:${catalogVersion}:${tenantId}`;

/** Fallback do cache: mesmo sem invalidação, uma mudança vale em até um minuto (como o cache do autenticador). */
export const ENTITLEMENTS_CACHE_SECONDS = 60;

export type EntitlementsDeps = {
  db: Database;
  catalog: Catalog;
  cache?: EntitlementsCacheStore | null;
  galaxieTenantIds?: readonly string[];
  cacheSeconds?: number;
  now?: () => Date;
};

/**
 * Os direitos do tenant: a função única que API, console, `engage-api`, Cosmos e widgets consultam. Lê o cache e,
 * sem ele, resolve pelo banco e grava. Falha do cache nunca derruba a resposta: cai para o banco.
 */
export async function entitlements(deps: EntitlementsDeps, tenantId: string): Promise<Entitlements | null> {
  const key = entitlementsCacheKey(deps.catalog.version, tenantId);
  if (deps.cache) {
    try {
      const hit = await deps.cache.get(key);
      if (hit) {
        const parsed = JSON.parse(hit) as Entitlements;
        if (parsed && parsed.tenantId === tenantId) return parsed;
      }
    } catch {
      // Valkey fora: segue pelo banco
    }
  }
  const now = deps.now?.() ?? new Date();
  const inputs = await loadEntitlementInputs(deps.db, tenantId, now);
  if (!inputs) return null;
  const opts: ResolveOptions = { now };
  if (deps.galaxieTenantIds) opts.galaxieTenantIds = deps.galaxieTenantIds;
  const resolved = resolveEntitlements(deps.catalog, inputs, opts);
  if (deps.cache) {
    const ttl = cacheTtlSeconds(
      deps.cacheSeconds ?? ENTITLEMENTS_CACHE_SECONDS,
      [
        inputs.tenant.trialEndsAt,
        ...inputs.overrides.map((o) => o.validUntil),
        ...(inputs.moduleTrials ?? []).map((m) => m.endsAt),
        ...(inputs.competitionGrants ?? []).map((g) => g.validUntil),
      ],
      now,
    );
    if (ttl > 0) {
      try {
        await deps.cache.set(key, JSON.stringify(resolved), 'EX', ttl);
      } catch {
        // sem cache, a próxima leitura vai ao banco
      }
    }
  }
  return resolved;
}

/**
 * Segundos de cache: o padrão, nunca além do fim do trial nem da exceção que vence primeiro. Arredonda para baixo (o
 * cache vence antes do prazo, nunca depois); com menos de um segundo até um prazo, 0 = não grava.
 */
export function cacheTtlSeconds(max: number, deadlines: readonly (Date | null)[], now: Date): number {
  let ttl = max;
  for (const d of deadlines) {
    if (!d) continue;
    const ms = d.getTime() - now.getTime();
    if (ms <= 0) continue;
    ttl = Math.min(ttl, Math.floor(ms / 1000));
  }
  return Math.max(0, ttl);
}

/** Apaga o cache do tenant: chamar depois de qualquer mudança de plano, módulo, faixa, exceção ou estado. */
export async function invalidateEntitlements(
  cache: EntitlementsCacheStore | null | undefined,
  catalog: Pick<Catalog, 'version'>,
  tenantId: string,
): Promise<void> {
  if (!cache) return;
  try {
    await cache.del(entitlementsCacheKey(catalog.version, tenantId));
  } catch {
    // o TTL curto cobre a falha
  }
}

/** Registra a versão do catálogo carregada (idempotente). Chamado na subida da API. */
export async function recordCatalogVersion(db: Database, version: string): Promise<void> {
  await db.insert(catalogVersion).values({ version }).onConflictDoNothing();
}
