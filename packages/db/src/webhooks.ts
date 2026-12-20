/**
 * Webhooks no portal do cliente (`/client/webhooks` da demo): cadastro, rotação do segredo, entregas, teste e
 * reenvio da DLQ. Toda função recebe o tenant da sessão e só toca nos endpoints dele, mesmo com um id conhecido.
 *
 * O worker (`apps/api/src/webhooks/worker.ts`) é quem entrega: o teste e o reenvio só põem entregas na fila, e a
 * checagem de destino (SSRF), a assinatura e as retentativas são as mesmas de uma mudança real.
 */
import { randomUUID } from 'node:crypto';
import { isEngageWebhookTopic, webhookTopic } from '@galaxie/contracts';
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import {
  PLANS_WITHOUT_REALTIME,
  TENANT_STATES_WITH_WEBHOOKS,
  tenant,
  webhookDelivery,
  webhookEndpoint,
  type WebhookDeliveryStatus,
  type WebhookFilters,
} from './schema/index.js';
import { publishChange, WEBHOOK_EVENT_ENTITY } from './change-feed.js';
import { generateWebhookSecret, type WebhookSecretBox } from './webhook-secret-box.js';

export { WEBHOOK_KEK_ENV, WebhookSecretBox, WebhookSecretError } from './webhook-secret-box.js';
export * from './webhooks-admin.js';
export {
  PLANS_WITHOUT_REALTIME,
  REALTIME_TOPICS,
  type RealtimeTopic,
  type WebhookFilters,
} from './schema/index.js';

/**
 * Campos que a reativação zera: a sequência de falhas e a marca do circuit breaker (#360). Desativar à mão mantém
 * o que já havia.
 */
export function webhookReactivation(active: boolean) {
  return active ? { failingSince: null, autoDisabledAt: null, autoDisabledReason: null } : {};
}
const REACTIVATE = webhookReactivation;

/**
 * Endpoints por tenant (ativos ou não): o padrão da faixa `core_data.webhooks` do `modules.yaml` (#1449). O limite que
 * vale é o dos direitos do tenant, que o chamador passa em `max`; sem ele, este padrão.
 */
export const MAX_WEBHOOKS_PER_TENANT = 5;

/** Tópico e evento das entregas de teste (`x-galaxie-event: webhook.test`); nunca sai de uma mudança real. */
export const WEBHOOK_TEST_TOPIC = 'webhook.test';

export class WebhookPortalError extends Error {
  constructor(
    readonly code: 'limit' | 'plan' | 'not_found' | 'no_kek',
    message: string,
  ) {
    super(message);
    this.name = 'WebhookPortalError';
  }
}

export interface TenantWebhook {
  id: string;
  url: string;
  description: string | null;
  topics: string[];
  filters: WebhookFilters;
  active: boolean;
  /** Desativado pelo circuit breaker (#360): quando e com qual erro. */
  autoDisabledAt: Date | null;
  autoDisabledReason: string | null;
  createdAt: Date;
  pending: number;
  dead: number;
  delivered24h: number;
  lastDeliveredAt: Date | null;
  lastFailureAt: Date | null;
  lastError: string | null;
}

export async function listTenantWebhooks(db: Database, tenantId: string): Promise<TenantWebhook[]> {
  const rows = await db.execute<{
    id: string;
    url: string;
    description: string | null;
    topics: string[];
    filters: WebhookFilters;
    active: boolean;
    auto_disabled_at: string | Date | null;
    auto_disabled_reason: string | null;
    created_at: string | Date;
    pending: number;
    dead: number;
    delivered_24h: number;
    last_delivered_at: string | Date | null;
    last_failure_at: string | Date | null;
    last_error: string | null;
  }>(sql`
    select e.id::text, e.url, e.description, e.topics, e.filters, e.active, e.auto_disabled_at,
           e.auto_disabled_reason, e.created_at,
           (select count(*)::int from api.webhook_delivery d where d.endpoint_id = e.id and d.status = 'pending')
             as pending,
           (select count(*)::int from api.webhook_delivery d where d.endpoint_id = e.id and d.status = 'dead') as dead,
           (select count(*)::int from api.webhook_delivery d
             where d.endpoint_id = e.id and d.status = 'delivered' and d.delivered_at > now() - interval '24 hours')
             as delivered_24h,
           (select max(d.delivered_at) from api.webhook_delivery d
             where d.endpoint_id = e.id and d.status = 'delivered') as last_delivered_at,
           f.last_attempt_at as last_failure_at, f.last_error
      from api.webhook_endpoint e
      left join lateral (select d.last_attempt_at, d.last_error from api.webhook_delivery d
                          where d.endpoint_id = e.id and d.status <> 'delivered' and d.last_error is not null
                          order by d.last_attempt_at desc nulls last limit 1) f on true
     where e.tenant_id = ${tenantId}
     order by e.created_at, e.id
  `);
  const date = (v: string | Date | null) => (v == null ? null : new Date(v));
  return rows.map((r) => ({
    id: r.id,
    url: r.url,
    description: r.description,
    topics: r.topics ?? [],
    filters: r.filters ?? {},
    active: r.active,
    autoDisabledAt: date(r.auto_disabled_at),
    autoDisabledReason: r.auto_disabled_reason,
    createdAt: new Date(r.created_at),
    pending: Number(r.pending),
    dead: Number(r.dead),
    delivered24h: Number(r.delivered_24h),
    lastDeliveredAt: date(r.last_delivered_at),
    lastFailureAt: date(r.last_failure_at),
    lastError: r.last_error,
  }));
}

export interface TenantWebhookDelivery {
  id: number;
  topic: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  responseCode: number | null;
  lastError: string | null;
  /** Duração da última tentativa (ms); null em entregas anteriores à medição. */
  durationMs: number | null;
  /** Começo do corpo da resposta da última tentativa com falha (até 300 caracteres). */
  responseExcerpt: string | null;
  createdAt: Date;
  lastAttemptAt: Date | null;
  deliveredAt: Date | null;
  nextRetryAt: Date;
}

/** Últimas entregas do endpoint (mais recentes primeiro); vazio se o endpoint não é do tenant. */
export async function listTenantWebhookDeliveries(
  db: Database,
  tenantId: string,
  endpointId: string,
  limit = 20,
): Promise<TenantWebhookDelivery[]> {
  return db
    .select({
      id: webhookDelivery.id,
      topic: webhookDelivery.topic,
      status: webhookDelivery.status,
      attempts: webhookDelivery.attempts,
      responseCode: webhookDelivery.responseCode,
      lastError: webhookDelivery.lastError,
      durationMs: webhookDelivery.durationMs,
      responseExcerpt: webhookDelivery.responseExcerpt,
      createdAt: webhookDelivery.createdAt,
      lastAttemptAt: webhookDelivery.lastAttemptAt,
      deliveredAt: webhookDelivery.deliveredAt,
      nextRetryAt: webhookDelivery.nextRetryAt,
    })
    .from(webhookDelivery)
    .innerJoin(webhookEndpoint, eq(webhookEndpoint.id, webhookDelivery.endpointId))
    .where(and(eq(webhookDelivery.endpointId, endpointId), eq(webhookEndpoint.tenantId, tenantId)))
    .orderBy(desc(webhookDelivery.id))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export interface TenantWebhookInput {
  /** Já validada pelo chamador (https, sem credenciais, sem IP privado). */
  url: string;
  /** Já validados pelo chamador contra o registro e os módulos do tenant. Vazio = todos os tópicos emitidos. */
  topics: string[];
  filters: WebhookFilters;
  description: string | null;
}

/**
 * Cadastra um endpoint do tenant e devolve o segredo (a única vez em que ele aparece). O segredo vai cifrado com a
 * KEK: sem ela, recusa. Trial não tem webhooks, e há um teto de endpoints por tenant.
 */
export async function createTenantWebhook(
  db: Database,
  tenantId: string,
  input: TenantWebhookInput,
  secrets: WebhookSecretBox,
  max = MAX_WEBHOOKS_PER_TENANT,
): Promise<{ id: string; secret: string }> {
  if (!secrets.configured) throw new WebhookPortalError('no_kek', 'WEBHOOK_SIGNING_SECRET não definida.');
  return db.transaction(async (tx) => {
    // trava o tenant: dois cadastros simultâneos não passam juntos do teto
    const [t] = await tx
      .select({ plan: tenant.plan })
      .from(tenant)
      .where(eq(tenant.id, tenantId))
      .for('update');
    if (!t) throw new WebhookPortalError('not_found', 'Tenant não encontrado.');
    if (PLANS_WITHOUT_REALTIME.includes(t.plan))
      throw new WebhookPortalError('plan', `O plano ${t.plan} não inclui webhooks.`);
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(webhookEndpoint)
      .where(eq(webhookEndpoint.tenantId, tenantId));
    if (Number(count?.n ?? 0) >= max)
      throw new WebhookPortalError('limit', `Limite de ${max} webhooks por tenant.`);
    const secret = generateWebhookSecret();
    // id antes do insert: ele entra como dado autenticado (AAD) na cifra do segredo
    const [gen] = await tx.execute<{ id: string }>(sql`select public.uuid_generate_v7()::text as id`);
    const id = gen!.id;
    await tx.insert(webhookEndpoint).values({
      id,
      tenantId,
      url: input.url,
      secret: secrets.seal(secret, id),
      topics: input.topics,
      filters: input.filters,
      description: input.description,
    });
    return { id, secret };
  });
}

/** Troca o segredo do endpoint (o antigo deixa de valer na hora). `null` se o endpoint não é do tenant. */
export async function rotateTenantWebhookSecret(
  db: Database,
  tenantId: string,
  endpointId: string,
  secrets: WebhookSecretBox,
): Promise<string | null> {
  if (!secrets.configured) throw new WebhookPortalError('no_kek', 'WEBHOOK_SIGNING_SECRET não definida.');
  const secret = generateWebhookSecret();
  const rows = await db
    .update(webhookEndpoint)
    .set({ secret: secrets.seal(secret, endpointId), updatedAt: new Date() })
    .where(and(eq(webhookEndpoint.id, endpointId), eq(webhookEndpoint.tenantId, tenantId)))
    .returning({ id: webhookEndpoint.id });
  return rows.length ? secret : null;
}

export async function setTenantWebhookActive(
  db: Database,
  tenantId: string,
  endpointId: string,
  active: boolean,
): Promise<boolean> {
  const rows = await db
    .update(webhookEndpoint)
    .set({ active, updatedAt: new Date(), ...REACTIVATE(active) })
    .where(and(eq(webhookEndpoint.id, endpointId), eq(webhookEndpoint.tenantId, tenantId)))
    .returning({ id: webhookEndpoint.id });
  return rows.length > 0;
}

/** Apaga o endpoint e o histórico de entregas dele (cascade). */
export async function deleteTenantWebhook(
  db: Database,
  tenantId: string,
  endpointId: string,
): Promise<boolean> {
  const rows = await db
    .delete(webhookEndpoint)
    .where(and(eq(webhookEndpoint.id, endpointId), eq(webhookEndpoint.tenantId, tenantId)))
    .returning({ id: webhookEndpoint.id });
  return rows.length > 0;
}

/**
 * Põe na fila uma entrega de teste (`webhook.test`), assinada e entregue pelo worker como qualquer outra. O
 * `change_id` é negativo: nunca colide com uma mudança real (ids do change feed são positivos). `null` se o
 * endpoint não é do tenant, está desativado, ou o tenant está suspenso ou sem tempo real no plano.
 */
export async function sendTenantWebhookTest(
  db: Database,
  tenantId: string,
  endpointId: string,
  now: Date = new Date(),
): Promise<number | null> {
  // as mesmas condições do worker: endpoint ativo, tenant em estado que entrega (active e past_due; em trial não há
  // webhooks, F3) e plano com tempo real (senão a entrega iria direto para a DLQ sem envio, e o painel diria que o
  // teste saiu)
  const [ep] = await db
    .select({ id: webhookEndpoint.id })
    .from(webhookEndpoint)
    .innerJoin(tenant, eq(tenant.id, webhookEndpoint.tenantId))
    .where(
      and(
        eq(webhookEndpoint.id, endpointId),
        eq(webhookEndpoint.tenantId, tenantId),
        eq(webhookEndpoint.active, true),
        inArray(tenant.state, [...TENANT_STATES_WITH_WEBHOOKS]),
        notInArray(tenant.plan, [...PLANS_WITHOUT_REALTIME]),
      ),
    );
  if (!ep) return null;
  const changeId = -now.getTime();
  const [row] = await db
    .insert(webhookDelivery)
    .values({
      endpointId,
      changeId,
      topic: WEBHOOK_TEST_TOPIC,
      payload: {
        id: String(changeId),
        topic: WEBHOOK_TEST_TOPIC,
        test: true,
        event_id: null,
        sport: null,
        competition_id: null,
        changed: [],
        data: {
          code: 'test_delivery',
          message:
            'Galaxie Sports test delivery. The signature is computed the same way as for a real change.',
        },
        occurred_at: now.toISOString(),
      },
    })
    .onConflictDoNothing()
    .returning({ id: webhookDelivery.id });
  return row?.id ?? null;
}

/** Recoloca na fila as entregas da DLQ do endpoint (tentativas zeradas). */
export async function replayTenantWebhookDead(
  db: Database,
  tenantId: string,
  endpointId: string,
): Promise<number> {
  const rows = await db.execute<{ id: number }>(sql`
    update api.webhook_delivery d
       set status = 'pending', attempts = 0, next_retry_at = now(), last_error = null
      from api.webhook_endpoint e
     where e.id = d.endpoint_id and e.tenant_id = ${tenantId} and d.endpoint_id = ${endpointId}
       and d.status = 'dead'
    returning d.id`);
  return rows.length;
}

export interface WebhookEventInput {
  tenantId: string;
  /** Tópico de engajamento do registro (`@galaxie/contracts`, webhook-topics.ts), ex.: `game.points.expiring`. */
  topic: string;
  /** O `data` do payload do tópico. Campo que o registro não declara é descartado pelo worker antes de sair. */
  data: Record<string, unknown>;
}

/**
 * Publica um evento de engajamento para os webhooks do tenant (#1023). Vai para o `ops.change_feed` como qualquer
 * mudança; o worker confere o tópico no registro, o módulo ligado no tenant e o schema do payload antes de
 * enfileirar. Aceita uma transação aberta: o evento só sai se o commit acontecer.
 *
 * Cada chamada é uma linha nova (entidade com id próprio): dois eventos do mesmo tópico na mesma transação não se
 * fundem, como aconteceria com `publishChange` na mesma entidade.
 */
export async function publishWebhookEvent(
  db: Pick<Database, 'execute'>,
  event: WebhookEventInput,
): Promise<number> {
  return publishChange(db, {
    topic: event.topic,
    entityType: WEBHOOK_EVENT_ENTITY,
    entityId: randomUUID(),
    payload: { tenant_id: event.tenantId, data: checkWebhookEventData(event.topic, event.data) },
  });
}

/**
 * Confere o evento no registro antes de ele entrar no change feed: tópico de engajamento conhecido e `data` no
 * schema dele. Devolve só os campos declarados, então dado pessoal passado por engano não fica gravado no change
 * feed (nem nos backups). Erro aqui é bug de quem chama: falha na hora, em vez de sumir no worker.
 */
export function checkWebhookEventData(topic: string, data: Record<string, unknown>): Record<string, unknown> {
  const def = webhookTopic(topic);
  if (!def || !isEngageWebhookTopic(topic))
    throw new Error(`publishWebhookEvent: ${topic} não é um tópico de engajamento do registro de webhooks.`);
  const parsed = def.payload.safeParse({ id: '0', topic, occurred_at: new Date(0).toISOString(), data });
  if (!parsed.success)
    throw new Error(`publishWebhookEvent: payload de ${topic} fora do schema: ${parsed.error.message}`);
  return (parsed.data as { data: Record<string, unknown> }).data;
}
