'use server';

/**
 * Ações da loja de features (Planos e módulos; plataforma comercial F3, decisão 9 do brief; doc 01 §A loja de
 * features; PL3). O tenant sai sempre da sessão (`readClientContext`), nunca do navegador. "Ativar teste de N dias"
 * liga um módulo em teste pela loja: quem contrata (`canContractModules`: Dono, Admin com `settings.manage`, equipe
 * com motivo), com a conta com acesso (nem `pending_review` nem os estados sem acesso), só o que a loja oferece
 * (`storeView` → `available` com teste ainda não usado na organização). A gravação é de `startModuleTrial`
 * (`@galaxie/billing`): registro, `module_grant` e faixas mínimas numa transação, uma vez por organização e módulo,
 * evento `tenant.module_trial_started`. A demo não tem o cache de direitos do Valkey: a API vê o módulo em até 60 s.
 */
import { revalidateRoute } from '@/lib/revalidate-route';

import {
  applySubscriptionChange,
  canStartModuleTrial,
  previewSubscriptionChange,
  SubscriptionChangeError,
  changeCoveragePackage,
  ChooseCountriesError,
  chooseCoverageCountries,
  CoverageChangeError,
  liveSubscriptionOf,
  ModuleTrialError,
  openBillingPortal,
  QuoteError,
  startModuleTrial,
  startSubscriptionCheckout,
  stateHasAccess,
  SubscriptionCheckoutError,
  suspendedForPayment,
} from '@galaxie/billing';
import type { CapacityTier } from '@galaxie/db/schema';

import { isStaffRole } from '@/lib/auth/roles';
import { builderDb } from '@/lib/builder/store';
import { catalog, getTenantPlanStore } from '@/lib/client/entitlements';
import { canContractModules, canManageBilling } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { billingReturnUrls } from '@/lib/client/subscription';
import { stripeSecretKey } from '@/lib/cosmos/config';
import { withStaffAudit } from '@/lib/client/staff';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

export interface ModuleTrialActionResult {
  ok: boolean;
  error?: string;
  /** Fim do teste (ISO 8601) quando `ok`. */
  endsAt?: string;
}

const PATHS = ['/client/plans', '/client'];

/** Liga o teste do módulo para a marca em foco. */
export const startModuleTrialAction = withStaffAudit(
  'plans.module_trial',
  async (input: { module: string }): Promise<ModuleTrialActionResult> => {
    const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
    const dict = getDictionary(locale).client;
    const p = dict.planStore;
    const fail = (error: string): ModuleTrialActionResult => ({ ok: false, error });
    if (!ctx) return fail(dict.errors.forbidden);
    if (!ctx.tenant) return fail(dict.errors.noTenant);
    if (!canContractModules(ctx)) return fail(dict.errors.role);
    const tenant = ctx.tenant;
    // sem acesso (teste vencido, suspensa, cancelada, em revisão): nada se contrata até regularizar
    if (!stateHasAccess(tenant.state)) return fail(p.errors.noAccess);
    if (!tenant.organizationId) return fail(p.errors.noOrganization);

    const module = String(input?.module ?? '');
    const store = await getTenantPlanStore(tenant.id);
    if (!store) return fail(p.unavailable);
    const item = store.items.find((i) => i.module === module);
    if (!item || !canStartModuleTrial(item)) return fail(p.errors.notAvailable);

    const actor = isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`;
    try {
      const started = await startModuleTrial(builderDb(), catalog(), {
        tenantId: tenant.id,
        organizationId: tenant.organizationId,
        module,
        actor,
      });
      for (const path of PATHS) revalidateRoute(path);
      return { ok: true, endsAt: started.endsAt.toISOString() };
    } catch (err) {
      if (err instanceof ModuleTrialError) return fail(p.errors[err.code]);
      console.error('[planos] não foi possível ativar o teste do módulo', err);
      return fail(dict.errors.generic);
    }
  },
);

export interface BillingRedirectResult {
  ok: boolean;
  /** Página do Stripe (Checkout ou portal) para onde o navegador vai. */
  url?: string;
  error?: string;
}

/**
 * Abre o Checkout da assinatura (F4 #1638) da organização da marca em foco, mensal ou anual, com o plano atual da
 * marca e a faixa da organização. Quem assina: Dono e Financeiro (`canManageBilling`) ou a equipe com motivo. A conta
 * só fica ativa pelo webhook, com o pagamento confirmado.
 */
export const startSubscriptionAction = withStaffAudit(
  'plans.subscribe',
  async (input: { interval: string }): Promise<BillingRedirectResult> => {
    const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
    const dict = getDictionary(locale).client;
    const s = dict.planStore.subscription;
    const fail = (error: string): BillingRedirectResult => ({ ok: false, error });
    if (!ctx) return fail(dict.errors.forbidden);
    if (!ctx.tenant) return fail(dict.errors.noTenant);
    if (!canManageBilling(ctx)) return fail(s.notAllowed);
    const tenant = ctx.tenant;
    if (!tenant.organizationId) return fail(dict.planStore.errors.noOrganization);
    // em revisão, recusada ou cancelada não se assina; o teste vencido e a suspensa sim (é como voltam)
    if (['draft', 'pending_review', 'rejected', 'cancelled'].includes(tenant.state))
      return fail(s.unavailable);
    // suspensa pela equipe (não por falta de pagamento): assinar não levanta, então nem cobra
    if (tenant.state === 'suspended' && !(await suspendedForPayment(builderDb(), tenant.id)))
      return fail(s.unavailable);
    const interval = input?.interval === 'year' ? 'year' : 'month';
    const secret = stripeSecretKey();
    if (!secret) return fail(s.unavailable);
    const urls = billingReturnUrls();
    try {
      const session = await startSubscriptionCheckout(builderDb(), secret, catalog(), {
        tenantId: tenant.id,
        organizationId: tenant.organizationId,
        interval,
        successUrl: urls.success,
        cancelUrl: urls.cancel,
        locale,
        email: ctx.email,
        requestedBy: isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`,
      });
      return { ok: true, url: session.url };
    } catch (err) {
      if (err instanceof QuoteError) return fail(err.code === 'no_price' ? s.noPrice : s.contractOnly);
      if (err instanceof SubscriptionCheckoutError) {
        if (err.code === 'already_subscribed') return fail(s.alreadySubscribed);
        if (err.code === 'galaxie_organization') return fail(s.galaxie);
        return fail(s.unavailable);
      }
      console.error('[assinatura] Checkout do Stripe falhou', err);
      return fail(s.unavailable);
    }
  },
);

/** Abre o portal do Stripe da organização (cartão, faturas, recibos, cancelamento no fim do ciclo). */
export const openBillingPortalAction = withStaffAudit(
  'plans.billing_portal',
  async (): Promise<BillingRedirectResult> => {
    const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
    const dict = getDictionary(locale).client;
    const s = dict.planStore.subscription;
    const fail = (error: string): BillingRedirectResult => ({ ok: false, error });
    if (!ctx) return fail(dict.errors.forbidden);
    if (!ctx.tenant) return fail(dict.errors.noTenant);
    if (!canManageBilling(ctx)) return fail(s.notAllowed);
    if (!ctx.tenant.organizationId) return fail(dict.planStore.errors.noOrganization);
    const secret = stripeSecretKey();
    if (!secret) return fail(s.unavailable);
    try {
      const portal = await openBillingPortal(builderDb(), secret, {
        organizationId: ctx.tenant.organizationId,
        returnUrl: billingReturnUrls().portalReturn,
        locale,
      });
      return { ok: true, url: portal.url };
    } catch (err) {
      if (!(err instanceof SubscriptionCheckoutError))
        console.error('[assinatura] portal do Stripe falhou', err);
      return fail(s.unavailable);
    }
  },
);

export interface SubscriptionChangeActionResult {
  ok: boolean;
  error?: string;
  /** Prévia: novo total do ciclo e o que se cobra (ou credita, negativo) agora, na menor unidade da moeda. */
  totalMinor?: number;
  dueNowMinor?: number;
  currency?: string;
  interval?: 'month' | 'year';
  direction?: 'up' | 'down' | 'same';
  /** Quando vale: ausente/null = agora; ISO 8601 = fim do ciclo (descida agendada). */
  effectiveAt?: string | null;
  /** A troca só desfaz uma descida agendada. */
  cancelsScheduled?: boolean;
}

interface ChangeRequest {
  plan: string;
  capacityTier: string;
  interval: string;
  /** Na confirmação: um id por clique (chave de idempotência no Stripe; o mesmo id não troca duas vezes). */
  requestId?: string;
}

/**
 * Troca de plano, faixa ou ciclo da assinatura viva (#1737). Mesmas regras de quem assina (Dono e Financeiro ou a
 * equipe com motivo); o plano e a faixa precisam ser de autoatendimento no catálogo, e o preço vem de `billing.price`.
 * Os direitos mudam pelo webhook, como na assinatura.
 */
async function runChange(
  input: ChangeRequest,
  mode: 'preview' | 'apply',
): Promise<SubscriptionChangeActionResult> {
  const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
  const dict = getDictionary(locale).client;
  const s = dict.planStore.subscription;
  const fail = (error: string): SubscriptionChangeActionResult => ({ ok: false, error });
  if (!ctx) return fail(dict.errors.forbidden);
  if (!ctx.tenant) return fail(dict.errors.noTenant);
  if (!canManageBilling(ctx)) return fail(s.notAllowed);
  const tenant = ctx.tenant;
  if (!tenant.organizationId) return fail(dict.planStore.errors.noOrganization);
  // em revisão, recusada, cancelada ou suspensa não troca (como no assinar; a suspensa por pagamento regulariza antes)
  if (['draft', 'pending_review', 'rejected', 'cancelled', 'suspended'].includes(tenant.state))
    return fail(s.unavailable);
  const c = catalog();
  const plan = String(input?.plan ?? '');
  const capacityTier = String(input?.capacityTier ?? '') as CapacityTier;
  if (!c.plans[plan]?.selfService || !c.capacity.tiers[capacityTier]?.selfService)
    return fail(s.contractOnly);
  const interval = input?.interval === 'year' ? 'year' : 'month';
  const secret = stripeSecretKey();
  if (!secret) return fail(s.unavailable);
  const target = {
    tenantId: tenant.id,
    organizationId: tenant.organizationId,
    plan,
    capacityTier,
    interval,
  } as const;
  try {
    if (mode === 'preview') {
      const p = await previewSubscriptionChange(builderDb(), secret, c, target);
      return {
        ok: true,
        totalMinor: p.quote.totalMinor,
        dueNowMinor: p.dueNowMinor,
        currency: p.currency,
        interval: p.quote.interval,
        direction: p.direction,
        effectiveAt: p.effectiveAt,
        cancelsScheduled: p.cancelsScheduled,
      };
    }
    const requestId = String(input?.requestId ?? '');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(requestId)) return fail(dict.errors.generic);
    const done = await applySubscriptionChange(builderDb(), secret, c, {
      ...target,
      requestId,
      requestedBy: isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`,
    });
    for (const path of PATHS) revalidateRoute(path);
    return {
      ok: true,
      direction: done.direction,
      totalMinor: done.quote.totalMinor,
      effectiveAt: done.effectiveAt,
    };
  } catch (err) {
    if (err instanceof SubscriptionChangeError) return fail(s.change.errors[err.code]);
    if (err instanceof QuoteError) return fail(err.code === 'no_price' ? s.noPrice : s.contractOnly);
    console.error('[assinatura] troca de plano falhou', err);
    return fail(s.unavailable);
  }
}

/** Prévia da troca: o novo total e o que se cobra agora, sem mudar nada. */
export const previewSubscriptionChangeAction = withStaffAudit(
  'plans.change_preview',
  async (input: ChangeRequest) => runChange(input, 'preview'),
);

/** Confirma a troca no Stripe. */
export const changeSubscriptionAction = withStaffAudit('plans.change', async (input: ChangeRequest) =>
  runChange(input, 'apply'),
);

/** Dias do ciclo da assinatura viva da organização; sem assinatura, 30. */
async function cycleDaysOf(organizationId: string | null | undefined): Promise<number> {
  if (!organizationId) return 30;
  const live = await liveSubscriptionOf(builderDb(), organizationId);
  return live?.interval === 'year' ? 365 : 30;
}

export interface CoverageActionResult {
  ok: boolean;
  error?: string;
  /** Quando a mudança vale (ISO 8601): agora ou no fim do ciclo. */
  effectiveAt?: string;
}

/**
 * Escolhe os países da cobertura (#1763): quantos o plano inclui mais os comprados; trocar um país vale uma vez por
 * ciclo. Quem escolhe: quem contrata módulos (`canContractModules`). A primeira escolha liga a cobertura da marca.
 */
export const chooseCoverageCountriesAction = withStaffAudit(
  'plans.coverage_countries',
  async (input: { countries: string[] }): Promise<CoverageActionResult> => {
    const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
    const dict = getDictionary(locale).client;
    const c = dict.planStore.coverage;
    const fail = (error: string): CoverageActionResult => ({ ok: false, error });
    if (!ctx) return fail(dict.errors.forbidden);
    if (!ctx.tenant) return fail(dict.errors.noTenant);
    if (!canContractModules(ctx)) return fail(dict.errors.role);
    if (!stateHasAccess(ctx.tenant.state)) return fail(dict.planStore.errors.noAccess);
    const countries = Array.isArray(input?.countries) ? input.countries.map(String).slice(0, 50) : [];
    try {
      await chooseCoverageCountries(builderDb(), catalog(), {
        tenantId: ctx.tenant.id,
        countries,
        chosenBy: isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `console:${ctx.userId}`,
        // a troca vale uma vez por ciclo da assinatura (anual: 365 dias)
        cycleDays: await cycleDaysOf(ctx.tenant.organizationId),
      });
      for (const path of PATHS) revalidateRoute(path);
      return { ok: true, effectiveAt: new Date().toISOString() };
    } catch (err) {
      if (err instanceof ChooseCountriesError) return fail(c.errors[err.code]);
      console.error('[cobertura] não foi possível gravar os países', err);
      return fail(dict.errors.generic);
    }
  },
);

/**
 * Compra (cobrança proporcional na hora) ou tira (no fim do ciclo) um pacote de cobertura da assinatura (#1763). Quem
 * mexe: Dono e Financeiro (`canManageBilling`) ou a equipe com motivo. A cobertura muda pelo webhook do Stripe.
 */
export const changeCoveragePackageAction = withStaffAudit(
  'plans.coverage_package',
  async (input: { action: string; pkg: string }): Promise<CoverageActionResult> => {
    const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
    const dict = getDictionary(locale).client;
    const c = dict.planStore.coverage;
    const s = dict.planStore.subscription;
    const fail = (error: string): CoverageActionResult => ({ ok: false, error });
    if (!ctx) return fail(dict.errors.forbidden);
    if (!ctx.tenant) return fail(dict.errors.noTenant);
    if (!canManageBilling(ctx)) return fail(s.notAllowed);
    if (!ctx.tenant.organizationId) return fail(dict.planStore.errors.noOrganization);
    if (!stateHasAccess(ctx.tenant.state)) return fail(dict.planStore.errors.noAccess);
    const action = input?.action === 'remove' ? 'remove' : 'add';
    const pkg = String(input?.pkg ?? '');
    const secret = stripeSecretKey();
    if (!secret) return fail(s.unavailable);
    try {
      const done = await changeCoveragePackage(builderDb(), secret, catalog(), {
        tenantId: ctx.tenant.id,
        organizationId: ctx.tenant.organizationId,
        action,
        pkg,
        requestedBy: isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`,
      });
      for (const path of PATHS) revalidateRoute(path);
      if (done.pendingPayment) return fail(c.pendingPayment);
      return { ok: true, effectiveAt: done.effectiveAt.toISOString() };
    } catch (err) {
      if (err instanceof CoverageChangeError) return fail(c.errors[err.code]);
      console.error('[cobertura] o Stripe não aceitou a troca de pacote', err);
      return fail(s.unavailable);
    }
  },
);
