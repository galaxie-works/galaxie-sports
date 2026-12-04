import { signStripeBody } from '@galaxie/billing';
import type { Database } from '@galaxie/db';
import { describe, expect, it } from 'vitest';

import { buildServer } from '../server.js';
import { BILLING_STRIPE_WEBHOOK_PATH } from './billing-stripe.js';

const SECRET = 'whsec_assinatura_local';
const body = JSON.stringify({
  id: 'evt_1',
  type: 'customer.subscription.updated',
  data: { object: { id: 'sub_1' } },
});

const post = async (opts: { secret?: string; key?: string; signature?: string; payload?: string }) => {
  const app = buildServer({
    db: {} as Database,
    usage: false,
    entitlements: false,
    billingStripe: { webhookSecret: opts.secret ?? '', secretKey: opts.key ?? 'sk_test_x' },
  });
  await app.ready();
  const res = await app.inject({
    method: 'POST',
    url: BILLING_STRIPE_WEBHOOK_PATH,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...(opts.signature ? { 'stripe-signature': opts.signature } : {}),
    },
    payload: opts.payload ?? body,
  });
  await app.close();
  return res;
};

describe(`POST ${BILLING_STRIPE_WEBHOOK_PATH} (#1638)`, () => {
  it('sem o segredo ou sem a chave do Stripe responde 503 (o Stripe tenta de novo)', async () => {
    expect((await post({ signature: signStripeBody(body, SECRET) })).statusCode).toBe(503);
    expect(
      (await post({ secret: SECRET, key: ' ', signature: signStripeBody(body, SECRET) })).statusCode,
    ).toBe(503);
  });

  it('assinatura ausente, errada, vencida ou de corpo alterado responde 401', async () => {
    expect((await post({ secret: SECRET })).statusCode).toBe(401);
    expect((await post({ secret: SECRET, signature: signStripeBody(body, 'whsec_outro') })).statusCode).toBe(
      401,
    );
    const old = new Date(Date.now() - 3_600_000);
    expect((await post({ secret: SECRET, signature: signStripeBody(body, SECRET, old) })).statusCode).toBe(
      401,
    );
    const signed = signStripeBody(body, SECRET);
    expect(
      (await post({ secret: SECRET, signature: signed, payload: body.replace('evt_1', 'evt_2') })).statusCode,
    ).toBe(401);
  });

  it('aceita o segredo novo e o antigo durante a troca; corpo que não é evento responde 400', async () => {
    const payload = '{"oi":1}';
    expect(
      (await post({ secret: `whsec_antigo, ${SECRET}`, signature: signStripeBody(payload, SECRET), payload }))
        .statusCode,
    ).toBe(400);
  });
});
