/**
 * Assinatura da organização na tela Planos e módulos (F4 #1638), só no servidor: a assinatura viva (se houver) e a
 * cotação do plano da marca, mensal e anual, a partir de `billing.price`. Preço é dado, nunca código: sem linha
 * cadastrada, a tela diz que o preço ainda não existe e não mostra botão.
 */
import {
  liveSubscriptionOf,
  QuoteError,
  scheduledChangeOf,
  subscriptionQuote,
  type Quote,
  type ScheduledChange,
} from '@galaxie/billing';
import { organization, tenant, type SubscriptionInterval, type SubscriptionStatus } from '@galaxie/db/schema';
import { eq } from 'drizzle-orm';

import { builderDb } from '@/lib/builder/store';
import { catalog } from '@/lib/client/entitlements';
import { stripeSecretKey } from '@/lib/cosmos/config';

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
  /** Com assinatura viva: o que se pode escolher na troca (#1737) e o que está assinado. */
  change: ChangeOptions | null;
}

export interface ChangeOptions {
  plans: string[];
  tiers: { key: string; viewsPerMonth: number | null }[];
  current: { plan: string; capacityTier: string; interval: SubscriptionInterval };
  /** Descida já agendada para o fim do ciclo (lida no Stripe; sem resposta, fica de fora). */
  scheduled: ScheduledChange | null;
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
  /** Só quem gerencia a cobrança vê a troca (e só então o Stripe é consultado). */
  withChange = true,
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
  let change: ChangeOptions | null = null;
  if (live && withChange) {
    const c = catalog();
    const [row] = await db
      .select({ plan: tenant.plan, capacityTier: organization.capacityTier })
      .from(tenant)
      .innerJoin(organization, eq(organization.id, tenant.organizationId))
      .where(eq(tenant.id, tenantId));
    change = {
      plans: Object.entries(c.plans)
        .filter(([, p]) => p.selfService)
        .map(([k]) => k),
      tiers: Object.entries(c.capacity.tiers)
        .filter(([, t]) => t.selfService)
        .map(([key, t]) => ({ key, viewsPerMonth: t.viewsPerMonth })),
      current: {
        plan: row?.plan ?? '',
        capacityTier: row?.capacityTier ?? c.capacity.default,
        interval: live.interval,
      },
      scheduled: await readScheduled(live.stripeSubscriptionId),
    };
  }
  return {
    change,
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

async function readScheduled(stripeSubscriptionId: string): Promise<ScheduledChange | null> {
  const secret = stripeSecretKey();
  if (!secret) return null;
  try {
    return await scheduledChangeOf(secret, stripeSubscriptionId);
  } catch (err) {
    console.error('Planos e módulos: não foi possível ler a troca agendada no Stripe', err);
    return null;
  }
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
