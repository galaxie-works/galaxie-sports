/**
 * Webhook do Stripe da assinatura (F4 #1638, doc 04 §Mapa para o Stripe e §Inadimplência). Todo evento que interessa
 * vira "leia a assinatura no Stripe e grave o espelho": a ordem dos eventos não importa, porque o estado vem sempre da
 * assinatura atual. Numa transação: registra o evento (`billing.stripe_event`, uma vez por id), grava a assinatura e
 * os itens, leva a marca ao estado do pagamento (`transitionTenantState`, causa `payment` ou `request`), troca o plano
 * da marca e a faixa da organização pelo que foi assinado. Depois do commit, invalida os direitos.
 *
 * Situação no Stripe → estado da marca:
 * - `active`, `trialing` → `active` (de `trial`, `trial_expired`, `past_due`; de `suspended` só com pagamento de
 *   fato, `invoice.paid` ou o Checkout, para um evento qualquer não desfazer a suspensão da equipe);
 * - `past_due`, `unpaid` → `past_due` (de `active`; o relógio suspende depois de TENANT_PAST_DUE_DAYS);
 * - `canceled` → `cancelled` (de `active`, `past_due`, `suspended`; causa `request` quando o cliente pediu);
 * - `incomplete`, `incomplete_expired`, `paused` → nada muda.
 */
import { and, desc, eq, inArray, ne, notInArray } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import {
  billingStripeEvent,
  organization,
  price,
  subscription,
  subscriptionItem,
  tenant,
  tenantStateEvent,
  LIVE_SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_STATUSES,
  type ApiModule,
  type CapacityTier,
  type SubscriptionInterval,
  type SubscriptionStatus,
  type TenantState,
} from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { canTransition } from '../tenant-state/state.js';
import { transitionTenantState } from '../tenant-state/transition.js';
import { coverageFromItems } from './coverage-items.js';
import {
  getSubscription,
  type FetchLike,
  type StripeSubscription,
  type StripeWebhookEvent,
} from './stripe.js';

/** Eventos que o endpoint precisa receber (a lista do webhook no painel do Stripe). */
export const BILLING_STRIPE_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
] as const;

export type BillingEventOutcome =
  | 'applied'
  | 'duplicate'
  | 'ignored'
  | 'not_subscription'
  | 'unknown_organization'
  /** A organização já tem outra assinatura viva (dois Checkouts pagos): fica registrada para a equipe resolver. */
  | 'second_live_subscription'
  /** Leitura atrasada de uma assinatura que já foi cancelada: não ressuscita o espelho. */
  | 'stale';

export interface BillingEventResult {
  outcome: BillingEventOutcome;
  subscriptionId?: string;
  organizationId?: string;
  /** Marcas que mudaram de estado: `tenant → de → para`. */
  transitions?: { tenantId: string; from: TenantState; to: TenantState }[];
}

export interface ApplyBillingEventOptions {
  secretKey: string;
  catalog: Pick<Catalog, 'plans' | 'capacity' | 'coverage'>;
  now?: Date;
  fetchImpl?: FetchLike;
  /** Invalida os direitos de uma marca depois do commit (a API passa o do cache dela; sem ele, o TTL cobre). */
  invalidate?: ((tenantId: string) => Promise<void>) | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * A assinatura de que o evento fala, ou null quando o evento não é da assinatura (a compra de créditos da Cosmos usa
 * o Checkout em modo pagamento e tem o webhook próprio).
 */
export function subscriptionIdOf(event: StripeWebhookEvent): string | null {
  const o = event.data.object as Record<string, unknown>;
  if (event.type === 'checkout.session.completed')
    return o.mode === 'subscription' ? str(o.subscription) : null;
  if (event.type.startsWith('customer.subscription.')) return str(o.id);
  if (event.type.startsWith('invoice.')) {
    // antes da versão basil o id vinha em `invoice.subscription`; desde ela, em `parent.subscription_details`
    const parent = o.parent as { subscription_details?: { subscription?: unknown } } | null | undefined;
    return str(o.subscription) ?? str(parent?.subscription_details?.subscription);
  }
  return null;
}

/** O estado que a situação da assinatura pede para a marca que está em `current`; null = não muda. */
export function targetTenantState(
  status: SubscriptionStatus,
  current: TenantState,
  eventType: string,
): TenantState | null {
  let to: TenantState | null = null;
  if (status === 'active' || status === 'trialing') {
    if (current === 'suspended')
      to = eventType === 'invoice.paid' || eventType === 'checkout.session.completed' ? 'active' : null;
    else to = 'active';
  } else if (status === 'past_due' || status === 'unpaid') to = current === 'active' ? 'past_due' : null;
  else if (status === 'canceled')
    to = current === 'active' || current === 'past_due' || current === 'suspended' ? 'cancelled' : null;
  if (!to || to === current || !canTransition(current, to)) return null;
  return to;
}

/**
 * A suspensão da marca foi por falta de pagamento (o webhook ou o relógio do ciclo de vida)? Só essa o pagamento
 * levanta; a da equipe (abuso, pedido) continua até a equipe reativar.
 */
export async function suspendedForPayment(db: Pick<Database, 'select'>, tenantId: string): Promise<boolean> {
  const [last] = await db
    .select({ cause: tenantStateEvent.cause })
    .from(tenantStateEvent)
    .where(and(eq(tenantStateEvent.tenantId, tenantId), eq(tenantStateEvent.toState, 'suspended')))
    .orderBy(desc(tenantStateEvent.createdAt), desc(tenantStateEvent.id))
    .limit(1);
  return last?.cause === 'payment' || last?.cause === 'clock';
}

const LIVE = new Set<string>(LIVE_SUBSCRIPTION_STATUSES);

const isStatus = (s: string): s is SubscriptionStatus =>
  (SUBSCRIPTION_STATUSES as readonly string[]).includes(s);
const fromUnix = (s: number | null | undefined) => (typeof s === 'number' ? new Date(s * 1000) : null);

async function organizationFor(db: Database, sub: StripeSubscription): Promise<string | null> {
  const fromMeta = str(sub.metadata?.organization_id);
  if (fromMeta) {
    const [row] = await db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, fromMeta));
    if (row) return row.id;
  }
  const [byCustomer] = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.stripeCustomerId, sub.customer));
  return byCustomer?.id ?? null;
}

/** Aplica um evento do webhook da assinatura. Lança em erro do Stripe ou do banco (a rota responde 500, o Stripe repete). */
export async function applyBillingStripeEvent(
  db: Database,
  event: StripeWebhookEvent,
  options: ApplyBillingEventOptions,
): Promise<BillingEventResult> {
  const now = options.now ?? new Date();
  const [seen] = await db
    .select({ id: billingStripeEvent.id })
    .from(billingStripeEvent)
    .where(eq(billingStripeEvent.id, event.id));
  if (seen) return { outcome: 'duplicate' };

  const record = async (outcome: BillingEventOutcome, organizationId: string | null = null) => {
    await db
      .insert(billingStripeEvent)
      .values({ id: event.id, type: event.type, outcome, organizationId, receivedAt: now })
      .onConflictDoNothing();
  };

  const subId = subscriptionIdOf(event);
  if (!subId) {
    await record('not_subscription');
    return { outcome: 'not_subscription' };
  }
  const sub = await getSubscription(options.secretKey, subId, options.fetchImpl);
  const organizationId = await organizationFor(db, sub);
  if (!organizationId) {
    await record('unknown_organization');
    return { outcome: 'unknown_organization', subscriptionId: subId };
  }
  if (!isStatus(sub.status)) {
    await record('ignored', organizationId);
    return { outcome: 'ignored', subscriptionId: subId, organizationId };
  }
  const status = sub.status;
  const interval: SubscriptionInterval =
    sub.items.data[0]?.price.recurring?.interval === 'year' ? 'year' : 'month';
  const periodEnds = sub.items.data
    .map((i) => i.current_period_end)
    .filter((n): n is number => typeof n === 'number');
  const currentPeriodEnd = periodEnds.length ? fromUnix(Math.max(...periodEnds)) : null;
  const metaTenant = str(sub.metadata?.tenant_id);
  const actor = `stripe:${event.id}`;
  const cancelledOnRequest = sub.cancellation_details?.reason === 'cancellation_requested';

  const outcome = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(billingStripeEvent)
      .values({ id: event.id, type: event.type, outcome: 'applied', organizationId, receivedAt: now })
      .onConflictDoNothing()
      .returning({ id: billingStripeEvent.id });
    if (!inserted) return null;

    const values = {
      organizationId,
      stripeCustomerId: sub.customer,
      status,
      currency: (sub.currency === 'brl' ? 'brl' : 'usd') as 'usd' | 'brl',
      interval,
      currentPeriodEnd,
      cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
      canceledAt: fromUnix(sub.canceled_at),
      lastEventId: event.id,
      updatedAt: now,
    };
    // a linha da assinatura, travada: entregas simultâneas do Stripe passam uma de cada vez por aqui
    const [existing] = await tx
      .select({ id: subscription.id, status: subscription.status })
      .from(subscription)
      .where(eq(subscription.stripeSubscriptionId, sub.id))
      .for('update');
    // cancelada é final no Stripe: uma leitura mais velha (outra entrega que chegou depois) não volta a deixá-la viva
    if (existing?.status === 'canceled' && status !== 'canceled') return { skip: 'stale' as const };
    if (!existing && LIVE.has(status)) {
      const [other] = await tx
        .select({ id: subscription.id })
        .from(subscription)
        .where(
          and(
            eq(subscription.organizationId, organizationId),
            ne(subscription.stripeSubscriptionId, sub.id),
            inArray(subscription.status, [...LIVE_SUBSCRIPTION_STATUSES]),
          ),
        )
        .for('update');
      if (other) return { skip: 'second_live_subscription' as const };
    }

    const [saved] = await tx
      .insert(subscription)
      .values({ stripeSubscriptionId: sub.id, ...values })
      .onConflictDoUpdate({ target: subscription.stripeSubscriptionId, set: values })
      .returning({ id: subscription.id });
    const subscriptionRowId = saved!.id;

    // itens: o preço do Stripe aponta a linha de billing.price; item com preço criado fora daqui fica de fora
    const stripePriceIds = sub.items.data.map((i) => i.price.id);
    const priceRows = stripePriceIds.length
      ? await tx
          .select({
            id: price.id,
            itemKind: price.itemKind,
            itemKey: price.itemKey,
            stripePriceId: price.stripePriceId,
          })
          .from(price)
          .where(inArray(price.stripePriceId, stripePriceIds))
      : [];
    const byStripe = new Map(priceRows.map((r) => [r.stripePriceId!, r]));
    // cobertura que a assinatura já comprava (os itens espelhados antes deste evento): a troca é aplicada por
    // diferença, para não apagar pacote ou país dado à mão pela equipe
    const previousItems = await tx
      .select({ itemKind: price.itemKind, itemKey: price.itemKey, quantity: subscriptionItem.quantity })
      .from(subscriptionItem)
      .innerJoin(price, eq(price.id, subscriptionItem.priceId))
      .where(eq(subscriptionItem.subscriptionId, subscriptionRowId));
    let planKey: string | null = null;
    let capacityKey: CapacityTier | null = null;
    const coverageItems: { itemKind: string; itemKey: string; quantity: number }[] = [];
    const keepItems: string[] = [];
    for (const item of sub.items.data) {
      const row = byStripe.get(item.price.id);
      if (!row) continue;
      if (row.itemKind === 'plan') planKey = row.itemKey;
      if (row.itemKind === 'capacity') capacityKey = row.itemKey as CapacityTier;
      if (row.itemKind === 'addon')
        coverageItems.push({ itemKind: row.itemKind, itemKey: row.itemKey, quantity: item.quantity ?? 1 });
      const itemValues = {
        subscriptionId: subscriptionRowId,
        priceId: row.id,
        tenantId: row.itemKind === 'capacity' ? null : metaTenant,
        quantity: item.quantity ?? 1,
        updatedAt: now,
      };
      await tx
        .insert(subscriptionItem)
        .values({ stripeSubscriptionItemId: item.id, ...itemValues })
        .onConflictDoUpdate({ target: subscriptionItem.stripeSubscriptionItemId, set: itemValues });
      keepItems.push(item.id);
    }
    await tx
      .delete(subscriptionItem)
      .where(
        keepItems.length
          ? and(
              eq(subscriptionItem.subscriptionId, subscriptionRowId),
              notInArray(subscriptionItem.stripeSubscriptionItemId, keepItems),
            )
          : eq(subscriptionItem.subscriptionId, subscriptionRowId),
      );

    // marcas da assinatura: a do metadata e as dos itens (a assinatura de várias marcas vem com a F5)
    const itemTenants = await tx
      .selectDistinct({ tenantId: subscriptionItem.tenantId })
      .from(subscriptionItem)
      .where(eq(subscriptionItem.subscriptionId, subscriptionRowId));
    const tenantIds = [
      ...new Set([metaTenant, ...itemTenants.map((r) => r.tenantId)].filter((t): t is string => Boolean(t))),
    ];
    const tenants = tenantIds.length
      ? await tx
          .select({
            id: tenant.id,
            state: tenant.state,
            plan: tenant.plan,
            coverage: tenant.coverage,
            coverageExtraCountries: tenant.coverageExtraCountries,
            organizationId: tenant.organizationId,
          })
          .from(tenant)
          .where(inArray(tenant.id, tenantIds))
          .for('update')
      : [];

    const paying = status === 'active' || status === 'trialing';
    // sem item de faixa (a incluída no plano), a faixa vem do metadata da troca (#1737), só quando os itens mudaram
    // nesta entrega (a troca ou o começo da fase agendada; uma renovação não desfaz um ajuste da equipe) e só entre
    // faixas de autoatendimento (faixa por contrato não cai por aqui)
    const metaTier = sub.metadata?.capacity_tier as CapacityTier | undefined;
    const itemsChanged =
      event.type === 'checkout.session.completed' ||
      event.type === 'customer.subscription.created' ||
      Boolean(event.data.previous_attributes?.items);
    if (
      paying &&
      !capacityKey &&
      itemsChanged &&
      metaTier &&
      options.catalog.capacity.tiers[metaTier]?.selfService
    ) {
      const [org] = await tx
        .select({ tier: organization.capacityTier })
        .from(organization)
        .where(eq(organization.id, organizationId));
      if (org && options.catalog.capacity.tiers[org.tier]?.selfService) capacityKey = metaTier;
    }
    if (paying && capacityKey && options.catalog.capacity.tiers[capacityKey])
      await tx
        .update(organization)
        .set({ capacityTier: capacityKey, updatedAt: now })
        .where(eq(organization.id, organizationId));

    const subscribed = coverageFromItems(options.catalog, coverageItems);
    const previous = coverageFromItems(options.catalog, previousItems);
    const transitions: NonNullable<BillingEventResult['transitions']> = [];
    for (const t of tenants) {
      // marca de outra organização no metadata: não mexe
      if (t.organizationId !== organizationId) continue;
      const template = planKey ? options.catalog.plans[planKey] : undefined;
      if (paying && planKey && template && t.plan !== planKey)
        await tx
          .update(tenant)
          .set({
            plan: planKey,
            modules: [...template.modules] as ApiModule[],
            rateLimitPerMinute: template.rateLimitPerMinute,
            dailyRequestQuota: template.dailyRequestQuota,
            updatedAt: now,
          })
          .where(eq(tenant.id, t.id));
      // cobertura (#1763): o que a assinatura comprou a mais entra, o que deixou de comprar sai; o resto da cobertura
      // (pacote ou país dado à mão) fica. A marca sem cobertura definida (null, vê tudo) não muda por assinatura sem
      // pacote; a venda de pacote exige o país escolhido antes (coverage-change.ts). Item de cobertura que chegue por
      // outro caminho (painel do Stripe) também não liga o recorte de quem vê tudo: só a escolha do país liga.
      // Fora do pagamento (past_due) só a saída vale: o espelho dos itens já muda agora, então a diferença tem de ser
      // aplicada agora ou se perde (o pacote ficaria de graça); a entrada espera o pagamento.
      if (t.coverage !== null && (subscribed || previous)) {
        const now_ = subscribed ?? { packages: [], extraCountries: 0 };
        const before = previous ?? { packages: [], extraCountries: 0 };
        const gone = new Set(before.packages.filter((p) => !now_.packages.includes(p)));
        const packages = [
          ...new Set([...(t.coverage ?? []).filter((p) => !gone.has(p)), ...(paying ? now_.packages : [])]),
        ].sort();
        const delta = now_.extraCountries - before.extraCountries;
        const extra = Math.max(0, t.coverageExtraCountries + (paying ? delta : Math.min(0, delta)));
        const same =
          t.coverage !== null &&
          packages.join() === [...t.coverage].sort().join() &&
          extra === t.coverageExtraCountries;
        if (!same)
          await tx
            .update(tenant)
            .set({ coverage: packages, coverageExtraCountries: extra, updatedAt: now })
            .where(eq(tenant.id, t.id));
      }
      const to = targetTenantState(status, t.state, event.type);
      if (!to) continue;
      // suspensa pela equipe não volta com o pagamento
      if (t.state === 'suspended' && to === 'active' && !(await suspendedForPayment(tx, t.id))) continue;
      await transitionTenantState(tx, t.id, to, {
        cause: to === 'cancelled' && cancelledOnRequest ? 'request' : 'payment',
        actor,
        reason: `Stripe: assinatura ${status} (${event.type})`,
        payload: {
          stripe_event: event.id,
          stripe_subscription: sub.id,
          subscription_status: status,
          plan: planKey,
        },
        now,
      });
      transitions.push({ tenantId: t.id, from: t.state, to });
    }
    return { transitions, tenantIds };
  });

  if (!outcome) return { outcome: 'duplicate' };
  if ('skip' in outcome) {
    await db
      .update(billingStripeEvent)
      .set({ outcome: outcome.skip })
      .where(eq(billingStripeEvent.id, event.id));
    if (outcome.skip === 'second_live_subscription')
      console.error(
        `billing: a organização ${organizationId} já tem assinatura viva; ${sub.id} ficou de fora (cancelar ou reembolsar no Stripe)`,
      );
    return { outcome: outcome.skip, subscriptionId: sub.id, organizationId };
  }
  // direitos: plano, módulos, faixa e estado podem ter mudado
  if (options.invalidate) for (const id of outcome.tenantIds) await options.invalidate(id);
  return { outcome: 'applied', subscriptionId: sub.id, organizationId, transitions: outcome.transitions };
}
