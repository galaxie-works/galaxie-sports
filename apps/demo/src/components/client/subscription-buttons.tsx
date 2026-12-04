'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
  openBillingPortalAction,
  startSubscriptionAction,
  type BillingRedirectResult,
} from '@/app/[locale]/(app)/client/plans/actions';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/lib/i18n/client';

/**
 * Botões da assinatura (F4 #1638): "Assinar mensal" e "Assinar anual" abrem o Checkout do Stripe; "Gerenciar cobrança"
 * abre o portal. A ação confere tudo de novo no servidor; aqui só o clique, o aviso e o redirecionamento. Na volta do
 * Checkout (`?subscription=success|canceled`), um aviso diz o que aconteceu.
 */
export function SubscriptionButtons({
  intervals,
  manage,
}: {
  intervals: ('month' | 'year')[];
  manage: boolean;
}) {
  const { t } = useI18n();
  const s = t.client.planStore.subscription;
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const params = useSearchParams();
  const back = params.get('subscription');

  useEffect(() => {
    if (back === 'success') toast.success(s.success);
    else if (back === 'canceled') toast.info(s.canceled);
  }, [back, s.success, s.canceled]);

  const go = (key: string, run: () => Promise<BillingRedirectResult>) => {
    setError(null);
    setBusy(key);
    startTransition(async () => {
      const res = await run();
      if (!res.ok || !res.url) {
        setBusy(null);
        return void setError(res.error ?? t.client.errors.generic);
      }
      toast.message(s.redirecting);
      window.location.assign(res.url);
    });
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap gap-2">
        {intervals.map((interval) => (
          <Button
            key={interval}
            size="sm"
            variant={interval === 'year' ? 'outline' : 'default'}
            disabled={pending}
            onClick={() => go(interval, () => startSubscriptionAction({ interval }))}
          >
            {busy === interval ? <Spinner /> : null}
            {interval === 'year' ? s.subscribeYearly : s.subscribeMonthly}
          </Button>
        ))}
        {manage ? (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => go('portal', () => openBillingPortalAction())}
          >
            {busy === 'portal' ? <Spinner /> : null}
            {s.manage}
          </Button>
        ) : null}
      </div>
      {error ? (
        <span role="alert" className="text-destructive text-xs">
          {error}
        </span>
      ) : null}
    </div>
  );
}
