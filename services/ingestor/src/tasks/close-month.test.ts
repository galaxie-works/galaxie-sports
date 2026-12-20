import { describe, expect, it, vi } from 'vitest';
import {
  loadCatalog,
  StripeApiError,
  type Entitlements,
  type PriceRow,
  type StatementLine,
} from '@galaxie/billing';
import type { Database } from '@galaxie/db';
import { runCloseMonth, type CloseMonthDeps, type ClosingTenant, type PendingCharge } from './close-month.js';

const db = {} as Database;
const catalog = loadCatalog();
const now = new Date('2026-12-01T02:10:00Z');

const ent = {
  modules: ['core_data', 'live_intelligence'],
  tiers: { 'live_intelligence.enriched_games': 2000 },
  capacity: { viewsPerMonth: 1000, peakConcurrent: 100 },
  isGalaxie: false,
} as unknown as Entitlements;

const metered: PriceRow = {
  id: 'price-li',
  itemKind: 'addon',
  itemKey: 'live_intelligence.extra_enriched_games',
  market: 'ZZ',
  currency: 'usd',
  amountMinor: 4,
  interval: 'metered',
  stripePriceId: 'price_stripe',
};

function fake(over: Partial<CloseMonthDeps> = {}) {
  const statements = new Map<
    string,
    StatementLine & { id: string; tenantId: string; reportedAt?: Date; error?: string }
  >();
  const tenants: ClosingTenant[] = [
    { id: 't1', slug: 'marca-um', organizationId: 'o1', market: 'BR', currency: 'usd', isGalaxie: false },
    { id: 'tg', slug: 'galaxie', organizationId: 'og', market: 'BR', currency: 'usd', isGalaxie: true },
  ];
  const report = vi.fn(async () => {});
  const subscribed = { value: true };
  const deps: CloseMonthDeps = {
    tenants: async () => tenants,
    closed: async () => new Set([...statements.values()].map((s) => s.tenantId)),
    capacityClosed: async () =>
      new Set(
        [...statements.values()]
          .filter((s) => s.key.startsWith('capacity.'))
          .flatMap((s) => tenants.find((t) => t.id === s.tenantId)?.organizationId ?? []),
      ),
    readings: async () => [
      { tenantId: 't1', module: 'live_intelligence', metric: 'enriched_games', value: 2600 },
      { tenantId: 't1', module: 'core_data', metric: 'widget_views', value: 1500 },
    ],
    entitlements: async () => ent,
    prices: async () => [metered],
    catalog: () => catalog,
    insert: async (_db, tenantId, _month, lines) => {
      let n = 0;
      for (const l of lines) {
        const id = `${tenantId}|${l.key}`;
        if (statements.has(id)) continue;
        statements.set(id, { ...l, id, tenantId });
        n += 1;
      }
      return n;
    },
    pending: async () =>
      [...statements.values()]
        .filter((s) => s.meterIdentifier && !s.reportedAt)
        .map((s): PendingCharge => ({
          id: s.id,
          tenantSlug: 'marca-um',
          meterEventName: s.meterEventName!,
          meterIdentifier: s.meterIdentifier!,
          overage: s.overage,
          stripeCustomerId: 'cus_1',
          subscribed: subscribed.value,
          closedAt: now,
        })),
    markReported: async (_db, id, at) => {
      statements.get(id)!.reportedAt = at;
    },
    markError: async (_db, id, error, uncertain) => {
      const row = statements.get(id)!;
      row.error = error;
      // incerto sai da fila, como no banco
      if (uncertain) row.reportedAt = new Date(0);
    },
    stripeKey: () => 'sk_test_x',
    report,
    ...over,
  };
  return { deps, statements, report, subscribed };
}

describe('fechamento do mês (#1138)', () => {
  it('grava o extrato do mês anterior uma vez, cobra só o excedente com preço medido e não repete', async () => {
    const { deps, statements, report } = fake();
    const r = await runCloseMonth(db, deps, now);
    expect(r.month).toBe('2026-11');
    expect(r.closed).toEqual(['marca-um']);
    // a marca da Galaxie não tem extrato
    expect([...statements.values()].every((s) => s.tenantId === 't1')).toBe(true);
    expect(r.overages).toBe(2);
    const li = statements.get('t1|live_intelligence.enriched_games')!;
    expect(li).toMatchObject({ overage: 600, amountMinor: 2400, priceId: 'price-li' });
    // capacidade passou mas não tem preço medido: fica no extrato, sem cobrança
    expect(statements.get('t1|capacity.viewsPerMonth')).toMatchObject({
      overage: 500,
      meterIdentifier: null,
    });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('sk_test_x', {
      eventName: 'live_intelligence.extra_enriched_games',
      customerId: 'cus_1',
      value: 600,
      identifier: 't1:2026-11:live_intelligence.enriched_games',
      at: now,
    });
    expect(r.reported).toEqual(['t1:2026-11:live_intelligence.enriched_games']);

    const again = await runCloseMonth(db, deps, new Date('2026-12-02T02:10:00Z'));
    expect(again.closed).toEqual([]);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('a capacidade é da organização: soma as marcas e entra no extrato de uma só (#1965)', async () => {
    const brand = { organizationId: 'o1', market: 'BR', currency: 'usd' as const, isGalaxie: false };
    const { deps, statements } = fake({
      tenants: async () => [
        { id: 't1', slug: 'marca-um', ...brand },
        { id: 't2', slug: 'marca-dois', ...brand },
      ],
      capacityClosed: async () => new Set(),
      readings: async () => [
        { tenantId: 't1', module: 'core_data', metric: 'widget_views', value: 700 },
        { tenantId: 't2', module: 'core_data', metric: 'widget_views', value: 800 },
        { tenantId: 't2', module: 'live_intelligence', metric: 'enriched_games', value: 10 },
      ],
    });
    const r = await runCloseMonth(db, deps, now);
    expect(r.closed).toEqual(['marca-um', 'marca-dois']);
    expect(statements.get('t1|capacity.viewsPerMonth')).toMatchObject({ used: 1500, overage: 500 });
    expect(statements.has('t2|capacity.viewsPerMonth')).toBe(false);
    expect(statements.get('t2|live_intelligence.enriched_games')).toMatchObject({ used: 10 });

    // a marca que ficou para outra rodada também não repete a capacidade
    const late = fake({
      ...deps,
      closed: async () => new Set(['t1']),
      capacityClosed: async () => new Set(['o1']),
    });
    await runCloseMonth(db, { ...deps, ...late.deps, insert: late.deps.insert }, now);
    expect([...late.statements.keys()].some((k) => k.includes('capacity.'))).toBe(false);
  });

  it('marca que outra rodada simultânea já fechou também conta: a capacidade não sai de novo (#1965)', async () => {
    const brand = { organizationId: 'o1', market: 'BR', currency: 'usd' as const, isGalaxie: false };
    const base = fake();
    const inserted: string[] = [];
    await runCloseMonth(
      db,
      {
        ...base.deps,
        tenants: async () => [
          { id: 't1', slug: 'marca-um', ...brand },
          { id: 't2', slug: 'marca-dois', ...brand },
        ],
        // a leitura veio antes de a outra rodada gravar t1
        closed: async () => new Set(),
        capacityClosed: async () => new Set(),
        insert: async (_db, tenantId, _month, lines) => {
          if (tenantId === 't1') return 0;
          inserted.push(...lines.map((l) => l.key));
          return lines.length;
        },
      },
      now,
    );
    expect(inserted.some((k) => k.startsWith('capacity.'))).toBe(false);
  });

  it('sem chave do Stripe ou com erro: guarda o erro e tenta na próxima rodada', async () => {
    const { deps, statements, report } = fake({ stripeKey: () => null });
    const r = await runCloseMonth(db, deps, now);
    expect(r.pending.map((p) => p.error)).toEqual(['STRIPE_SECRET_KEY ausente']);
    expect(statements.get('t1|live_intelligence.enriched_games')!.error).toBe('STRIPE_SECRET_KEY ausente');
    deps.stripeKey = () => 'sk_test_x';
    report.mockRejectedValueOnce(new StripeApiError(429, 'Too many requests'));
    const second = await runCloseMonth(db, deps, now);
    expect(second.pending.map((p) => p.error)).toEqual(['Too many requests']);
    const third = await runCloseMonth(db, deps, now);
    expect(third.reported).toHaveLength(1);
    expect(third.pending).toHaveLength(0);
  });

  it('erro incerto do Stripe (tempo esgotado, 5xx) não reenvia; 4xx reenvia; sem item medido não envia', async () => {
    const a = fake();
    a.report.mockRejectedValueOnce(new Error('The operation was aborted due to timeout'));
    const r1 = await runCloseMonth(db, a.deps, now);
    expect(r1.pending).toMatchObject([{ uncertain: true }]);
    const r2 = await runCloseMonth(db, a.deps, now);
    expect(r2.pending).toHaveLength(0);
    expect(a.report).toHaveBeenCalledTimes(1);

    const b = fake();
    b.report.mockRejectedValueOnce(new StripeApiError(400, 'No such customer'));
    expect((await runCloseMonth(db, b.deps, now)).pending).toMatchObject([{ uncertain: false }]);
    expect((await runCloseMonth(db, b.deps, now)).reported).toHaveLength(1);

    const c = fake();
    c.subscribed.value = false;
    const r3 = await runCloseMonth(db, c.deps, now);
    expect(r3.pending.map((p) => p.error)).toEqual(['assinatura sem o preço medido deste excedente']);
    expect(c.report).not.toHaveBeenCalled();
  });

  it('o evento usa o instante do fechamento; direitos do último instante do mês; ensaio não grava nem envia', async () => {
    const ents: Date[] = [];
    const d = fake({
      entitlements: async (_db, _id, at) => {
        ents.push(at);
        return ent;
      },
    });
    const dry = await runCloseMonth(db, d.deps, now, { dryRun: true });
    expect(dry.closed).toEqual(['marca-um']);
    expect(d.statements.size).toBe(0);
    expect(d.report).not.toHaveBeenCalled();
    expect(ents[0]!.toISOString()).toBe('2026-11-30T23:59:59.999Z');
    await runCloseMonth(db, d.deps, new Date('2026-12-03T02:10:00Z'));
    expect((d.report.mock.calls[0] as unknown[])[1]).toMatchObject({ at: now });
  });
});
