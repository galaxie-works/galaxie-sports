/**
 * O pouco do Stripe que a Cosmos usa, sem SDK: abrir o Checkout de um pacote e conferir a assinatura do
 * webhook. Os segredos (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET) ficam só no servidor, e o número do
 * cartão nunca passa por aqui: o cliente paga na página do Stripe.
 */
import {
  STRIPE_API,
  STRIPE_API_VERSION,
  STRIPE_SIGNATURE_TOLERANCE_SECONDS,
  StripeApiError,
  signStripeBody,
  stripeCall,
  verifyStripeSignature,
} from '@galaxie/billing';
import type { PackageCurrency } from '@galaxie/db/schema';

/**
 * O cliente do Stripe é um só, o do `@galaxie/billing` (#1706): mesma versão fixa da API, mesma chamada
 * form-encoded e mesma conferência da assinatura do webhook (que aceita mais de um segredo, para a troca).
 * Os nomes antigos da Cosmos continuam valendo.
 */
export { STRIPE_API, STRIPE_API_VERSION, STRIPE_SIGNATURE_TOLERANCE_SECONDS, verifyStripeSignature };

/** Assina um corpo como o Stripe assina (testes e ensaio local do webhook). */
export const signStripePayload = signStripeBody;

/** Erro de uma chamada ao Stripe: o mesmo do billing (`status` e `code` do Stripe). */
export { StripeApiError as StripeRequestError };

/** Formas de pagamento por moeda: Pix e cartão no Brasil; cartão nos EUA e no Canadá. */
export function paymentMethodsFor(currency: PackageCurrency): readonly string[] {
  return currency === 'brl' ? ['card', 'pix'] : ['card'];
}

/** Idiomas do Checkout que batem com os do app. */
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

export interface CheckoutInput {
  purchaseIntentId: string;
  tenantId: string;
  productName: string;
  amountCents: number;
  currency: PackageCurrency;
  successUrl: string;
  cancelUrl: string;
  locale?: string;
  /** E-mail de quem compra, para o recibo: exceção registrada na regra 6 do CONTRIBUTING (processador de pagamento). */
  customerEmail?: string;
  /**
   * Recarga automática ligada (com aceite): salva o cartão para cobranças fora da sessão. Só cartão, porque o
   * Pix não guarda forma de pagamento.
   */
  saveCard?: boolean;
}

/** Corpo `application/x-www-form-urlencoded` da criação da sessão (separado para o teste). */
export function checkoutForm(input: CheckoutInput): URLSearchParams {
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('client_reference_id', input.purchaseIntentId);
  form.set('metadata[purchase_intent_id]', input.purchaseIntentId);
  form.set('metadata[tenant_id]', input.tenantId);
  form.set('payment_intent_data[metadata][purchase_intent_id]', input.purchaseIntentId);
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', input.currency);
  form.set('line_items[0][price_data][unit_amount]', String(input.amountCents));
  form.set('line_items[0][price_data][product_data][name]', input.productName);
  const methods = input.saveCard ? ['card'] : paymentMethodsFor(input.currency);
  methods.forEach((m, i) => form.set(`payment_method_types[${i}]`, m));
  if (input.saveCard) {
    form.set('customer_creation', 'always');
    form.set('payment_intent_data[setup_future_usage]', 'off_session');
    form.set('metadata[save_card]', 'true');
  }
  // preço só na moeda do pacote: a conversão automática do Stripe mudaria valor e moeda da sessão
  form.set('adaptive_pricing[enabled]', 'false');
  // recibo por compra: o Stripe gera a fatura paga e manda por e-mail
  form.set('invoice_creation[enabled]', 'true');
  form.set('success_url', input.successUrl);
  form.set('cancel_url', input.cancelUrl);
  const locale = checkoutLocale(input.locale);
  if (locale) form.set('locale', locale);
  if (input.customerEmail) form.set('customer_email', input.customerEmail);
  return form;
}

/**
 * Abre a sessão do Checkout. A chave de idempotência é a intenção de compra: repetir o pedido (clique
 * duplo, nova tentativa) devolve a mesma sessão em vez de abrir outra.
 */
export async function createCheckoutSession(
  secretKey: string,
  input: CheckoutInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; url: string }> {
  const body = await stripeCall<{ id?: string; url?: string }>(secretKey, 'POST', '/checkout/sessions', {
    body: checkoutForm(input),
    idempotencyKey: `cosmos-checkout-${input.purchaseIntentId}`,
    fetchImpl,
  });
  if (!body.id || !body.url) throw new StripeApiError(200, 'Stripe respondeu sem a sessão do Checkout');
  return { id: body.id, url: body.url };
}

/** Evento do webhook, só com o que a Cosmos lê. */
export interface StripeEvent {
  id: string;
  type: string;
  data: { object: StripeCheckoutSession };
}

export interface StripeCheckoutSession {
  id: string;
  object?: string;
  client_reference_id?: string | null;
  /** `payment` (compra de créditos) ou `subscription` (assinatura dos planos, outro webhook: @galaxie/billing). */
  mode?: string | null;
  metadata?: Record<string, string> | null;
  payment_status?: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total?: number | null;
  currency?: string | null;
  /** Com conversão de moeda no Checkout: o valor e a moeda de origem (os do nosso preço). */
  currency_conversion?: { amount_total?: number | null; source_currency?: string | null } | null;
  payment_intent?: string | null;
  invoice?: string | null;
  /** Cliente do Stripe (compra com a recarga automática ligada salva o cartão nele). */
  customer?: string | null;
  /** PaymentIntent da recarga automática. */
  amount?: number | null;
  amount_received?: number | null;
  status?: string | null;
  last_payment_error?: { code?: string; decline_code?: string; message?: string } | null;
}

/** Lê o corpo cru do webhook; formato inesperado → null (responde 400). */
export function parseStripeEvent(rawBody: string): StripeEvent | null {
  try {
    const v = JSON.parse(rawBody) as Partial<StripeEvent>;
    if (typeof v.id !== 'string' || typeof v.type !== 'string' || typeof v.data?.object !== 'object')
      return null;
    return v as StripeEvent;
  } catch {
    return null;
  }
}

function stripeRequest<T>(
  secretKey: string,
  method: 'GET' | 'POST',
  path: string,
  fetchImpl: typeof fetch,
  body?: URLSearchParams,
  idempotencyKey?: string,
): Promise<T> {
  return stripeCall<T>(secretKey, method, path, {
    ...(body ? { body } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    fetchImpl,
  });
}

export interface OffSessionChargeInput {
  rechargeAttemptId: string;
  tenantId: string;
  customerId: string;
  /** Cartão salvo (`defaultCardOf`), gravado na tentativa para a repetição mandar o mesmo. */
  paymentMethodId: string;
  amountCents: number;
  currency: PackageCurrency;
  description: string;
}

/** Primeiro cartão salvo do cliente no Stripe; null quando não há. */
export async function defaultCardOf(
  secretKey: string,
  customerId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const methods = await stripeRequest<{ data?: { id: string }[] }>(
    secretKey,
    'GET',
    `/customers/${encodeURIComponent(customerId)}/payment_methods?type=card&limit=1`,
    fetchImpl,
  );
  return methods.data?.[0]?.id ?? null;
}

/** Estado de um PaymentIntent (conciliação da tentativa que ficou presa em `processing`). */
export async function getPaymentIntent(
  secretKey: string,
  paymentIntentId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; status: string; amount_received?: number; amount?: number; currency?: string }> {
  return stripeRequest(
    secretKey,
    'GET',
    `/payment_intents/${encodeURIComponent(paymentIntentId)}`,
    fetchImpl,
  );
}

/**
 * Recusa definitiva da cobrança: 4xx que diz respeito ao cliente (cartão recusado, autenticação exigida, cliente
 * ou cartão removido no Stripe, `resource_missing`...). A recarga daquele tenant se desliga com o motivo.
 *
 * Problema nosso não é recusa e não desliga a recarga de ninguém: 401 e 403 (chave trocada, revogada ou sem
 * permissão) e 404 sem `code` (endpoint errado). Esses, como 5xx, 409, 429 e rede, são passageiros: a tentativa
 * volta para a fila e repete com a mesma chave (até o teto de tentativas).
 */
export function isDefinitiveDecline(e: unknown): boolean {
  if (!(e instanceof StripeApiError)) return false;
  const code = e.code;
  if (e.status === 401 || e.status === 403 || (e.status === 404 && !code)) return false;
  return e.status >= 400 && e.status < 500 && e.status !== 409 && e.status !== 429;
}

/** Erro do Stripe que é da nossa configuração (chave ou endpoint), não do cliente: vai para o log como erro. */
export function isOurStripeProblem(e: unknown): boolean {
  if (!(e instanceof StripeApiError)) return false;
  const code = e.code;
  return e.status === 401 || e.status === 403 || (e.status === 404 && !code);
}

/**
 * Corpo da cobrança fora da sessão (separado para o teste). Só cartão, como no Checkout que salvou o cartão: sem
 * `payment_method_types`, as formas de pagamento automáticas podem exigir redirecionamento, o que o Stripe recusa
 * numa cobrança `off_session` confirmada sem `return_url`.
 */
export function offSessionChargeForm(input: OffSessionChargeInput): URLSearchParams {
  const form = new URLSearchParams();
  form.set('amount', String(input.amountCents));
  form.set('currency', input.currency);
  form.set('customer', input.customerId);
  form.set('payment_method', input.paymentMethodId);
  form.set('payment_method_types[0]', 'card');
  form.set('off_session', 'true');
  form.set('confirm', 'true');
  form.set('description', input.description);
  form.set('metadata[recharge_attempt_id]', input.rechargeAttemptId);
  form.set('metadata[tenant_id]', input.tenantId);
  return form;
}

/**
 * Cobra a recarga automática no cartão salvo do cliente, fora da sessão. A chave de idempotência é a tentativa:
 * repetir não cobra duas vezes. O crédito não sai daqui: entra pelo webhook `payment_intent.succeeded`.
 */
export async function chargeOffSession(
  secretKey: string,
  input: OffSessionChargeInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ paymentIntentId: string; status: string }> {
  const pi = await stripeRequest<{ id: string; status: string }>(
    secretKey,
    'POST',
    '/payment_intents',
    fetchImpl,
    offSessionChargeForm(input),
    `cosmos-recharge-${input.rechargeAttemptId}`,
  );
  return { paymentIntentId: pi.id, status: pi.status };
}
