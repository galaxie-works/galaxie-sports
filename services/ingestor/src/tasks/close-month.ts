/**
 * `billing.close_month` (plataforma comercial F6, #1138; doc 04 §Cobrança e medição): uma vez por dia, fecha o mês
 * anterior de cada marca que teve uso nele e manda o excedente com preço medido ao Billing Meter do Stripe.
 *
 * - **Extrato** (`billing.usage_statement`): uma linha por marca, mês e faixa, com o uso consolidado
 *   (`api.module_usage_monthly`), a faixa contratada e o excedente; gravado uma vez (`on conflict do nothing`), a
 *   segunda rodada não reescreve. A marca da Galaxie (organização `is_galaxie`) não tem extrato: consome sem cobrança.
 * - **Capacidade** (#1965): a faixa é da organização, com o uso somado de todas as marcas; a linha entra no extrato de uma
 *   marca só (a primeira fechada), para o excedente nunca contar uma vez por marca.
 * - **Cobrança**: só o excedente com add-on medido e preço em `billing.price` (`statementLines`). O evento sai com o
 *   cliente do Stripe da organização e o identificador `<tenant>:<mês>:<faixa>`; aceito, grava `reported_at`. Sem
 *   chave do Stripe, sem cliente ou com erro, grava `report_error` e a próxima rodada tenta de novo (até
 *   `REPORT_WINDOW_DAYS`, a janela em que o Stripe aceita o evento no mês certo da fatura).
 *
 * Nunca desliga nada e nunca apaga: o extrato só cresce.
 */
import { and, eq, gte, isNotNull, isNull, like, sql } from 'drizzle-orm';
import {
  assessUsage,
  entitlements,
  isCapacityKey,
  loadCatalog,
  meterErrorIsDefinite,
  previousMonth,
  reportMeterEvent,
  statementLines,
  tierUsage,
  type Catalog,
  type Entitlements,
  type PriceRow,
  type StatementLine,
  type TenantUsageReading,
} from '@galaxie/billing';
import {
  moduleUsageMonthly,
  organization,
  organizationUsageReadings,
  price,
  subscription,
  subscriptionItem,
  tenant,
  usageStatement,
  type Database,
  type OrganizationCurrency,
} from '@galaxie/db';
import { logger } from '../logger.js';
import type { TaskHandler } from './run.js';

/** Extrato ainda não cobrado volta a ser tentado por até este tanto de dias depois do fechamento. */
export const REPORT_WINDOW_DAYS = 20;

const DAY_MS = 86_400_000;

export interface ClosingTenant {
  id: string;
  slug: string;
  organizationId: string | null;
  market: string;
  currency: OrganizationCurrency;
  isGalaxie: boolean;
}

export interface PendingCharge {
  id: string;
  tenantSlug: string;
  meterEventName: string;
  meterIdentifier: string;
  overage: number;
  stripeCustomerId: string | null;
  /** A assinatura viva da organização tem o preço medido deste excedente como item? Sem ele, o Stripe aceita o evento e não cobra. */
  subscribed: boolean;
  /** Instante do fechamento: o `timestamp` do evento, o mesmo em toda tentativa (a deduplicação do Stripe depende disso). */
  closedAt: Date;
}

export interface CloseMonthDeps {
  /** Marcas com uso consolidado no mês, com o mercado e a moeda da organização. */
  tenants: (db: Database, month: string) => Promise<ClosingTenant[]>;
  /** Marcas que já têm extrato do mês (o fechamento não reescreve). */
  closed: (db: Database, month: string) => Promise<Set<string>>;
  /** Organizações que já têm a linha de capacidade no extrato do mês, em qualquer marca. */
  capacityClosed: (db: Database, month: string) => Promise<Set<string>>;
  /** Uso do mês de todas as marcas da organização desta marca. */
  readings: (db: Database, tenantId: string, month: string) => Promise<TenantUsageReading[]>;
  entitlements: (db: Database, tenantId: string, now: Date) => Promise<Entitlements | null>;
  prices: (db: Database) => Promise<PriceRow[]>;
  catalog: () => Pick<Catalog, 'modules' | 'addons'>;
  /** Grava o extrato da marca (uma vez); devolve quantas linhas entraram. */
  insert: (
    db: Database,
    tenantId: string,
    month: string,
    lines: StatementLine[],
    now: Date,
  ) => Promise<number>;
  /** Excedentes com preço ainda não aceitos pelo Stripe, fechados desde `since`. */
  pending: (db: Database, since: Date) => Promise<PendingCharge[]>;
  markReported: (db: Database, id: string, at: Date) => Promise<void>;
  /** `uncertain` = o Stripe pode ter gravado: a linha sai da fila de envio até alguém conferir. */
  markError: (db: Database, id: string, error: string, uncertain: boolean) => Promise<void>;
  /** Chave secreta do Stripe; null = sem envio nesta rodada. */
  stripeKey: () => string | null;
  report: typeof reportMeterEvent;
}

export interface CloseMonthReport {
  month: string;
  /** Marcas com extrato gravado nesta rodada. */
  closed: string[];
  /** Linhas com excedente nesta rodada (com ou sem preço). */
  overages: number;
  /** Excedentes aceitos pelo Stripe nesta rodada. */
  reported: string[];
  /** Excedentes que ficaram para a próxima rodada (sem chave, sem cliente ou erro do Stripe). */
  /** `uncertain` = o Stripe pode ter gravado: fica fora da fila até alguém conferir o medidor do cliente. */
  pending: { tenant: string; identifier: string; error: string; uncertain: boolean }[];
  failed: { tenant: string; error: string }[];
}

export async function runCloseMonth(
  db: Database,
  deps: CloseMonthDeps,
  now: Date,
  opts: { dryRun?: boolean } = {},
): Promise<CloseMonthReport> {
  const month = previousMonth(now);
  // direitos do último instante do mês fechado: quem trocou de faixa na virada não muda o mês que passou
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1);
  const report: CloseMonthReport = { month, closed: [], overages: 0, reported: [], pending: [], failed: [] };
  const catalog = deps.catalog();
  const usage = tierUsage(catalog);
  const done = await deps.closed(db, month);
  const capacityDone = await deps.capacityClosed(db, month);
  let prices: PriceRow[] | undefined;
  for (const t of await deps.tenants(db, month)) {
    if (t.isGalaxie || done.has(t.id)) continue;
    try {
      const ent = await deps.entitlements(db, t.id, monthEnd);
      if (!ent) continue;
      const withCapacity = !t.organizationId || !capacityDone.has(t.organizationId);
      const checks = assessUsage(ent, await deps.readings(db, t.id, month), usage, t.id).filter(
        (c) => withCapacity || !isCapacityKey(c.key),
      );
      if (!checks.length) continue;
      prices ??= await deps.prices(db);
      const lines = statementLines(checks, {
        catalog,
        prices,
        market: t.market,
        currency: t.currency,
        tenantId: t.id,
        month,
      });
      if (opts.dryRun) {
        if (t.organizationId) capacityDone.add(t.organizationId);
        report.closed.push(t.slug);
        report.overages += lines.filter((l) => l.overage > 0).length;
        continue;
      }
      const inserted = await deps.insert(db, t.id, month, lines, now);
      // gravou, ou outra rodada fechou esta marca antes: nos dois casos a capacidade da organização já saiu
      if (t.organizationId) capacityDone.add(t.organizationId);
      if (inserted) {
        report.closed.push(t.slug);
        report.overages += lines.filter((l) => l.overage > 0).length;
      }
    } catch (err) {
      logger.error({ err, tenant: t.slug }, 'billing.close_month: a marca falhou; a rodada seguiu');
      report.failed.push({ tenant: t.slug, error: err instanceof Error ? err.message : String(err) });
    }
  }
  // ensaio: nada é gravado nem enviado
  if (opts.dryRun) return report;
  const key = deps.stripeKey();
  for (const p of await deps.pending(db, new Date(now.getTime() - REPORT_WINDOW_DAYS * DAY_MS))) {
    const fail = async (error: string, uncertain = false) => {
      await deps.markError(db, p.id, error, uncertain);
      report.pending.push({ tenant: p.tenantSlug, identifier: p.meterIdentifier, error, uncertain });
    };
    try {
      if (!key) {
        await fail('STRIPE_SECRET_KEY ausente');
        continue;
      }
      if (!p.stripeCustomerId) {
        await fail('organização sem cliente no Stripe');
        continue;
      }
      if (!p.subscribed) {
        await fail('assinatura sem o preço medido deste excedente');
        continue;
      }
      try {
        await deps.report(key, {
          eventName: p.meterEventName,
          customerId: p.stripeCustomerId,
          value: p.overage,
          identifier: p.meterIdentifier,
          at: p.closedAt,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // incerto (tempo esgotado, rede, 5xx): o evento pode ter entrado; reenviar depois da janela do Stripe cobraria em dobro
        await fail(message, !meterErrorIsDefinite(err));
        continue;
      }
      await deps.markReported(db, p.id, now);
      report.reported.push(p.meterIdentifier);
    } catch (err) {
      // falha do banco ao marcar: a linha segue para a próxima rodada, as outras continuam
      logger.error({ err, identifier: p.meterIdentifier }, 'billing.close_month: falha ao marcar o envio');
      report.failed.push({ tenant: p.tenantSlug, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return report;
}

const monthDate = (month: string) => `${month}-01`;

export const pgCloseMonthDeps = (): CloseMonthDeps => {
  let catalog: Catalog | undefined;
  const getCatalog = () => (catalog ??= loadCatalog());
  return {
    async tenants(db, month) {
      const rows = await db
        .selectDistinct({
          id: tenant.id,
          slug: tenant.slug,
          organizationId: tenant.organizationId,
          market: organization.country,
          currency: organization.currency,
          isGalaxie: organization.isGalaxie,
        })
        .from(moduleUsageMonthly)
        .innerJoin(tenant, eq(tenant.id, moduleUsageMonthly.tenantId))
        .leftJoin(organization, eq(organization.id, tenant.organizationId))
        .where(eq(moduleUsageMonthly.month, monthDate(month)))
        .orderBy(tenant.slug);
      // marca sem organização (legado): sem mercado nem moeda de cobrança; o extrato sai em dólar, mercado genérico
      return rows.map((r) => ({
        ...r,
        market: r.market ?? 'ZZ',
        currency: r.currency ?? 'usd',
        isGalaxie: r.isGalaxie ?? false,
      }));
    },
    async closed(db, month) {
      const rows = await db
        .selectDistinct({ id: usageStatement.tenantId })
        .from(usageStatement)
        .where(eq(usageStatement.month, monthDate(month)));
      return new Set(rows.map((r) => r.id));
    },
    async capacityClosed(db, month) {
      const rows = await db
        .selectDistinct({ id: tenant.organizationId })
        .from(usageStatement)
        .innerJoin(tenant, eq(tenant.id, usageStatement.tenantId))
        .where(and(eq(usageStatement.month, monthDate(month)), like(usageStatement.key, 'capacity.%')));
      return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
    },
    readings: organizationUsageReadings,
    entitlements: (db, tenantId, now) =>
      entitlements({ db, catalog: getCatalog(), now: () => now }, tenantId),
    async prices(db) {
      return db
        .select({
          id: price.id,
          itemKind: price.itemKind,
          itemKey: price.itemKey,
          market: price.market,
          currency: price.currency,
          amountMinor: price.amountMinor,
          interval: price.interval,
          stripePriceId: price.stripePriceId,
        })
        .from(price)
        .where(and(eq(price.active, true), eq(price.interval, 'metered')));
    },
    catalog: getCatalog,
    async insert(db, tenantId, month, lines, now) {
      if (!lines.length) return 0;
      const rows = await db
        .insert(usageStatement)
        .values(
          lines.map((l) => ({
            tenantId,
            month: monthDate(month),
            key: l.key,
            used: l.used,
            tierLimit: l.tierLimit,
            overage: l.overage,
            priceId: l.priceId,
            currency: l.currency,
            amountMinor: l.amountMinor,
            meterEventName: l.meterEventName,
            meterIdentifier: l.meterIdentifier,
            createdAt: now,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: usageStatement.id });
      return rows.length;
    },
    async pending(db, since) {
      return db
        .select({
          id: usageStatement.id,
          tenantSlug: tenant.slug,
          meterEventName: sql<string>`${usageStatement.meterEventName}`,
          meterIdentifier: sql<string>`${usageStatement.meterIdentifier}`,
          overage: usageStatement.overage,
          stripeCustomerId: organization.stripeCustomerId,
          subscribed: sql<boolean>`exists (
            select 1 from ${subscriptionItem}
              join ${subscription} on ${subscription.id} = ${subscriptionItem.subscriptionId}
             where ${subscription.organizationId} = ${tenant.organizationId}
               and ${subscription.status} in ('trialing', 'active', 'past_due')
               and ${subscriptionItem.priceId} = ${usageStatement.priceId})`,
          closedAt: usageStatement.createdAt,
        })
        .from(usageStatement)
        .innerJoin(tenant, eq(tenant.id, usageStatement.tenantId))
        .leftJoin(organization, eq(organization.id, tenant.organizationId))
        .where(
          and(
            isNull(usageStatement.reportedAt),
            eq(usageStatement.reportUncertain, false),
            isNotNull(usageStatement.meterIdentifier),
            isNotNull(usageStatement.meterEventName),
            gte(usageStatement.createdAt, since),
          ),
        )
        .orderBy(usageStatement.createdAt);
    },
    async markReported(db, id, at) {
      await db
        .update(usageStatement)
        .set({ reportedAt: at, reportError: null })
        .where(eq(usageStatement.id, id));
    },
    async markError(db, id, error, uncertain) {
      await db
        .update(usageStatement)
        .set({ reportError: error.slice(0, 500), ...(uncertain ? { reportUncertain: true } : {}) })
        .where(eq(usageStatement.id, id));
    },
    stripeKey: () => process.env.STRIPE_SECRET_KEY?.trim() || null,
    report: reportMeterEvent,
  };
};

export function billingCloseMonth(deps: () => CloseMonthDeps = pgCloseMonthDeps): TaskHandler {
  return async ({ db, params, save: checkpoint, checkStop }) => {
    checkStop();
    const now = typeof params.now === 'string' ? new Date(params.now) : new Date();
    const r = await runCloseMonth(db, deps(), now, { dryRun: params.ensaio === true });
    const log = [
      ...(params.ensaio === true ? ['ensaio: nada gravado nem enviado'] : []),
      `${r.month}: ${r.closed.length} extrato(s) fechado(s), ${r.overages} faixa(s) com excedente`,
      `${r.reported.length} excedente(s) aceito(s) pelo Stripe, ${r.pending.length} para a próxima rodada`,
      ...r.pending.map((p) => `${p.tenant}: ${p.identifier} (${p.error})`),
      ...r.failed.map((f) => `${f.tenant}: falhou (${f.error})`),
    ];
    await checkpoint({ log, progresso: { feitos: r.closed.length, total: r.closed.length } });
    return {
      detail: `${r.month}: ${r.closed.length} extrato(s), ${r.reported.length} excedente(s) cobrado(s)`,
      stats: {
        mes: r.month,
        extratos: r.closed.length,
        excedentes: r.overages,
        cobrados: r.reported.length,
        pendentes: r.pending.length,
        falhas: r.failed.length,
      },
    };
  };
}
