/**
 * Webhook do Stripe da assinatura das organizações (F4 #1638, doc 04 da plataforma):
 *
 *   POST /webhooks/stripe
 *
 * Fora de `/internal` pelo mesmo motivo do da Cosmos: é o Stripe que chama, e o proxy da VPS não expõe `/internal`.
 * Autenticado pela assinatura do Stripe (`Stripe-Signature`, segredo STRIPE_BILLING_WEBHOOK_SECRET; aceita uma lista
 * separada por vírgula para a troca do segredo). O corpo chega cru. A assinatura é lida no Stripe a cada evento (chave
 * STRIPE_SECRET_KEY), e o estado da marca só muda por `applyBillingStripeEvent`, uma vez por evento. Sem segredo ou
 * sem chave, responde 503 e o Stripe tenta de novo depois. Eventos a assinar no painel do Stripe:
 * `BILLING_STRIPE_EVENTS` (`@galaxie/billing`).
 */
import type { FastifyInstance } from 'fastify';
import {
  applyBillingStripeEvent,
  loadCatalog,
  parseStripeWebhookEvent,
  verifyStripeSignature,
  type Catalog,
  type FetchLike,
} from '@galaxie/billing';
import type { Database } from '@galaxie/db';

export const BILLING_STRIPE_WEBHOOK_PATH = '/webhooks/stripe';

/** Eventos de assinatura e fatura trazem itens e linhas: folga maior que a do Checkout da Cosmos. */
const BODY_LIMIT = 512 * 1024;

export interface BillingStripeOptions {
  db?: Database | undefined;
  /** Segredo(s) do endpoint no Stripe (`whsec_…`, separados por vírgula); ausente = 503. */
  webhookSecret?: string | undefined;
  /** Chave secreta do Stripe (lê a assinatura); ausente = 503. */
  secretKey?: string | undefined;
  /** Catálogo; padrão: `config/catalog`, carregado no primeiro evento. */
  catalog?: Pick<Catalog, 'plans' | 'capacity' | 'coverage'> | undefined;
  /** Invalida os direitos da marca no cache da API. */
  invalidate?: ((tenantId: string) => Promise<void>) | undefined;
  now?: (() => Date) | undefined;
  fetchImpl?: FetchLike | undefined;
}

export async function billingStripeRoutes(
  app: FastifyInstance,
  options: BillingStripeOptions,
): Promise<void> {
  let catalog = options.catalog;
  // só neste escopo: o JSON chega como texto, para a assinatura conferir o corpo exato
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string', bodyLimit: BODY_LIMIT },
    (_req, body, done) => done(null, body),
  );

  app.post(
    BILLING_STRIPE_WEBHOOK_PATH,
    // assinatura do Stripe no lugar da chave (auditoria de rotas em security.test.ts)
    { config: { public: true, signed: 'stripe' }, bodyLimit: BODY_LIMIT },
    async (request, reply) => {
      const secrets = (options.webhookSecret ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const secretKey = options.secretKey?.trim();
      if (!secrets.length || !secretKey || !options.db)
        return reply.code(503).send({ error: 'billing_stripe_unavailable' });
      const raw = typeof request.body === 'string' ? request.body : '';
      const header = request.headers['stripe-signature'];
      const now = options.now?.() ?? new Date();
      if (!verifyStripeSignature(raw, typeof header === 'string' ? header : undefined, secrets, now))
        return reply.code(401).send({ error: 'invalid_signature' });
      const event = parseStripeWebhookEvent(raw);
      if (!event) return reply.code(400).send({ error: 'invalid_event' });
      const result = await applyBillingStripeEvent(options.db, event, {
        secretKey,
        catalog: (catalog ??= loadCatalog()),
        now,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.invalidate ? { invalidate: options.invalidate } : {}),
      });
      request.log.info(
        {
          stripeEvent: event.id,
          type: event.type,
          outcome: result.outcome,
          subscription: result.subscriptionId,
          organization: result.organizationId,
          transitions: result.transitions,
        },
        'billing: evento do Stripe',
      );
      // 200 também para duplicado e ignorado: o Stripe só precisa saber que recebemos
      return reply.code(200).send({ received: true, outcome: result.outcome });
    },
  );
}
