/**
 * O que a organização assina (F4 #1638): o preço do plano da marca e o da faixa de capacidade da organização, no
 * mercado do país (ou no genérico `ZZ`), na moeda da organização e no ciclo escolhido. Parte pura: quem lê o banco é
 * `subscriptionQuote` (checkout.ts). Preço é dado (`billing.price`), nunca código.
 */
import type { CapacityTier, OrganizationCurrency, SubscriptionInterval } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';

/** Linha de `billing.price` com o que a cotação usa. */
export interface PriceRow {
  id: string;
  itemKind: string;
  itemKey: string;
  market: string;
  currency: OrganizationCurrency;
  amountMinor: number;
  interval: string;
  stripePriceId: string | null;
}

export interface QuoteInput {
  plan: string;
  capacityTier: CapacityTier;
  /** País da organização (ISO2). */
  market: string;
  currency: OrganizationCurrency;
  interval: SubscriptionInterval;
}

export type QuoteErrorCode = 'plan_not_self_service' | 'capacity_not_self_service' | 'no_price';

export class QuoteError extends Error {
  constructor(
    readonly code: QuoteErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'QuoteError';
  }
}

export interface QuoteLine {
  kind: 'plan' | 'capacity';
  key: string;
  price: PriceRow;
}

export interface Quote {
  lines: QuoteLine[];
  currency: OrganizationCurrency;
  interval: SubscriptionInterval;
  /** Soma do ciclo, na menor unidade da moeda. */
  totalMinor: number;
}

/** O preço do item no mercado; sem preço próprio, o genérico (`ZZ`). */
export function pickPrice(
  rows: readonly PriceRow[],
  kind: string,
  key: string,
  input: Pick<QuoteInput, 'market' | 'currency' | 'interval'>,
): PriceRow | null {
  const match = (market: string) =>
    rows.find(
      (r) =>
        r.itemKind === kind &&
        r.itemKey === key &&
        r.market === market &&
        r.currency === input.currency &&
        r.interval === input.interval,
    ) ?? null;
  return match(input.market.toUpperCase()) ?? match('ZZ');
}

/**
 * Monta a assinatura: o plano (precisa ser `selfService` e ter preço) e a faixa de capacidade (precisa ser
 * `selfService`; sem preço, ou com preço zero, é a incluída no plano e não vira item).
 */
export function buildQuote(
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  rows: readonly PriceRow[],
  input: QuoteInput,
): Quote {
  // decisão do Wagner (03/12): tabela em dólar para todos; a moeda da organização vale quando houver preço nela, senão
  // a assinatura inteira sai em dólar (os itens de uma assinatura no Stripe têm de ter a mesma moeda)
  if (input.currency !== 'usd') {
    const usd = { ...input, currency: 'usd' as const };
    const plan = pickPrice(rows, 'plan', input.plan, input);
    // a faixa sem preço na moeda mas com preço em dólar não é "incluída": a assinatura inteira vai em dólar
    const capacityOnlyInUsd =
      !pickPrice(rows, 'capacity', input.capacityTier, input) &&
      (pickPrice(rows, 'capacity', input.capacityTier, usd)?.amountMinor ?? 0) > 0;
    if (!plan || plan.amountMinor <= 0 || capacityOnlyInUsd) return buildQuoteIn(catalog, rows, usd);
  }
  return buildQuoteIn(catalog, rows, input);
}

function buildQuoteIn(
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  rows: readonly PriceRow[],
  input: QuoteInput,
): Quote {
  const plan = catalog.plans[input.plan];
  if (!plan?.selfService)
    throw new QuoteError('plan_not_self_service', `O plano ${input.plan} não se assina sozinho.`);
  const capacity = catalog.capacity.tiers[input.capacityTier];
  if (!capacity?.selfService)
    throw new QuoteError(
      'capacity_not_self_service',
      `A faixa ${input.capacityTier} só por contrato com a Galaxie.`,
    );
  const planPrice = pickPrice(rows, 'plan', input.plan, input);
  if (!planPrice || planPrice.amountMinor <= 0)
    throw new QuoteError(
      'no_price',
      `Sem preço do plano ${input.plan} em ${input.currency}/${input.interval} para ${input.market}.`,
    );
  const lines: QuoteLine[] = [{ kind: 'plan', key: input.plan, price: planPrice }];
  const capacityPrice = pickPrice(rows, 'capacity', input.capacityTier, input);
  if (capacityPrice && capacityPrice.amountMinor > 0)
    lines.push({ kind: 'capacity', key: input.capacityTier, price: capacityPrice });
  return {
    lines,
    currency: input.currency,
    interval: input.interval,
    totalMinor: lines.reduce((s, l) => s + l.price.amountMinor, 0),
  };
}
