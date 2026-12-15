'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { toast } from 'sonner';

import { saveSettings } from '@/app/[locale]/(app)/settings/operations/actions';
import { settleAction } from '@/lib/settle-action';
import { useI18n } from '@/lib/i18n/client';

/**
 * Grava várias chaves numa ação só (`saveSettings`, #2125): o servidor confere todas antes e grava numa transação, então
 * uma recusa não grava nada. Cada chave fica no histórico como antes; o erro já vem com o rótulo do ajuste. Atualiza a
 * página no fim.
 */
export function useSaveSettings() {
  const router = useRouter();
  const { t } = useI18n();
  const [pending, startTransition] = useTransition();
  const apply = (
    ops: { save?: Readonly<Record<string, string>>; reset?: readonly string[] },
    ok: string,
    after?: () => void,
  ) =>
    startTransition(async () => {
      const res = await settleAction(() => saveSettings(ops));
      if (!res.ok) {
        toast.error(res.error ?? t.ops.feedback.failed);
        router.refresh();
        return;
      }
      if (res.warning) toast.warning(res.warning);
      toast.success(ok);
      after?.();
      router.refresh();
    });
  const saveAll = (changes: Readonly<Record<string, string>>, ok: string, after?: () => void) =>
    apply({ save: changes }, ok, after);
  return { pending, apply, saveAll };
}
