import { describe, expect, it, vi } from 'vitest';
import { loadCatalog } from '../catalog/catalog.js';
import type { PriceRow } from '../subscription/quote.js';
import { levelOf, type UsageCheck } from './assess.js';
import { meteredAddonFor, previousMonth, reportMeterEvent, statementLines } from './close.js';

const catalog = loadCatalog();
const c = (key: string, used: number, limit: number | null): UsageCheck => ({
  key,
  used,
  limit,
  level: levelOf(used, limit),
  overage: limit === null ? 0 : Math.max(0, used - limit),
});
const price = (over: Partial<PriceRow>): PriceRow => ({
  id: 'p1',
  itemKind: 'addon',
  itemKey: 'live_intelligence.extra_enriched_games',
  market: 'ZZ',
  currency: 'usd',
  amountMinor: 5,
  interval: 'metered',
  stripePriceId: 'price_x',
  ...over,
});

describe('fechamento do mês (#1138)', () => {
  it('o add-on medido de cada faixa vem do catálogo', () => {
    expect(meteredAddonFor(catalog, 'live_intelligence.enriched_games')).toBe(
      'live_intelligence.extra_enriched_games',
    );
    // o de países é recorrente, não medido
    expect(meteredAddonFor(catalog, 'where_to_watch.markets')).toBeNull();
    expect(meteredAddonFor(catalog, 'capacity.viewsPerMonth')).toBeNull();
  });

  it('extrato: excedente com preço medido do mercado (ou ZZ) e da moeda; o resto sem cobrança', () => {
    const prices = [
      price({ id: 'zz' }),
      price({ id: 'br', market: 'BR', currency: 'brl', amountMinor: 30 }),
      price({ id: 'old', interval: 'month' }),
    ];
    const checks = [
      c('live_intelligence.enriched_games', 2500, 2000),
      c('capacity.viewsPerMonth', 1200, 1000),
      c('where_to_watch.markets', 2, 3),
    ];
    const base = { catalog, prices, tenantId: 't1', month: '2026-11' };
    const br = statementLines(checks, { ...base, market: 'BR', currency: 'brl' });
    expect(br[0]).toEqual({
      key: 'live_intelligence.enriched_games',
      used: 2500,
      tierLimit: 2000,
      overage: 500,
      priceId: 'br',
      currency: 'brl',
      amountMinor: 15000,
      meterEventName: 'live_intelligence.extra_enriched_games',
      meterIdentifier: 't1:2026-11:live_intelligence.enriched_games',
    });
    // capacidade passou, mas não tem add-on medido: fica no extrato sem preço
    expect(br[1]).toMatchObject({ overage: 200, priceId: null, amountMinor: null, meterIdentifier: null });
    expect(br[2]).toMatchObject({ overage: 0, priceId: null });
    const ar = statementLines(checks, { ...base, market: 'AR', currency: 'usd' });
    expect(ar[0]).toMatchObject({ priceId: 'zz', amountMinor: 2500 });
    // sem preço na moeda: sem cobrança
    expect(statementLines(checks, { ...base, prices: [], market: 'BR', currency: 'brl' })[0]).toMatchObject({
      overage: 500,
      priceId: null,
    });
  });

  it('o mês fechado é o anterior, em UTC', () => {
    expect(previousMonth(new Date('2026-12-01T02:10:00Z'))).toBe('2026-11');
    expect(previousMonth(new Date('2027-01-01T00:00:00Z'))).toBe('2026-12');
  });

  it('o evento do medidor vai com cliente, valor, identificador e chave de idempotência', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ object: 'billing.meter_event' }), { status: 200 }),
    );
    await reportMeterEvent(
      'sk_test_x',
      {
        eventName: 'live_intelligence.extra_enriched_games',
        customerId: 'cus_1',
        value: 500,
        identifier: 't1:2026-11:live_intelligence.enriched_games',
        at: new Date('2026-12-01T02:10:00Z'),
      },
      fetchImpl as unknown as typeof fetch,
    );
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/billing/meter_events');
    const body = new URLSearchParams(String(init.body));
    expect(Object.fromEntries(body)).toEqual({
      event_name: 'live_intelligence.extra_enriched_games',
      'payload[stripe_customer_id]': 'cus_1',
      'payload[value]': '500',
      identifier: 't1:2026-11:live_intelligence.enriched_games',
      timestamp: String(Date.parse('2026-12-01T02:10:00Z') / 1000),
    });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
      'meter:t1:2026-11:live_intelligence.enriched_games',
    );
  });
});
