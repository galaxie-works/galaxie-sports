/**
 * O que a organização assina (F4 #1638): o preço do plano da marca e o da faixa de capacidade da organização, no
 * mercado do país (ou no genérico `ZZ`), na moeda da organização e no ciclo escolhido. Parte pura: quem lê o banco é
 * `subscriptionQuote` (checkout.ts). Preço é dado (`billing.price`), nunca código.
 */
import type { CapacityTier, OrganizationCurrency, SubscriptionInterval } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { countryPackage } from '../data-coverage/coverage.js';
import { coverageItemKey } from './coverage-items.js';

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
  /** Pacotes de cobertura (#1763) a somar: o de país com a quantidade de países a mais. */
  coverage?: { packages: readonly string[]; extraCountries: number };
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
  kind: 'plan' | 'capacity' | 'addon';
  key: string;
  price: PriceRow;
  /** Unidades do item (o pacote de país conta países); 1 quando falta. */
  quantity?: number;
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
  catalog: Pick<Catalog, 'plans' | 'capacity'> & Partial<Pick<Catalog, 'coverage'>>,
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
    // pacote de cobertura só com preço em dólar: idem
    const coverageOnlyInUsd = coverageKeys(input, catalog).some(
      ([key]) => !pickPrice(rows, 'addon', key, input) && pickPrice(rows, 'addon', key, usd),
    );
    if (!plan || plan.amountMinor <= 0 || capacityOnlyInUsd || coverageOnlyInUsd)
      return buildQuoteIn(catalog, rows, usd);
  }
  return buildQuoteIn(catalog, rows, input);
}

/** Itens de cobertura do pedido: `[chave do item, quantidade]` (o de país só com país a mais). */
function coverageKeys(
  input: Pick<QuoteInput, 'coverage'>,
  catalog: Partial<Pick<Catalog, 'coverage'>>,
): [string, number][] {
  if (!input.coverage) return [];
  const keys: [string, number][] = input.coverage.packages.map((p) => [coverageItemKey(p), 1]);
  const country = catalog.coverage ? countryPackage({ coverage: catalog.coverage })?.[0] : undefined;
  if (country && input.coverage.extraCountries > 0)
    keys.push([coverageItemKey(country), input.coverage.extraCountries]);
  return keys;
}

function buildQuoteIn(
  catalog: Pick<Catalog, 'plans' | 'capacity'> & Partial<Pick<Catalog, 'coverage'>>,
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
  if (input.coverage && catalog.coverage) {
    const wanted = coverageKeys(input, catalog);
    for (const [key, quantity] of wanted) {
      const row = pickPrice(rows, 'addon', key, input);
      if (!row || row.amountMinor <= 0)
        throw new QuoteError(
          'no_price',
          `Sem preço do pacote ${key} em ${input.currency}/${input.interval} para ${input.market}.`,
        );
      lines.push({ kind: 'addon', key, price: row, quantity });
    }
  }
  return {
    lines,
    currency: input.currency,
    interval: input.interval,
    totalMinor: lines.reduce((s, l) => s + l.price.amountMinor * (l.quantity ?? 1), 0),
  };
}
