'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
  changeCoveragePackageAction,
  chooseCoverageCountriesAction,
  type CoverageActionResult,
} from '@/app/[locale]/(app)/client/plans/actions';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';
import { dateTimeFormat } from '@/lib/i18n/format';

const NONE = '__none__';

/**
 * Escolha dos países de liga da cobertura (#1763): uma caixa por país que a marca pode ter. A ação confere tudo de
 * novo no servidor (quantidade, troca por ciclo); aqui só a escolha e o aviso.
 */
export function CoverageCountries({
  allowed,
  initial,
  options,
  canEdit,
}: {
  allowed: number;
  initial: string[];
  options: { code: string; name: string }[];
  canEdit: boolean;
}) {
  const { t } = useI18n();
  const c = t.client.planStore.coverage;
  const [slots, setSlots] = useState<string[]>(() =>
    Array.from({ length: Math.max(allowed, 0) }, (_, i) => initial[i] ?? NONE),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nameOf = (code: string) => options.find((o) => o.code === code)?.name ?? code;

  const save = () => {
    setError(null);
    startTransition(async () => {
      const res = await chooseCoverageCountriesAction({ countries: slots.filter((s) => s !== NONE) });
      if (!res.ok) return void setError(res.error ?? t.client.errors.generic);
      toast.success(c.saved);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {slots.map((value, i) => (
          <Select
            key={i}
            value={value}
            disabled={!canEdit || pending}
            onValueChange={(v) => setSlots((s) => s.map((x, j) => (j === i ? (v ?? NONE) : x)))}
          >
            <SelectTrigger
              className="w-56"
              aria-label={fill(t.common.labelWithNumber, { label: c.countriesTitle, name: i + 1 })}
            >
              <SelectValue>{value === NONE ? '—' : nameOf(value)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>—</SelectItem>
              {options
                .filter((o) => o.code === value || !slots.includes(o.code))
                .map((o) => (
                  <SelectItem key={o.code} value={o.code}>
                    {o.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        ))}
        {canEdit ? (
          <Button size="sm" disabled={pending || slots.every((s) => s === NONE)} onClick={save}>
            {pending ? <Spinner /> : null}
            {c.save}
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

/** Comprar ou tirar um pacote: a compra cobra o proporcional na hora; a saída vale no fim do ciclo. */
export function CoveragePackageButton({
  pkg,
  name,
  action,
  label,
}: {
  pkg: string;
  name: string;
  action: 'add' | 'remove';
  label: string;
}) {
  const { t, locale, region } = useI18n();
  const c = t.client.planStore.coverage;
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = () => {
    // a compra cobra na hora: confirma antes
    if (action === 'add' && !window.confirm(fill(c.confirmBuy, { name }))) return;
    setError(null);
    startTransition(async () => {
      const res: CoverageActionResult = await changeCoveragePackageAction({ action, pkg });
      if (!res.ok) return void setError(res.error ?? t.client.errors.generic);
      if (action === 'add') toast.success(c.added);
      else
        toast.success(
          fill(c.removed, {
            date: dateTimeFormat({ locale, region }, { dateStyle: 'medium' }).format(
              new Date(res.effectiveAt!),
            ),
          }),
        );
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant={action === 'add' ? 'default' : 'outline'} disabled={pending} onClick={run}>
        {pending ? <Spinner /> : null}
        {label}
      </Button>
      {error ? (
        <span role="alert" className="text-destructive text-xs">
          {error}
        </span>
      ) : null}
    </div>
  );
}
