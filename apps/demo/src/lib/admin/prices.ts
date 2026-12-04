/**
 * Ajustes › Comercial › Planos e preços (F4 #1638; doc 04 §Telas): os preços de lista de `billing.price`. Preço é
 * dado, nunca código (a repo é pública). Mudar um preço é desativar a linha antiga e gravar outra (o histórico fica, e
 * quem assinou antes segue com o preço do Stripe dele até a renovação). O id do Stripe é preenchido sozinho na primeira
 * assinatura com o preço.
 */
import { and, desc, eq, sql } from 'drizzle-orm';

import { coverageItemKey } from '@galaxie/billing';
import { price } from '@galaxie/db/schema';

import { builderDb } from '@/lib/builder/store';
import { catalog } from '@/lib/client/entitlements';

import {
  parseAmountMinor,
  PRICE_FORM_CURRENCIES,
  PRICE_FORM_INTERVALS,
  PRICE_FORM_KINDS,
  type PriceFormKind,
  type PriceRowView,
} from './prices-shared';

export * from './prices-shared';

/** Itens que a tela oferece: os planos e as faixas que se assinam sozinhos (os por contrato não têm preço de lista). */
export function priceItemOptions(): { plan: string[]; capacity: string[]; addon: string[] } {
  const c = catalog();
  return {
    // pacotes de cobertura que se compram sozinhos (#1763)
    addon: Object.entries(c.coverage)
      .filter(([, d]) => d.selfService)
      .map(([id]) => coverageItemKey(id)),
    plan: Object.entries(c.plans)
      .filter(([, p]) => p.selfService)
      .map(([id]) => id),
    capacity: Object.entries(c.capacity.tiers)
      .filter(([, t]) => t?.selfService)
      .map(([id]) => id),
  };
}

export async function listActivePrices(): Promise<PriceRowView[]> {
  const rows = await builderDb()
    .select()
    .from(price)
    .where(eq(price.active, true))
    .orderBy(
      price.itemKind,
      price.itemKey,
      price.market,
      price.currency,
      price.interval,
      desc(price.createdAt),
    );
  return rows.map((r) => ({
    id: r.id,
    itemKind: r.itemKind,
    itemKey: r.itemKey,
    market: r.market,
    currency: r.currency,
    amountMinor: r.amountMinor,
    interval: r.interval,
    stripePriceId: r.stripePriceId,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
  }));
}

export interface PriceInput {
  itemKind: PriceFormKind;
  itemKey: string;
  market: string;
  currency: 'usd' | 'brl';
  interval: 'month' | 'year';
  amountMinor: number;
}

export type PriceInputError = 'item' | 'market' | 'currency' | 'interval' | 'amount';

/** Confere o formulário; devolve o primeiro campo errado. */
export function validatePriceInput(
  raw: Record<string, unknown>,
): { ok: true; value: PriceInput } | { ok: false; field: PriceInputError } {
  const kind = String(raw.itemKind ?? '');
  const key = String(raw.itemKey ?? '');
  const options = priceItemOptions();
  if (
    !(PRICE_FORM_KINDS as readonly string[]).includes(kind) ||
    !options[kind as PriceFormKind].includes(key)
  )
    return { ok: false, field: 'item' };
  const market = String(raw.market ?? '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{2}$/.test(market)) return { ok: false, field: 'market' };
  const currency = String(raw.currency ?? '');
  if (!(PRICE_FORM_CURRENCIES as readonly string[]).includes(currency))
    return { ok: false, field: 'currency' };
  const interval = String(raw.interval ?? '');
  if (!(PRICE_FORM_INTERVALS as readonly string[]).includes(interval))
    return { ok: false, field: 'interval' };
  // valor digitado na moeda (1500 ou 1.500,00 ou 1,500.00): vira centavos
  const amountMinor = parseAmountMinor(String(raw.amount ?? ''));
  if (amountMinor === null || amountMinor < 0) return { ok: false, field: 'amount' };
  return {
    ok: true,
    value: {
      itemKind: kind as PriceFormKind,
      itemKey: key,
      market,
      currency: currency as 'usd' | 'brl',
      interval: interval as 'month' | 'year',
      amountMinor,
    },
  };
}

/**
 * Grava o preço: desativa o ativo do mesmo item, mercado, moeda e ciclo e grava a linha nova, numa transação (o índice
 * único só deixa um ativo).
 */
export async function savePrice(input: PriceInput, createdBy: string): Promise<string> {
  return builderDb().transaction(async (tx) => {
    await tx
      .update(price)
      .set({ active: false, updatedAt: new Date() })
      .where(
        and(
          eq(price.active, true),
          eq(price.itemKind, input.itemKind),
          eq(price.itemKey, input.itemKey),
          sql`${price.tierValue} is null`,
          eq(price.market, input.market),
          eq(price.currency, input.currency),
          eq(price.interval, input.interval),
        ),
      );
    const [row] = await tx
      .insert(price)
      .values({ ...input, startingAt: true, createdBy })
      .returning({ id: price.id });
    return row!.id;
  });
}

/** Tira o preço de venda (a linha fica, para o histórico e para as assinaturas que já o usam). */
export async function deactivatePrice(id: string): Promise<boolean> {
  const rows = await builderDb()
    .update(price)
    .set({ active: false, updatedAt: new Date() })
    .where(and(eq(price.id, id), eq(price.active, true)))
    .returning({ id: price.id });
  return rows.length > 0;
}
