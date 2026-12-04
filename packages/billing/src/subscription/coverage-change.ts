/**
 * Comprar e tirar pacote de cobertura pela tela da marca (#1763, fase 3). A assinatura no Stripe tem um item por
 * pacote (o de país com `quantity`). O Customer Portal do Stripe não muda assinatura de vários produtos, por isso a
 * troca passa por aqui:
 * - adicionar: item novo (ou +1 país) com cobrança proporcional na hora (`proration_behavior=always_invoice`);
 * - remover: no fim do ciclo, por uma agenda do Stripe (`subscription_schedules`): fase atual como está até o fim do
 *   ciclo, fase seguinte sem o pacote, depois a agenda solta a assinatura (`end_behavior=release`);
 * - uma troca por ciclo: o metadado `coverage_locked_until` da assinatura guarda o fim do ciclo da última troca.
 * A cobertura da marca só muda pelo webhook, quando o Stripe confirma a assinatura nova.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import { price, subscription, tenant } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { countryPackage } from '../data-coverage/coverage.js';
import { ensureStripePrice, loadActivePrices, readOrganization } from './checkout.js';
import {
  checkCoverageChange,
  COVERAGE_LOCK_METADATA,
  CoverageChangeError,
  coverageFromItems,
  coverageItemKey,
} from './coverage-items.js';
import { pickPrice } from './quote.js';
import { getSubscription, stripeCall, type FetchLike, type StripeSubscription } from './stripe.js';

export interface CoverageChangeInput {
  tenantId: string;
  organizationId: string;
  action: 'add' | 'remove';
  pkg: string;
  /** Quem pediu: `panel:<id do usuário>`. */
  requestedBy: string;
}

export interface CoverageChangeResult {
  action: 'add' | 'remove';
  pkg: string;
  /** Quando vale: agora (adicionar) ou no fim do ciclo (remover). */
  effectiveAt: Date;
}

interface ScheduleItem {
  price: string | { id: string };
  quantity?: number;
}
interface StripeSchedule {
  id: string;
  current_phase?: { start_date: number; end_date: number } | null;
  phases: { start_date: number; end_date: number; items: ScheduleItem[] }[];
}

const priceIdOf = (p: ScheduleItem['price']) => (typeof p === 'string' ? p : p.id);

/** Fim do ciclo atual (na versão basil, por item; o menor deles). */
function periodEnd(sub: StripeSubscription): number | null {
  const ends = sub.items.data.map((i) => i.current_period_end).filter((v): v is number => Boolean(v));
  return ends.length ? Math.min(...ends) : null;
}

/** A cobertura que os itens da assinatura compram, lendo `billing.price` pelo preço do Stripe. */
async function subscribedCoverage(db: Database, catalog: Pick<Catalog, 'coverage'>, sub: StripeSubscription) {
  const ids = sub.items.data.map((i) => i.price.id);
  const rows = ids.length
    ? await db
        .select({ itemKind: price.itemKind, itemKey: price.itemKey, stripePriceId: price.stripePriceId })
        .from(price)
        .where(inArray(price.stripePriceId, ids))
    : [];
  const byStripe = new Map(rows.map((r) => [r.stripePriceId!, r]));
  const items = sub.items.data.flatMap((i) => {
    const r = byStripe.get(i.price.id);
    return r ? [{ itemKind: r.itemKind, itemKey: r.itemKey, quantity: i.quantity ?? 1 }] : [];
  });
  return coverageFromItems(catalog, items) ?? { packages: [], extraCountries: 0 };
}

/**
 * A agenda presa à assinatura: `pending` quando a fase do pacote a sair ainda não começou; quando já começou (a
 * marca está na última fase), a agenda é solta e a assinatura volta a mudar direto.
 */
async function settleSchedule(
  secretKey: string,
  sub: StripeSubscription,
  now: Date,
  fetchImpl?: FetchLike,
): Promise<'none' | 'pending'> {
  if (!sub.schedule) return 'none';
  const opts = fetchImpl ? { fetchImpl } : {};
  const schedule = await stripeCall<StripeSchedule>(
    secretKey,
    'GET',
    `/subscription_schedules/${encodeURIComponent(sub.schedule)}`,
    opts,
  );
  const last = schedule.phases.at(-1);
  const nowS = now.getTime() / 1000;
  if (last && last.start_date <= nowS) {
    await stripeCall(
      secretKey,
      'POST',
      `/subscription_schedules/${encodeURIComponent(schedule.id)}/release`,
      {
        body: new URLSearchParams(),
        ...opts,
      },
    );
    return 'none';
  }
  return 'pending';
}

/** Compra (cobrança proporcional na hora) ou tira (no fim do ciclo) um pacote de cobertura da assinatura viva. */
export async function changeCoveragePackage(
  db: Database,
  secretKey: string,
  catalog: Pick<Catalog, 'coverage' | 'plans'>,
  input: CoverageChangeInput,
  options: { now?: Date; fetchImpl?: FetchLike } = {},
): Promise<CoverageChangeResult> {
  const now = options.now ?? new Date();
  const opts = options.fetchImpl ? { fetchImpl: options.fetchImpl } : {};
  const [live] = await db
    .select({
      stripeSubscriptionId: subscription.stripeSubscriptionId,
      currency: subscription.currency,
      interval: subscription.interval,
    })
    .from(subscription)
    .where(
      and(
        eq(subscription.organizationId, input.organizationId),
        inArray(subscription.status, ['active', 'trialing']),
      ),
    )
    .limit(1);
  if (!live) throw new CoverageChangeError('no_subscription', 'A organização não tem assinatura ativa.');
  const [t] = await db.select({ plan: tenant.plan }).from(tenant).where(eq(tenant.id, input.tenantId));
  const org = await readOrganization(db, input.organizationId);

  const sub = await getSubscription(secretKey, live.stripeSubscriptionId, options.fetchImpl);
  const pending = (await settleSchedule(secretKey, sub, now, options.fetchImpl)) === 'pending';
  const current = await subscribedCoverage(db, catalog, sub);
  const locked = Number(sub.metadata?.[COVERAGE_LOCK_METADATA] ?? 0) || null;
  checkCoverageChange(catalog, {
    plan: t?.plan ?? '',
    action: input.action,
    pkg: input.pkg,
    current,
    lockedUntil: locked,
    pendingChange: pending,
    now,
  });

  const itemKey = coverageItemKey(input.pkg);
  const row = pickPrice(await loadActivePrices(db), 'addon', itemKey, {
    market: org.country,
    currency: live.currency,
    interval: live.interval,
  });
  if (!row || row.amountMinor <= 0)
    throw new CoverageChangeError(
      'no_price',
      `Sem preço do pacote ${input.pkg} em ${live.currency}/${live.interval} para ${org.country}.`,
    );
  const stripePriceId = await ensureStripePrice(
    db,
    secretKey,
    row,
    `Cobertura ${input.pkg}`,
    options.fetchImpl,
  );
  const existing = sub.items.data.find((i) => i.price.id === stripePriceId);
  const end = periodEnd(sub);
  const idem = `galaxie-coverage-${sub.id}-${input.action}-${input.pkg}-${end ?? 0}`;

  if (input.action === 'add') {
    const form = new URLSearchParams();
    form.set('proration_behavior', 'always_invoice');
    form.set('metadata[requested_by]', input.requestedBy);
    if (existing) {
      form.set('quantity', String((existing.quantity ?? 1) + 1));
      await stripeCall(secretKey, 'POST', `/subscription_items/${encodeURIComponent(existing.id)}`, {
        body: form,
        idempotencyKey: idem,
        ...opts,
      });
    } else {
      form.set('subscription', sub.id);
      form.set('price', stripePriceId);
      form.set('quantity', '1');
      await stripeCall(secretKey, 'POST', '/subscription_items', {
        body: form,
        idempotencyKey: idem,
        ...opts,
      });
    }
  } else {
    if (!existing)
      throw new CoverageChangeError('not_subscribed', `O pacote ${input.pkg} não está na assinatura.`);
    const created = await stripeCall<StripeSchedule>(secretKey, 'POST', '/subscription_schedules', {
      body: new URLSearchParams({ from_subscription: sub.id }),
      idempotencyKey: `${idem}-schedule`,
      ...opts,
    });
    const phase = created.phases[0];
    if (!phase) throw new Error(`Stripe: agenda ${created.id} sem fase`);
    const isCountry = countryPackage(catalog)?.[0] === input.pkg;
    const form = new URLSearchParams();
    form.set('end_behavior', 'release');
    form.set('phases[0][start_date]', String(phase.start_date));
    form.set('phases[0][end_date]', String(phase.end_date));
    phase.items.forEach((it, i) => {
      form.set(`phases[0][items][${i}][price]`, priceIdOf(it.price));
      form.set(`phases[0][items][${i}][quantity]`, String(it.quantity ?? 1));
    });
    let n = 0;
    for (const it of phase.items) {
      let quantity = it.quantity ?? 1;
      if (priceIdOf(it.price) === stripePriceId) quantity = isCountry ? quantity - 1 : 0;
      if (quantity <= 0) continue;
      form.set(`phases[1][items][${n}][price]`, priceIdOf(it.price));
      form.set(`phases[1][items][${n}][quantity]`, String(quantity));
      n++;
    }
    form.set('phases[1][iterations]', '1');
    form.set('phases[1][proration_behavior]', 'none');
    await stripeCall(secretKey, 'POST', `/subscription_schedules/${encodeURIComponent(created.id)}`, {
      body: form,
      idempotencyKey: `${idem}-phases`,
      ...opts,
    });
  }

  // uma troca por ciclo
  if (end) {
    const meta = new URLSearchParams();
    meta.set(`metadata[${COVERAGE_LOCK_METADATA}]`, String(end));
    await stripeCall(secretKey, 'POST', `/subscriptions/${encodeURIComponent(sub.id)}`, {
      body: meta,
      idempotencyKey: `${idem}-lock`,
      ...opts,
    });
  }
  return {
    action: input.action,
    pkg: input.pkg,
    effectiveAt: input.action === 'add' || !end ? now : new Date(end * 1000),
  };
}
