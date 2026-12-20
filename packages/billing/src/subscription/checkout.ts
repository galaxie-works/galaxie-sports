/**
 * Assinar e gerir a assinatura (F4 #1638, doc 04 §Mapa para o Stripe):
 * - `startSubscriptionCheckout`: cliente no Stripe da organização (criado na primeira vez), preços do Stripe criados a
 *   partir de `billing.price` (na primeira vez, com o id gravado na linha) e o Checkout em modo assinatura, só cartão
 *   (PL21). A assinatura e os direitos só mudam pelo webhook, com o pagamento confirmado.
 * - `openBillingPortal`: o Customer Portal do Stripe para cartão, faturas, recibos e cancelamento no fim do ciclo.
 */
import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import {
  organization,
  price,
  subscription,
  tenant,
  type CapacityTier,
  type OrganizationCurrency,
  type SubscriptionInterval,
} from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { buildQuote, type PriceRow, type Quote } from './quote.js';
import { stripeCall, type FetchLike } from './stripe.js';

export type SubscriptionCheckoutErrorCode =
  'no_organization' | 'galaxie_organization' | 'already_subscribed' | 'no_customer';

export class SubscriptionCheckoutError extends Error {
  constructor(
    readonly code: SubscriptionCheckoutErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SubscriptionCheckoutError';
  }
}

/** Banco ou transação aberta (a troca de pacote de cobertura roda numa transação). */
type DbOrTx = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

/** Idiomas do Checkout que batem com os do app (os mesmos da Cosmos). */
/**
 * Idioma da demo → locale do Stripe. O espanhol da interface é o `es` neutro desde 16/12/2026 (#2207), e o `es-AR`
 * antigo segue valendo: os dois vão ao espanhol latino-americano do Stripe (`es-419`).
 */
const CHECKOUT_LOCALES: Readonly<Record<string, string>> = {
  'pt-BR': 'pt-BR',
  en: 'en',
  es: 'es-419',
  'es-AR': 'es-419',
};

/** Locale do Stripe para o idioma pedido; desconhecido (ou propriedade herdada, como `toString`) fica de fora. */
export function checkoutLocale(locale: string | undefined): string | undefined {
  return locale && Object.hasOwn(CHECKOUT_LOCALES, locale) ? CHECKOUT_LOCALES[locale] : undefined;
}

/** Preços ativos de lista (a cotação escolhe mercado, moeda e ciclo). */
export async function loadActivePrices(db: DbOrTx): Promise<PriceRow[]> {
  const rows = await db
    .select({
      id: price.id,
      itemKind: price.itemKind,
      itemKey: price.itemKey,
      market: price.market,
      currency: price.currency,
      amountMinor: price.amountMinor,
      interval: price.interval,
      stripePriceId: price.stripePriceId,
    })
    .from(price)
    .where(and(eq(price.active, true), inArray(price.interval, ['month', 'year'])));
  return rows;
}

/** Organização com uma assinatura viva (não cancelada)? Quem já assina muda pelo portal, não por outro Checkout. */
export async function liveSubscriptionOf(db: Database, organizationId: string) {
  const [row] = await db
    .select()
    .from(subscription)
    .where(
      and(
        eq(subscription.organizationId, organizationId),
        notInArray(subscription.status, ['canceled', 'incomplete_expired']),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * O preço do Stripe da linha de `billing.price`: criado na primeira vez (com o produto junto, `product_data`) e o id
 * gravado na linha. A chave de idempotência é a linha: duas assinaturas ao mesmo tempo não criam dois preços.
 */
export async function ensureStripePrice(
  db: DbOrTx,
  secretKey: string,
  row: PriceRow,
  productName: string,
  fetchImpl?: FetchLike,
): Promise<string> {
  if (row.stripePriceId) return row.stripePriceId;
  const form = new URLSearchParams();
  form.set('currency', row.currency);
  form.set('unit_amount', String(row.amountMinor));
  form.set('recurring[interval]', row.interval);
  form.set('product_data[name]', productName);
  form.set('product_data[metadata][item_kind]', row.itemKind);
  form.set('product_data[metadata][item_key]', row.itemKey);
  form.set('lookup_key', `galaxie_price_${row.id}`);
  form.set('metadata[price_id]', row.id);
  form.set('metadata[item_kind]', row.itemKind);
  form.set('metadata[item_key]', row.itemKey);
  form.set('metadata[market]', row.market);
  const created = await stripeCall<{ id: string }>(secretKey, 'POST', '/prices', {
    body: form,
    idempotencyKey: `galaxie-price-${row.id}`,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  await db
    .update(price)
    .set({ stripePriceId: created.id, updatedAt: new Date() })
    .where(and(eq(price.id, row.id), isNull(price.stripePriceId)));
  const [saved] = await db.select({ id: price.stripePriceId }).from(price).where(eq(price.id, row.id));
  return saved?.id ?? created.id;
}

export interface OrganizationForBilling {
  id: string;
  name: string;
  legalName: string | null;
  billingEmail: string | null;
  country: string;
  currency: OrganizationCurrency;
  capacityTier: CapacityTier;
  stripeCustomerId: string | null;
  isGalaxie: boolean;
}

export async function readOrganization(db: DbOrTx, organizationId: string): Promise<OrganizationForBilling> {
  const [org] = await db
    .select({
      id: organization.id,
      name: organization.name,
      legalName: organization.legalName,
      billingEmail: organization.billingEmail,
      country: organization.country,
      currency: organization.currency,
      capacityTier: organization.capacityTier,
      stripeCustomerId: organization.stripeCustomerId,
      isGalaxie: organization.isGalaxie,
    })
    .from(organization)
    .where(eq(organization.id, organizationId));
  if (!org)
    throw new SubscriptionCheckoutError('no_organization', `Organização ${organizationId} não existe.`);
  return org;
}

/** O cliente do Stripe da organização, criado na primeira vez (idempotente pela organização). */
export async function ensureStripeCustomer(
  db: Database,
  secretKey: string,
  org: Pick<OrganizationForBilling, 'id' | 'name' | 'legalName' | 'billingEmail' | 'stripeCustomerId'>,
  fallbackEmail?: string | null,
  fetchImpl?: FetchLike,
): Promise<string> {
  if (org.stripeCustomerId) return org.stripeCustomerId;
  const form = new URLSearchParams();
  form.set('name', org.legalName ?? org.name);
  const email = org.billingEmail ?? fallbackEmail;
  if (email) form.set('email', email);
  form.set('metadata[organization_id]', org.id);
  const created = await stripeCall<{ id: string }>(secretKey, 'POST', '/customers', {
    body: form,
    idempotencyKey: `galaxie-org-customer-${org.id}`,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  await db
    .update(organization)
    .set({ stripeCustomerId: created.id, updatedAt: new Date() })
    .where(and(eq(organization.id, org.id), isNull(organization.stripeCustomerId)));
  const [saved] = await db
    .select({ id: organization.stripeCustomerId })
    .from(organization)
    .where(eq(organization.id, org.id));
  return saved?.id ?? created.id;
}

/** Cotação da marca: plano (o pedido ou o atual), faixa da organização, país, moeda e ciclo. */
export async function subscriptionQuote(
  db: Database,
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  input: { tenantId: string; organizationId: string; interval: SubscriptionInterval; plan?: string },
): Promise<{ quote: Quote; organization: OrganizationForBilling; plan: string }> {
  const org = await readOrganization(db, input.organizationId);
  const [t] = await db.select({ plan: tenant.plan }).from(tenant).where(eq(tenant.id, input.tenantId));
  const plan = input.plan ?? t?.plan ?? '';
  const quote = buildQuote(catalog, await loadActivePrices(db), {
    plan,
    capacityTier: org.capacityTier,
    market: org.country,
    currency: org.currency,
    interval: input.interval,
  });
  return { quote, organization: org, plan };
}

export interface SubscriptionCheckoutInput {
  tenantId: string;
  organizationId: string;
  interval: SubscriptionInterval;
  /** Plano a assinar; padrão: o atual da marca. */
  plan?: string;
  successUrl: string;
  cancelUrl: string;
  locale?: string;
  /** E-mail de quem assina, quando a organização não tem e-mail de cobrança. */
  email?: string | null;
  /** Quem pediu: `panel:<id do usuário>` ou `galaxie:<id>`. */
  requestedBy: string;
}

/** Corpo do Checkout em modo assinatura (separado para o teste). */
export function subscriptionCheckoutForm(
  input: SubscriptionCheckoutInput & {
    customerId: string;
    plan: string;
    capacityTier: string;
    stripePriceIds: string[];
    /** Quantidade de cada linha, na ordem de `stripePriceIds`; 1 quando falta. */
    quantities?: number[];
  },
): URLSearchParams {
  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('customer', input.customerId);
  form.set('client_reference_id', input.organizationId);
  input.stripePriceIds.forEach((id, i) => {
    form.set(`line_items[${i}][price]`, id);
    form.set(`line_items[${i}][quantity]`, String(input.quantities?.[i] ?? 1));
  });
  // só cartão na assinatura até o Stripe confirmar Pix recorrente (PL21)
  form.set('payment_method_types[0]', 'card');
  for (const [k, v] of Object.entries({
    kind: 'subscription',
    organization_id: input.organizationId,
    tenant_id: input.tenantId,
    plan: input.plan,
    capacity_tier: input.capacityTier,
    requested_by: input.requestedBy,
  })) {
    form.set(`metadata[${k}]`, v);
    form.set(`subscription_data[metadata][${k}]`, v);
  }
  // número fiscal (CNPJ, EIN) e endereço na fatura; o Stripe grava no cliente
  form.set('billing_address_collection', 'required');
  form.set('tax_id_collection[enabled]', 'true');
  form.set('customer_update[name]', 'auto');
  form.set('customer_update[address]', 'auto');
  form.set('success_url', input.successUrl);
  form.set('cancel_url', input.cancelUrl);
  const locale = checkoutLocale(input.locale);
  if (locale) form.set('locale', locale);
  return form;
}

/** Abre o Checkout da assinatura da organização para a marca. */
export async function startSubscriptionCheckout(
  db: Database,
  secretKey: string,
  catalog: Pick<Catalog, 'plans' | 'capacity'>,
  input: SubscriptionCheckoutInput,
  options: { productName?: (line: Quote['lines'][number]) => string; fetchImpl?: FetchLike } = {},
): Promise<{ id: string; url: string; quote: Quote }> {
  const { quote, organization: org, plan } = await subscriptionQuote(db, catalog, input);
  if (org.isGalaxie)
    throw new SubscriptionCheckoutError('galaxie_organization', 'A organização da Galaxie não assina.');
  if (await liveSubscriptionOf(db, org.id))
    throw new SubscriptionCheckoutError(
      'already_subscribed',
      'A organização já tem assinatura: use o portal.',
    );
  const name =
    options.productName ??
    ((l) =>
      l.kind === 'plan'
        ? (catalog.plans[l.key]?.name ?? l.key)
        : l.kind === 'addon'
          ? `Cobertura ${l.key.replace(/^coverage\./, '')}`
          : `Capacidade ${l.key}`);
  const stripePriceIds: string[] = [];
  for (const line of quote.lines)
    stripePriceIds.push(await ensureStripePrice(db, secretKey, line.price, name(line), options.fetchImpl));
  const customerId = await ensureStripeCustomer(db, secretKey, org, input.email, options.fetchImpl);
  const session = await stripeCall<{ id: string; url: string }>(secretKey, 'POST', '/checkout/sessions', {
    body: subscriptionCheckoutForm({
      ...input,
      customerId,
      plan,
      capacityTier: org.capacityTier,
      stripePriceIds,
      quantities: quote.lines.map((l) => l.quantity ?? 1),
    }),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  return { id: session.id, url: session.url, quote };
}

/** Sessão do Customer Portal do Stripe (cartão, faturas, recibos, cancelamento no fim do ciclo). */
export async function openBillingPortal(
  db: Database,
  secretKey: string,
  input: { organizationId: string; returnUrl: string; locale?: string },
  fetchImpl?: FetchLike,
): Promise<{ url: string }> {
  const org = await readOrganization(db, input.organizationId);
  if (!org.stripeCustomerId)
    throw new SubscriptionCheckoutError('no_customer', 'A organização ainda não tem cliente no Stripe.');
  const form = new URLSearchParams();
  form.set('customer', org.stripeCustomerId);
  form.set('return_url', input.returnUrl);
  const locale = checkoutLocale(input.locale);
  if (locale) form.set('locale', locale);
  const session = await stripeCall<{ url: string }>(secretKey, 'POST', '/billing_portal/sessions', {
    body: form,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  return { url: session.url };
}
