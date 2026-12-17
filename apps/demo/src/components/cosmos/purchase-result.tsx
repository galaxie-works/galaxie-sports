'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ActionNotice } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { cosmosPurchaseStatus } from '@/lib/cosmos/actions';
import { useI18n } from '@/lib/i18n/client';
import { numberFormat } from '@/lib/i18n/format';
import { fill } from '@/lib/i18n/text';

type Phase = 'processing' | 'success' | 'failed' | 'canceled' | 'timeout';

/** Intervalo da consulta enquanto o Stripe não confirma (o Pix pode levar minutos). */
const POLL_MS = 3000;
/** Desiste de esperar depois disto (~5 min) e diz que ainda não confirmou; o crédito continua entrando pelo webhook. */
export const POLL_LIMIT = 100;

/**
 * Volta do Checkout (`?purchase=<intenção>&status=success|canceled`): mostra "processando" e pergunta a
 * situação até o webhook confirmar, depois o resultado. "Tentar de novo" reabre a compra.
 */
export function PurchaseResult({
  purchaseId,
  returned,
  onRetry,
}: {
  purchaseId: string;
  returned: 'success' | 'canceled';
  onRetry: () => void;
}) {
  const { t, locale, region } = useI18n();
  const T = t.cosmos.purchase;
  const router = useRouter();
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>(returned === 'canceled' ? 'canceled' : 'processing');
  const [credits, setCredits] = useState(0);
  /** Cada rodada de consultas; "Conferir de novo" abre outra depois do prazo. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (returned === 'canceled') return;
    let tries = 0;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      tries += 1;
      const r = await cosmosPurchaseStatus(purchaseId).catch(() => null);
      if (stop) return;
      if (r?.ok && r.status === 'paid') {
        setCredits(r.credits ?? 0);
        setPhase('success');
        router.refresh();
        return;
      }
      if (r?.ok && r.status && r.status !== 'pending') {
        setPhase('failed');
        return;
      }
      if (tries < POLL_LIMIT) timer = setTimeout(check, POLL_MS);
      // sem resposta no prazo, não fica em "processando" para sempre (#2127)
      else setPhase('timeout');
    };
    timer = setTimeout(check, 0);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [purchaseId, returned, router, round]);

  const dismiss = () => router.replace(pathname, { scroll: false });
  const n = numberFormat({ locale, region });

  if (phase === 'processing')
    return (
      <ActionNotice tone="info" title={T.processingTitle}>
        {T.processing}
      </ActionNotice>
    );
  if (phase === 'timeout')
    return (
      <ActionNotice
        tone="warning"
        title={T.timeoutTitle}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setPhase('processing');
              setRound((r) => r + 1);
            }}
          >
            {T.recheck}
          </Button>
        }
      >
        {T.timeout}
      </ActionNotice>
    );
  if (phase === 'success')
    return (
      <ActionNotice
        tone="info"
        title={T.successTitle}
        action={
          <Button size="sm" variant="outline" onClick={dismiss}>
            {T.close}
          </Button>
        }
      >
        {fill(T.success, { credits: n.format(credits) })}
      </ActionNotice>
    );
  return (
    <ActionNotice
      tone={phase === 'failed' ? 'error' : 'warning'}
      title={phase === 'failed' ? T.failedTitle : T.canceledTitle}
      action={
        <Button
          size="sm"
          onClick={() => {
            dismiss();
            onRetry();
          }}
        >
          {T.retry}
        </Button>
      }
    >
      {phase === 'failed' ? T.failed : T.canceled}
    </ActionNotice>
  );
}
