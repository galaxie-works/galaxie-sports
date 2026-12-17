'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { deactivatePriceAction, savePriceAction } from '@/app/[locale]/(app)/settings/plans/actions';
import { Badge } from '@/components/reui/badge';
import { Frame, FramePanel } from '@/components/reui/frame';
import { ExplainEmpty, SettingsSection } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PRICE_FORM_CURRENCIES, PRICE_FORM_INTERVALS, type PriceRowView } from '@/lib/admin/prices-shared';
import { useI18n } from '@/lib/i18n/client';
import { numberFormat } from '@/lib/i18n/format';

/**
 * Ajustes → Comercial → Planos e preços (F4 #1638): os preços ativos e, para o admin, o formulário que grava um preço
 * novo (o anterior do mesmo item, mercado, moeda e ciclo sai de venda na mesma hora).
 */
export function PricesTable({
  rows,
  options,
  canEdit,
}: {
  rows: PriceRowView[];
  options: { plan: string[]; capacity: string[]; addon: string[] };
  canEdit: boolean;
}) {
  const { t, locale, region } = useI18n();
  const T = t.ops.prices;
  const planName = (key: string) =>
    t.client.overview.plans[key as keyof typeof t.client.overview.plans] ?? key;
  const itemLabel = (kind: string, key: string) =>
    kind === 'plan'
      ? `${T.plan} · ${planName(key)}`
      : kind === 'addon'
        ? `${T.coverage} · ${key.replace(/^coverage\./, '')}`
        : `${T.capacity} · ${key}`;
  const money = (minor: number, currency: string) =>
    numberFormat({ locale, region }, { style: 'currency', currency: currency.toUpperCase() }).format(
      minor / 100,
    );

  const items = [
    ...options.plan.map((k) => ({ value: `plan:${k}`, label: itemLabel('plan', k) })),
    ...options.capacity.map((k) => ({ value: `capacity:${k}`, label: itemLabel('capacity', k) })),
    ...options.addon.map((k) => ({ value: `addon:${k}`, label: itemLabel('addon', k) })),
  ];
  const currencies = PRICE_FORM_CURRENCIES.map((c) => ({ value: c, label: c.toUpperCase() }));
  const intervals = PRICE_FORM_INTERVALS.map((i) => ({ value: i, label: T[i] }));

  const [item, setItem] = useState(items[0]?.value ?? '');
  const [market, setMarket] = useState('ZZ');
  const [currency, setCurrency] = useState<string>('usd');
  const [cycle, setCycle] = useState<string>('month');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => {
    setError(null);
    setBusy('save');
    const [itemKind, itemKey] = item.split(':');
    startTransition(async () => {
      const res = await savePriceAction({ itemKind, itemKey, market, currency, interval: cycle, amount });
      setBusy(null);
      if (!res.ok) return void setError(res.error ?? T.generic);
      setAmount('');
      toast.success(T.saved);
    });
  };

  const deactivate = (id: string) => {
    setBusy(id);
    startTransition(async () => {
      const res = await deactivatePriceAction(id);
      setBusy(null);
      if (!res.ok) return void toast.error(res.error ?? T.generic);
      toast.success(T.deactivated);
    });
  };

  return (
    <SettingsSection title={T.title} description={T.description}>
      {canEdit && items.length ? (
        <Frame>
          <FramePanel className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="flex flex-col gap-1.5 lg:col-span-2">
                <Label>{T.item}</Label>
                <Select items={items} value={item} onValueChange={(v) => setItem(String(v ?? ''))}>
                  <SelectTrigger aria-label={T.item}>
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
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="price-market">{T.market}</Label>
                <Input
                  id="price-market"
                  value={market}
                  maxLength={2}
                  onChange={(e) => setMarket(e.target.value.toUpperCase())}
                  aria-describedby="price-market-hint"
                />
                <span id="price-market-hint" className="text-muted-foreground text-xs">
                  {T.marketHint}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{T.currency}</Label>
                <Select
                  items={currencies}
                  value={currency}
                  onValueChange={(v) => setCurrency(String(v ?? 'usd'))}
                >
                  <SelectTrigger aria-label={T.currency}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencies.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{T.interval}</Label>
                <Select items={intervals} value={cycle} onValueChange={(v) => setCycle(String(v ?? 'month'))}>
                  <SelectTrigger aria-label={T.interval}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {intervals.map((i) => (
                      <SelectItem key={i.value} value={i.value}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="price-amount">{T.amount}</Label>
                <Input
                  id="price-amount"
                  inputMode="decimal"
                  className="w-48"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-describedby="price-amount-hint"
                />
              </div>
              <Button disabled={pending || !amount.trim()} onClick={save}>
                {busy === 'save' ? <Spinner /> : null}
                {T.save}
              </Button>
            </div>
            <span id="price-amount-hint" className="text-muted-foreground text-xs">
              {T.amountHint}
            </span>
            {error ? (
              <span role="alert" className="text-destructive text-xs">
                {error}
              </span>
            ) : null}
          </FramePanel>
        </Frame>
      ) : null}
      {!canEdit ? <p className="text-muted-foreground text-xs">{T.notAllowed}</p> : null}
      <Frame>
        <FramePanel className="p-0">
          {rows.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{T.item}</TableHead>
                  <TableHead>{T.market}</TableHead>
                  <TableHead>{T.interval}</TableHead>
                  <TableHead className="text-right">{T.amount}</TableHead>
                  <TableHead>{T.stripe}</TableHead>
                  <TableHead>{T.createdBy}</TableHead>
                  {canEdit ? <TableHead /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{itemLabel(r.itemKind, r.itemKey)}</TableCell>
                    <TableCell>{r.market}</TableCell>
                    <TableCell>{r.interval === 'year' ? T.year : T.month}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(r.amountMinor, r.currency)}
                    </TableCell>
                    <TableCell>
                      {r.stripePriceId ? (
                        <code className="text-xs">{r.stripePriceId}</code>
                      ) : (
                        <Badge variant="secondary" size="sm">
                          {T.pending}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">{r.createdBy}</TableCell>
                    {canEdit ? (
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => deactivate(r.id)}
                        >
                          {busy === r.id ? <Spinner /> : null}
                          {T.deactivate}
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <ExplainEmpty title={T.empty} />
          )}
        </FramePanel>
      </Frame>
    </SettingsSection>
  );
}
