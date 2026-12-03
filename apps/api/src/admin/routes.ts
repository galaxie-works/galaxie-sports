import type { FastifyInstance } from 'fastify';
import * as z from 'zod';
import { SUPPORTED_LOCALES } from '@galaxie/contracts';
import {
  API_MODULES,
  PLAN_ID_RE,
  listKeyEvents,
  tenant,
  type ApiPlan,
  type Database,
  type TenantState,
} from '@galaxie/db';
import { isPlan, stateHasAccess, TenantStateError, transitionTenantState } from '@galaxie/billing';
import { inArray } from 'drizzle-orm';
import { problems } from '../errors.js';
import {
  engageModulesOf,
  ModuleLimitError,
  moduleLimitsOf,
  setModuleLimits,
} from '../engage/module-limits.js';
import { moduleUsageOf, utcMonth } from '../engage/module-usage.js';
import type { UsageBackend } from '../usage/counter.js';
import { UsageQuery } from '../usage/query.js';
import { persistUsage, queryUsage, usageByDay } from '../usage/store.js';
import { parseInput, UUID_RE } from '../util.js';
import type { AdminGuard } from './guard.js';
import type { PlanCatalog } from './plans.js';
import {
  ADMIN_ACTOR,
  createTenantFromPlan,
  getTenant,
  invalidScopes,
  issueKey,
  KeyPolicyError,
  listKeys,
  listTenants,
  MAX_ROTATION_GRACE_SEC,
  revokeTenantKey,
  rotateKey,
  TenantConflictError,
  trialEndsFor,
  updateTenant,
  type TenantView,
} from './tenants.js';

export interface AdminRoutesOptions {
  db: Database;
  guard: AdminGuard;
  plans: PlanCatalog;
  usage?: UsageBackend | undefined;
  /** Depois de mudar o tenant (plano, módulos, status, faixas): apaga o cache dos direitos (#1137). */
  onTenantChanged?: (tenantId: string) => Promise<void>;
}

// ─── Schemas de entrada (todas as rotas validam params, query e corpo com Zod) ────────────────────
const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'slug: minúsculas, números e hífen (2–63)');
const Modules = z.array(z.enum(API_MODULES)).min(1).max(API_MODULES.length);
const Markets = z.array(z.string().regex(/^[A-Za-z]{2}$/, 'país ISO2')).max(60);
const Sports = z.array(z.string().regex(/^[a-z0-9-]{2,40}$/, 'slug de esporte')).max(40);
const RateLimit = z.number().int().min(1).max(1_000_000_000);
const Quota = z.number().int().min(1).max(2_000_000_000).nullable();
const Label = z.string().trim().min(1).max(80);
const KeyEnv = z.enum(['live', 'test']);
const FutureDate = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s))
  .refine((d) => d.getTime() > Date.now(), 'expiresAt deve estar no futuro');

const NewKey = z
  .object({
    label: Label.optional(),
    scopes: Modules.optional(),
    env: KeyEnv.optional(),
    expiresAt: FutureDate.optional(),
  })
  .strict();

/** Plano: chave do `plans.yaml` (#1447); que ele existe no catálogo carregado, a rota confere (`knownPlan`). */
const PlanId = z.string().regex(PLAN_ID_RE, 'chave de plano em snake_case').max(80);

const CreateTenantBody = z
  .object({
    slug: Slug,
    name: z.string().trim().min(1).max(200),
    plan: PlanId,
    modules: Modules.optional(),
    markets: Markets.optional(),
    sports: Sports.optional(),
    rateLimitPerMinute: RateLimit.optional(),
    dailyRequestQuota: Quota.optional(),
    key: z.union([NewKey, z.literal(false)]).optional(),
  })
  .strict();

const PatchTenantBody = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    plan: PlanId.optional(),
    applyTemplate: z.boolean().optional(),
    modules: Modules.optional(),
    markets: Markets.optional(),
    sports: Sports.optional(),
    rateLimitPerMinute: RateLimit.optional(),
    dailyRequestQuota: Quota.optional(),
    /** Idioma padrão das respostas das chaves do tenant (#1445); null volta ao padrão da API. */
    defaultLocale: z.enum(SUPPORTED_LOCALES).nullable().optional(),
    status: z.enum(['active', 'suspended']).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'informe ao menos um campo');

const ListTenantsQuery = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  plan: PlanId.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const TenantParams = z.object({ id: z.string().min(1).max(80) });
const KeyEventsQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });
const KeyParams = z.object({ id: z.string().min(1).max(80), keyId: z.string().regex(UUID_RE, 'UUID') });
const RotateBody = z
  .object({ graceSeconds: z.number().int().min(0).max(MAX_ROTATION_GRACE_SEC).default(86_400) })
  .strict();

const ModuleLimitsBody = z
  .object({ limits: z.record(z.string().max(80), z.number().int().nullable()) })
  .strict()
  .refine((b) => Object.keys(b.limits).length > 0, 'informe ao menos uma faixa');
const MonthQuery = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês YYYY-MM')
    .optional(),
});

const SECRET_NOTICE = 'Store the key now: it will not be shown again.';

/**
 * Rotas administrativas `/internal/admin/*` (onboarding de tenants, chaves e uso). Protegidas por
 * chave administrativa + allowlist de IP (AdminGuard); nunca recebem CORS e nunca são cacheadas.
 */
export async function adminRoutes(app: FastifyInstance, opts: AdminRoutesOptions): Promise<void> {
  const { db, guard, plans } = opts;
  const changed = async (tenantId: string) => {
    await opts.onTenantChanged?.(tenantId).catch(() => {});
  };
  const config = { admin: true } as const;

  app.addHook('onRequest', async (request) => guard.check(request));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  /**
   * O que o PATCH pede da máquina de estados (F3): `status: suspended` suspende (de trial, active ou past_due);
   * `status: active` reativa um suspenso (nos estados com acesso é no-op; nos demais, 409: o estado manda); trocar um
   * plano com prazo (`trial`) por um pago leva `trial`/`trial_expired` a `active`. Devolve a transição feita, ou null.
   */
  const adminStateTransition = async (
    current: TenantView,
    patch: { status?: 'active' | 'suspended' | undefined; plan?: ApiPlan | undefined },
  ): Promise<{ from: TenantState; to: TenantState } | null> => {
    const apply = async (to: TenantState, reason: string) => {
      try {
        const r = await transitionTenantState(db, current.id, to, {
          cause: 'admin',
          actor: ADMIN_ACTOR,
          reason,
        });
        return { from: r.from, to: r.to };
      } catch (err) {
        if (err instanceof TenantStateError) throw problems.conflict(err.message);
        throw err;
      }
    };
    if (patch.status === 'suspended' && current.state !== 'suspended')
      return apply('suspended', 'PATCH /internal/admin/tenants (status: suspended)');
    if (patch.status === 'active') {
      if (current.state === 'suspended')
        return apply('active', 'PATCH /internal/admin/tenants (status: active)');
      if (!stateHasAccess(current.state))
        throw problems.conflict(
          `The tenant is in ${current.state}: status does not reactivate this state; use the state machine (console).`,
        );
    }
    if (
      patch.plan !== undefined &&
      patch.plan !== current.plan &&
      !trialEndsFor(plans, patch.plan) &&
      (current.state === 'trial' || current.state === 'trial_expired')
    )
      return apply('active', `PATCH /internal/admin/tenants (plan: ${patch.plan})`);
    return null;
  };

  /** Plano fora do catálogo carregado: 400 na mesma forma da validação, com os planos aceitos. */
  const knownPlan = (plan: string | undefined): void => {
    if (plan !== undefined && !isPlan(plans, plan))
      throw problems.invalidParams([
        { path: 'plan', message: `plano desconhecido; use ${Object.keys(plans).join(', ')}` },
      ]);
  };

  const tenantOr404 = async (id: string) => {
    const t = await getTenant(db, id);
    if (!t) throw problems.notFound('Tenant');
    return t;
  };

  app.get('/internal/admin/plans', { config }, async () => ({ data: plans }));

  app.post('/internal/admin/tenants', { config }, async (request, reply) => {
    const body = parseInput(CreateTenantBody, request.body ?? {});
    knownPlan(body.plan);
    const modules = body.modules ?? plans[body.plan]!.modules;
    const bad = body.key ? invalidScopes(modules, body.key.scopes) : [];
    if (bad.length)
      throw problems.invalidParams([
        { path: 'key.scopes', message: `outside the tenant modules: ${bad.join(', ')}` },
      ]);
    try {
      const { key, ...input } = body;
      const created = await createTenantFromPlan(db, plans, {
        ...input,
        ...(key !== undefined ? { key } : {}),
      });
      request.log.info({ tenant: created.tenant.slug, admin: 'tenant.create' }, 'tenant criado');
      return reply.code(201).send({
        tenant: created.tenant,
        key: created.key ? { ...created.key, notice: SECRET_NOTICE } : null,
      });
    } catch (err) {
      if (err instanceof TenantConflictError) throw problems.conflict(err.message);
      throw err;
    }
  });

  app.get('/internal/admin/tenants', { config }, async (request) => {
    const q = parseInput(ListTenantsQuery, request.query);
    knownPlan(q.plan);
    return {
      data: await listTenants(db, {
        limit: q.limit,
        offset: q.offset,
        ...(q.status ? { status: q.status } : {}),
        ...(q.plan ? { plan: q.plan } : {}),
      }),
    };
  });

  app.get('/internal/admin/tenants/:id', { config }, async (request) => {
    const { id } = parseInput(TenantParams, request.params);
    const t = await tenantOr404(id);
    return { tenant: t, keys: await listKeys(db, t.id) };
  });

  app.patch('/internal/admin/tenants/:id', { config }, async (request) => {
    const { id } = parseInput(TenantParams, request.params);
    const { status, ...body } = parseInput(PatchTenantBody, request.body ?? {});
    knownPlan(body.plan);
    const current = await tenantOr404(id);
    // plano com prazo (o `trial` legado, decisão 13 do brief) só entra em draft ou trial: fora disso o prazo nunca
    // valeria (o fallback do autenticador e dos direitos só vale no estado trial)
    if (
      body.plan !== undefined &&
      body.plan !== current.plan &&
      trialEndsFor(plans, body.plan) &&
      current.state !== 'trial' &&
      current.state !== 'draft'
    )
      throw problems.conflict(
        `The tenant is in ${current.state}: the ${body.plan} plan has a trial period and only applies in trial or draft.`,
      );
    let updated = Object.keys(body).length ? await updateTenant(db, plans, current.id, body) : current;
    if (!updated) throw problems.notFound('Tenant');
    // a máquina de estados (F3) é quem muda `status`: suspender e reativar viram transições com evento; a troca de um
    // plano com prazo por um pago leva o trial a active
    const transition = await adminStateTransition(current, { status, plan: body.plan });
    if (transition) {
      updated = (await getTenant(db, current.id)) ?? updated;
      request.log.info(
        { tenant: updated.slug, admin: 'tenant.state', ...transition },
        'estado do tenant alterado',
      );
    }
    await changed(updated.id);
    request.log.info(
      { tenant: updated.slug, admin: 'tenant.update', fields: Object.keys(body) },
      'tenant alterado',
    );
    return { tenant: updated };
  });

  app.post('/internal/admin/tenants/:id/keys', { config }, async (request, reply) => {
    const { id } = parseInput(TenantParams, request.params);
    const body = parseInput(NewKey, request.body ?? {});
    const t = await tenantOr404(id);
    const bad = invalidScopes(t.modules, body.scopes);
    if (bad.length)
      throw problems.invalidParams([
        { path: 'scopes', message: `outside the tenant modules: ${bad.join(', ')}` },
      ]);
    const key = await issueKey(db, t.id, body).catch((err) => {
      throw err instanceof KeyPolicyError ? problems.conflict(err.message) : err;
    });
    request.log.info({ tenant: t.slug, key: key.prefix, admin: 'key.issue' }, 'chave emitida');
    return reply.code(201).send({ key: { ...key, notice: SECRET_NOTICE } });
  });

  app.post('/internal/admin/tenants/:id/keys/:keyId/rotate', { config }, async (request, reply) => {
    const { id, keyId } = parseInput(KeyParams, request.params);
    const { graceSeconds } = parseInput(RotateBody, request.body ?? {});
    const t = await tenantOr404(id);
    const rotated = await rotateKey(db, t.id, keyId, { graceSeconds }).catch((err) => {
      throw err instanceof KeyPolicyError ? problems.conflict(err.message) : err;
    });
    if (!rotated) throw problems.notFound('Active key');
    request.log.info(
      { tenant: t.slug, key: rotated.previous.prefix, admin: 'key.rotate' },
      'chave rotacionada',
    );
    return reply
      .code(201)
      .send({ key: { ...rotated.key, notice: SECRET_NOTICE }, previous: rotated.previous });
  });

  app.post('/internal/admin/tenants/:id/keys/:keyId/revoke', { config }, async (request) => {
    const { id, keyId } = parseInput(KeyParams, request.params);
    const t = await tenantOr404(id);
    if (!(await revokeTenantKey(db, t.id, keyId))) throw problems.notFound('Active key');
    request.log.info({ tenant: t.slug, keyId, admin: 'key.revoke' }, 'chave revogada');
    return { revoked: true, keyId };
  });

  // auditoria das chaves (secretas e publicáveis): emissão, rotação, revogação e migração
  app.get('/internal/admin/tenants/:id/key-events', { config }, async (request) => {
    const { id } = parseInput(TenantParams, request.params);
    const { limit } = parseInput(KeyEventsQuery, request.query);
    const t = await tenantOr404(id);
    return { tenantId: t.id, slug: t.slug, data: await listKeyEvents(db, t.id, limit) };
  });

  // módulos de engajamento (#1018): quais o tenant tem, faixa de cada um e uso do mês
  app.get('/internal/admin/tenants/:id/engage-modules', { config }, async (request) => {
    const { id } = parseInput(TenantParams, request.params);
    const { month = utcMonth() } = parseInput(MonthQuery, request.query);
    const t = await tenantOr404(id);
    return {
      tenantId: t.id,
      slug: t.slug,
      month,
      modules: engageModulesOf(t.modules),
      limits: await moduleLimitsOf(db, t.id, t.modules),
      usage: await moduleUsageOf(db, t.id, month),
    };
  });

  app.put('/internal/admin/tenants/:id/module-limits', { config }, async (request) => {
    const { id } = parseInput(TenantParams, request.params);
    const { limits } = parseInput(ModuleLimitsBody, request.body ?? {});
    const t = await tenantOr404(id);
    await setModuleLimits(db, t.id, limits, 'admin').catch((err) => {
      if (err instanceof ModuleLimitError)
        throw problems.invalidParams([{ path: `limits.${err.key}`, message: err.message }]);
      throw err;
    });
    await changed(t.id);
    request.log.info(
      { tenant: t.slug, admin: 'tenant.module_limits', keys: Object.keys(limits) },
      'faixas de módulo alteradas',
    );
    return { limits: await moduleLimitsOf(db, t.id, t.modules) };
  });

  app.get('/internal/admin/tenants/:id/usage', { config }, async (request) => {
    const { id } = parseInput(TenantParams, request.params);
    const range = parseInput(UsageQuery, request.query);
    const t = await tenantOr404(id);
    const days = usageByDay(await queryUsage(db, opts.usage, { ...range, tenantId: t.id }));
    return {
      tenantId: t.id,
      slug: t.slug,
      ...range,
      dailyRequestQuota: t.dailyRequestQuota,
      total: days.reduce((n, d) => n + d.total, 0),
      days,
    };
  });

  app.get('/internal/admin/usage', { config }, async (request) => {
    const range = parseInput(UsageQuery, request.query);
    const rows = await queryUsage(db, opts.usage, range);
    const totals = new Map<string, number>();
    for (const r of rows) totals.set(r.tenantId, (totals.get(r.tenantId) ?? 0) + r.requests);
    const ids = [...totals.keys()].filter((i) => UUID_RE.test(i));
    const slugs = new Map(
      ids.length
        ? (
            await db.select({ id: tenant.id, slug: tenant.slug }).from(tenant).where(inArray(tenant.id, ids))
          ).map((r) => [r.id, r.slug])
        : [],
    );
    return {
      ...range,
      tenants: [...totals]
        .map(([tenantId, total]) => ({ tenantId, slug: slugs.get(tenantId) ?? null, total }))
        .sort((a, b) => b.total - a.total),
    };
  });

  app.post('/internal/admin/usage/flush', { config }, async () => {
    if (!opts.usage) throw problems.degraded('Usage counters not configured.');
    return persistUsage(db, opts.usage);
  });
}
