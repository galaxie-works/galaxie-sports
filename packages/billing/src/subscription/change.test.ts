import { describe, expect, it } from 'vitest';
import {
  changeDirection,
  downgradeScheduleForm,
  subscriptionChangeItems,
  type CurrentItem,
} from './change.js';
import type { Quote } from './quote.js';

const item = (p: Partial<CurrentItem>): CurrentItem => ({
  stripeItemId: p.stripeItemId ?? 'si_plan',
  stripePriceId: p.stripePriceId ?? 'price_fan',
  kind: p.kind === undefined ? 'plan' : p.kind,
  key: p.key ?? 'fan_experience',
  amountMinor: p.amountMinor === undefined ? 350_000 : p.amountMinor,
  interval: p.interval ?? 'month',
});

const quote = (lines: [string, string, number][], interval: 'month' | 'year' = 'month'): Quote => ({
  currency: 'usd',
  interval,
  totalMinor: lines.reduce((s, [, , a]) => s + a, 0),
  lines: lines.map(([kind, key, amountMinor]) => ({
    kind: kind as 'plan' | 'capacity',
    key,
    price: {
      id: key,
      itemKind: kind,
      itemKey: key,
      market: 'ZZ',
      currency: 'usd',
      amountMinor,
      interval,
      stripePriceId: null,
    },
  })),
});

describe('direção da troca (#1737)', () => {
  const fan = [item({})];
  it('plano mais caro sobe; mais barato desce', () => {
    expect(changeDirection(fan, quote([['plan', 'live_intelligence', 750_000]]))).toBe('up');
    expect(changeDirection(fan, quote([['plan', 'core_data', 150_000]]))).toBe('down');
  });
  it('faixa C2 a mais sobe; tirar a C2 desce', () => {
    expect(
      changeDirection(
        fan,
        quote([
          ['plan', 'fan_experience', 350_000],
          ['capacity', 'C2', 100_000],
        ]),
      ),
    ).toBe('up');
    const withC2 = [
      ...fan,
      item({ stripeItemId: 'si_c2', kind: 'capacity', key: 'C2', amountMinor: 100_000 }),
    ];
    expect(changeDirection(withC2, quote([['plan', 'fan_experience', 350_000]]))).toBe('down');
  });
  it('mensal → anual sobe mesmo mais barato por mês; anual → mensal desce', () => {
    expect(changeDirection(fan, quote([['plan', 'fan_experience', 3_570_000]], 'year'))).toBe('up');
    const yearly = [item({ amountMinor: 3_570_000, interval: 'year' })];
    expect(changeDirection(yearly, quote([['plan', 'fan_experience', 350_000]]))).toBe('down');
  });
  it('o mesmo plano e faixa é "same"; item sem linha conhecida não conta', () => {
    const odd = [...fan, item({ stripeItemId: 'si_x', kind: null, key: null, amountMinor: null })];
    expect(changeDirection(odd, quote([['plan', 'fan_experience', 350_000]]))).toBe('same');
  });
});

describe('itens da troca no Stripe (#1737)', () => {
  const plan = item({});
  const c2 = item({ stripeItemId: 'si_c2', stripePriceId: 'price_c2', kind: 'capacity', key: 'C2' });

  it('troca o preço do plano e mantém a faixa igual de fora', () => {
    const form = subscriptionChangeItems(
      [plan, c2],
      [
        { kind: 'plan', stripePriceId: 'price_live' },
        { kind: 'capacity', stripePriceId: 'price_c2' },
      ],
    );
    expect(Object.fromEntries(form)).toEqual({ 'items[0][id]': 'si_plan', 'items[0][price]': 'price_live' });
  });

  it('faixa incluída apaga o item da faixa; faixa nova entra como item', () => {
    expect(
      Object.fromEntries(subscriptionChangeItems([plan, c2], [{ kind: 'plan', stripePriceId: 'price_fan' }])),
    ).toEqual({
      'items[0][id]': 'si_c2',
      'items[0][deleted]': 'true',
    });
    expect(
      Object.fromEntries(
        subscriptionChangeItems(
          [plan],
          [
            { kind: 'plan', stripePriceId: 'price_fan' },
            { kind: 'capacity', stripePriceId: 'price_c2' },
          ],
        ),
      ),
    ).toEqual({ 'items[0][price]': 'price_c2', 'items[0][quantity]': '1' });
  });

  it('item desconhecido fica como está; nada a trocar devolve vazio', () => {
    const odd = item({ stripeItemId: 'si_x', stripePriceId: 'price_x', kind: null, key: null });
    expect([
      ...subscriptionChangeItems([plan, odd], [{ kind: 'plan', stripePriceId: 'price_fan' }]).keys(),
    ]).toEqual([]);
  });
});

describe('agenda da descida (#1737)', () => {
  it('fase de hoje (como o Stripe copiou, com imposto e cupom) até o fim do ciclo, depois os itens novos; solta ao fim', () => {
    const form = downgradeScheduleForm({
      phase: {
        start_date: 100,
        items: [
          { price: 'price_fan', quantity: 1, tax_rates: ['txr_1'] },
          { price: { id: 'price_c2' }, quantity: 1 },
        ],
        discounts: [{ coupon: 'co_1' }],
      },
      next: [{ price: 'price_core', quantity: 1 }],
      periodEnd: 200,
      metadata: { plan: 'core_data', capacity_tier: 'C1' },
    });
    expect(Object.fromEntries(form)).toEqual({
      end_behavior: 'release',
      'phases[0][items][0][price]': 'price_fan',
      'phases[0][items][0][quantity]': '1',
      'phases[0][items][0][tax_rates][0]': 'txr_1',
      'phases[0][items][1][price]': 'price_c2',
      'phases[0][items][1][quantity]': '1',
      'phases[0][discounts][0][coupon]': 'co_1',
      'phases[0][start_date]': '100',
      'phases[0][end_date]': '200',
      'phases[1][items][0][price]': 'price_core',
      'phases[1][items][0][quantity]': '1',
      'phases[1][iterations]': '1',
      'phases[1][proration_behavior]': 'none',
      'phases[1][metadata][plan]': 'core_data',
      'phases[1][metadata][capacity_tier]': 'C1',
    });
  });
});
