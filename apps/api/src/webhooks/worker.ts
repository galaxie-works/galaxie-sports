import { entitlements, loadCatalog, type Catalog } from '@galaxie/billing';
import { withoutClosedModules } from '../auth/authenticator.js';
import { memoResolver } from '../auth/entitlements.js';
import { competitionCoverageIndex, type CompetitionCoverageIndex } from '../data-coverage/scope.js';
import { and, asc, eq, gt, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import {
  CHANGE_FEED_CHANNEL,
  changeFeed,
  tenant,
  webhookCursor,
  webhookDelivery,
  webhookEndpoint,
  PLANS_WITHOUT_REALTIME,
  TENANT_STATES_WITH_WEBHOOKS,
  readWebhookControls,
  sealWebhookSecrets,
  reportWebhookWorker,
  WEBHOOK_CONTROLS_REFRESH_MS,
  type ApiModule,
  type ApiPlan,
  type Database,
} from '@galaxie/db';
import type { ChangeTopic } from '@galaxie/contracts';
import { webhookTopic, webhookTopicEnabled } from '@galaxie/contracts';
import {
  isChangeTopic,
  scopeChange,
  TOPIC_MODULE,
  toRealtimeChange,
  topicsForTenant,
  type ChangeFilter,
  type TenantScope,
} from '../realtime/changes.js';
import { GapCursor } from '../realtime/gap-cursor.js';
import { engageEventMatches, toEngageWebhook, type EngageEndpointScope } from './engage-events.js';
import { WebhookSecretBox } from './secret-box.js';
import { SIGNATURE_HEADER, signWebhook } from './signature.js';
import { postWebhookResponse, type WebhookPost, type WebhookResponse } from './transport.js';

interface Logger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

export interface WebhookWorkerOptions {
  /** Tentativas até a entrega ir para a DLQ (`dead`). Padrão 10. */
  maxAttempts?: number;
  /** Atraso da 1ª retentativa; dobra a cada falha (±20% de jitter). Padrão 10 s. */
  baseDelayMs?: number;
  /** Teto do atraso entre tentativas. Padrão 1 h. */
  maxDelayMs?: number;
  /** Timeout de cada POST. Padrão 10 s. */
  timeoutMs?: number;
  /** Entregas reivindicadas por ciclo. Padrão 50. */
  batchSize?: number;
  /** POSTs simultâneos. Padrão 10. */
  concurrency?: number;
  /** Varredura além do NOTIFY. Padrão 1 s. */
  pollIntervalMs?: number;
  gapTimeoutMs?: number;
  listen?: boolean;
  /** Nome do cursor em api.webhook_cursor. Padrão `default`. */
  cursorName?: string;
  /** KEK dos segredos (padrão: `WEBHOOK_SIGNING_SECRET` do ambiente). Legados em texto puro valem sem ela. */
  secrets?: WebhookSecretBox;
  /**
   * Entrega em rede privada/loopback (WEBHOOK_ALLOW_PRIVATE_TARGETS; só desenvolvimento e testes). Padrão
   * false: destino que resolve para IP privado, link-local (metadata) ou reservado falha a tentativa.
   */
  allowPrivateTargets?: boolean;
  /**
   * Relê os controles de Ajustes → Webhooks (pausa geral e recusa de texto puro) e relata o estado em
   * ops.runtime_env, neste intervalo. Padrão 15 s; `false` desliga (testes que não querem o painel).
   */
  controlsRefreshMs?: number | false;
  /**
   * Competições da cobertura do tenant (#1763), só para quem tem cobertura definida; null = todas. Padrão: direitos
   * pelo catálogo (`@galaxie/billing`) e o índice de competições, com memória de 60 s por tenant.
   */
  coveredCompetitions?: (tenantId: string) => Promise<ReadonlySet<string> | null>;
  /**
   * Módulos dos direitos do tenant (#1137, #2001): os mesmos que valem na API e no SSE (`withEntitlements`), sempre
   * sem os módulos fechados. null = sem direitos resolvidos (valem as colunas do tenant). Padrão: direitos pelo
   * catálogo (`@galaxie/billing`), com memória de 5 s por tenant.
   */
  tenantModules?: (tenantId: string) => Promise<readonly ApiModule[] | null>;
  /**
   * Circuit breaker (#360): o endpoint que passa este tempo só falhando (nenhuma entrega com sucesso desde a
   * primeira falha, e pelo menos `breakerMinDead` entregas na DLQ) é desativado, com o motivo no portal do cliente. Padrão 24 h; 0 desliga. Falha nossa (segredo
   * que não abre sem a KEK) não conta.
   */
  breakerAfterMs?: number;
  /**
   * Entregas que esgotaram as tentativas (DLQ) desde o início da sequência, no mínimo, para o breaker desativar:
   * um endpoint sem tráfego que falhou uma vez há dias não cai na primeira falha seguinte. Padrão 3.
   */
  breakerMinDead?: number;
  /**
   * Rate limit por endpoint (#360): entregas por minuto por endpoint, neste worker. Acima disso, a entrega espera a
   * próxima janela sem gastar tentativa. Padrão 600; 0 desliga.
   */
  endpointRatePerMinute?: number;
  /**
   * Carência depois da subida antes de cifrar os segredos legados (#360): a troca lado a lado termina e o worker
   * antigo sai antes. Padrão 2 min.
   */
  sealDelayMs?: number;
  /** Env para o padrão da recusa de texto puro quando o painel não grava nada (padrão: process.env). */
  env?: NodeJS.ProcessEnv;
  /**
   * Transporte do POST (padrão: postWebhookResponse, com a checagem de destino no socket). Pode devolver só o
   * status, ou o status com o trecho do corpo em falha.
   */
  post?: (url: string, post: WebhookPost) => Promise<number | WebhookResponse>;
  logger?: Logger;
}

export interface DeliveryStats {
  delivered: number;
  failed: number;
  dead: number;
  /** Adiadas pelo rate limit do endpoint (sem tentativa). */
  deferred: number;
}

const BATCH = 500;
/** Teto de espera pelos direitos de um tenant no lote (#2001): passou disso, valem as colunas. */
const RIGHTS_TIMEOUT_MS = 1_000;
/** Tenants resolvidos ao mesmo tempo (o pool do worker tem 5 conexões, uma presa na transação do cursor). */
const RIGHTS_PARALLEL = 2;
/** Carência da subida antes de cifrar os segredos legados (`sealDelayMs`). */
const WEBHOOK_SEAL_DELAY_MS = 120_000;
const USER_AGENT = 'galaxie-sports-webhooks/0.1';

type ClaimedDelivery = {
  id: string;
  endpoint_id: string;
  change_id: string;
  topic: string;
  payload: unknown;
  attempts: number;
  url: string;
  secret: string;
  active: boolean;
  /** `api.tenant.state` na hora da reivindicação (F3): só trial, active e past_due recebem. */
  tenant_state: string;
  tenant_plan: ApiPlan;
  tenant_id: string;
  tenant_slug: string;
};

/**
 * O tópico ainda está no contrato do tenant (#2016)? Data topics pelo módulo do tópico (`TOPIC_MODULE`), os de
 * engajamento pelos módulos do registro. Tópico desconhecido passa: o enfileiramento já o filtrou.
 */
export function topicAllowed(topic: string, modules: readonly string[]): boolean {
  if (isChangeTopic(topic)) return modules.includes(TOPIC_MODULE[topic]);
  const def = webhookTopic(topic);
  return def ? webhookTopicEnabled(def, modules) : true;
}

/** Atraso exponencial com jitter de ±20%. */
export function retryDelayMs(attempt: number, baseMs: number, maxMs: number, random = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp * (0.8 + 0.4 * random()));
}

/**
 * Worker de webhooks (entrypoint `pnpm --filter @galaxie/api webhooks:worker`), separado da API para
 * que entregas lentas nunca disputem recursos com as requisições.
 *
 * 1. **Enfileira**: lê `ops.change_feed` (NOTIFY + varredura, cursor em `api.webhook_cursor`) e cria
 *    uma `api.webhook_delivery` por mudança × endpoint compatível (tópicos, filtros e contrato do
 *    tenant). Idempotente (único por endpoint × mudança); só um worker enfileira por vez
 *    (`FOR UPDATE SKIP LOCKED` no cursor).
 * 2. **Entrega**: reivindica entregas vencidas (`FOR UPDATE SKIP LOCKED` + lease), faz o POST assinado
 *    e registra o resultado. Falha → retentativa exponencial; após `maxAttempts`, `dead` (DLQ).
 */

/**
 * Motivo gravado em `webhook_delivery.last_error` quando a entrega vai para a DLQ sem envio (#2004): o cliente lê esse
 * campo no painel e na API, então vai um código estável seguido de uma frase em inglês, como os erros da API.
 */
export const DELIVERY_SKIPPED = {
  endpointDisabled: 'endpoint_disabled: the endpoint is disabled',
  tenantSuspended: 'tenant_suspended: the account is suspended',
  tenantTrial: 'tenant_trial: webhooks are not available during the trial',
  tenantInactive: (state: string) => `tenant_inactive: the account has no access (state ${state})`,
  planWithoutWebhooks: 'plan_without_webhooks: the plan does not include webhooks',
  moduleNotInPlan: (topic: string) =>
    `module_not_in_plan: the plan no longer includes the module of ${topic}`,
} as const;

/** Falha nossa ao abrir o segredo do endpoint (#2004): o detalhe interno fica no log, não no `last_error`. */
export const SECRET_UNAVAILABLE =
  'secret_unavailable: the endpoint secret could not be read on our side; this is not a failure of your endpoint';

export class WebhookWorker {
  private cursor: GapCursor | undefined;
  private timer: NodeJS.Timeout | undefined;
  private controlsTimer: NodeJS.Timeout | undefined;
  /** Todos os segredos cifrados (`sealLegacySecrets`): a recusa de texto puro vale por padrão. */
  private allSealed = false;
  private startedAt = 0;
  /** Pausa geral (Ajustes → Webhooks): enfileira, mas não entrega. */
  private paused = false;
  private unlisten: (() => Promise<void>) | undefined;
  private running: Promise<void> | undefined;
  private pending = false;
  private stopped = true;
  private readonly post: NonNullable<WebhookWorkerOptions['post']>;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private readonly cursorName: string;
  private readonly secrets: WebhookSecretBox;
  private readonly breakerAfterMs: number;
  private readonly breakerMinDead: number;
  private readonly endpointRatePerMinute: number;
  /** Janela do rate limit por endpoint (memória deste worker). */
  private readonly rateWindows = new Map<string, { start: number; count: number }>();

  private readonly coverageMemo = new Map<string, { at: number; value: ReadonlySet<string> | null }>();
  private coverageIndex: CompetitionCoverageIndex | null = null;
  /**
   * Módulos dos direitos do tenant (#2001), com a memória curta e o teto de espera da API (`memoResolver`: 5 s e
   * `RIGHTS_TIMEOUT_MS`): mudança de plano, módulos ou exceções vale em segundos, e uma consulta lenta não segura a
   * transação do cursor. Falha ou demora = null (valem as colunas, fail-open como a API), guardada pelo mesmo prazo.
   */
  private readonly rights = memoResolver(
    (tenantId) =>
      this.options.tenantModules
        ? this.options
            .tenantModules(tenantId)
            .then((modules) => (modules ? { modules: [...modules], features: [] } : null))
        : entitlements({ db: this.db, catalog: (this.catalog ??= loadCatalog()) }, tenantId),
    { timeoutMs: RIGHTS_TIMEOUT_MS },
  );

  private async modulesFor(tenantId: string): Promise<readonly ApiModule[] | null> {
    try {
      return (await this.rights.resolve(tenantId))?.modules ?? null;
    } catch (err) {
      this.options.logger?.warn({ err, tenantId }, 'webhooks: direitos do tenant indisponíveis');
      return null;
    }
  }

  /**
   * Módulos do tenant na hora de entregar (#2016): o payload foi congelado no enfileiramento, e o tenant pode ter
   * perdido o módulo desde então (retentativas duram horas). Só a resposta dos direitos vale aqui: sem ela (erro ou
   * demora), null e a entrega segue. Cair para as colunas mataria na DLQ uma entrega válida de módulo dado por
   * exceção do acordo (`module_grant`), que as colunas não têm. Os módulos fechados nunca valem.
   */
  private async currentModules(d: ClaimedDelivery): Promise<readonly ApiModule[] | null> {
    const modules = await this.modulesFor(d.tenant_id);
    return modules ? withoutClosedModules(modules, d.tenant_slug, 'secret') : null;
  }

  /** Competições cobertas do tenant (#1763), com memória curta; falha = todas (fail-open, como os direitos na API). */
  private async coveredFor(tenantId: string): Promise<ReadonlySet<string> | null> {
    const hit = this.coverageMemo.get(tenantId);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    let value: ReadonlySet<string> | null = null;
    try {
      if (this.options.coveredCompetitions) value = await this.options.coveredCompetitions(tenantId);
      else {
        const catalog = (this.catalog ??= loadCatalog());
        const ent = await entitlements({ db: this.db, catalog }, tenantId);
        this.coverageIndex ??= competitionCoverageIndex(this.db, { catalog });
        value = ent ? await this.coverageIndex.idsFor(ent.coverage) : null;
      }
    } catch (err) {
      this.options.logger?.warn({ err, tenantId }, 'webhooks: cobertura do tenant indisponível');
    }
    if (this.coverageMemo.size > 10_000) this.coverageMemo.clear();
    this.coverageMemo.set(tenantId, { at: Date.now(), value });
    return value;
  }
  private catalog: Catalog | null = null;

  constructor(
    private readonly db: Database,
    private readonly options: WebhookWorkerOptions = {},
  ) {
    this.post = options.post ?? postWebhookResponse;
    this.maxAttempts = options.maxAttempts ?? 10;
    this.baseDelayMs = options.baseDelayMs ?? 10_000;
    this.maxDelayMs = options.maxDelayMs ?? 3_600_000;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.batchSize = options.batchSize ?? 50;
    this.concurrency = options.concurrency ?? 10;
    this.cursorName = options.cursorName ?? 'default';
    this.secrets = options.secrets ?? WebhookSecretBox.fromEnv();
    this.breakerAfterMs = options.breakerAfterMs ?? 24 * 3_600_000;
    this.breakerMinDead = options.breakerMinDead ?? 3;
    this.endpointRatePerMinute = options.endpointRatePerMinute ?? 600;
  }

  async start(): Promise<void> {
    this.stopped = false;
    if (this.options.listen !== false) {
      const sub = await this.db.$client.listen(CHANGE_FEED_CHANNEL, () => void this.tick());
      this.unlisten = () => sub.unlisten();
    }
    const refreshMs = this.options.controlsRefreshMs ?? WEBHOOK_CONTROLS_REFRESH_MS;
    this.startedAt = Date.now();
    if (refreshMs !== false) {
      await this.refreshControls();
      this.controlsTimer = setInterval(() => void this.refreshControls(), refreshMs);
    }
    this.timer = setInterval(() => void this.tick(), this.options.pollIntervalMs ?? 1_000);
    await this.tick();
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Com a KEK: cifra os segredos legados em texto puro e recifra os de uma KEK antiga (o mesmo botão de Ajustes →
   * Webhooks, idempotente). Tudo cifrado, a recusa de texto puro passa a valer por padrão (#360): ligar os webhooks na
   * produção não depende de ninguém lembrar de um passo manual. Roda pela rodada de controles depois de
   * `sealDelayMs` da subida (na troca lado a lado, o worker antigo, que pode não ter a KEK nova, ainda entrega nesse
   * intervalo) e de novo a cada rodada enquanto alguma linha falhar.
   */
  async sealLegacySecrets(): Promise<void> {
    if (!this.secrets.configured) return;
    try {
      const r = await sealWebhookSecrets(this.db, this.secrets);
      this.allSealed = r.failed.length === 0;
      if (r.sealed || r.failed.length)
        this.options.logger?.[r.failed.length ? 'warn' : 'info'](
          { sealed: r.sealed, total: r.total, failed: r.failed },
          'webhooks: segredos legados cifrados na subida',
        );
    } catch (err) {
      this.allSealed = false;
      this.options.logger?.warn({ err }, 'webhooks: falha ao cifrar os segredos legados na subida');
    }
  }

  /** Aplica os controles do painel e relata o que vale aqui (também é o sinal de vida do worker no painel). */
  async refreshControls(): Promise<void> {
    try {
      // cifra os legados depois da carência da subida (o worker antigo da troca lado a lado já saiu) e tenta de novo
      // a cada rodada enquanto alguma linha falhar
      if (
        this.secrets.configured &&
        !this.allSealed &&
        Date.now() - this.startedAt >= (this.options.sealDelayMs ?? WEBHOOK_SEAL_DELAY_MS)
      )
        await this.sealLegacySecrets();
      const controls = await readWebhookControls(this.db, this.options.env ?? process.env, {
        rejectByDefault: this.secrets.configured && this.allSealed,
      });
      const paused = !controls.deliveryEnabled;
      if (paused !== this.paused)
        this.options.logger?.info(
          { paused },
          paused ? 'webhooks: entregas pausadas no painel' : 'webhooks: entregas religadas',
        );
      if (controls.rejectPlaintext !== this.secrets.rejectsPlaintext)
        this.options.logger?.info(
          { rejectPlaintext: controls.rejectPlaintext },
          'webhooks: recusa de segredo em texto puro mudou',
        );
      this.paused = paused;
      this.secrets.setRejectPlaintext(controls.rejectPlaintext);
      await reportWebhookWorker(this.db, {
        kekConfigured: this.secrets.configured,
        rejectPlaintext: controls.rejectPlaintext,
        deliveryEnabled: controls.deliveryEnabled,
      });
    } catch (err) {
      this.options.logger?.warn(
        { err },
        'webhooks: falha ao ler os controles do painel (seguindo com os anteriores)',
      );
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.controlsTimer) clearInterval(this.controlsTimer);
    await this.unlisten?.().catch(() => {});
    await this.running;
  }

  /** Um ciclo (enfileirar + entregar); chamadas concorrentes são coalescidas. */
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.pending = true;
      return this.running;
    }
    this.running = this.cycle()
      .catch((err) => this.options.logger?.warn({ err }, 'webhooks: falha no ciclo'))
      .finally(() => {
        this.running = undefined;
        if (this.pending && !this.stopped) {
          this.pending = false;
          void this.tick();
        }
      });
    return this.running;
  }

  /** Espera o ciclo em andamento e os coalescidos atrás dele (testes e desligamento). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  private async cycle(): Promise<void> {
    await this.enqueue();
    // pausa: as entregas ficam na fila (pending) e saem quando religar; nenhuma tentativa conta nem vai à DLQ
    if (this.paused) return;
    for (;;) {
      const stats = await this.deliverDue();
      // a pausa pode chegar no meio de um backlog grande: só o lote já reivindicado termina
      if (
        stats.delivered + stats.failed + stats.dead + stats.deferred < this.batchSize ||
        this.stopped ||
        this.paused
      )
        return;
    }
  }

  /** Transforma mudanças novas do change feed em entregas. Devolve quantas entregas criou. */
  async enqueue(): Promise<number> {
    return this.db.transaction(async (tx) => {
      // primeiro uso: começa do fim do change feed (webhooks não reenviam o histórico)
      await tx
        .insert(webhookCursor)
        .values({
          name: this.cursorName,
          lastChangeId: sql`coalesce((select max(id) from ops.change_feed), 0)`,
        })
        .onConflictDoNothing();
      const [state] = await tx
        .select()
        .from(webhookCursor)
        .where(eq(webhookCursor.name, this.cursorName))
        .for('update', { skipLocked: true });
      if (!state) return 0; // outro worker está enfileirando
      if (!this.cursor || state.lastChangeId > this.cursor.floor)
        this.cursor = new GapCursor(state.lastChangeId, {
          ...(this.options.gapTimeoutMs != null ? { gapTimeoutMs: this.options.gapTimeoutMs } : {}),
          onAbandon: (gap) =>
            this.options.logger?.warn({ gap }, 'webhooks: lacuna do change feed abandonada'),
        });
      const cursor = this.cursor;

      // Os endpoints são lidos DEPOIS de cada lote do change feed, nunca antes. Em READ COMMITTED cada
      // comando tem o seu snapshot: lidos antes, um endpoint commitado entre as duas leituras ficava de fora
      // e as mudanças commitadas logo depois dele (já visíveis no lote) eram consumidas sem entrega — o
      // cursor avança sobre elas e a perda é definitiva. Lidos depois, todo endpoint commitado antes de uma
      // mudança visível no lote está visível.
      const loadEndpoints = async () => {
        const list = (
          await tx
            .select({ endpoint: webhookEndpoint, tenant })
            .from(webhookEndpoint)
            .innerJoin(tenant, eq(tenant.id, webhookEndpoint.tenantId))
            .where(
              and(
                eq(webhookEndpoint.active, true),
                // estado do tenant (F3): entrega em active e past_due (trial tem SSE, não webhooks: doc 02)
                inArray(tenant.state, [...TENANT_STATES_WITH_WEBHOOKS]),
                // plano trial (legado): sem webhooks (docs/politica-de-chaves.md §3)
                notInArray(tenant.plan, [...PLANS_WITHOUT_REALTIME]),
              ),
            )
        ).map(({ endpoint, tenant: t }) => ({ endpoint, t }));
        // módulos efetivos (#2001): os dos direitos (exceções do acordo) e nunca os fechados, como na API e no SSE
        const tenants = [...new Map(list.map(({ t }) => [t.id, t])).values()];
        const modulesOf = new Map<string, readonly ApiModule[]>();
        for (let i = 0; i < tenants.length; i += RIGHTS_PARALLEL)
          await Promise.all(
            tenants.slice(i, i + RIGHTS_PARALLEL).map(async (t) => {
              const modules = (await this.modulesFor(t.id)) ?? t.modules;
              modulesOf.set(t.id, withoutClosedModules(modules, t.slug, 'secret'));
            }),
          );
        const endpoints = list.map(({ endpoint, t }) => {
          const modules = modulesOf.get(t.id)!;
          const scope: TenantScope = { modules, markets: t.markets, sports: t.sports };
          // os tópicos de dados marcados (os de engajamento são vistos por engageEventMatches)
          const filter: ChangeFilter = {
            topics: new Set<string>(
              endpoint.topics.length ? endpoint.topics : topicsForTenant(scope),
            ) as Set<ChangeTopic>,
            events: new Set(endpoint.filters.events ?? []),
            competitions: new Set(endpoint.filters.competitions ?? []),
            sports: new Set(endpoint.filters.sports ?? []),
          };
          const engage: EngageEndpointScope = {
            tenantId: t.id,
            modules,
            topics: endpoint.topics,
          };
          return {
            id: endpoint.id,
            scope,
            filter,
            engage,
            // cobertura por pacotes (#1763): só quem tem cobertura definida passa pelo resolvedor
            coverage: t.coverage === null ? null : t.id,
            covered: null as ReadonlySet<string> | null,
          };
        });
        for (const ep of endpoints) if (ep.coverage) ep.covered = await this.coveredFor(ep.coverage);
        return endpoints;
      };

      let created = 0;
      for (;;) {
        const seen = cursor.seenIds;
        const rows = await tx
          .select()
          .from(changeFeed)
          .where(
            and(gt(changeFeed.id, cursor.floor), seen.length ? notInArray(changeFeed.id, seen) : undefined),
          )
          .orderBy(asc(changeFeed.id))
          .limit(BATCH);
        const endpoints = rows.length ? await loadEndpoints() : [];
        const deliveries = [];
        for (const row of rows) {
          const event = toEngageWebhook(row);
          if (event && 'invalid' in event) {
            this.options.logger?.warn(
              { changeId: row.id, topic: row.topic, reason: event.invalid },
              'webhooks: evento de engajamento fora do schema do registro (não enfileirado)',
            );
            continue;
          }
          if (event) {
            for (const ep of endpoints)
              if (engageEventMatches(event, ep.engage))
                deliveries.push({
                  endpointId: ep.id,
                  changeId: row.id,
                  topic: row.topic,
                  payload: event.body,
                });
            continue;
          }
          const change = toRealtimeChange(row);
          if (!change) continue;
          for (const ep of endpoints) {
            const scoped = scopeChange(change, ep.filter, ep.scope, ep.covered);
            if (scoped)
              deliveries.push({ endpointId: ep.id, changeId: row.id, topic: scoped.topic, payload: scoped });
          }
        }
        if (deliveries.length) {
          const inserted = await tx
            .insert(webhookDelivery)
            .values(deliveries)
            .onConflictDoNothing()
            .returning({ id: webhookDelivery.id });
          created += inserted.length;
        }
        cursor.mark(rows.map((r) => r.id));
        if (rows.length < BATCH) break;
      }
      cursor.advance();
      await tx
        .update(webhookCursor)
        .set({ lastChangeId: cursor.floor, updatedAt: new Date() })
        .where(eq(webhookCursor.name, this.cursorName));
      return created;
    });
  }

  /** Entrega o lote de entregas vencidas. */
  async deliverDue(): Promise<DeliveryStats> {
    const leaseSec = Math.ceil(this.timeoutMs / 1000) + 30;
    // endpoints com a janela do rate limit cheia ficam fora da reivindicação: o backlog deles espera sem ser tocado
    const throttled = this.throttledEndpoints();
    const skip = throttled.length
      ? sql`and endpoint_id not in (${sql.join(
          throttled.map((t) => sql`${t}::uuid`),
          sql`, `,
        )})`
      : sql``;
    // reivindica com lease: se o worker morrer no meio, a entrega volta a vencer sozinha
    const claimed = await this.db.execute<ClaimedDelivery>(sql`
      update api.webhook_delivery d
         set next_retry_at = now() + make_interval(secs => ${leaseSec})
        from api.webhook_endpoint e
        join api.tenant t on t.id = e.tenant_id
       where e.id = d.endpoint_id
         and d.id in (
           select id from api.webhook_delivery
            where status = 'pending' and next_retry_at <= now()
              ${skip}
            order by next_retry_at, id
            limit ${this.batchSize}
            for update skip locked)
      returning d.id::text, d.endpoint_id, d.change_id::text, d.topic, d.payload, d.attempts,
                e.url, e.secret, e.active, t.state::text as tenant_state, t.plan::text as tenant_plan,
                t.id::text as tenant_id, t.slug as tenant_slug`);
    const stats: DeliveryStats = { delivered: 0, failed: 0, dead: 0, deferred: 0 };
    // o que passa do teto dentro do lote volta à fila de uma vez, sem gastar tentativa; a próxima reivindicação já
    // deixa o endpoint de fora até a janela virar
    const queue: ClaimedDelivery[] = [];
    const over: number[] = [];
    for (const d of claimed) {
      if (this.rateWait(d.endpoint_id) > 0) over.push(Number(d.id));
      else queue.push(d);
    }
    if (over.length) {
      await this.db
        .update(webhookDelivery)
        .set({ nextRetryAt: new Date() })
        .where(inArray(webhookDelivery.id, over));
      stats.deferred += over.length;
    }
    // módulos de cada tenant do lote (#2016), uma vez por tenant e com o mesmo teto de paralelismo do enfileiramento
    const modulesOf = new Map<string, readonly ApiModule[] | null>();
    const tenants = [...new Map(queue.map((d) => [d.tenant_id, d])).values()];
    for (let i = 0; i < tenants.length; i += RIGHTS_PARALLEL)
      await Promise.all(
        tenants.slice(i, i + RIGHTS_PARALLEL).map(async (d) => {
          modulesOf.set(d.tenant_id, await this.currentModules(d));
        }),
      );
    const work = async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        const outcome = await this.deliver(d, modulesOf.get(d.tenant_id) ?? null);
        stats[outcome] += 1;
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, queue.length) }, work));
    return stats;
  }

  /** Endpoints com a janela do rate limit cheia agora (ficam fora da próxima reivindicação). */
  private throttledEndpoints(now = Date.now()): string[] {
    if (this.endpointRatePerMinute <= 0) return [];
    const out: string[] = [];
    for (const [id, w] of this.rateWindows)
      if (now - w.start < 60_000 && w.count >= this.endpointRatePerMinute) out.push(id);
    return out;
  }

  /**
   * Conta a entrega na janela de um minuto do endpoint. `0` se cabe; senão, quantos ms faltam para a próxima
   * janela.
   */
  private rateWait(endpointId: string, now = Date.now()): number {
    if (this.endpointRatePerMinute <= 0) return 0;
    const w = this.rateWindows.get(endpointId);
    if (!w || now - w.start >= 60_000) {
      this.rateWindows.set(endpointId, { start: now, count: 1 });
      // não deixa o mapa crescer sem limite com endpoints que somem
      if (this.rateWindows.size > 10_000)
        for (const [k, v] of this.rateWindows) if (now - v.start >= 60_000) this.rateWindows.delete(k);
      return 0;
    }
    if (w.count < this.endpointRatePerMinute) {
      w.count += 1;
      return 0;
    }
    return w.start + 60_000 - now;
  }

  /**
   * Registra a falha no endpoint e, se ele já falha há mais que `breakerAfterMs`, desativa (circuit breaker).
   * Num comando só: o SET lê os valores antigos, então a primeira falha só marca o início da sequência.
   */
  private async recordFailure(endpointId: string, error: string): Promise<boolean> {
    const afterSec = Math.floor(this.breakerAfterMs / 1000);
    const trip =
      afterSec > 0
        ? sql`(e.active and e.failing_since is not null
             and e.failing_since < now() - make_interval(secs => ${afterSec})
             and (select count(*) from api.webhook_delivery d
                   where d.endpoint_id = e.id and d.status = 'dead'
                     and d.last_attempt_at >= e.failing_since
                     -- morta por falha nossa (segredo que não abre sem a KEK) não conta
                     and coalesce(d.last_error, '') not like 'WebhookSecretError%') >= ${this.breakerMinDead})`
        : sql`false`;
    const reason = error.slice(0, 500);
    const [row] = await this.db.execute<{ tripped: boolean }>(sql`
      update api.webhook_endpoint e
         set failing_since = coalesce(e.failing_since, now()),
             active = case when ${trip} then false else e.active end,
             auto_disabled_at = case when ${trip} then now() else e.auto_disabled_at end,
             auto_disabled_reason = case when ${trip} then ${reason} else e.auto_disabled_reason end,
             updated_at = case when ${trip} then now() else e.updated_at end
       where e.id = ${endpointId}
      returning coalesce(e.auto_disabled_at = now(), false) as tripped`);
    // RETURNING lê a linha nova: desativado agora = auto_disabled_at gravado neste comando (now() é o da transação)
    const tripped = row?.tripped === true;
    if (tripped)
      this.options.logger?.warn(
        { endpoint: endpointId, error: reason, afterHours: this.breakerAfterMs / 3_600_000 },
        'webhooks: endpoint desativado pelo circuit breaker (falhando sem parar)',
      );
    return tripped;
  }

  private async deliver(
    d: ClaimedDelivery,
    /** Módulos efetivos do tenant agora; null = direitos indisponíveis, e a entrega segue (fail-open). */
    modules: readonly ApiModule[] | null = null,
  ): Promise<keyof DeliveryStats> {
    const id = Number(d.id);
    const attempts = d.attempts + 1;
    // endpoint desativado, tenant fora dos estados que entregam (em trial, suspenso, trial vencido, cancelado…) ou
    // plano sem webhooks (ex.: passou a trial) depois do enfileiramento: nada é enviado, e a entrega fica na DLQ com
    // o motivo
    const off = !d.active
      ? DELIVERY_SKIPPED.endpointDisabled
      : !(TENANT_STATES_WITH_WEBHOOKS as readonly string[]).includes(d.tenant_state)
        ? d.tenant_state === 'suspended'
          ? DELIVERY_SKIPPED.tenantSuspended
          : d.tenant_state === 'trial'
            ? DELIVERY_SKIPPED.tenantTrial
            : DELIVERY_SKIPPED.tenantInactive(d.tenant_state)
        : PLANS_WITHOUT_REALTIME.includes(d.tenant_plan)
          ? DELIVERY_SKIPPED.planWithoutWebhooks
          : modules && !topicAllowed(d.topic, modules)
            ? DELIVERY_SKIPPED.moduleNotInPlan(d.topic)
            : null;
    if (off) {
      await this.db
        .update(webhookDelivery)
        .set({ status: 'dead', lastError: off })
        .where(eq(webhookDelivery.id, id));
      return 'dead';
    }
    const body = JSON.stringify(d.payload);
    const t = Math.floor(Date.now() / 1000);
    let responseCode: number | null = null;
    let responseExcerpt: string | null = null;
    let error: string;
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    // falha nossa (segredo que não abre sem a KEK) não conta para o circuit breaker do endpoint
    let ours = false;
    try {
      // decifra só aqui, no momento de assinar (sem KEK, segredo cifrado vira erro desta tentativa)
      let secret: string;
      try {
        secret = this.secrets.open(d.secret, d.endpoint_id);
      } catch (err) {
        ours = true;
        throw err;
      }
      const res = await this.post(d.url, {
        headers: {
          'content-type': 'application/json',
          'user-agent': USER_AGENT,
          [SIGNATURE_HEADER]: signWebhook(secret, body, t),
          'x-galaxie-event': d.topic,
          'x-galaxie-delivery': d.id,
          'x-galaxie-attempt': String(attempts),
          // estável entre retentativas: o receptor descarta duplicatas por ela
          'idempotency-key': `${d.endpoint_id}:${d.change_id}`,
        },
        body,
        timeoutMs: this.timeoutMs,
        allowPrivateTargets: this.options.allowPrivateTargets ?? false,
      });
      responseCode = typeof res === 'number' ? res : res.status;
      responseExcerpt = typeof res === 'number' ? null : (res.excerpt ?? null);
      if (responseCode >= 200 && responseCode < 300) {
        await this.db
          .update(webhookDelivery)
          .set({
            status: 'delivered',
            attempts,
            responseCode,
            lastError: null,
            durationMs: elapsed(),
            responseExcerpt: null,
            lastAttemptAt: new Date(),
            deliveredAt: new Date(),
          })
          .where(eq(webhookDelivery.id, id));
        // fim da sequência de falhas, pelo estado atual do banco (não pelo da reivindicação: outra entrega do mesmo
        // lote pode ter registrado uma falha depois). Linha já sem marca não é tocada.
        await this.db
          .update(webhookEndpoint)
          .set({ failingSince: null })
          .where(and(eq(webhookEndpoint.id, d.endpoint_id), isNotNull(webhookEndpoint.failingSince)));
        return 'delivered';
      }
      error = `HTTP ${responseCode}`;
    } catch (err) {
      if (ours)
        this.options.logger?.warn({ err, endpoint: d.endpoint_id }, 'webhooks: segredo do endpoint não abre');
      // segredo que não abre é falha nossa: o texto do cliente diz isso em inglês, sem o detalhe interno; o prefixo
      // `WebhookSecretError` fica (o circuit breaker o reconhece no last_error)
      error = ours
        ? `WebhookSecretError: ${SECRET_UNAVAILABLE}`
        : err instanceof Error
          ? `${err.name}: ${err.message}`
          : String(err);
    }
    const durationMs = elapsed();

    const dead = attempts >= this.maxAttempts;
    await this.db
      .update(webhookDelivery)
      .set({
        status: dead ? 'dead' : 'pending',
        attempts,
        responseCode,
        lastError: error.slice(0, 500),
        durationMs,
        responseExcerpt,
        lastAttemptAt: new Date(),
        ...(dead
          ? {}
          : {
              nextRetryAt: new Date(Date.now() + retryDelayMs(attempts, this.baseDelayMs, this.maxDelayMs)),
            }),
      })
      .where(eq(webhookDelivery.id, id));
    if (dead)
      this.options.logger?.warn(
        { delivery: id, endpoint: d.endpoint_id, attempts, error },
        'webhooks: entrega enviada para a DLQ',
      );
    if (!ours) await this.recordFailure(d.endpoint_id, error);
    return dead ? 'dead' : 'failed';
  }
}
