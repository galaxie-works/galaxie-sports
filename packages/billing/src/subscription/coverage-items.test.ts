import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../catalog/catalog.js';
import { subscriptionCheckoutForm } from './checkout.js';
import {
  checkCoverageChange,
  CoverageChangeError,
  coverageFromItems,
  coverageItemKey,
  packageOfItem,
  purchasablePackages,
} from './coverage-items.js';
import { buildQuote, type PriceRow } from './quote.js';

const catalog = loadCatalog();

const row = (p: Partial<PriceRow>): PriceRow => ({
  id: p.id ?? 'p',
  itemKind: p.itemKind ?? 'plan',
  itemKey: p.itemKey ?? 'core_data',
  market: p.market ?? 'ZZ',
  currency: p.currency ?? 'usd',
  amountMinor: p.amountMinor ?? 100_000,
  interval: p.interval ?? 'month',
  stripePriceId: p.stripePriceId ?? null,
});

describe('pacotes de cobertura na assinatura (#1763, fase 3)', () => {
  it('chave do item e volta', () => {
    expect(coverageItemKey('football.europe_top5')).toBe('coverage.football.europe_top5');
    expect(packageOfItem('addon', 'coverage.sport.nba')).toBe('sport.nba');
    expect(packageOfItem('plan', 'coverage.sport.nba')).toBeNull();
    expect(packageOfItem('addon', 'outra.coisa')).toBeNull();
  });

  it('itens da assinatura viram pacotes e países a mais; sem item de cobertura, null', () => {
    expect(coverageFromItems(catalog, [{ itemKind: 'plan', itemKey: 'core_data', quantity: 1 }])).toBeNull();
    expect(
      coverageFromItems(catalog, [
        { itemKind: 'plan', itemKey: 'core_data', quantity: 1 },
        { itemKind: 'addon', itemKey: 'coverage.sport.nba', quantity: 1 },
        { itemKind: 'addon', itemKey: 'coverage.football.country', quantity: 2 },
        { itemKind: 'addon', itemKey: 'coverage.nao.existe', quantity: 1 },
      ]),
    ).toEqual({ packages: ['sport.nba'], extraCountries: 2 });
  });

  it('plano que cobre tudo não vende pacote', () => {
    expect(purchasablePackages(catalog, 'live_intelligence')).toEqual([]);
    expect(purchasablePackages(catalog, 'core_data')).toContain('football.country');
  });

  it('uma troca por ciclo, nada com troca marcada, só tira o que tem', () => {
    const base = {
      plan: 'core_data',
      pkg: 'sport.nba',
      current: { packages: [], extraCountries: 0 },
      lockedUntil: null,
      pendingChange: false,
      now: new Date('2026-12-04T00:00:00Z'),
    };
    expect(() => checkCoverageChange(catalog, { ...base, action: 'add' })).not.toThrow();
    const code = (f: () => void) => {
      try {
        f();
      } catch (e) {
        return (e as CoverageChangeError).code;
      }
      return null;
    };
    expect(code(() => checkCoverageChange(catalog, { ...base, action: 'remove' }))).toBe('not_subscribed');
    expect(
      code(() =>
        checkCoverageChange(catalog, {
          ...base,
          action: 'add',
          current: { packages: ['sport.nba'], extraCountries: 0 },
        }),
      ),
    ).toBe('already_subscribed');
    expect(
      code(() =>
        checkCoverageChange(catalog, { ...base, action: 'add', lockedUntil: base.now.getTime() / 1000 + 60 }),
      ),
    ).toBe('one_change_per_cycle');
    expect(code(() => checkCoverageChange(catalog, { ...base, action: 'add', pendingChange: true }))).toBe(
      'change_pending',
    );
    expect(
      code(() => checkCoverageChange(catalog, { ...base, action: 'add', plan: 'live_intelligence' })),
    ).toBe('not_purchasable');
    // país: soma sempre; tira só se houver país a mais
    const country = { ...base, pkg: 'football.country', current: { packages: [], extraCountries: 1 } };
    expect(() => checkCoverageChange(catalog, { ...country, action: 'add' })).not.toThrow();
    expect(() => checkCoverageChange(catalog, { ...country, action: 'remove' })).not.toThrow();
  });

  it('cotação com pacote e países a mais; total conta a quantidade', () => {
    const rows = [
      row({ id: 'cd' }),
      row({ id: 'c1', itemKind: 'capacity', itemKey: 'C1', amountMinor: 0 }),
      row({ id: 'nba', itemKind: 'addon', itemKey: 'coverage.sport.nba', amountMinor: 50_000 }),
      row({ id: 'pais', itemKind: 'addon', itemKey: 'coverage.football.country', amountMinor: 30_000 }),
    ];
    const q = buildQuote(catalog, rows, {
      plan: 'core_data',
      capacityTier: 'C1',
      market: 'BR',
      currency: 'usd',
      interval: 'month',
      coverage: { packages: ['sport.nba'], extraCountries: 2 },
    });
    expect(q.lines.map((l) => [l.price.id, l.quantity ?? 1])).toEqual([
      ['cd', 1],
      ['nba', 1],
      ['pais', 2],
    ]);
    expect(q.totalMinor).toBe(100_000 + 50_000 + 60_000);
    const form = subscriptionCheckoutForm({
      tenantId: 't',
      organizationId: 'o',
      interval: 'month',
      successUrl: 'https://x/s',
      cancelUrl: 'https://x/c',
      requestedBy: 'panel:u',
      customerId: 'cus',
      plan: 'core_data',
      capacityTier: 'C1',
      stripePriceIds: ['a', 'b', 'c'],
      quantities: q.lines.map((l) => l.quantity ?? 1),
    });
    expect(form.get('line_items[2][quantity]')).toBe('2');
    // pacote sem preço cadastrado: erro, nada inventado
    expect(() =>
      buildQuote(catalog, rows, {
        plan: 'core_data',
        capacityTier: 'C1',
        market: 'BR',
        currency: 'usd',
        interval: 'month',
        coverage: { packages: ['sport.mma'], extraCountries: 0 },
      }),
    ).toThrow(/Sem preço do pacote/);
  });
});
