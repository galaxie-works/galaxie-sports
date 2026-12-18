'use client';

import { useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
  changeSubscriptionAction,
  previewSubscriptionChangeAction,
  type SubscriptionChangeActionResult,
} from '@/app/[locale]/(app)/client/plans/actions';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import type { ChangeOptions } from '@/lib/client/subscription';
import { useI18n } from '@/lib/i18n/client';
import { dateTimeFormat, numberFormat } from '@/lib/i18n/format';
import { fill } from '@/lib/i18n/text';

/**
 * Trocar plano, faixa ou ciclo da assinatura viva (#1737): escolhe, vê o novo valor e o que se cobra agora (prévia do
 * Stripe) e confirma. A ação confere tudo de novo no servidor; os direitos mudam pelo webhook.
 */
export function SubscriptionChange({ options }: { options: ChangeOptions }) {
  const { t, locale, region } = useI18n();
  const s = t.client.planStore.subscription;
  const C = s.change;
  const [plan, setPlan] = useState(options.current.plan);
  const [tier, setTier] = useState(options.current.capacityTier);
  const [cycle, setCycle] = useState<string>(options.current.interval);
  const [preview, setPreview] = useState<(SubscriptionChangeActionResult & { target: string }) | null>(null);
  // depois de confirmar, os botões param até a página trazer a assinatura nova (o webhook leva alguns segundos)
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [pending, startTransition] = useTransition();

  const planName = (key: string) =>
    t.client.overview.plans[key as keyof typeof t.client.overview.plans] ?? key;
  const views = (n: number | null) =>
    n === null ? '∞' : numberFormat({ locale, region }, { notation: 'compact' }).format(n);
  const day = (iso: string) =>
    dateTimeFormat({ locale, region }, { dateStyle: 'long' }).format(new Date(iso));
  const cycleName = (i: string) => (i === 'year' ? s.yearly : s.monthly);
  const sched = options.scheduled;
  const money = (minor: number, currency: string) =>
    numberFormat({ locale, region }, { style: 'currency', currency: currency.toUpperCase() }).format(
      minor / 100,
    );
  const plans = options.plans.map((k) => ({ value: k, label: planName(k) }));
  const tiers = options.tiers.map((x) => ({
    value: x.key,
    label: fill(C.tier, { tier: x.key, views: views(x.viewsPerMonth) }),
  }));
  const cycles = [
    { value: 'month', label: s.monthly },
    { value: 'year', label: s.yearly },
  ];
  const tierRank = (key: string) => options.tiers.findIndex((x) => x.key === key);
  const lowerTier = tierRank(tier) < tierRank(options.current.capacityTier);
  const unchanged =
    plan === options.current.plan &&
    tier === options.current.capacityTier &&
    cycle === options.current.interval;

  const targetKey = `${plan}|${tier}|${cycle}`;
  const latest = useRef(targetKey);
  latest.current = targetKey;

  const fresh = preview?.ok && preview.target === targetKey ? preview : null;

  const reset = () => {
    setPreview(null);
    setError(null);
  };
  const run = (mode: 'preview' | 'apply') => {
    setError(null);
    setBusy(mode);
    startTransition(async () => {
      const asked = targetKey;
      const input = { plan, capacityTier: tier, interval: cycle };
      const res =
        mode === 'preview'
          ? await previewSubscriptionChangeAction(input)
          : await changeSubscriptionAction({ ...input, requestId: crypto.randomUUID() });
      setBusy(null);
      // a escolha mudou enquanto a prévia vinha: a resposta é de outro alvo e fica de fora
      if (mode === 'preview' && asked !== latest.current) return;
      if (!res.ok) return void setError(res.error ?? t.client.errors.generic);
      if (mode === 'preview') return void setPreview({ ...res, target: asked });
      setPreview(null);
      setApplied(true);
      toast.success(
        res.direction === 'same'
          ? C.doneCanceled
          : res.effectiveAt
            ? fill(C.doneScheduled, { date: day(res.effectiveAt) })
            : C.done,
      );
    });
  };

  const select = (
    label: string,
    items: { value: string; label: string }[],
    value: string,
    set: (v: string) => void,
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <Select
        items={items}
        value={value}
        onValueChange={(v) => {
          set(String(v ?? value));
          reset();
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <section aria-labelledby="trocar-plano" className="flex flex-col gap-3 border-t pt-3">
      <div className="flex flex-col gap-1">
        <h3 id="trocar-plano" className="text-sm font-medium">
          {C.title}
        </h3>
        <p className="text-muted-foreground text-xs">{C.hint}</p>
        {sched ? (
          <p className="text-sm">
            {fill(C.scheduled, {
              date: day(sched.effectiveAt),
              plan: planName(sched.plan),
              tier: sched.capacityTier,
              cycle: cycleName(sched.interval).toLowerCase(),
            })}
          </p>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {select(C.plan, plans, plan, setPlan)}
        {select(C.capacity, tiers, tier, setTier)}
        {select(C.interval, cycles, cycle, setCycle)}
      </div>
      {lowerTier ? (
        <Alert>
          <AlertDescription>{C.capacityWarning}</AlertDescription>
        </Alert>
      ) : null}
      {fresh && fresh.currency ? (
        <div className="flex flex-col gap-1 text-sm" aria-live="polite">
          <span>
            {fill(C.newTotal, {
              price: fill(fresh.interval === 'year' ? s.perYear : s.perMonth, {
                price: money(fresh.totalMinor ?? 0, fresh.currency),
              }),
            })}
          </span>
          <span className="text-muted-foreground">
            {fresh.cancelsScheduled
              ? C.undo
              : fresh.effectiveAt
                ? fill(C.effectiveAt, { date: day(fresh.effectiveAt) })
                : (fresh.dueNowMinor ?? 0) < 0
                  ? fill(C.creditNow, { price: money(-(fresh.dueNowMinor ?? 0), fresh.currency) })
                  : fill(C.dueNow, { price: money(fresh.dueNowMinor ?? 0, fresh.currency) })}
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={pending || applied || (unchanged && !sched)}
          onClick={() => run('preview')}
        >
          {busy === 'preview' ? <Spinner /> : null}
          {C.preview}
        </Button>
        {fresh ? (
          <Button size="sm" disabled={pending || applied} onClick={() => run('apply')}>
            {busy === 'apply' ? <Spinner /> : null}
            {C.confirm}
          </Button>
        ) : null}
      </div>
      {error ? (
        <span role="alert" className="text-destructive text-xs">
          {error}
        </span>
      ) : null}
    </section>
  );
}
