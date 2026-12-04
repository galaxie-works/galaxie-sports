import {
  billingStripeEvent,
  organization,
  price,
  subscription,
  subscriptionItem,
  tenant,
  tenantStateEvent,
  type Database,
} from '@galaxie/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyBillingStripeEvent,
  applySubscriptionChange,
  loadCatalog,
  previewSubscriptionChange,
  SubscriptionChangeError,
  startSubscriptionCheckout,
  SubscriptionCheckoutError,
  type StripeSubscription,
} from '../src/index.js';
import { createTempDb, type TempDb } from './test-db.js';

/*
 * F4 #1638: o Checkout cria o cliente e os preços no Stripe uma vez só (ids gravados), e o webhook lê a assinatura no
 * Stripe e leva a marca do teste a ativa (com o plano e a faixa assinados), a inadimplente e a cancelada, uma vez por
 * evento. O Stripe aqui é um fetch falso que guarda as chamadas.
 */

let temp: TempDb;
let db: Database;
const catalog = loadCatalog();
const now = new Date('2026-12-03T12:00:00Z');

beforeAll(async () => {
  temp = await createTempDb();
  db = temp.db;
});
afterAll(async () => {
  await temp?.close();
});

interface Call {
  method: string;
  path: string;
  body: URLSearchParams | null;
  idempotencyKey: string | null;
}

function fakeStripe(subscriptions: Map<string, StripeSubscription>) {
  const calls: Call[] = [];
  let n = 0;
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const path = String(url).replace('https://api.stripe.com/v1', '');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    calls.push({
      method: init?.method ?? 'GET',
      path,
      body,
      idempotencyKey: headers['Idempotency-Key'] ?? null,
    });
    const json = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/prices') return json({ id: `price_${++n}` });
    if (path === '/customers') return json({ id: 'cus_org' });
    if (path === '/checkout/sessions') return json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/cs_1' });
    if (path === '/invoices/create_preview') return json({ total: 1_000_000, currency: 'brl' });
    if (path === '/subscription_schedules')
      return json({
        id: 'sub_sched_1',
        phases: [
          {
            start_date: 1_796_000_000,
            items: [
              { price: 'price_fe', quantity: 1, tax_rates: [] },
              { price: 'price_c2', quantity: 1, tax_rates: [] },
            ],
            discounts: [],
          },
        ],
      });
    if (path.startsWith('/subscription_schedules/') && (init?.method ?? 'GET') === 'GET')
      return json({
        id: 'sub_sched_1',
        status: 'active',
        phases: [
          { start_date: 1_796_000_000 },
          {
            start_date: 4_000_000_000,
            metadata: { plan: 'fan_experience', capacity_tier: 'C1', interval: 'month' },
          },
        ],
      });
    if (path.startsWith('/subscription_schedules/')) return json({ id: 'sub_sched_1' });
    const sub = path.startsWith('/subscriptions/') ? subscriptions.get(path.split('/')[2]!) : undefined;
    if (sub) return json(sub);
    return json({ error: { message: 'não achei' } }, 404);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

async function setup(slug: string, state: 'trial' | 'active' = 'trial') {
  const [o] = await db
    .insert(organization)
    .values({ slug, name: slug, country: 'BR', currency: 'brl', billingEntity: 'ltda', createdBy: 'test' })
    .returning({ id: organization.id });
  const [t] = await db
    .insert(tenant)
    .values({
      slug,
      name: slug,
      plan: 'fan_experience',
      modules: ['core_data', 'where_to_watch', 'semantic'],
      organizationId: o!.id,
      state,
      trialEndsAt: state === 'trial' ? new Date('2026-12-30T12:00:00Z') : null,
    })
    .returning({ id: tenant.id });
  return { organizationId: o!.id, tenantId: t!.id };
}

async function seedPrices() {
  const rows = await db
    .insert(price)
    .values([
      {
        itemKind: 'plan',
        itemKey: 'fan_experience',
        market: 'BR',
        currency: 'brl',
        amountMinor: 1_750_000,
        interval: 'month',
        createdBy: 'test',
      },
      {
        itemKind: 'plan',
        itemKey: 'live_intelligence',
        market: 'BR',
        currency: 'brl',
        amountMinor: 3_750_000,
        interval: 'month',
        createdBy: 'test',
      },
      {
        itemKind: 'capacity',
        itemKey: 'C2',
        market: 'BR',
        currency: 'brl',
        amountMinor: 500_000,
        interval: 'month',
        createdBy: 'test',
      },
    ])
    .onConflictDoNothing()
    .returning({ id: price.id, itemKey: price.itemKey });
  return rows;
}

const event = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, data: { object } });

describe('Checkout da assinatura', () => {
  it('cria cliente e preços no Stripe uma vez só e abre o Checkout em modo assinatura', async () => {
    await seedPrices();
    const { organizationId, tenantId } = await setup('assina-a');
    const stripe = fakeStripe(new Map());
    const input = {
      tenantId,
      organizationId,
      interval: 'month' as const,
      successUrl: 'https://x/ok',
      cancelUrl: 'https://x/volta',
      requestedBy: 'panel:u1',
      email: 'dono@exemplo.com',
    };
    const first = await startSubscriptionCheckout(db, 'sk_test_x', catalog, input, {
      fetchImpl: stripe.fetchImpl,
    });
    expect(first.url).toContain('checkout.stripe.com');
    expect(first.quote.lines.map((l) => l.key)).toEqual(['fan_experience']);
    const [org] = await db.select().from(organization).where(eq(organization.id, organizationId));
    expect(org!.stripeCustomerId).toBe('cus_org');
    const [fe] = await db.select().from(price).where(eq(price.itemKey, 'fan_experience'));
    expect(fe!.stripePriceId).toMatch(/^price_/);
    const priceCall = stripe.calls.find((c) => c.path === '/prices')!;
    expect(priceCall.idempotencyKey).toBe(`galaxie-price-${fe!.id}`);
    expect(priceCall.body?.get('recurring[interval]')).toBe('month');

    // segunda vez: nada novo no Stripe além da sessão
    stripe.calls.length = 0;
    await startSubscriptionCheckout(db, 'sk_test_x', catalog, input, { fetchImpl: stripe.fetchImpl });
    expect(stripe.calls.map((c) => c.path)).toEqual(['/checkout/sessions']);
  });

  it('organização que já assina vai para o portal', async () => {
    const { organizationId, tenantId } = await setup('assina-b');
    await db.insert(subscription).values({
      organizationId,
      stripeSubscriptionId: 'sub_ja',
      stripeCustomerId: 'cus_b',
      status: 'active',
      currency: 'brl',
      interval: 'month',
    });
    const stripe = fakeStripe(new Map());
    await expect(
      startSubscriptionCheckout(
        db,
        'sk_test_x',
        catalog,
        {
          tenantId,
          organizationId,
          interval: 'month',
          successUrl: 'x',
          cancelUrl: 'y',
          requestedBy: 'panel:u',
        },
        { fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toBeInstanceOf(SubscriptionCheckoutError);
  });
});

describe('webhook da assinatura', () => {
  it('do teste a ativa com o plano e a faixa assinados; inadimplente; de volta; cancelada a pedido', async () => {
    await seedPrices();
    const { organizationId, tenantId } = await setup('assina-c');
    await db
      .update(organization)
      .set({ stripeCustomerId: 'cus_c' })
      .where(eq(organization.id, organizationId));
    const li = (await db.select().from(price).where(eq(price.itemKey, 'live_intelligence')))[0]!;
    const c2 = (await db.select().from(price).where(eq(price.itemKey, 'C2')))[0]!;
    await db.update(price).set({ stripePriceId: 'price_li' }).where(eq(price.id, li.id));
    await db.update(price).set({ stripePriceId: 'price_c2' }).where(eq(price.id, c2.id));

    const sub: StripeSubscription = {
      id: 'sub_c',
      customer: 'cus_c',
      status: 'active',
      currency: 'brl',
      metadata: { organization_id: organizationId, tenant_id: tenantId, kind: 'subscription' },
      items: {
        data: [
          {
            id: 'si_li',
            quantity: 1,
            current_period_end: 1_799_000_000,
            price: { id: 'price_li', recurring: { interval: 'month' } },
          },
          {
            id: 'si_c2',
            quantity: 1,
            current_period_end: 1_799_000_000,
            price: { id: 'price_c2', recurring: { interval: 'month' } },
          },
        ],
      },
    };
    const subs = new Map([['sub_c', sub]]);
    const stripe = fakeStripe(subs);
    const opts = { secretKey: 'sk_test_x', catalog, now, fetchImpl: stripe.fetchImpl };

    const done = await applyBillingStripeEvent(
      db,
      event('evt_c1', 'checkout.session.completed', { mode: 'subscription', subscription: 'sub_c' }),
      opts,
    );
    expect(done.outcome).toBe('applied');
    expect(done.transitions).toEqual([{ tenantId, from: 'trial', to: 'active' }]);
    const [t1] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
    expect(t1!.state).toBe('active');
    expect(t1!.plan).toBe('live_intelligence');
    expect(t1!.modules).toEqual(catalog.plans.live_intelligence!.modules);
    const [o1] = await db.select().from(organization).where(eq(organization.id, organizationId));
    expect(o1!.capacityTier).toBe('C2');
    const items = await db.select().from(subscriptionItem);
    expect(items.filter((i) => i.tenantId === tenantId).map((i) => i.stripeSubscriptionItemId)).toEqual([
      'si_li',
    ]);
    const [ev] = await db
      .select()
      .from(tenantStateEvent)
      .where(eq(tenantStateEvent.tenantId, tenantId))
      .orderBy(tenantStateEvent.createdAt);
    expect(ev).toBeDefined();

    // o mesmo evento de novo: nada
    expect(
      (
        await applyBillingStripeEvent(
          db,
          event('evt_c1', 'checkout.session.completed', { mode: 'subscription', subscription: 'sub_c' }),
          opts,
        )
      ).outcome,
    ).toBe('duplicate');

    // cobrança falhou
    subs.set('sub_c', { ...sub, status: 'past_due' });
    const failed = await applyBillingStripeEvent(
      db,
      event('evt_c2', 'invoice.payment_failed', {
        parent: { subscription_details: { subscription: 'sub_c' } },
      }),
      opts,
    );
    expect(failed.transitions).toEqual([{ tenantId, from: 'active', to: 'past_due' }]);

    // pagou
    subs.set('sub_c', { ...sub, status: 'active' });
    const paid = await applyBillingStripeEvent(
      db,
      event('evt_c3', 'invoice.paid', { subscription: 'sub_c' }),
      opts,
    );
    expect(paid.transitions).toEqual([{ tenantId, from: 'past_due', to: 'active' }]);

    // cancelou no fim do ciclo
    subs.set('sub_c', {
      ...sub,
      status: 'canceled',
      canceled_at: 1_799_000_000,
      cancellation_details: { reason: 'cancellation_requested' },
    });
    const gone = await applyBillingStripeEvent(
      db,
      event('evt_c4', 'customer.subscription.deleted', { id: 'sub_c' }),
      opts,
    );
    expect(gone.transitions).toEqual([{ tenantId, from: 'active', to: 'cancelled' }]);
    const last = await db
      .select({ cause: tenantStateEvent.cause, actor: tenantStateEvent.actor })
      .from(tenantStateEvent)
      .where(eq(tenantStateEvent.tenantId, tenantId));
    expect(last.at(-1)).toEqual({ cause: 'request', actor: 'stripe:evt_c4' });
    const [s] = await db.select().from(subscription).where(eq(subscription.stripeSubscriptionId, 'sub_c'));
    expect(s!.status).toBe('canceled');
    expect((await db.select().from(billingStripeEvent)).map((e) => e.id).sort()).toEqual(
      expect.arrayContaining(['evt_c1', 'evt_c2', 'evt_c3', 'evt_c4']),
    );
  });

  it('Checkout de pagamento (créditos da Cosmos) e assinatura de cliente desconhecido não mexem em nada', async () => {
    const stripe = fakeStripe(
      new Map([
        ['sub_x', { id: 'sub_x', customer: 'cus_x', status: 'active', currency: 'usd', items: { data: [] } }],
      ]),
    );
    const opts = { secretKey: 'sk_test_x', catalog, now, fetchImpl: stripe.fetchImpl };
    expect(
      (
        await applyBillingStripeEvent(
          db,
          event('evt_x1', 'checkout.session.completed', { mode: 'payment' }),
          opts,
        )
      ).outcome,
    ).toBe('not_subscription');
    expect(
      (
        await applyBillingStripeEvent(
          db,
          event('evt_x2', 'customer.subscription.updated', { id: 'sub_x' }),
          opts,
        )
      ).outcome,
    ).toBe('unknown_organization');
  });

  it('suspensa pela equipe não volta com o pagamento; segunda assinatura viva e leitura velha ficam de fora', async () => {
    const { organizationId, tenantId } = await setup('assina-d', 'active');
    await db.update(tenant).set({ state: 'suspended' }).where(eq(tenant.id, tenantId));
    await db.insert(tenantStateEvent).values({
      tenantId,
      fromState: 'active',
      toState: 'suspended',
      cause: 'admin',
      actor: 'galaxie:staff',
      reason: 'abuso',
    });
    const base: StripeSubscription = {
      id: 'sub_d1',
      customer: 'cus_d',
      status: 'active',
      currency: 'usd',
      metadata: { organization_id: organizationId, tenant_id: tenantId, kind: 'subscription' },
      items: { data: [] },
    };
    const subs = new Map([
      ['sub_d1', base],
      ['sub_d2', { ...base, id: 'sub_d2' }],
    ]);
    const stripe = fakeStripe(subs);
    const opts = { secretKey: 'sk_test_x', catalog, now, fetchImpl: stripe.fetchImpl };

    const paid = await applyBillingStripeEvent(
      db,
      event('evt_d1', 'invoice.paid', { subscription: 'sub_d1' }),
      opts,
    );
    expect(paid.outcome).toBe('applied');
    expect(paid.transitions).toEqual([]);
    expect((await db.select().from(tenant).where(eq(tenant.id, tenantId)))[0]!.state).toBe('suspended');

    // outro Checkout pago da mesma organização: não quebra o webhook, fica registrado
    const second = await applyBillingStripeEvent(
      db,
      event('evt_d2', 'customer.subscription.created', { id: 'sub_d2' }),
      opts,
    );
    expect(second.outcome).toBe('second_live_subscription');
    const [ev2] = await db.select().from(billingStripeEvent).where(eq(billingStripeEvent.id, 'evt_d2'));
    expect(ev2!.outcome).toBe('second_live_subscription');

    // cancelada; depois chega uma leitura velha que ainda a via ativa
    subs.set('sub_d1', { ...base, status: 'canceled' });
    await applyBillingStripeEvent(
      db,
      event('evt_d3', 'customer.subscription.deleted', { id: 'sub_d1' }),
      opts,
    );
    subs.set('sub_d1', base);
    const stale = await applyBillingStripeEvent(
      db,
      event('evt_d4', 'invoice.paid', { subscription: 'sub_d1' }),
      opts,
    );
    expect(stale.outcome).toBe('stale');
    const [s1] = await db.select().from(subscription).where(eq(subscription.stripeSubscriptionId, 'sub_d1'));
    expect(s1!.status).toBe('canceled');
  });
});

describe('troca de plano e faixa pelo app (#1737)', () => {
  it('prévia e troca no Stripe; faixa incluída volta pelo metadata no webhook; recusas', async () => {
    await seedPrices();
    const { organizationId, tenantId } = await setup('troca-a', 'active');
    await db
      .update(organization)
      .set({ stripeCustomerId: 'cus_t', capacityTier: 'C2' })
      .where(eq(organization.id, organizationId));
    for (const [key, id] of [
      ['fan_experience', 'price_fe'],
      ['live_intelligence', 'price_li'],
      ['C2', 'price_c2'],
    ] as const)
      await db.update(price).set({ stripePriceId: id }).where(eq(price.itemKey, key));

    const item = (id: string, priceId: string) => ({
      id,
      quantity: 1,
      current_period_end: 1_799_000_000,
      price: { id: priceId, recurring: { interval: 'month' } },
    });
    const sub: StripeSubscription = {
      id: 'sub_t',
      customer: 'cus_t',
      status: 'active',
      currency: 'brl',
      metadata: { organization_id: organizationId, tenant_id: tenantId, kind: 'subscription' },
      items: { data: [item('si_fe', 'price_fe'), item('si_c2', 'price_c2')] },
    };
    const subs = new Map([['sub_t', sub]]);
    const stripe = fakeStripe(subs);
    const opts = { secretKey: 'sk_test_x', catalog, now, fetchImpl: stripe.fetchImpl };
    await applyBillingStripeEvent(
      db,
      event('evt_t1', 'customer.subscription.created', { id: 'sub_t' }),
      opts,
    );

    const base = { tenantId, organizationId, interval: 'month' as const };
    const preview = await previewSubscriptionChange(
      db,
      'sk_test_x',
      catalog,
      { ...base, plan: 'live_intelligence', capacityTier: 'C2' },
      { fetchImpl: stripe.fetchImpl },
    );
    expect(preview.direction).toBe('up');
    expect(preview.dueNowMinor).toBe(1_000_000);
    const previewCall = stripe.calls.find((c) => c.path === '/invoices/create_preview')!;
    expect(previewCall.body!.get('subscription_details[items][0][id]')).toBe('si_fe');
    expect(previewCall.body!.get('subscription_details[items][0][price]')).toBe('price_li');
    expect(previewCall.body!.get('subscription_details[proration_behavior]')).toBe('always_invoice');

    // sobe na hora: troca o item do plano e cobra a diferença
    const up = await applySubscriptionChange(
      db,
      'sk_test_x',
      catalog,
      { ...base, plan: 'live_intelligence', capacityTier: 'C2', requestedBy: 'panel:u1', requestId: 'req-1' },
      { fetchImpl: stripe.fetchImpl },
    );
    expect(up).toMatchObject({ direction: 'up', effectiveAt: null });
    const update = stripe.calls.findLast((c) => c.method === 'POST' && c.path === '/subscriptions/sub_t')!;
    expect(Object.fromEntries(update.body!)).toMatchObject({
      'items[0][id]': 'si_fe',
      'items[0][price]': 'price_li',
      proration_behavior: 'always_invoice',
      payment_behavior: 'error_if_incomplete',
      'metadata[capacity_tier]': 'C2',
    });
    expect(update.idempotencyKey).toMatch(/^galaxie-sub-change-/);

    // desce para a faixa incluída: fica agendado para o fim do ciclo, sem mexer na assinatura agora
    const before = stripe.calls.filter(
      (c) => c.path === '/subscriptions/sub_t' && c.method === 'POST',
    ).length;
    const preDown = await previewSubscriptionChange(
      db,
      'sk_test_x',
      catalog,
      { ...base, plan: 'fan_experience', capacityTier: 'C1' },
      { fetchImpl: stripe.fetchImpl },
    );
    expect(preDown).toMatchObject({
      direction: 'down',
      dueNowMinor: 0,
      effectiveAt: new Date(1_799_000_000_000).toISOString(),
    });
    const down = await applySubscriptionChange(
      db,
      'sk_test_x',
      catalog,
      { ...base, plan: 'fan_experience', capacityTier: 'C1', requestedBy: 'panel:u1', requestId: 'req-1' },
      { fetchImpl: stripe.fetchImpl },
    );
    expect(down).toMatchObject({ direction: 'down', effectiveAt: new Date(1_799_000_000_000).toISOString() });
    expect(stripe.calls.filter((c) => c.path === '/subscriptions/sub_t' && c.method === 'POST')).toHaveLength(
      before,
    );
    const created = stripe.calls.find((c) => c.path === '/subscription_schedules')!;
    expect(created.body!.get('from_subscription')).toBe('sub_t');
    const phases = stripe.calls.find((c) => c.path === '/subscription_schedules/sub_sched_1')!;
    expect(Object.fromEntries(phases.body!)).toMatchObject({
      end_behavior: 'release',
      'phases[0][items][0][price]': 'price_fe',
      'phases[0][items][1][price]': 'price_c2',
      'phases[0][end_date]': '1799000000',
      'phases[1][items][0][price]': 'price_fe',
      'phases[1][metadata][capacity_tier]': 'C1',
    });
    expect(phases.body!.get('phases[1][items][1][price]')).toBeNull();

    // a mesma descida de novo, já agendada: nada muda (não solta nem agenda outra)
    subs.set('sub_t', { ...sub, schedule: 'sub_sched_1' });
    const callsBefore = stripe.calls.length;
    const again = await applySubscriptionChange(
      db,
      'sk_test_x',
      catalog,
      { ...base, plan: 'fan_experience', capacityTier: 'C1', requestedBy: 'panel:u1', requestId: 'req-2' },
      { fetchImpl: stripe.fetchImpl },
    );
    expect(again.effectiveAt).toBe(new Date(4_000_000_000_000).toISOString());
    expect(stripe.calls.slice(callsBefore).filter((c) => c.method === 'POST')).toHaveLength(0);

    // com a descida agendada, voltar ao que está assinado desfaz a agenda
    const undo = await applySubscriptionChange(
      db,
      'sk_test_x',
      catalog,
      { ...base, plan: 'fan_experience', capacityTier: 'C2', requestedBy: 'panel:u1', requestId: 'req-1' },
      { fetchImpl: stripe.fetchImpl },
    );
    expect(undo.direction).toBe('same');
    expect(stripe.calls.at(-1)!.path).toBe('/subscription_schedules/sub_sched_1/release');

    // o Stripe avisa: sem item de faixa, a faixa vem do metadata
    subs.set('sub_t', {
      ...sub,
      metadata: { ...sub.metadata, capacity_tier: 'C1' },
      items: { data: [item('si_fe', 'price_fe')] },
    });
    // renovação (itens iguais) não mexe na faixa
    await applyBillingStripeEvent(
      db,
      event('evt_t2a', 'customer.subscription.updated', { id: 'sub_t' }),
      opts,
    );
    const [o0] = await db.select().from(organization).where(eq(organization.id, organizationId));
    expect(o0!.capacityTier).toBe('C2');
    await applyBillingStripeEvent(
      db,
      {
        ...event('evt_t2', 'customer.subscription.updated', { id: 'sub_t' }),
        data: { object: { id: 'sub_t' }, previous_attributes: { items: {} } },
      },
      opts,
    );
    const [o] = await db.select().from(organization).where(eq(organization.id, organizationId));
    expect(o!.capacityTier).toBe('C1');

    // já está assim; outra marca; inadimplente
    await expect(
      applySubscriptionChange(
        db,
        'sk_test_x',
        catalog,
        { ...base, plan: 'fan_experience', capacityTier: 'C1', requestedBy: 'panel:u1', requestId: 'req-1' },
        { fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toMatchObject({ code: 'unchanged' });
    await expect(
      previewSubscriptionChange(
        db,
        'sk_test_x',
        catalog,
        { ...base, tenantId: organizationId, plan: 'live_intelligence', capacityTier: 'C1' },
        { fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toBeInstanceOf(SubscriptionChangeError);
    subs.set('sub_t', { ...sub, status: 'past_due' });
    await expect(
      previewSubscriptionChange(
        db,
        'sk_test_x',
        catalog,
        { ...base, plan: 'live_intelligence', capacityTier: 'C1' },
        { fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toMatchObject({ code: 'not_paying' });
  });
});
