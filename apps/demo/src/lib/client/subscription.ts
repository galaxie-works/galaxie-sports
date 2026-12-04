/**
 * Assinatura da organização na tela Planos e módulos (F4 #1638), só no servidor: a assinatura viva (se houver) e a
 * cotação do plano da marca, mensal e anual, a partir de `billing.price`. Preço é dado, nunca código: sem linha
 * cadastrada, a tela diz que o preço ainda não existe e não mostra botão.
 */
import { liveSubscriptionOf, QuoteError, subscriptionQuote, type Quote } from '@galaxie/billing';
import type { SubscriptionInterval, SubscriptionStatus } from '@galaxie/db/schema';

import { builderDb } from '@/lib/builder/store';
import { catalog } from '@/lib/client/entitlements';

export interface SubscriptionView {
  status: SubscriptionStatus;
  interval: SubscriptionInterval;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface QuoteView {
  interval: SubscriptionInterval;
  totalMinor: number;
  currency: 'usd' | 'brl';
  plan: string;
  capacityTier: string;
}

export interface SubscriptionSummary {
  subscription: SubscriptionView | null;
  quotes: QuoteView[];
  /** Por que não há cotação: plano ou faixa por contrato, ou preço não cadastrado. */
  quoteError: 'contract' | 'no_price' | null;
  isGalaxie: boolean;
  /** Já tem cliente no Stripe (o portal abre). */
  hasCustomer: boolean;
}

const toView = (q: Quote, plan: string, capacityTier: string): QuoteView => ({
  interval: q.interval,
  totalMinor: q.totalMinor,
  currency: q.currency,
  plan,
  capacityTier,
});

export async function readSubscriptionSummary(
  tenantId: string,
  organizationId: string,
): Promise<SubscriptionSummary> {
  const db = builderDb();
  const live = await liveSubscriptionOf(db, organizationId);
  const quotes: QuoteView[] = [];
  let quoteError: SubscriptionSummary['quoteError'] = null;
  let isGalaxie = false;
  let hasCustomer = Boolean(live);
  for (const interval of ['month', 'year'] as const) {
    try {
      const { quote, organization, plan } = await subscriptionQuote(db, catalog(), {
        tenantId,
        organizationId,
        interval,
      });
      isGalaxie = organization.isGalaxie;
      hasCustomer ||= Boolean(organization.stripeCustomerId);
      quotes.push(toView(quote, plan, organization.capacityTier));
    } catch (err) {
      if (!(err instanceof QuoteError)) throw err;
      // um ciclo sem preço não esconde o outro; o motivo vale quando nenhum tem
      quoteError = err.code === 'no_price' ? (quoteError ?? 'no_price') : 'contract';
    }
  }
  return {
    subscription: live
      ? {
          status: live.status,
          interval: live.interval,
          currentPeriodEnd: live.currentPeriodEnd?.toISOString() ?? null,
          cancelAtPeriodEnd: live.cancelAtPeriodEnd,
        }
      : null,
    quotes,
    quoteError: quotes.length ? null : quoteError,
    isGalaxie,
    hasCustomer,
  };
}

/** Volta do Checkout e do portal para Planos e módulos. */
export function billingReturnUrls(env: Record<string, string | undefined> = process.env) {
  const base = (env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, '');
  const page = `${base}/client/plans`;
  return {
    success: `${page}?subscription=success`,
    cancel: `${page}?subscription=canceled`,
    portalReturn: page,
  };
}
