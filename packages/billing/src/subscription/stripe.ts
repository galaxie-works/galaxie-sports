/**
 * O cliente do Stripe da plataforma, sem SDK: o da assinatura (F4 #1638) e, desde o #1706, também o da Cosmos
 * (`@galaxie/cosmos` reexporta daqui). Requisição `x-www-form-urlencoded` com a versão da API fixa e conferência da
 * assinatura do webhook. A chave secreta (STRIPE_SECRET_KEY) e os segredos dos webhooks (STRIPE_BILLING_WEBHOOK_SECRET,
 * STRIPE_WEBHOOK_SECRET) ficam só no servidor; o número do cartão nunca passa por aqui (o cliente paga na página do
 * Stripe).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const STRIPE_API = 'https://api.stripe.com/v1';

/** Versão fixa da API, a única do projeto: uma troca no painel do Stripe não muda o comportamento sem passar pelo código. */
export const STRIPE_API_VERSION = '2025-03-31.basil';

/** Janela aceita entre o carimbo da assinatura do webhook e agora (a mesma das bibliotecas do Stripe). */
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export class StripeApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'StripeApiError';
  }
}

export type FetchLike = typeof fetch;

/** Chamada ao Stripe: POST com formulário (e chave de idempotência, quando há) ou GET. */
export async function stripeCall<T>(
  secretKey: string,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: URLSearchParams; idempotencyKey?: string; fetchImpl?: FetchLike } = {},
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${STRIPE_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Stripe-Version': STRIPE_API_VERSION,
      ...(options.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    },
    ...(options.body ? { body: options.body } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as
    (T & { error?: { message?: string; code?: string } }) | null;
  if (!res.ok || !json)
    throw new StripeApiError(
      res.status,
      json?.error?.message ?? `Stripe respondeu ${res.status}`,
      json?.error?.code,
    );
  return json;
}

/**
 * Confere o cabeçalho `Stripe-Signature` (`t=<unix>,v1=<hmac>`): HMAC-SHA256 de `<t>.<corpo cru>` com o segredo do
 * endpoint, dentro da janela de tempo. Aceita mais de um segredo (troca do segredo sem perder evento).
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | undefined,
  secrets: string | readonly string[],
  now: Date = new Date(),
  toleranceSeconds = STRIPE_SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  const list = (typeof secrets === 'string' ? [secrets] : secrets).map((s) => s.trim()).filter(Boolean);
  if (!header || list.length === 0) return false;
  const parts = header.split(',').map((p) => p.trim().split('=') as [string, string | undefined]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k, v]) => k === 'v1' && v).map(([, v]) => v!);
  if (!Number.isInteger(t) || signatures.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - t) > toleranceSeconds) return false;
  return list.some((secret) => {
    const expected = Buffer.from(
      createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex'),
      'utf8',
    );
    return signatures.some((s) => {
      const got = Buffer.from(s, 'utf8');
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
  });
}

/** Assina um corpo como o Stripe assina (testes e ensaio local do webhook). */
export function signStripeBody(rawBody: string, secret: string, now: Date = new Date()): string {
  const t = Math.floor(now.getTime() / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;
}

/** Evento do webhook, só com o que a assinatura lê. */
export interface StripeWebhookEvent {
  id: string;
  type: string;
  data: {
    object: Record<string, unknown> & { id?: string; object?: string };
    /** Só em `*.updated`: os campos que mudaram, com o valor anterior. */
    previous_attributes?: Record<string, unknown>;
  };
}

/** Lê o corpo cru do webhook; formato inesperado → null (a rota responde 400). */
export function parseStripeWebhookEvent(rawBody: string): StripeWebhookEvent | null {
  try {
    const v = JSON.parse(rawBody) as Partial<StripeWebhookEvent>;
    if (
      typeof v.id !== 'string' ||
      typeof v.type !== 'string' ||
      typeof v.data?.object !== 'object' ||
      !v.data.object
    )
      return null;
    return v as StripeWebhookEvent;
  } catch {
    return null;
  }
}

/** Assinatura como o Stripe devolve, só com o que o espelho grava. */
export interface StripeSubscription {
  id: string;
  object?: 'subscription';
  customer: string;
  status: string;
  currency: string;
  cancel_at_period_end?: boolean;
  /** Agenda presa à assinatura (descida para o fim do ciclo, #1737; pacote de cobertura a sair, #1763). */
  schedule?: string | null;
  /** Mudança presa à espera do pagamento (`payment_behavior=pending_if_incomplete`); some quando paga ou expira. */
  pending_update?: { expires_at?: number } | null;
  canceled_at?: number | null;
  cancellation_details?: { reason?: string | null } | null;
  metadata?: Record<string, string> | null;
  items: {
    data: {
      id: string;
      quantity?: number;
      /** Na versão basil, o fim do ciclo é do item. */
      current_period_end?: number;
      price: { id: string; recurring?: { interval?: string } | null };
    }[];
  };
}

export const getSubscription = (secretKey: string, id: string, fetchImpl?: FetchLike) =>
  stripeCall<StripeSubscription>(secretKey, 'GET', `/subscriptions/${encodeURIComponent(id)}`, {
    ...(fetchImpl ? { fetchImpl } : {}),
  });
