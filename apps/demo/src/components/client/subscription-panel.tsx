import { Suspense } from 'react';

import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { canManageBilling } from '@/lib/client/permissions';
import { readSubscriptionSummary } from '@/lib/client/subscription';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { getFormatters, getLocale } from '@/lib/i18n/server';
import { formatMoney } from '@/lib/i18n/format';
import { fill } from '@/lib/i18n/text';

import type { ClientAreaContext } from './client-area';
import { SubscriptionButtons } from './subscription-buttons';
import { SubscriptionChange } from './subscription-change';

type BadgeVariant = 'success-light' | 'info-light' | 'warning-light' | 'destructive-light' | 'secondary';

const STATUS_VARIANT: Record<string, BadgeVariant> = {
  active: 'success-light',
  trialing: 'info-light',
  past_due: 'warning-light',
  unpaid: 'destructive-light',
  incomplete: 'warning-light',
  paused: 'secondary',
};

/**
 * Assinatura da organização em Planos e módulos (F4 #1638): o valor do plano da marca com a faixa de capacidade,
 * mensal e anual, e os botões do Stripe para o Dono e o Financeiro. Com assinatura, a situação, a renovação e o
 * portal. Sem preço cadastrado (ou plano por contrato), só o aviso.
 */
export async function SubscriptionPanel({ ctx, t }: { ctx: ClientAreaContext; t: Dictionary }) {
  const { tenant } = ctx;
  if (!tenant.organizationId) return null;
  const s = t.client.planStore.subscription;
  const canManage = canManageBilling(ctx);
  const [summary, fmt, locale] = await Promise.all([
    readSubscriptionSummary(tenant.id, tenant.organizationId, canManage).catch((err: unknown) => {
      console.error('Planos e módulos: não foi possível ler a assinatura', err);
      return null;
    }),
    getFormatters(),
    getLocale(),
  ]);
  if (!summary || summary.isGalaxie) return null;
  const money = (minor: number, currency: string) =>
    formatMoney(minor / 100, currency, { locale, region: tenant.organizationCountry });
  const planName = (plan: string) =>
    t.client.overview.plans[plan as keyof typeof t.client.overview.plans] ?? plan;
  const sub = summary.subscription;
  const first = summary.quotes[0];

  return (
    <Frame>
      <FramePanel className="flex flex-col gap-3">
        <FrameHeader className="p-0">
          <FrameTitle>
            <h2 id="assinatura">{s.title}</h2>
          </FrameTitle>
          <FrameDescription>{s.description}</FrameDescription>
        </FrameHeader>
        {sub ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={STATUS_VARIANT[sub.status] ?? 'secondary'}>{s.status[sub.status]}</Badge>
            <span className="text-muted-foreground">{sub.interval === 'year' ? s.yearly : s.monthly}</span>
            {sub.currentPeriodEnd ? (
              <span className="text-muted-foreground">
                {fill(sub.cancelAtPeriodEnd ? s.endsAt : s.since, { date: fmt.date(sub.currentPeriodEnd) })}
              </span>
            ) : null}
          </div>
        ) : first ? (
          <div className="flex flex-col gap-1 text-sm">
            <span>{fill(s.includes, { plan: planName(first.plan), tier: first.capacityTier })}</span>
            <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
              {summary.quotes.map((q) => (
                <li key={q.interval}>
                  {(q.interval === 'year' ? s.yearly : s.monthly) + ': '}
                  {fill(q.interval === 'year' ? s.perYear : s.perMonth, {
                    price: money(q.totalMinor, q.currency),
                  })}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {summary.quoteError === 'contract' ? s.contractOnly : s.noPrice}
          </p>
        )}
        {canManage && (sub || summary.quotes.length) ? (
          <Suspense>
            <SubscriptionButtons
              intervals={sub ? [] : summary.quotes.map((q) => q.interval)}
              manage={Boolean(sub) || summary.hasCustomer}
            />
          </Suspense>
        ) : !canManage && (sub || summary.quotes.length) ? (
          <p className="text-muted-foreground text-xs">{s.notAllowed}</p>
        ) : null}
        {canManage && sub ? <p className="text-muted-foreground text-xs">{s.manageHint}</p> : null}
        {canManage && sub && summary.change && ['active', 'trialing'].includes(sub.status) ? (
          <SubscriptionChange options={summary.change} />
        ) : null}
      </FramePanel>
    </Frame>
  );
}
