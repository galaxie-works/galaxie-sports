import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../catalog/catalog.js';
import { subscriptionCheckoutForm } from './checkout.js';
import { buildQuote, pickPrice, QuoteError, type PriceRow } from './quote.js';
import { parseStripeWebhookEvent, signStripeBody, verifyStripeSignature } from './stripe.js';
import { subscriptionIdOf, targetTenantState } from './webhook.js';

const catalog = loadCatalog();

const row = (p: Partial<PriceRow>): PriceRow => ({
  id: p.id ?? 'p',
  itemKind: p.itemKind ?? 'plan',
  itemKey: p.itemKey ?? 'fan_experience',
  market: p.market ?? 'ZZ',
  currency: p.currency ?? 'usd',
  amountMinor: p.amountMinor ?? 350_000,
  interval: p.interval ?? 'month',
  stripePriceId: p.stripePriceId ?? null,
});

describe('cotação da assinatura (#1638)', () => {
  const rows = [
    row({ id: 'fe-zz-usd' }),
    row({ id: 'fe-br-brl', market: 'BR', currency: 'brl', amountMinor: 1_750_000 }),
    row({ id: 'fe-zz-usd-ano', interval: 'year', amountMinor: 3_570_000 }),
    row({ id: 'c1', itemKind: 'capacity', itemKey: 'C1', amountMinor: 0 }),
    row({ id: 'c2', itemKind: 'capacity', itemKey: 'C2', amountMinor: 100_000 }),
  ];

  it('prefere o preço do mercado e cai no genérico ZZ', () => {
    expect(
      pickPrice(rows, 'plan', 'fan_experience', { market: 'br', currency: 'brl', interval: 'month' })?.id,
    ).toBe('fe-br-brl');
    expect(
      pickPrice(rows, 'plan', 'fan_experience', { market: 'US', currency: 'usd', interval: 'month' })?.id,
    ).toBe('fe-zz-usd');
    expect(
      pickPrice(rows, 'plan', 'fan_experience', { market: 'BR', currency: 'usd', interval: 'year' })?.id,
    ).toBe('fe-zz-usd-ano');
  });

  it('plano mais faixa C2; a C1 com preço zero é a incluída e não vira item', () => {
    const base = { plan: 'fan_experience', market: 'US', currency: 'usd', interval: 'month' } as const;
    const c1 = buildQuote(catalog, rows, { ...base, capacityTier: 'C1' });
    expect(c1.lines.map((l) => l.price.id)).toEqual(['fe-zz-usd']);
    const c2 = buildQuote(catalog, rows, { ...base, capacityTier: 'C2' });
    expect(c2.lines.map((l) => l.price.id)).toEqual(['fe-zz-usd', 'c2']);
    expect(c2.totalMinor).toBe(450_000);
  });

  it('organização em reais sem preço em reais assina em dólar (tabela em dólar para todos)', () => {
    const q = buildQuote(catalog, rows, {
      plan: 'fan_experience',
      capacityTier: 'C2',
      market: 'AR',
      currency: 'brl',
      interval: 'month',
    });
    expect(q.currency).toBe('usd');
    expect(q.lines.map((l) => l.price.id)).toEqual(['fe-zz-usd', 'c2']);
  });

  it('faixa com preço só em dólar leva a assinatura inteira para o dólar; plano a zero na moeda também', () => {
    const brl = { plan: 'fan_experience', market: 'BR', currency: 'brl', interval: 'month' } as const;
    const q = buildQuote(catalog, rows, { ...brl, capacityTier: 'C2' });
    expect(q.currency).toBe('usd');
    expect(q.lines.map((l) => l.price.id)).toEqual(['fe-zz-usd', 'c2']);
    expect(buildQuote(catalog, rows, { ...brl, capacityTier: 'C1' }).lines.map((l) => l.price.id)).toEqual([
      'fe-br-brl',
    ]);
    const zero = [
      row({ id: 'fe-br-zero', market: 'BR', currency: 'brl', amountMinor: 0 }),
      row({ id: 'fe-usd' }),
    ];
    expect(buildQuote(catalog, zero, { ...brl, capacityTier: 'C1' }).lines[0]!.price.id).toBe('fe-usd');
  });

  it('recusa plano e faixa só por contrato, e plano sem preço', () => {
    const base = { market: 'US', currency: 'usd', interval: 'month' } as const;
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as QuoteError).code;
      }
      return null;
    };
    expect(code(() => buildQuote(catalog, rows, { ...base, plan: 'enterprise', capacityTier: 'C1' }))).toBe(
      'plan_not_self_service',
    );
    expect(
      code(() => buildQuote(catalog, rows, { ...base, plan: 'fan_experience', capacityTier: 'C3' })),
    ).toBe('capacity_not_self_service');
    expect(
      code(() => buildQuote(catalog, rows, { ...base, plan: 'live_intelligence', capacityTier: 'C1' })),
    ).toBe('no_price');
  });
});

describe('Checkout da assinatura', () => {
  it('modo assinatura, só cartão, os preços como itens e o metadata na sessão e na assinatura', () => {
    const form = subscriptionCheckoutForm({
      tenantId: 't1',
      organizationId: 'o1',
      interval: 'month',
      plan: 'fan_experience',
      customerId: 'cus_1',
      capacityTier: 'C2',
      stripePriceIds: ['price_a', 'price_b'],
      successUrl: 'https://x/ok',
      cancelUrl: 'https://x/volta',
      locale: 'es-AR',
      requestedBy: 'panel:u1',
    });
    expect(form.get('mode')).toBe('subscription');
    expect(form.get('customer')).toBe('cus_1');
    expect(form.get('payment_method_types[0]')).toBe('card');
    expect(form.get('payment_method_types[1]')).toBeNull();
    expect(form.get('line_items[1][price]')).toBe('price_b');
    expect(form.get('subscription_data[metadata][tenant_id]')).toBe('t1');
    expect(form.get('subscription_data[metadata][organization_id]')).toBe('o1');
    expect(form.get('subscription_data[metadata][capacity_tier]')).toBe('C2');
    expect(form.get('metadata[kind]')).toBe('subscription');
    expect(form.get('tax_id_collection[enabled]')).toBe('true');
    expect(form.get('locale')).toBe('es-419');
  });
});

describe('webhook da assinatura', () => {
  const ev = (type: string, object: Record<string, unknown>) => ({ id: 'evt_1', type, data: { object } });

  it('acha a assinatura em cada tipo de evento e ignora o Checkout de pagamento da Cosmos', () => {
    expect(
      subscriptionIdOf(ev('checkout.session.completed', { mode: 'subscription', subscription: 'sub_1' })),
    ).toBe('sub_1');
    expect(subscriptionIdOf(ev('checkout.session.completed', { mode: 'payment' }))).toBeNull();
    expect(subscriptionIdOf(ev('customer.subscription.updated', { id: 'sub_2' }))).toBe('sub_2');
    expect(
      subscriptionIdOf(ev('invoice.paid', { parent: { subscription_details: { subscription: 'sub_3' } } })),
    ).toBe('sub_3');
    expect(subscriptionIdOf(ev('invoice.payment_failed', { subscription: 'sub_4' }))).toBe('sub_4');
    expect(subscriptionIdOf(ev('payment_intent.succeeded', { id: 'pi_1' }))).toBeNull();
  });

  it('leva a marca ao estado do pagamento, sem desfazer a suspensão da equipe por um evento qualquer', () => {
    expect(targetTenantState('active', 'trial', 'checkout.session.completed')).toBe('active');
    expect(targetTenantState('active', 'trial_expired', 'customer.subscription.updated')).toBe('active');
    expect(targetTenantState('active', 'past_due', 'invoice.paid')).toBe('active');
    expect(targetTenantState('active', 'suspended', 'customer.subscription.updated')).toBeNull();
    expect(targetTenantState('active', 'suspended', 'invoice.paid')).toBe('active');
    expect(targetTenantState('active', 'active', 'invoice.paid')).toBeNull();
    expect(targetTenantState('past_due', 'active', 'invoice.payment_failed')).toBe('past_due');
    expect(targetTenantState('past_due', 'trial', 'invoice.payment_failed')).toBeNull();
    expect(targetTenantState('canceled', 'active', 'customer.subscription.deleted')).toBe('cancelled');
    expect(targetTenantState('canceled', 'trial', 'customer.subscription.deleted')).toBeNull();
    expect(targetTenantState('incomplete', 'trial', 'checkout.session.completed')).toBeNull();
    expect(targetTenantState('active', 'cancelled', 'invoice.paid')).toBeNull();
  });

  it('confere a assinatura do Stripe com um ou mais segredos', () => {
    const now = new Date('2026-12-03T00:00:00Z');
    const body = JSON.stringify({ id: 'evt_9', type: 'invoice.paid', data: { object: {} } });
    const header = signStripeBody(body, 'whsec_novo', now);
    expect(verifyStripeSignature(body, header, 'whsec_novo', now)).toBe(true);
    expect(verifyStripeSignature(body, header, ['whsec_velho', 'whsec_novo'], now)).toBe(true);
    expect(verifyStripeSignature(body, header, 'whsec_outro', now)).toBe(false);
    expect(verifyStripeSignature(`${body} `, header, 'whsec_novo', now)).toBe(false);
    expect(verifyStripeSignature(body, header, 'whsec_novo', new Date(now.getTime() + 600_000))).toBe(false);
    expect(parseStripeWebhookEvent(body)?.id).toBe('evt_9');
    expect(parseStripeWebhookEvent('{"id":1}')).toBeNull();
  });
});
