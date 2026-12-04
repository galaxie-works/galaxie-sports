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
import type { SchedulePhase } from './change.js';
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
  /** Compra presa à espera do pagamento (cartão recusado ou 3DS): nada muda e a troca do ciclo não é gasta. */
  pendingPayment: boolean;
}

interface ScheduleItem {
  price: string | { id: string };
  quantity?: number;
  tax_rates?: (string | { id: string })[] | null;
}
interface StripeSchedule {
  id: string;
  metadata?: Record<string, string> | null;
  current_phase?: { start_date: number; end_date: number } | null;
  phases: (Omit<SchedulePhase, 'items' | 'end_date'> & { end_date: number; items: ScheduleItem[] })[];
}

const priceIdOf = (p: ScheduleItem['price']) => (typeof p === 'string' ? p : p.id);

/** Fim do ciclo atual (na versão basil, por item; o menor deles). */
function periodEnd(sub: StripeSubscription): number | null {
  const ends = sub.items.data.map((i) => i.current_period_end).filter((v): v is number => Boolean(v));
  return ends.length ? Math.min(...ends) : null;
}

/** Os itens da assinatura com a chave de `billing.price` (qualquer linha, ativa ou não: o preço pode ter mudado). */
async function subscriptionItems(
  db: Database | Parameters<Parameters<Database['transaction']>[0]>[0],
  sub: StripeSubscription,
) {
  const ids = sub.items.data.map((i) => i.price.id);
  const rows = ids.length
    ? await db
        .select({ itemKind: price.itemKind, itemKey: price.itemKey, stripePriceId: price.stripePriceId })
        .from(price)
        .where(inArray(price.stripePriceId, ids))
    : [];
  const byStripe = new Map(rows.map((r) => [r.stripePriceId!, r]));
  return sub.items.data.flatMap((i) => {
    const r = byStripe.get(i.price.id);
    return r ? [{ id: i.id, itemKind: r.itemKind, itemKey: r.itemKey, quantity: i.quantity ?? 1 }] : [];
  });
}

/** Metadado da agenda criada aqui: só ela é solta por este fluxo (outra agenda, do painel do Stripe, fica). */
const SCHEDULE_MARK = 'galaxie_coverage';

/**
 * A agenda presa à assinatura: `pending` quando a fase do pacote a sair ainda não começou, ou quando a agenda não é
 * deste fluxo; quando a nossa já está na última fase, ela é solta e a assinatura volta a mudar direto.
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
  if (schedule.metadata?.[SCHEDULE_MARK] !== '1') return 'pending';
  const last = schedule.phases.at(-1);
  if (last && last.start_date <= now.getTime() / 1000) {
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

/**
 * Compra (cobrança proporcional na hora) ou tira (no fim do ciclo) um pacote de cobertura da assinatura viva. Uma
 * transação segura a linha da assinatura do começo ao fim: dois pedidos ao mesmo tempo não fazem duas trocas no ciclo.
 */
export async function changeCoveragePackage(
  db: Database,
  secretKey: string,
  catalog: Pick<Catalog, 'coverage' | 'plans'>,
  input: CoverageChangeInput,
  options: { now?: Date; fetchImpl?: FetchLike } = {},
): Promise<CoverageChangeResult> {
  const now = options.now ?? new Date();
  const opts = options.fetchImpl ? { fetchImpl: options.fetchImpl } : {};
  return db.transaction(async (tx) => {
    const [live] = await tx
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
      .limit(1)
      .for('update');
    if (!live) throw new CoverageChangeError('no_subscription', 'A organização não tem assinatura ativa.');
    const [t] = await tx
      .select({ plan: tenant.plan, coverage: tenant.coverage })
      .from(tenant)
      .where(eq(tenant.id, input.tenantId));
    // a marca sem cobertura definida vê tudo: o primeiro pacote ligaria o recorte sem país e cortaria dados
    if (input.action === 'add' && (!t || t.coverage === null))
      throw new CoverageChangeError(
        'choose_country_first',
        'Escolha o país da cobertura antes de comprar pacote.',
      );
    const org = await readOrganization(tx, input.organizationId);

    const sub = await getSubscription(secretKey, live.stripeSubscriptionId, options.fetchImpl);
    const subTenant = sub.metadata?.tenant_id;
    if (subTenant && subTenant !== input.tenantId)
      throw new CoverageChangeError('other_brand', 'A assinatura da organização é de outra marca.');
    // compra anterior ainda esperando o pagamento: outra tentativa criaria uma segunda compra pendente
    if (input.action === 'add' && sub.pending_update)
      throw new CoverageChangeError('payment_pending', 'Há uma compra de pacote esperando o pagamento.');
    const pending = (await settleSchedule(secretKey, sub, now, options.fetchImpl)) === 'pending';
    const items = await subscriptionItems(tx, sub);
    const current = coverageFromItems(catalog, items) ?? { packages: [], extraCountries: 0 };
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
    // o item que já está na assinatura, pela chave (o preço do pacote pode ter mudado em Ajustes)
    const existing = items.find((i) => i.itemKind === 'addon' && i.itemKey === itemKey);
    const end = periodEnd(sub);
    const idem = `galaxie-coverage-${sub.id}-${input.action}-${input.pkg}-${end ?? 0}`;
    let pendingPayment = false;

    if (input.action === 'add') {
      const form = new URLSearchParams();
      form.set('proration_behavior', 'always_invoice');
      // sem pagamento, nada muda: a assinatura só ganha o item quando a fatura do proporcional é paga
      form.set('payment_behavior', 'pending_if_incomplete');
      if (existing) {
        form.set('quantity', String(existing.quantity + 1));
        await stripeCall(secretKey, 'POST', `/subscription_items/${encodeURIComponent(existing.id)}`, {
          body: form,
          idempotencyKey: `${idem}-${now.getTime()}`,
          ...opts,
        });
      } else {
        const row = pickPrice(await loadActivePrices(tx), 'addon', itemKey, {
          market: org.country,
          currency: live.currency,
          interval: live.interval,
        });
        if (!row || row.amountMinor <= 0)
          throw new CoverageChangeError(
            'no_price',
            `Sem preço do pacote ${input.pkg} em ${live.currency}/${live.interval} para ${org.country}.`,
          );
        // o vínculo do preço vai fora da transação: se algo falhar depois do item criado no Stripe, o webhook ainda
        // reconhece o preço do pacote
        const stripePriceId = await ensureStripePrice(
          db,
          secretKey,
          row,
          `Cobertura ${input.pkg}`,
          options.fetchImpl,
        );
        form.set('subscription', sub.id);
        form.set('price', stripePriceId);
        form.set('quantity', '1');
        // a chave leva o instante: depois de um cartão recusado, a nova tentativa não repete o erro guardado
        await stripeCall(secretKey, 'POST', '/subscription_items', {
          body: form,
          idempotencyKey: `${idem}-${now.getTime()}`,
          ...opts,
        });
      }
      // sem pagamento o Stripe guarda a compra como pendente e não muda a assinatura: a trava do ciclo só vale para a
      // compra paga, senão a marca ficaria sem pacote e sem poder tentar de novo até a renovação
      const after = await getSubscription(secretKey, sub.id, options.fetchImpl);
      pendingPayment = Boolean(after.pending_update);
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
      form.set(`metadata[${SCHEDULE_MARK}]`, '1');
      // o metadado da fase vira o da assinatura quando a fase começa: as duas levam o da assinatura (marca,
      // organização) e a trava do ciclo
      const meta = { ...(sub.metadata ?? {}), ...(end ? { [COVERAGE_LOCK_METADATA]: String(end) } : {}) };
      for (const [k, v] of Object.entries(meta)) {
        form.set(`phases[0][metadata][${k}]`, v);
        form.set(`phases[1][metadata][${k}]`, v);
      }
      form.set('phases[0][start_date]', String(phase.start_date));
      form.set('phases[0][end_date]', String(phase.end_date));
      // reenviar a fase sem desconto e imposto os tiraria da assinatura (campo omitido sai no update da agenda)
      const taxOf = (it: ScheduleItem) => it.tax_rates ?? [];
      phase.items.forEach((it, i) => {
        form.set(`phases[0][items][${i}][price]`, priceIdOf(it.price));
        form.set(`phases[0][items][${i}][quantity]`, String(it.quantity ?? 1));
        taxOf(it).forEach((t, j) => form.set(`phases[0][items][${i}][tax_rates][${j}]`, priceIdOf(t)));
      });
      for (const ph of [0, 1]) {
        (phase.discounts ?? []).forEach((d, i) => {
          if (d.discount) form.set(`phases[${ph}][discounts][${i}][discount]`, priceIdOf(d.discount));
          else if (d.coupon) form.set(`phases[${ph}][discounts][${i}][coupon]`, priceIdOf(d.coupon));
          else if (d.promotion_code)
            form.set(`phases[${ph}][discounts][${i}][promotion_code]`, priceIdOf(d.promotion_code));
        });
        (phase.default_tax_rates ?? []).forEach((t, j) =>
          form.set(`phases[${ph}][default_tax_rates][${j}]`, priceIdOf(t)),
        );
      }
      const existingPrice = sub.items.data.find((i) => i.id === existing.id)?.price.id;
      let n = 0;
      for (const it of phase.items) {
        let quantity = it.quantity ?? 1;
        if (priceIdOf(it.price) === existingPrice) quantity = isCountry ? quantity - 1 : 0;
        if (quantity <= 0) continue;
        form.set(`phases[1][items][${n}][price]`, priceIdOf(it.price));
        form.set(`phases[1][items][${n}][quantity]`, String(quantity));
        taxOf(it).forEach((t, j) => form.set(`phases[1][items][${n}][tax_rates][${j}]`, priceIdOf(t)));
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
    if (end && !pendingPayment) {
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
      pendingPayment,
    };
  });
}
