'use server';

/**
 * Compra de créditos da Cosmos AI (#993) no painel do cliente: cria a intenção de compra e abre o Checkout do
 * Stripe. O tenant sai sempre da sessão (`readClientContext`), nunca do navegador; o crédito só entra depois,
 * pelo webhook da API com o pagamento confirmado. A chave secreta do Stripe fica só no servidor.
 */
import { withStaffAudit } from '@/lib/client/staff';
import {
  attachCheckoutSession,
  createCheckoutSession,
  createPurchaseIntent,
  getPurchaseIntent,
  isCosmosError,
  listPackages,
  type CreditPackageView,
  configureAutoRecharge,
  disableCosmos,
  enableCosmos,
  getAutoRecharge,
  toClientWallet,
} from '@galaxie/cosmos';

import { builderDb } from '@/lib/builder/store';
import { revalidateCosmos } from '@/lib/cosmos/revalidate';
import { readClientContext, type ClientContext } from '@/lib/client/session';
import { isUuid } from '@/lib/client/tenants';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';

import {
  checkoutUrls,
  cosmosAccessError,
  packageMarket,
  stripeSecretKey,
  type CosmosPanelAction,
} from './config';

async function texts() {
  const locale = await getRequestLocale();
  return { locale, t: getDictionary(locale).cosmos.checkout };
}

type Gate =
  | { error: string }
  | {
      ctx: ClientContext & { tenant: NonNullable<ClientContext['tenant']> };
      locale: string;
      t: Awaited<ReturnType<typeof texts>>['t'];
    };

/**
 * Sessão, tenant e cargo (#1019) antes de qualquer coisa: `cosmos.view` para ler, `cosmos.manage` para comprar,
 * mexer na recarga automática e ligar ou desligar. A recusa volta como texto, nunca como 500.
 */
async function gate(action: CosmosPanelAction): Promise<Gate> {
  const [ctx, { locale, t }] = await Promise.all([readClientContext(), texts()]);
  const denied = cosmosAccessError(ctx, action);
  if (denied === 'forbidden') return { error: t.errors.forbidden };
  if (denied === 'noTenant' || !ctx?.tenant) return { error: t.errors.noTenant };
  if (denied === 'role')
    return { error: action === 'cosmos.manage' ? t.errors.notAllowed : t.errors.viewNotAllowed };
  return { ctx: { ...ctx, tenant: ctx.tenant }, locale, t };
}

/** Pacotes à venda no mercado do cliente (a janela de compra do #995 lista estes). */
export async function listCosmosPackages(): Promise<{
  ok: boolean;
  packages?: CreditPackageView[];
  error?: string;
}> {
  const g = await gate('cosmos.view');
  if ('error' in g) return { ok: false, error: g.error };
  return { ok: true, packages: await listPackages(builderDb(), packageMarket(g.ctx.tenant.markets)) };
}

export interface CheckoutResult {
  ok: boolean;
  /** Página do Checkout do Stripe, para onde o navegador vai. */
  url?: string;
  purchaseIntentId?: string;
  error?: string;
}

/** Cria a intenção de compra e abre o Checkout do pacote escolhido. */
export const startCosmosCheckout = withStaffAudit(
  'cosmos.credits.checkout',
  async function startCosmosCheckout(packageId: string): Promise<CheckoutResult> {
    const g = await gate('cosmos.manage');
    if ('error' in g) return { ok: false, error: g.error };
    const { ctx, locale, t } = g;
    if (!isUuid(packageId)) return { ok: false, error: t.errors.unknownPackage };
    const secret = stripeSecretKey();
    if (!secret) return { ok: false, error: t.errors.unavailable };

    const db = builderDb();
    try {
      const auto = await getAutoRecharge(db, ctx.tenant.id);
      const intent = await createPurchaseIntent(db, {
        tenantId: ctx.tenant.id,
        packageId,
        market: packageMarket(ctx.tenant.markets),
        userId: ctx.userId,
      });
      const urls = checkoutUrls(intent.id);
      const session = await createCheckoutSession(secret, {
        purchaseIntentId: intent.id,
        tenantId: ctx.tenant.id,
        productName: fill(t.productName, { name: intent.package.name, credits: intent.package.credits }),
        amountCents: intent.package.priceCents,
        currency: intent.package.currency,
        successUrl: urls.success,
        cancelUrl: urls.cancel,
        locale,
        customerEmail: ctx.email,
        // recarga automática ligada e ainda sem cartão: esta compra salva o cartão para as próximas
        saveCard: Boolean(auto?.enabled && !auto.hasCard),
      });
      await attachCheckoutSession(db, {
        tenantId: ctx.tenant.id,
        purchaseIntentId: intent.id,
        checkoutSessionId: session.id,
      });
      return { ok: true, url: session.url, purchaseIntentId: intent.id };
    } catch (err) {
      if (isCosmosError(err, 'unknown_package')) return { ok: false, error: t.errors.unknownPackage };
      console.error('[cosmos] checkout do Stripe falhou', err);
      return { ok: false, error: t.errors.generic };
    }
  },
);

/** Situação da compra na volta do Checkout (o passo "processando" pergunta até sair de `pending`). */
export async function cosmosPurchaseStatus(
  purchaseIntentId: string,
): Promise<{ ok: boolean; status?: string; credits?: number; error?: string }> {
  const g = await gate('cosmos.view');
  if ('error' in g) return { ok: false, error: g.error };
  if (!isUuid(purchaseIntentId)) return { ok: false, error: g.t.errors.generic };
  const row = await getPurchaseIntent(builderDb(), g.ctx.tenant.id, purchaseIntentId);
  if (!row) return { ok: false, error: g.t.errors.generic };
  return { ok: true, status: row.status, credits: row.credits };
}

/**
 * Liga a Cosmos do tenant (Visão geral, switch "Habilitar Cosmos AI"): cria a carteira e concede o teste uma
 * única vez. Religar não dá outro teste.
 */
export const enableCosmosAction = withStaffAudit(
  'cosmos.enable',
  async function enableCosmosAction(): Promise<{
    ok: boolean;
    /** Esta chamada concedeu o teste (primeira vez). */
    granted?: boolean;
    wallet?: ReturnType<typeof toClientWallet>;
    error?: string;
  }> {
    const g = await gate('cosmos.manage');
    if ('error' in g) return { ok: false, error: g.error };
    try {
      const r = await enableCosmos(builderDb(), g.ctx.tenant.id, { userId: g.ctx.userId });
      revalidateCosmos();
      return { ok: true, granted: r.trialGranted, wallet: toClientWallet(r.wallet) };
    } catch (err) {
      console.error('[cosmos] ligar a Cosmos falhou', err);
      return { ok: false, error: g.t.errors.generic };
    }
  },
);

/** Desliga a Cosmos do tenant (switch da Visão geral): nenhuma função gasta mais; saldo e extrato ficam. */
export const disableCosmosAction = withStaffAudit(
  'cosmos.disable',
  async function disableCosmosAction(): Promise<{ ok: boolean; error?: string }> {
    const g = await gate('cosmos.manage');
    if ('error' in g) return { ok: false, error: g.error };
    try {
      await disableCosmos(builderDb(), g.ctx.tenant.id);
      revalidateCosmos();
      return { ok: true };
    } catch (err) {
      console.error('[cosmos] desligar a Cosmos falhou', err);
      return { ok: false, error: g.t.errors.generic };
    }
  },
);

export interface AutoRechargeForm {
  enabled: boolean;
  packageId: string;
  thresholdCredits: number;
  /** A caixa "Aceito a cobrança recorrente" marcada. */
  accepted: boolean;
}

/** Liga, muda ou desliga a recarga automática; ligar exige o aceite explícito, gravado com quem e quando. */
export const saveAutoRecharge = withStaffAudit(
  'cosmos.auto-recharge.save',
  async function saveAutoRecharge(form: AutoRechargeForm): Promise<{ ok: boolean; error?: string }> {
    const g = await gate('cosmos.manage');
    if ('error' in g) return { ok: false, error: g.error };
    const { t } = g;
    // desligar não depende do pacote nem do limite (o pacote pode ter sido desativado)
    if (form.enabled && !isUuid(form.packageId)) return { ok: false, error: t.errors.unknownPackage };
    try {
      await configureAutoRecharge(builderDb(), {
        tenantId: g.ctx.tenant.id,
        enabled: form.enabled,
        packageId: form.enabled ? form.packageId : null,
        thresholdCredits: form.enabled ? Number(form.thresholdCredits) : null,
        accepted: form.accepted === true,
        userId: g.ctx.userId,
        market: packageMarket(g.ctx.tenant.markets),
      });
      revalidateCosmos();
      return { ok: true };
    } catch (err) {
      if (isCosmosError(err, 'consent_required')) return { ok: false, error: t.errors.consentRequired };
      if (isCosmosError(err, 'unknown_package')) return { ok: false, error: t.errors.unknownPackage };
      if (isCosmosError(err, 'invalid_amount')) return { ok: false, error: t.errors.invalidThreshold };
      console.error('[cosmos] recarga automática falhou', err);
      return { ok: false, error: t.errors.generic };
    }
  },
);
