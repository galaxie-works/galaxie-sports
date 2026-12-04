/**
 * Trocar o plano, a faixa de capacidade ou o ciclo de uma assinatura viva pelo app (#1737, épico #1136). O Customer
 * Portal do Stripe não serve: a assinatura tem dois itens (plano + faixa) e a troca do portal só vale para item único.
 *
 * - `previewSubscriptionChange`: a cotação nova e a fatura que a troca geraria agora (prévia do Stripe, sem mudar nada).
 * - `applySubscriptionChange`: troca os itens da assinatura no Stripe. Plano, módulos e faixa só mudam pelo webhook
 *   (`customer.subscription.updated`), como na assinatura.
 *
 * Os itens vêm da assinatura no Stripe (não do espelho, que pode estar atrasado) e são reconhecidos pelo preço em
 * `billing.price.stripe_price_id`; item com preço criado fora daqui fica como está. A moeda é a da assinatura (o
 * Stripe não troca a moeda de uma assinatura).
 */
import { createHash } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import { organization, price, type CapacityTier, type SubscriptionInterval } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { ensureStripePrice, liveSubscriptionOf, loadActivePrices } from './checkout.js';
import { buildQuote, pickPrice, QuoteError, type Quote } from './quote.js';
import {
  getSubscription,
  StripeApiError,
  stripeCall,
  type FetchLike,
  type StripeSubscription,
} from './stripe.js';

export type SubscriptionChangeErrorCode =
  'no_subscription' | 'other_brand' | 'unchanged' | 'not_paying' | 'payment_failed' | 'coverage_pending';

export class SubscriptionChangeError extends Error {
  constructor(
    readonly code: SubscriptionChangeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SubscriptionChangeError';
  }
}

/** Sobe (paga mais por mês, ou passa de mensal para anual), desce ou fica igual. */
export type ChangeDirection = 'up' | 'down' | 'same';

/** Item atual da assinatura no Stripe, com o que a linha de `billing.price` diz dele. */
export interface CurrentItem {
  stripeItemId: string;
  stripePriceId: string;
  kind: 'plan' | 'capacity' | null;
  key: string | null;
  amountMinor: number | null;
  interval: string | null;
  quantity?: number;
}

export interface SubscriptionChangeTarget {
  plan: string;
  capacityTier: CapacityTier;
  interval: SubscriptionInterval;
}

const monthly = (amountMinor: number, interval: string | null) =>
  interval === 'year' ? amountMinor / 12 : amountMinor;

/**
 * Direção da troca: mensal → anual sobe (cobra o ano agora) e anual → mensal desce; no mesmo ciclo, compara o total.
 * Itens sem linha conhecida não entram na conta (ficam como estão).
 */
export function changeDirection(current: readonly CurrentItem[], next: Quote): ChangeDirection {
  const known = current.filter((i) => i.kind && i.amountMinor !== null);
  const currentInterval = known[0]?.interval ?? next.interval;
  if (currentInterval !== next.interval) return next.interval === 'year' ? 'up' : 'down';
  const before = known.reduce((s, i) => s + monthly(i.amountMinor!, i.interval), 0);
  const after = monthly(next.totalMinor, next.interval);
  if (after > before) return 'up';
  if (after < before) return 'down';
  const same =
    known.length === next.lines.length &&
    next.lines.every((l) => known.some((i) => i.kind === l.kind && i.key === l.key));
  return same ? 'same' : 'down';
}

/**
 * Os `items[]` da troca: o item do plano troca de preço, o da faixa troca, some (faixa incluída no plano) ou entra.
 * Item que já está no preço certo fica de fora.
 */
export function subscriptionChangeItems(
  current: readonly CurrentItem[],
  next: { kind: 'plan' | 'capacity'; stripePriceId: string }[],
): URLSearchParams {
  const form = new URLSearchParams();
  let i = 0;
  for (const kind of ['plan', 'capacity'] as const) {
    const have = current.filter((c) => c.kind === kind);
    const want = next.find((n) => n.kind === kind);
    const [keep, ...extra] = have;
    if (keep && want) {
      if (keep.stripePriceId !== want.stripePriceId) {
        form.set(`items[${i}][id]`, keep.stripeItemId);
        form.set(`items[${i}][price]`, want.stripePriceId);
        i++;
      }
    } else if (keep) {
      form.set(`items[${i}][id]`, keep.stripeItemId);
      form.set(`items[${i}][deleted]`, 'true');
      i++;
    } else if (want) {
      form.set(`items[${i}][price]`, want.stripePriceId);
      form.set(`items[${i}][quantity]`, '1');
      i++;
    }
    for (const e of extra) {
      form.set(`items[${i}][id]`, e.stripeItemId);
      form.set(`items[${i}][deleted]`, 'true');
      i++;
    }
  }
  return form;
}

export interface SubscriptionChangeInput extends SubscriptionChangeTarget {
  tenantId: string;
  organizationId: string;
}

interface PlannedChange {
  stripeSubscription: StripeSubscription;
  current: CurrentItem[];
  quote: Quote;
  direction: ChangeDirection;
  items: URLSearchParams;
  /** Os itens completos depois da troca (preço e quantidade), para a fase agendada. */
  nextItems: { price: string; quantity: number }[];
  /** Fim do ciclo pago (Unix), quando a descida passa a valer. */
  periodEnd: number | null;
  /** Descida agendada pelo app que ainda não começou. */
  pending: ScheduledChange | null;
  /** Vale na hora: subida, ou descida em teste (sem ciclo pago, nada a esperar nem a cobrar). */
  immediate: boolean;
}

async function currentItems(db: Database, sub: StripeSubscription): Promise<CurrentItem[]> {
  const ids = sub.items.data.map((i) => i.price.id);
  const rows = ids.length
    ? await db
        .select({
          stripePriceId: price.stripePriceId,
          itemKind: price.itemKind,
          itemKey: price.itemKey,
          amountMinor: price.amountMinor,
          interval: price.interval,
        })
        .from(price)
        .where(inArray(price.stripePriceId, ids))
    : [];
  const byStripe = new Map(rows.map((r) => [r.stripePriceId!, r]));
  return sub.items.data.map((item) => {
    const row = byStripe.get(item.price.id);
    const kind = row?.itemKind === 'plan' || row?.itemKind === 'capacity' ? row.itemKind : null;
    return {
      stripeItemId: item.id,
      stripePriceId: item.price.id,
      kind,
      key: kind ? row!.itemKey : null,
      amountMinor: kind ? row!.amountMinor : null,
      interval: kind ? row!.interval : (item.price.recurring?.interval ?? null),
      quantity: item.quantity ?? 1,
    };
  });
}

async function planChange(
  db: Database,
  secretKey: string,
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  input: SubscriptionChangeInput,
  options: { productName?: (line: Quote['lines'][number]) => string; fetchImpl?: FetchLike },
): Promise<PlannedChange> {
  const live = await liveSubscriptionOf(db, input.organizationId);
  if (!live) throw new SubscriptionChangeError('no_subscription', 'A organização não tem assinatura viva.');
  const sub = await getSubscription(secretKey, live.stripeSubscriptionId, options.fetchImpl);
  if (!['active', 'trialing'].includes(sub.status))
    throw new SubscriptionChangeError(
      'not_paying',
      `Assinatura ${sub.status}: regularize o pagamento antes.`,
    );
  const subTenant = sub.metadata?.tenant_id;
  if (subTenant && subTenant !== input.tenantId)
    throw new SubscriptionChangeError('other_brand', 'A assinatura da organização é de outra marca.');
  const [org] = await db
    .select({ country: organization.country })
    .from(organization)
    .where(eq(organization.id, input.organizationId));
  const quote = buildQuote(catalog, await loadActivePrices(db), {
    plan: input.plan,
    capacityTier: input.capacityTier,
    market: org?.country ?? 'ZZ',
    currency: sub.currency as Quote['currency'],
    interval: input.interval,
  });
  const current = await currentItems(db, sub);
  const name =
    options.productName ??
    ((l) => (l.kind === 'plan' ? (catalog.plans[l.key]?.name ?? l.key) : `Capacidade ${l.key}`));
  const next: { kind: 'plan' | 'capacity'; stripePriceId: string }[] = [];
  for (const line of quote.lines) {
    if (line.kind === 'addon') continue;
    next.push({
      kind: line.kind,
      stripePriceId: await ensureStripePrice(db, secretKey, line.price, name(line), options.fetchImpl),
    });
  }
  const items = subscriptionChangeItems(current, next);
  // pacotes de cobertura (#1763) ficam na troca; mudando o ciclo, vão para o preço do pacote no ciclo novo (os itens
  // de uma assinatura têm o mesmo ciclo)
  const addonSwap = new Map<string, string>();
  const addonIds = current
    .filter((c) => !c.kind && c.interval !== input.interval)
    .map((c) => c.stripePriceId);
  if (addonIds.length) {
    const rows = await db
      .select({ stripePriceId: price.stripePriceId, itemKind: price.itemKind, itemKey: price.itemKey })
      .from(price)
      .where(inArray(price.stripePriceId, addonIds));
    const active = await loadActivePrices(db);
    let n = new Set([...items.keys()].map((k) => k.match(/^items\[(\d+)\]/)?.[1])).size;
    for (const r of rows) {
      if (r.itemKind !== 'addon') continue;
      const target = pickPrice(active, 'addon', r.itemKey, {
        market: org?.country ?? 'ZZ',
        currency: sub.currency as Quote['currency'],
        interval: input.interval,
      });
      if (!target || target.amountMinor <= 0)
        throw new QuoteError('no_price', `Sem preço do pacote ${r.itemKey} no ciclo ${input.interval}.`);
      const priceId = await ensureStripePrice(
        db,
        secretKey,
        target,
        `Cobertura ${r.itemKey.replace(/^coverage\./, '')}`,
        options.fetchImpl,
      );
      addonSwap.set(r.stripePriceId!, priceId);
      const item = current.find((c) => c.stripePriceId === r.stripePriceId)!;
      items.set(`items[${n}][id]`, item.stripeItemId);
      items.set(`items[${n}][price]`, priceId);
      // trocar o preço volta a quantidade a 1 no Stripe: o pacote de país leva a que já tem
      items.set(`items[${n}][quantity]`, String(item.quantity ?? 1));
      n++;
    }
  }
  let direction = changeDirection(current, quote);
  if ([...items.keys()].length === 0) direction = 'same';
  const read = sub.schedule ? await readSchedule(secretKey, sub.schedule, options.fetchImpl) : null;
  // saída de pacote de cobertura agendada (#1763): soltar a agenda apagaria a saída e o pacote seguiria cobrado
  if (read?.coveragePending)
    throw new SubscriptionChangeError(
      'coverage_pending',
      'Há um pacote de cobertura saindo no fim do ciclo: a troca de plano fica para depois.',
    );
  const pending = read?.change ?? null;
  // voltar ao que já está assinado só faz sentido para desfazer uma descida agendada
  if (direction === 'same' && !pending)
    throw new SubscriptionChangeError('unchanged', 'A assinatura já está nesse plano, faixa e ciclo.');
  const nextItems = [
    ...next.map((n) => ({ price: n.stripePriceId, quantity: 1 })),
    ...current
      .filter((c) => !c.kind)
      .map((c) => ({ price: addonSwap.get(c.stripePriceId) ?? c.stripePriceId, quantity: c.quantity ?? 1 })),
  ];
  const ends = sub.items.data.map((i) => i.current_period_end).filter((n): n is number => Boolean(n));
  const periodEnd = ends.length ? Math.min(...ends) : null;
  const immediate = direction === 'up' || (direction === 'down' && sub.status === 'trialing');
  return {
    stripeSubscription: sub,
    current,
    quote,
    direction,
    items,
    nextItems,
    periodEnd,
    pending,
    immediate,
  };
}

type Ref = string | { id: string };

/** Fase da agenda, só com o que a descida reenvia. */
export interface SchedulePhase {
  start_date: number;
  end_date?: number | null;
  items: { price: Ref; quantity?: number; tax_rates?: Ref[] | null }[];
  discounts?: { coupon?: Ref | null; discount?: Ref | null; promotion_code?: Ref | null }[] | null;
  default_tax_rates?: Ref[] | null;
  metadata?: Record<string, string> | null;
}

/**
 * A agenda da descida (decisão do Wagner, 04/12: sobe na hora, desce no fim do ciclo): a fase atual com os itens de
 * hoje até o fim do ciclo pago e, depois, uma fase com os itens novos; ao fim, a agenda solta a assinatura, que segue
 * com os itens novos. O metadata da fase nova vai para a assinatura quando ela começa (o webhook lê a faixa dali).
 */
export function downgradeScheduleForm(input: {
  /** A fase atual como o Stripe a copiou da assinatura (`from_subscription`): reenviada como veio. */
  phase: SchedulePhase;
  next: readonly { price: string; quantity: number }[];
  periodEnd: number;
  metadata: Record<string, string>;
}): URLSearchParams {
  const form = new URLSearchParams();
  form.set('end_behavior', 'release');
  const idOf = (v: string | { id: string }) => (typeof v === 'string' ? v : v.id);
  input.phase.items.forEach((c, i) => {
    form.set(`phases[0][items][${i}][price]`, idOf(c.price));
    form.set(`phases[0][items][${i}][quantity]`, String(c.quantity ?? 1));
    (c.tax_rates ?? []).forEach((t, j) => form.set(`phases[0][items][${i}][tax_rates][${j}]`, idOf(t)));
  });
  (input.phase.discounts ?? []).forEach((d, i) => {
    if (d.discount) form.set(`phases[0][discounts][${i}][discount]`, idOf(d.discount));
    else if (d.coupon) form.set(`phases[0][discounts][${i}][coupon]`, idOf(d.coupon));
    else if (d.promotion_code) form.set(`phases[0][discounts][${i}][promotion_code]`, idOf(d.promotion_code));
  });
  (input.phase.default_tax_rates ?? []).forEach((t, j) => {
    form.set(`phases[0][default_tax_rates][${j}]`, idOf(t));
    form.set(`phases[1][default_tax_rates][${j}]`, idOf(t));
  });
  form.set('phases[0][start_date]', String(input.phase.start_date));
  form.set('phases[0][end_date]', String(input.periodEnd));
  input.next.forEach((n, i) => {
    form.set(`phases[1][items][${i}][price]`, n.price);
    form.set(`phases[1][items][${i}][quantity]`, String(n.quantity));
  });
  form.set('phases[1][iterations]', '1');
  form.set('phases[1][proration_behavior]', 'none');
  for (const [k, v] of Object.entries(input.metadata)) form.set(`phases[1][metadata][${k}]`, v);
  return form;
}

export interface SubscriptionChangePreview {
  quote: Quote;
  direction: ChangeDirection;
  /** O que a troca cobra agora (proporcional ao que falta do ciclo); a descida não cobra nada agora. */
  dueNowMinor: number;
  currency: string;
  /** Quando a troca vale: null = agora; ISO 8601 = fim do ciclo pago (descida). */
  effectiveAt: string | null;
  /** Desfaz uma descida já agendada (voltou ao que está assinado). */
  cancelsScheduled: boolean;
}

type ChangeOptions = { productName?: (line: Quote['lines'][number]) => string; fetchImpl?: FetchLike };

const isoOf = (unix: number | null) => (unix ? new Date(unix * 1000).toISOString() : null);

/** A cotação nova e o que a troca cobraria agora (prévia do Stripe na subida), sem mudar a assinatura. */
export async function previewSubscriptionChange(
  db: Database,
  secretKey: string,
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  input: SubscriptionChangeInput,
  options: ChangeOptions = {},
): Promise<SubscriptionChangePreview> {
  const planned = await planChange(db, secretKey, catalog, input, options);
  const base = { quote: planned.quote, direction: planned.direction, currency: planned.quote.currency };
  if (planned.direction === 'same')
    return { ...base, dueNowMinor: 0, effectiveAt: null, cancelsScheduled: true };
  if (!planned.immediate)
    return { ...base, dueNowMinor: 0, effectiveAt: isoOf(planned.periodEnd), cancelsScheduled: false };
  const form = new URLSearchParams();
  form.set('customer', planned.stripeSubscription.customer);
  form.set('subscription', planned.stripeSubscription.id);
  for (const [k, v] of planned.items) form.set(k.replace(/^items/, 'subscription_details[items]'), v);
  form.set('subscription_details[proration_behavior]', 'always_invoice');
  const invoice = await stripeCall<{ total?: number; amount_due?: number; currency: string }>(
    secretKey,
    'POST',
    '/invoices/create_preview',
    { body: form, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) },
  );
  return {
    ...base,
    dueNowMinor: invoice.total ?? invoice.amount_due ?? 0,
    currency: invoice.currency,
    effectiveAt: null,
    cancelsScheduled: false,
  };
}

export interface SubscriptionChangeResult {
  direction: ChangeDirection;
  quote: Quote;
  /** Quando vale: null = agora; ISO 8601 = fim do ciclo pago (descida agendada). */
  effectiveAt: string | null;
}

/**
 * Subida: troca os itens no Stripe e cobra a diferença proporcional na hora (`always_invoice`); se o cartão recusar,
 * nada muda (`error_if_incomplete`). Descida: agenda os itens novos para o fim do ciclo pago (`downgradeScheduleForm`).
 * Uma descida agendada antes é desfeita primeiro. A faixa vai no metadata: sem item de faixa (a incluída no plano), o
 * webhook sabe para qual faixa voltar.
 */
export async function applySubscriptionChange(
  db: Database,
  secretKey: string,
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  input: SubscriptionChangeInput & {
    requestedBy: string;
    /** Um id por pedido de troca (estável nas novas tentativas do mesmo pedido): a chave de idempotência no Stripe. */
    requestId: string;
  },
  options: ChangeOptions = {},
): Promise<SubscriptionChangeResult> {
  const planned = await planChange(db, secretKey, catalog, input, options);
  const sub = planned.stripeSubscription;
  const call = <T>(path: string, body: URLSearchParams, idempotencyKey?: string) =>
    stripeCall<T>(secretKey, 'POST', path, {
      body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  const pending = planned.pending;
  // a mesma descida já agendada: nada a fazer (não solta para agendar de novo)
  if (
    !planned.immediate &&
    planned.direction === 'down' &&
    pending &&
    pending.plan === input.plan &&
    pending.capacityTier === input.capacityTier &&
    pending.interval === input.interval
  )
    return { direction: 'down', quote: planned.quote, effectiveAt: pending.effectiveAt };
  // o Stripe não troca itens de uma assinatura presa a uma agenda: a agenda sai antes. Se a subida falhar depois (cartão
  // recusado), a descida que estava agendada não volta: o cliente pediu outra coisa e é avisado do erro.
  if (sub.schedule)
    await call(`/subscription_schedules/${encodeURIComponent(sub.schedule)}/release`, new URLSearchParams());
  if (planned.direction === 'same') return { direction: 'same', quote: planned.quote, effectiveAt: null };

  const metadata = {
    plan: input.plan,
    capacity_tier: input.capacityTier,
    interval: input.interval,
    changed_by: input.requestedBy,
  };
  // o mesmo pedido de novo (clique duplo, nova tentativa) não troca duas vezes; um pedido novo tem chave nova
  const key = createHash('sha256')
    .update([sub.id, input.requestId, input.plan, input.capacityTier, input.interval].join('|'))
    .digest('hex')
    .slice(0, 32);

  if (!planned.immediate) {
    if (!planned.periodEnd)
      throw new SubscriptionChangeError('not_paying', 'Assinatura sem fim de ciclo conhecido.');
    const schedule = await call<{ id: string; phases?: SchedulePhase[] }>(
      '/subscription_schedules',
      new URLSearchParams({ from_subscription: sub.id }),
      `galaxie-sub-schedule-${key}`,
    );
    await call(
      `/subscription_schedules/${encodeURIComponent(schedule.id)}`,
      downgradeScheduleForm({
        phase: schedule.phases?.[0]?.items?.length
          ? schedule.phases[0]
          : {
              start_date: schedule.phases?.[0]?.start_date ?? Math.floor(Date.now() / 1000),
              items: planned.current.map((c) => ({ price: c.stripePriceId, quantity: c.quantity ?? 1 })),
            },
        next: planned.nextItems,
        periodEnd: planned.periodEnd,
        metadata,
      }),
    );
    return { direction: 'down', quote: planned.quote, effectiveAt: isoOf(planned.periodEnd) };
  }

  const form = new URLSearchParams(planned.items);
  form.set('proration_behavior', 'always_invoice');
  form.set('payment_behavior', 'error_if_incomplete');
  for (const [k, v] of Object.entries(metadata)) form.set(`metadata[${k}]`, v);
  try {
    await call(`/subscriptions/${encodeURIComponent(sub.id)}`, form, `galaxie-sub-change-${key}`);
  } catch (err) {
    // 402: o cartão recusou a cobrança proporcional; com error_if_incomplete a assinatura fica como estava
    if (err instanceof StripeApiError && err.status === 402)
      throw new SubscriptionChangeError('payment_failed', err.message);
    throw err;
  }
  return { direction: planned.direction, quote: planned.quote, effectiveAt: null };
}

export interface ScheduledChange {
  plan: string;
  capacityTier: string;
  interval: SubscriptionInterval;
  /** Quando a descida vale (ISO 8601). */
  effectiveAt: string;
}

/** A descida agendada pelo app (#1737), lida da agenda no Stripe; agenda feita fora daqui (sem metadata) não conta. */
export async function scheduledChangeOf(
  secretKey: string,
  stripeSubscriptionId: string,
  fetchImpl?: FetchLike,
): Promise<ScheduledChange | null> {
  const sub = await getSubscription(secretKey, stripeSubscriptionId, fetchImpl);
  return sub.schedule ? (await readSchedule(secretKey, sub.schedule, fetchImpl)).change : null;
}

/**
 * A agenda presa à assinatura: a descida agendada (#1737) ou a saída de pacote de cobertura (#1763, marcada com
 * `galaxie_coverage`). A de cobertura copia o metadata da assinatura (plan, capacity_tier) e não pode ser lida como
 * descida.
 */
async function readSchedule(
  secretKey: string,
  scheduleId: string,
  fetchImpl?: FetchLike,
): Promise<{ change: ScheduledChange | null; coveragePending: boolean }> {
  const schedule = await stripeCall<{
    status?: string;
    metadata?: Record<string, string> | null;
    phases?: { start_date: number; metadata?: Record<string, string> | null }[];
  }>(secretKey, 'GET', `/subscription_schedules/${encodeURIComponent(scheduleId)}`, {
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  const none = { change: null, coveragePending: false };
  if (schedule.status && !['not_started', 'active'].includes(schedule.status)) return none;
  const next = schedule.phases?.[1];
  // a fase nova já começou: a mudança valeu, não está mais agendada
  const ahead = Boolean(next && next.start_date * 1000 > Date.now());
  if (schedule.metadata?.galaxie_coverage === '1') return { change: null, coveragePending: ahead };
  const m = next?.metadata;
  if (!next || !m?.plan || !m.capacity_tier || !ahead) return none;
  return {
    change: {
      plan: m.plan,
      capacityTier: m.capacity_tier,
      interval: m.interval === 'year' ? 'year' : 'month',
      effectiveAt: new Date(next.start_date * 1000).toISOString(),
    },
    coveragePending: false,
  };
}
