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
import { revalidatePath } from 'next/cache';

import {
  canStartModuleTrial,
  ModuleTrialError,
  openBillingPortal,
  QuoteError,
  startModuleTrial,
  startSubscriptionCheckout,
  stateHasAccess,
  SubscriptionCheckoutError,
  suspendedForPayment,
} from '@galaxie/billing';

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
      for (const path of PATHS) revalidatePath(path);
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
