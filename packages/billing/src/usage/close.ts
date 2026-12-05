import type { OrganizationCurrency } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { StripeApiError, stripeCall, type FetchLike } from '../subscription/stripe.js';
import type { PriceRow } from '../subscription/quote.js';
import type { UsageCheck } from './assess.js';

/**
 * Fechamento do mês (plataforma comercial F6, #1138; doc 04 §Cobrança e medição): o extrato de cada marca, faixa por
 * faixa, e o excedente com preço medido, que vai ao Stripe como evento do Billing Meter. Preço nunca é código: o preço
 * do excedente é a linha de `billing.price` do add-on medido (`addons.yaml`, `billing: metered`) cuja `tier` é a
 * faixa, com `interval = 'metered'`, no mercado da organização (ou `ZZ`) e na moeda dela. Faixa sem add-on medido ou
 * sem preço: o excedente fica no extrato, sem cobrança (a equipe decide).
 */

/** Uma linha do extrato do mês. */
export interface StatementLine {
  key: string;
  used: number;
  tierLimit: number | null;
  overage: number;
  priceId: string | null;
  currency: OrganizationCurrency | null;
  amountMinor: number | null;
  /** Nome do evento do medidor no Stripe: a chave do add-on medido. */
  meterEventName: string | null;
  /** Identificador único do envio (`<tenant>:<YYYY-MM>:<faixa>`): o mesmo excedente nunca é cobrado duas vezes. */
  meterIdentifier: string | null;
}

/** O add-on medido que cobra o excedente de uma faixa; null = nenhum. */
export function meteredAddonFor(catalog: Pick<Catalog, 'addons'>, key: string): string | null {
  for (const [addon, def] of Object.entries(catalog.addons))
    if (def.billing === 'metered' && def.tier === key) return addon;
  return null;
}

/** O preço medido do add-on no mercado (ou `ZZ`) e na moeda da organização, ativo. */
export function meteredPrice(
  rows: readonly PriceRow[],
  addon: string,
  market: string,
  currency: OrganizationCurrency,
): PriceRow | null {
  const match = (m: string) =>
    rows.find(
      (r) =>
        r.itemKind === 'addon' &&
        r.itemKey === addon &&
        r.interval === 'metered' &&
        r.market === m &&
        r.currency === currency,
    ) ?? null;
  return match(market.toUpperCase()) ?? match('ZZ');
}

/** O extrato do mês (puro): uma linha por faixa avaliada; preço e evento só para o excedente com add-on medido. */
export function statementLines(
  checks: readonly UsageCheck[],
  ctx: {
    catalog: Pick<Catalog, 'addons'>;
    prices: readonly PriceRow[];
    market: string;
    currency: OrganizationCurrency;
    tenantId: string;
    month: string;
  },
): StatementLine[] {
  return checks.map((c) => {
    const addon = c.overage > 0 ? meteredAddonFor(ctx.catalog, c.key) : null;
    const row = addon ? meteredPrice(ctx.prices, addon, ctx.market, ctx.currency) : null;
    return {
      key: c.key,
      used: c.used,
      tierLimit: c.limit,
      overage: c.overage,
      priceId: row?.id ?? null,
      currency: row ? row.currency : null,
      amountMinor: row ? row.amountMinor * c.overage : null,
      meterEventName: row ? addon : null,
      meterIdentifier: row ? `${ctx.tenantId}:${ctx.month}:${c.key}` : null,
    };
  });
}

/** O mês anterior ao instante, em UTC (`YYYY-MM`): o que o fechamento fecha. */
export function previousMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * Manda o excedente ao Billing Meter do Stripe (`POST /v1/billing/meter_events`). O `identifier` é a idempotência do
 * Stripe (dentro da janela dele); a nossa, de vez, é o `reported_at` do extrato. O instante do evento é o do envio: o
 * excedente do mês fechado entra na próxima fatura da assinatura.
 */
export async function reportMeterEvent(
  secretKey: string,
  event: { eventName: string; customerId: string; value: number; identifier: string; at: Date },
  fetchImpl?: FetchLike,
): Promise<void> {
  const body = new URLSearchParams({
    event_name: event.eventName,
    'payload[stripe_customer_id]': event.customerId,
    'payload[value]': String(event.value),
    identifier: event.identifier,
    timestamp: String(Math.floor(event.at.getTime() / 1000)),
  });
  await stripeCall(secretKey, 'POST', '/billing/meter_events', {
    body,
    idempotencyKey: `meter:${event.identifier}`,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}

/**
 * O erro do envio diz com certeza que o Stripe não gravou o evento? Sim para 4xx (validação, chave, limite de taxa):
 * pode reenviar. Tempo esgotado, rede ou 5xx são incertos: o evento pode ter entrado, e reenviar depois da janela de
 * deduplicação do Stripe cobraria duas vezes.
 */
export function meterErrorIsDefinite(err: unknown): boolean {
  return err instanceof StripeApiError && err.status >= 400 && err.status < 500;
}
