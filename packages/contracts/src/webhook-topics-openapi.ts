/**
 * Seção `webhooks` do OpenAPI gerada do registro de tópicos (#1023): um tópico novo em `webhook-topics.ts` aparece
 * na documentação sem mais nada. Cada entrada é o POST que a Galaxie faz na URL cadastrada pelo cliente.
 */
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { WEBHOOK_TOPICS, type WebhookTopicDef } from './webhook-topics.js';

const HEADERS =
  'Headers: `x-galaxie-event` (the topic), `x-galaxie-delivery` (delivery ID, the same across retries), ' +
  '`x-galaxie-attempt` and `x-galaxie-signature` (`t=<unix>,v1=<HMAC-SHA256 of "<t>.<body>">`). Respond ' +
  'with 2xx within 10 s; otherwise the delivery is retried with exponential backoff and moves to the ' +
  'failure queue after 10 attempts.';

function describe(def: WebhookTopicDef): string {
  const modules = def.modules.map((m) => `\`${m}\``).join(', ');
  const gate =
    def.modules.length > 1
      ? `Available with any of these modules enabled: ${modules}.`
      : `Available with the ${modules} module enabled.`;
  const soon =
    def.status === 'planned'
      ? ' **Coming soon:** documented, not emitted yet and cannot be subscribed to.'
      : '';
  return `${def.description} ${gate}${soon}\n\n${HEADERS}`;
}

export function webhookPaths(): ZodOpenApiPathsObject {
  return Object.fromEntries(
    WEBHOOK_TOPICS.map((def) => [
      def.topic,
      {
        post: {
          operationId: `webhook_${def.topic.replace(/\./g, '_')}`,
          summary: def.label.en,
          description: describe(def),
          tags: ['Real time'],
          security: [],
          requestBody: { required: true, content: { 'application/json': { schema: def.payload } } },
          responses: { '200': { description: 'Received (any 2xx works).' } },
        },
      },
    ]),
  );
}
