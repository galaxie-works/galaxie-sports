import { and, asc, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import {
  apiKey,
  readRuntimeOverrides,
  recordKeyEvent,
  tenant,
  type ApiModule,
  type ApiPlan,
  type Database,
} from '@galaxie/db';
import { planTemplate, recordTenantCreated, transitionTenantState } from '@galaxie/billing';
import { resolveSetting, settingDef } from '@galaxie/runtime-config';
import { createApiKey, upsertTenant, type CreatedKey, type TenantInput } from '../auth/admin.js';
import type { KeyEnv } from '../auth/keys.js';
import type { PlanCatalog } from './plans.js';

/** Visão administrativa de um tenant (sem segredos). */
export type TenantView = typeof tenant.$inferSelect;

/** Metadados de uma chave (nunca o hash nem o segredo). */
export interface KeyView {
  id: string;
  prefix: string;
  env: KeyEnv;
  label: string | null;
  scopes: ApiModule[] | null;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  /** active | expiring (expira no futuro) | expired | revoked */
  status: 'active' | 'expiring' | 'expired' | 'revoked';
}

export interface NewKeyOptions {
  label?: string | undefined;
  scopes?: ApiModule[] | undefined;
  env?: KeyEnv | undefined;
  expiresAt?: Date | undefined;
}

/** Quem fez a mudança, para a auditoria (`api.api_key_event`): `admin`, `tenant`, `cli:<comando>`. */
export type KeyActor = string;

/** O plano tem prazo (o `trial` legado)? */
export const planHasTrial = (plans: PlanCatalog, plan: ApiPlan): boolean => planTemplate(plans, plan).trial;

/**
 * Dias do teste grátis: `TRIAL_DAYS` de Ajustes (o painel manda, decisão do Wagner de 03/12), o mesmo prazo do
 * cadastro em autoatendimento; sem banco ou valor inválido, o padrão do registro.
 */
export async function readTrialDays(
  db: Database | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<number> {
  const def = settingDef('TRIAL_DAYS')!;
  const overrides = db ? await readRuntimeOverrides(db).catch(() => new Map<string, string>()) : new Map();
  const n = Number(resolveSetting(def, { overrides, env: (k) => env[k] }).value);
  return Number.isInteger(n) && n >= (def.min ?? 1) && n <= (def.max ?? 365) ? n : Number(def.default);
}

/** Fim do trial para um plano com prazo (null = plano sem prazo). */
export function trialEndsFor(plans: PlanCatalog, plan: ApiPlan, days: number, now = new Date()): Date | null {
  return planHasTrial(plans, plan) ? new Date(now.getTime() + days * 86_400_000) : null;
}

export interface OnboardingInput {
  slug: string;
  name: string;
  plan: ApiPlan;
  /** Ajustes sobre o modelo do plano (ausente = valor do modelo). */
  modules?: ApiModule[] | undefined;
  markets?: string[] | undefined;
  sports?: string[] | undefined;
  rateLimitPerMinute?: number | undefined;
  dailyRequestQuota?: number | null | undefined;
  /** Chave inicial (padrão: uma chave no ambiente do modelo, sem restrição de escopo). */
  key?: NewKeyOptions | false | undefined;
}

export class TenantConflictError extends Error {
  constructor(readonly slug: string) {
    super(`A tenant with slug ${slug} already exists.`);
    this.name = 'TenantConflictError';
  }
}

const keyStatus = (k: typeof apiKey.$inferSelect, now: Date): KeyView['status'] => {
  if (k.revokedAt && k.revokedAt <= now) return 'revoked';
  if (k.expiresAt && k.expiresAt <= now) return 'expired';
  if (k.expiresAt) return 'expiring';
  return 'active';
};

export function toKeyView(k: typeof apiKey.$inferSelect, now = new Date()): KeyView {
  return {
    id: k.id,
    prefix: k.prefix,
    env: k.env,
    label: k.label,
    scopes: k.scopes,
    createdAt: k.createdAt,
    expiresAt: k.expiresAt,
    revokedAt: k.revokedAt,
    lastUsedAt: k.lastUsedAt,
    status: keyStatus(k, now),
  };
}

/** Escopos de chave precisam estar contidos nos módulos do tenant. */
export function invalidScopes(
  modules: readonly ApiModule[],
  scopes: readonly ApiModule[] | undefined,
): ApiModule[] {
  return (scopes ?? []).filter((s) => !modules.includes(s));
}

/** Valores efetivos do tenant: modelo do plano + ajustes. */
export function resolveTenantValues(
  plans: PlanCatalog,
  input: Omit<OnboardingInput, 'key' | 'slug' | 'name'>,
) {
  const t = planTemplate(plans, input.plan);
  return {
    plan: input.plan,
    modules: [...new Set(input.modules ?? t.modules)] as ApiModule[],
    markets: (input.markets ?? t.markets).map((m) => m.toUpperCase()),
    sports: input.sports ?? t.sports,
    rateLimitPerMinute: input.rateLimitPerMinute ?? t.rateLimitPerMinute,
    dailyRequestQuota: input.dailyRequestQuota !== undefined ? input.dailyRequestQuota : t.dailyRequestQuota,
  };
}

/** Quem age pelas rotas internas de admin e pela CLI, nos eventos da máquina de estados. */
export const ADMIN_ACTOR = 'api:admin';

/**
 * Onboarding: cria o tenant a partir do modelo do plano e (por padrão) a primeira chave, numa
 * transação. Slug repetido → TenantConflictError (não sobrescreve um cliente existente). A máquina de estados (F3)
 * nasce em `draft` e, na mesma transação, vai a `trial` (plano com prazo) ou `active` (jornada assistida, doc 02).
 */
export async function createTenantFromPlan(
  db: Database,
  plans: PlanCatalog,
  input: OnboardingInput,
): Promise<{ tenant: TenantView; key: CreatedKey | null }> {
  const values = resolveTenantValues(plans, input);
  return db.transaction(async (tx) => {
    const trialEndsAt = trialEndsFor(plans, input.plan, await readTrialDays(db));
    const [created] = await tx
      .insert(tenant)
      .values({
        slug: input.slug,
        name: input.name,
        ...values,
        trialEndsAt,
        state: 'draft',
      })
      .onConflictDoNothing({ target: tenant.slug })
      .returning({ id: tenant.id });
    if (!created) throw new TenantConflictError(input.slug);
    const now = new Date();
    await recordTenantCreated(tx, created.id, { cause: 'provision', actor: ADMIN_ACTOR, now });
    await transitionTenantState(tx, created.id, trialEndsAt ? 'trial' : 'active', {
      cause: 'provision',
      actor: ADMIN_ACTOR,
      reason: 'criação pela rota interna de admin',
      now,
    });
    const [row] = await tx.select().from(tenant).where(eq(tenant.id, created.id));
    if (!row) throw new TenantConflictError(input.slug);
    let key: CreatedKey | null = null;
    if (input.key !== false) {
      const k = input.key ?? {};
      const env = k.env ?? planTemplate(plans, input.plan).defaultKeyEnv;
      key = await createApiKey(tx, row.id, {
        env,
        label: k.label ?? 'principal',
        ...(k.scopes ? { scopes: k.scopes } : {}),
        ...(k.expiresAt ? { expiresAt: k.expiresAt } : {}),
      });
      await recordKeyEvent(tx, {
        tenantId: row.id,
        keyKind: 'secret',
        keyId: key.id,
        prefix: key.prefix,
        action: 'issued',
        actor: 'admin',
        detail: { env, onboarding: true },
      });
    }
    return { tenant: row, key };
  });
}

export async function getTenant(db: Database, idOrSlug: string): Promise<TenantView | undefined> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
  const [row] = await db
    .select()
    .from(tenant)
    .where(isUuid ? eq(tenant.id, idOrSlug) : eq(tenant.slug, idOrSlug))
    .limit(1);
  return row;
}

export async function listTenants(
  db: Database,
  filter: { status?: 'active' | 'suspended'; plan?: ApiPlan; limit: number; offset: number },
): Promise<TenantView[]> {
  const where = [];
  if (filter.status) where.push(eq(tenant.status, filter.status));
  if (filter.plan) where.push(eq(tenant.plan, filter.plan));
  return db
    .select()
    .from(tenant)
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(tenant.slug))
    .limit(filter.limit)
    .offset(filter.offset);
}

export interface TenantPatch {
  name?: string | undefined;
  plan?: ApiPlan | undefined;
  /** Reaplica módulos/mercados/esportes/limites do modelo do plano (antes dos demais ajustes). */
  applyTemplate?: boolean | undefined;
  modules?: ApiModule[] | undefined;
  markets?: string[] | undefined;
  sports?: string[] | undefined;
  rateLimitPerMinute?: number | undefined;
  dailyRequestQuota?: number | null | undefined;
  defaultLocale?: string | null | undefined;
  status?: 'active' | 'suspended' | undefined;
}

export async function updateTenant(
  db: Database,
  plans: PlanCatalog,
  id: string,
  patch: TenantPatch,
): Promise<TenantView | undefined> {
  const current = await getTenant(db, id);
  if (!current) return undefined;
  const plan = patch.plan ?? current.plan;
  const base = patch.applyTemplate ? resolveTenantValues(plans, { plan }) : {};
  // troca de plano reinicia (ou encerra) o prazo: virar trial dá 30 dias; sair do trial tira o prazo
  const trial =
    patch.plan !== undefined && patch.plan !== current.plan
      ? { trialEndsAt: trialEndsFor(plans, plan, await readTrialDays(db)) }
      : {};
  const set = {
    ...base,
    ...trial,
    plan,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.modules !== undefined ? { modules: [...new Set(patch.modules)] } : {}),
    ...(patch.markets !== undefined ? { markets: patch.markets.map((m) => m.toUpperCase()) } : {}),
    ...(patch.sports !== undefined ? { sports: patch.sports } : {}),
    ...(patch.rateLimitPerMinute !== undefined ? { rateLimitPerMinute: patch.rateLimitPerMinute } : {}),
    ...(patch.dailyRequestQuota !== undefined ? { dailyRequestQuota: patch.dailyRequestQuota } : {}),
    ...(patch.defaultLocale !== undefined ? { defaultLocale: patch.defaultLocale } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    updatedAt: sql`now()`,
  };
  const [row] = await db.update(tenant).set(set).where(eq(tenant.id, current.id)).returning();
  return row;
}

export async function listKeys(db: Database, tenantId: string, now = new Date()): Promise<KeyView[]> {
  const rows = await db
    .select()
    .from(apiKey)
    .where(eq(apiKey.tenantId, tenantId))
    .orderBy(desc(apiKey.createdAt));
  return rows.map((r) => toKeyView(r, now));
}

/** Chaves secretas válidas por tenant e ambiente, contando as que estão em período de graça. */
export const MAX_SECRET_KEYS_PER_ENV = 5;

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Chaves válidas (não revogadas nem expiradas) do tenant no ambiente. */
async function activeKeyCount(tx: Tx, tenantId: string, env: KeyEnv, now: Date): Promise<number> {
  const [active] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(apiKey)
    .where(
      and(
        eq(apiKey.tenantId, tenantId),
        eq(apiKey.env, env),
        or(isNull(apiKey.revokedAt), gt(apiKey.revokedAt, now)),
        or(isNull(apiKey.expiresAt), gt(apiKey.expiresAt, now)),
      ),
    );
  return active?.n ?? 0;
}

const tooManyKeys = (env: KeyEnv) =>
  new KeyPolicyError(
    'too_many_keys',
    `The tenant already has ${MAX_SECRET_KEYS_PER_ENV} valid ${env} keys (including those in the grace period); ` +
      'revoke the ones you do not use.',
  );

/** Emissão com teto dentro de uma transação já aberta: trava o tenant, para que emissões simultâneas não furem o teto. */
async function issueKeyIn(
  tx: Tx,
  tenantId: string,
  options: NewKeyOptions,
  now: Date,
  actor: KeyActor,
): Promise<CreatedKey> {
  const env = options.env ?? 'live';
  await tx.select({ id: tenant.id }).from(tenant).where(eq(tenant.id, tenantId)).for('update');
  if ((await activeKeyCount(tx, tenantId, env, now)) >= MAX_SECRET_KEYS_PER_ENV) throw tooManyKeys(env);
  const key = await createApiKey(tx, tenantId, { ...options, env });
  await recordKeyEvent(tx, {
    tenantId,
    keyKind: 'secret',
    keyId: key.id,
    prefix: key.prefix,
    action: 'issued',
    actor,
    detail: { env, ...(options.label ? { label: options.label } : {}) },
  });
  return key;
}

/** Emite uma chave secreta, respeitando o teto por ambiente (KeyPolicyError → 409). */
export async function issueKey(
  db: Database,
  tenantId: string,
  options: NewKeyOptions = {},
  now = new Date(),
  actor: KeyActor = 'admin',
): Promise<CreatedKey> {
  return db.transaction((tx) => issueKeyIn(tx, tenantId, options, now, actor));
}

/**
 * Cria ou atualiza o tenant e emite uma chave numa transação só (`tenant:create`): no teto de chaves do
 * ambiente (KeyPolicyError), o tenant fica como estava, sem nada do upsert gravado.
 */
export async function upsertTenantWithKey(
  db: Database,
  input: TenantInput,
  options: NewKeyOptions = {},
  now = new Date(),
  actor: KeyActor = 'admin',
): Promise<{ tenant: { id: string; created: boolean }; key: CreatedKey }> {
  return db.transaction(async (tx) => {
    const t = await upsertTenant(tx, input, actor);
    return { tenant: t, key: await issueKeyIn(tx, t.id, options, now, actor) };
  });
}

/** Revoga uma chave do tenant; false se a chave não existe, não é do tenant ou já estava revogada. */
export async function revokeTenantKey(
  db: Database,
  tenantId: string,
  keyId: string,
  at = new Date(),
  actor: KeyActor = 'admin',
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(apiKey)
      .set({ revokedAt: at })
      .where(and(eq(apiKey.id, keyId), eq(apiKey.tenantId, tenantId), isNull(apiKey.revokedAt)))
      .returning({ id: apiKey.id, prefix: apiKey.prefix });
    if (!row) return false;
    await recordKeyEvent(tx, {
      tenantId,
      keyKind: 'secret',
      keyId: row.id,
      prefix: row.prefix,
      action: 'revoked',
      actor,
    });
    return true;
  });
}

/** Período máximo em que a chave antiga continua válida após a rotação. */
export const MAX_ROTATION_GRACE_SEC = 7 * 86_400;

/** Emissão ou rotação recusada pelo estado atual (vira 409 nas rotas). */
export class KeyPolicyError extends Error {
  constructor(
    readonly reason: 'already_rotated' | 'too_many_keys',
    message: string,
  ) {
    super(message);
    this.name = 'KeyPolicyError';
  }
}

/**
 * Rotação: cria uma chave nova com o mesmo rótulo, escopos, ambiente e validade (`expiresAt`) e encurta
 * a validade da antiga para `graceSeconds` (0 = revoga já). Assim o cliente troca a chave sem janela
 * de erro, e a rotação nunca estende o prazo de uma chave com validade (ex.: trial).
 * Devolve undefined se a chave não existe, não é do tenant ou já foi revogada/expirou; lança
 * KeyPolicyError se a chave já foi rotacionada (está no período de graça) ou se a chave nova passaria
 * do teto de MAX_SECRET_KEYS_PER_ENV chaves válidas do ambiente (com graça 0 a antiga sai na hora e não
 * conta).
 */
export async function rotateKey(
  db: Database,
  tenantId: string,
  keyId: string,
  options: { graceSeconds: number; now?: Date; actor?: KeyActor },
): Promise<{ key: CreatedKey; previous: KeyView } | undefined> {
  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    // trava o tenant: rotações simultâneas não furam o teto de chaves
    await tx.select({ id: tenant.id }).from(tenant).where(eq(tenant.id, tenantId)).for('update');
    const [old] = await tx
      .select()
      .from(apiKey)
      .where(and(eq(apiKey.id, keyId), eq(apiKey.tenantId, tenantId)))
      .for('update')
      .limit(1);
    if (!old) return undefined;
    const status = keyStatus(old, now);
    if (status === 'revoked' || status === 'expired') return undefined;
    if (old.rotatedAt)
      throw new KeyPolicyError(
        'already_rotated',
        'This key was already rotated and only works until the end of the grace period; use the new key.',
      );
    const freed = options.graceSeconds <= 0 ? 1 : 0;
    if ((await activeKeyCount(tx, tenantId, old.env, now)) - freed >= MAX_SECRET_KEYS_PER_ENV)
      throw tooManyKeys(old.env);

    const key = await createApiKey(tx, tenantId, {
      env: old.env,
      ...(old.label ? { label: old.label } : {}),
      ...(old.scopes ? { scopes: old.scopes } : {}),
      ...(old.expiresAt ? { expiresAt: old.expiresAt } : {}),
    });
    const graceEnd = new Date(now.getTime() + Math.min(options.graceSeconds, MAX_ROTATION_GRACE_SEC) * 1000);
    const [prev] = await tx
      .update(apiKey)
      .set(
        options.graceSeconds <= 0
          ? { revokedAt: now, rotatedAt: now }
          : {
              expiresAt: old.expiresAt && old.expiresAt < graceEnd ? old.expiresAt : graceEnd,
              rotatedAt: now,
            },
      )
      .where(eq(apiKey.id, old.id))
      .returning();
    await recordKeyEvent(tx, {
      tenantId,
      keyKind: 'secret',
      keyId: old.id,
      prefix: old.prefix,
      action: 'rotated',
      actor: options.actor ?? 'admin',
      detail: { newKeyId: key.id, newPrefix: key.prefix, graceSeconds: options.graceSeconds },
    });
    return { key, previous: toKeyView(prev!, now) };
  });
}
