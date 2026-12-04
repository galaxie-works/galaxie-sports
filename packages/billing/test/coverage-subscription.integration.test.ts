import { organization, price, subscription, tenant, type Database } from '@galaxie/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyBillingStripeEvent,
  changeCoveragePackage,
  chooseCoverageCountries,
  ChooseCountriesError,
  CoverageChangeError,
  loadCatalog,
  type StripeSubscription,
} from '../src/index.js';
import { createTempDb, type TempDb } from './test-db.js';

/*
 * #1763 fase 3: o webhook regrava a cobertura da marca pelos pacotes da assinatura; a tela compra pacote (cobrança
 * proporcional na hora) e tira (agenda do Stripe, no fim do ciclo), uma troca por ciclo. O Stripe é um fetch falso.
 */

let temp: TempDb;
let db: Database;
const catalog = loadCatalog();
const now = new Date('2026-12-04T12:00:00Z');
const PERIOD_END = Math.floor(now.getTime() / 1000) + 20 * 86_400;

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
}

function fakeStripe(subs: Map<string, StripeSubscription>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const path = String(url).replace('https://api.stripe.com/v1', '');
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    const method = init?.method ?? 'GET';
    calls.push({ method, path, body });
    const json = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/subscription_schedules' && method === 'POST') {
      const sub = subs.get(body!.get('from_subscription')!)!;
      return json({
        id: 'sub_sched_1',
        phases: [
          {
            start_date: PERIOD_END - 30 * 86_400,
            end_date: PERIOD_END,
            items: sub.items.data.map((i) => ({ price: i.price.id, quantity: i.quantity ?? 1 })),
          },
        ],
      });
    }
    if (path.startsWith('/subscription_schedules/')) return json({ id: 'sub_sched_1', phases: [] });
    if (path.startsWith('/subscription_items')) return json({ id: 'si_new' });
    const sub = path.startsWith('/subscriptions/') ? subs.get(path.split('/')[2]!) : undefined;
    if (sub) return json(sub);
    return json({ error: { message: 'não achei' } }, 404);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const event = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, data: { object } });

async function setup(slug: string) {
  const [o] = await db
    .insert(organization)
    .values({
      slug,
      name: slug,
      country: 'BR',
      currency: 'usd',
      billingEntity: 'llc',
      createdBy: 'test',
      stripeCustomerId: `cus_${slug}`,
    })
    .returning({ id: organization.id });
  const [t] = await db
    .insert(tenant)
    .values({
      slug,
      name: slug,
      plan: 'core_data',
      modules: ['core_data'],
      organizationId: o!.id,
      state: 'active',
    })
    .returning({ id: tenant.id });
  const rows = await db
    .insert(price)
    .values(
      [
        ['plan', 'core_data', 'price_cd', 100_000],
        ['addon', 'coverage.sport.nba', 'price_nba', 50_000],
        ['addon', 'coverage.football.country', 'price_pais', 30_000],
        ['addon', 'coverage.sport.mma', 'price_mma', 50_000],
      ].map(([itemKind, itemKey, stripePriceId, amountMinor]) => ({
        itemKind: itemKind as 'plan' | 'addon',
        itemKey: itemKey as string,
        market: 'ZZ',
        currency: 'usd' as const,
        amountMinor: amountMinor as number,
        interval: 'month' as const,
        stripePriceId: stripePriceId as string,
        createdBy: 'test',
      })),
    )
    .onConflictDoNothing()
    .returning({ id: price.id });
  expect(rows.length).toBeGreaterThanOrEqual(0);
  return { organizationId: o!.id, tenantId: t!.id };
}

describe('pacotes de cobertura pela assinatura (#1763)', () => {
  it('webhook regrava a cobertura; a tela compra, tira no fim do ciclo e trava a segunda troca', async () => {
    const { organizationId, tenantId } = await setup('cob-a');
    const item = (id: string, priceId: string, quantity = 1) => ({
      id,
      quantity,
      current_period_end: PERIOD_END,
      price: { id: priceId, recurring: { interval: 'month' } },
    });
    const sub: StripeSubscription = {
      id: 'sub_cob',
      customer: 'cus_cob-a',
      status: 'active',
      currency: 'usd',
      metadata: { organization_id: organizationId, tenant_id: tenantId, kind: 'subscription' },
      items: {
        data: [item('si_cd', 'price_cd'), item('si_nba', 'price_nba'), item('si_pais', 'price_pais', 2)],
      },
    };
    const subs = new Map([['sub_cob', sub]]);
    const stripe = fakeStripe(subs);
    const opts = { secretKey: 'sk_test_x', catalog, now, fetchImpl: stripe.fetchImpl };

    // marca com o país já escolhido (cobertura definida): a assinatura manda nos pacotes
    await db.update(tenant).set({ coverage: [] }).where(eq(tenant.id, tenantId));

    const done = await applyBillingStripeEvent(
      db,
      event('evt_cob1', 'customer.subscription.created', { id: 'sub_cob' }),
      opts,
    );
    expect(done.outcome).toBe('applied');
    const [t1] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
    expect(t1!.coverage).toEqual(['sport.nba']);
    expect(t1!.coverageExtraCountries).toBe(2);

    // compra o MMA: item novo com cobrança proporcional na hora, e a trava do ciclo
    const added = await changeCoveragePackage(
      db,
      'sk_test_x',
      catalog,
      { tenantId, organizationId, action: 'add', pkg: 'sport.mma', requestedBy: 'panel:u1' },
      { now, fetchImpl: stripe.fetchImpl },
    );
    expect(added.effectiveAt).toEqual(now);
    const create = stripe.calls.find((c) => c.path === '/subscription_items')!;
    expect(create.body!.get('price')).toBe('price_mma');
    expect(create.body!.get('proration_behavior')).toBe('always_invoice');
    expect(create.body!.get('payment_behavior')).toBe('pending_if_incomplete');
    const lock = stripe.calls.find((c) => c.path === '/subscriptions/sub_cob' && c.method === 'POST')!;
    expect(lock.body!.get('metadata[coverage_locked_until]')).toBe(String(PERIOD_END));

    // a segunda troca no mesmo ciclo não passa
    subs.set('sub_cob', { ...sub, metadata: { ...sub.metadata, coverage_locked_until: String(PERIOD_END) } });
    await expect(
      changeCoveragePackage(
        db,
        'sk_test_x',
        catalog,
        { tenantId, organizationId, action: 'remove', pkg: 'sport.nba', requestedBy: 'panel:u1' },
        { now, fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toMatchObject({ code: 'one_change_per_cycle' });

    // no ciclo seguinte: tira um país, no fim do ciclo, pela agenda
    subs.set('sub_cob', sub);
    stripe.calls.length = 0;
    const removed = await changeCoveragePackage(
      db,
      'sk_test_x',
      catalog,
      { tenantId, organizationId, action: 'remove', pkg: 'football.country', requestedBy: 'panel:u1' },
      { now, fetchImpl: stripe.fetchImpl },
    );
    expect(removed.effectiveAt).toEqual(new Date(PERIOD_END * 1000));
    const phases = stripe.calls.find((c) => c.path === '/subscription_schedules/sub_sched_1')!.body!;
    expect(phases.get('end_behavior')).toBe('release');
    expect(phases.get('phases[0][end_date]')).toBe(String(PERIOD_END));
    expect(phases.get('phases[1][items][2][price]')).toBe('price_pais');
    expect(phases.get('phases[1][items][2][quantity]')).toBe('1');
    // nada mudou na marca antes do Stripe confirmar
    const [t2] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
    expect(t2!.coverageExtraCountries).toBe(2);

    // pacote dado à mão pela equipe fica quando a assinatura muda
    await db
      .update(tenant)
      .set({ coverage: ['football.uefa', 'sport.nba'] })
      .where(eq(tenant.id, tenantId));
    // sem pacote nenhum na assinatura, sai só o que ela comprava
    subs.set('sub_cob', { ...sub, items: { data: [item('si_cd', 'price_cd')] } });
    await applyBillingStripeEvent(
      db,
      event('evt_cob2', 'customer.subscription.updated', { id: 'sub_cob' }),
      opts,
    );
    const [t3] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
    expect(t3!.coverage).toEqual(['football.uefa']);
    expect(t3!.coverageExtraCountries).toBe(0);
  });

  it('marca sem cobertura definida não muda por assinatura sem pacote; sem assinatura, erro', async () => {
    const { organizationId, tenantId } = await setup('cob-b');
    const sub: StripeSubscription = {
      id: 'sub_cob_b',
      customer: 'cus_cob-b',
      status: 'active',
      currency: 'usd',
      metadata: { organization_id: organizationId, tenant_id: tenantId, kind: 'subscription' },
      items: {
        // item de pacote vindo de fora da tela (painel do Stripe) não liga o recorte de quem vê tudo
        data: [
          { id: 'si_b', quantity: 1, current_period_end: PERIOD_END, price: { id: 'price_cd' } },
          { id: 'si_b_nba', quantity: 1, current_period_end: PERIOD_END, price: { id: 'price_nba' } },
        ],
      },
    };
    const stripe = fakeStripe(new Map([['sub_cob_b', sub]]));
    await applyBillingStripeEvent(
      db,
      event('evt_cob_b', 'customer.subscription.created', { id: 'sub_cob_b' }),
      {
        secretKey: 'sk_test_x',
        catalog,
        now,
        fetchImpl: stripe.fetchImpl,
      },
    );
    const [t] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
    expect(t!.coverage).toBeNull();

    // sem país escolhido, nada de pacote: a primeira compra cortaria as ligas que a marca vê
    await expect(
      changeCoveragePackage(
        db,
        'sk_test_x',
        catalog,
        { tenantId, organizationId, action: 'add', pkg: 'sport.nba', requestedBy: 'panel:u1' },
        { now, fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toMatchObject({ code: 'choose_country_first' });

    await db.delete(subscription).where(eq(subscription.organizationId, organizationId));
    await expect(
      changeCoveragePackage(
        db,
        'sk_test_x',
        catalog,
        { tenantId, organizationId, action: 'add', pkg: 'sport.nba', requestedBy: 'panel:u1' },
        { now, fetchImpl: stripe.fetchImpl },
      ),
    ).rejects.toBeInstanceOf(CoverageChangeError);
  });

  it('escolha de país: liga a cobertura, respeita o contratado e troca uma vez por ciclo', async () => {
    const { tenantId } = await setup('cob-c');
    const first = await chooseCoverageCountries(db, catalog, {
      tenantId,
      countries: ['br'],
      chosenBy: 'console:u1',
      now,
    });
    expect(first.added).toEqual(['BR']);
    const [t] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
    expect(t!.coverage).toEqual([]);
    // Core Data inclui 1 país
    await expect(
      chooseCoverageCountries(db, catalog, {
        tenantId,
        countries: ['BR', 'AR'],
        chosenBy: 'console:u1',
        now,
      }),
    ).rejects.toMatchObject({ code: 'too_many' });
    // trocar no mesmo ciclo não passa; depois do ciclo, passa
    await expect(
      chooseCoverageCountries(db, catalog, { tenantId, countries: ['AR'], chosenBy: 'console:u1', now }),
    ).rejects.toBeInstanceOf(ChooseCountriesError);
    const later = new Date(now.getTime() + 31 * 86_400_000);
    const swap = await chooseCoverageCountries(db, catalog, {
      tenantId,
      countries: ['AR'],
      chosenBy: 'console:u1',
      now: later,
    });
    expect(swap).toMatchObject({ added: ['AR'], removed: ['BR'] });
  });
});
