'use client';

import { Activity, Download } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { ExplainEmpty, SettingsSection } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';
import {
  avgResponse,
  HEALTH_MODULES,
  HEALTH_PERIODS,
  hiddenPct,
  perMinute,
  shortDuration,
  sumPlaces,
  type HealthModule,
  type HealthPeriod,
  type HealthPlace,
} from '@/lib/moderation/health-utils';
import { numberFormat } from '@/lib/i18n/format';

/**
 * Saúde da moderação (#958): os números do período para o chat e as Comunidades, um cartão por métrica e uma linha por
 * sala ou Comunidade. O período e o módulo ficam na URL; o CSV leva os mesmos filtros. O membro com escopo recebe só os
 * lugares dele (o servidor já cortou), e os créditos só aparecem para quem vê o dinheiro da Cosmos.
 */
export function HealthPanel({
  rows,
  from,
  to,
  period,
  module,
  showCredits,
}: {
  rows: HealthPlace[];
  from: string;
  to: string;
  period: HealthPeriod;
  module: HealthModule | null;
  showCredits: boolean;
}) {
  const { t, locale } = useI18n();
  const T = t.moderation.health;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const num = numberFormat(locale);
  const dec = numberFormat(locale, { maximumFractionDigits: 1 });
  const [start, end] = [new Date(from), new Date(to)];
  const total = sumPlaces(rows);
  const pct = (v: number | null) => (v === null ? '—' : `${v}%`);

  const setParam = (key: 'period' | 'module', value: string, fallback: string) => {
    const p = new URLSearchParams(search.toString());
    p.set('tab', 'health');
    if (value === fallback) p.delete(key);
    else p.set(key, value);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  };

  const csv = new URLSearchParams({ period, ...(module ? { module } : {}) });
  const placeName = (r: HealthPlace) => r.name ?? T.unnamed[r.kind];

  const tiles: { key: string; label: string; value: string; hint: string }[] = [
    {
      key: 'volume',
      label: T.tiles.volume,
      value: num.format(total.items),
      hint: fill(T.tiles.perMinute, { value: dec.format(perMinute(total.items, start, end)) }),
    },
    { key: 'hidden', label: T.tiles.hidden, value: pct(hiddenPct(total)), hint: T.tiles.hiddenHint },
    { key: 'reports', label: T.tiles.reports, value: num.format(total.reports), hint: '' },
    {
      key: 'response',
      label: T.tiles.response,
      value: shortDuration(avgResponse(total)),
      hint: fill(T.tiles.responseHint, { count: num.format(total.responded) }),
    },
    {
      key: 'decisions',
      label: T.tiles.decisions,
      value: num.format(total.byCosmos + total.byFilter + total.byPeople),
      hint: fill(T.tiles.decisionsHint, {
        cosmos: num.format(total.byCosmos),
        filter: num.format(total.byFilter),
        people: num.format(total.byPeople),
      }),
    },
    {
      key: 'appeals',
      label: T.tiles.appeals,
      value: num.format(total.appeals),
      hint: fill(T.tiles.appealsHint, {
        pending: num.format(total.appealsPending),
        overdue: num.format(total.appealsOverdue),
        late: num.format(total.appealsLate),
      }),
    },
    ...(showCredits
      ? [
          {
            key: 'credits',
            label: T.tiles.credits,
            value: dec.format(total.credits),
            hint: T.tiles.creditsHint,
          },
        ]
      : []),
  ];

  return (
    <SettingsSection
      title={T.title}
      description={T.description}
      action={
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<a href={`/api/client/moderation/health?${csv.toString()}`} download />}
        >
          <Download aria-hidden />
          {T.export}
        </Button>
      }
    >
      <div className="flex flex-wrap gap-2">
        <Select value={period} onValueChange={(v) => setParam('period', String(v ?? '7d'), '7d')}>
          <SelectTrigger aria-label={T.period} className="w-48">
            <SelectValue>{(v: string) => T.periods[v as HealthPeriod] ?? v}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {HEALTH_PERIODS.map((p) => (
              <SelectItem key={p} value={p}>
                {T.periods[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={module ?? 'all'} onValueChange={(v) => setParam('module', String(v ?? 'all'), 'all')}>
          <SelectTrigger aria-label={T.module} className="w-48">
            <SelectValue>
              {(v: string) => (v === 'all' ? T.allModules : (T.modules[v as HealthModule] ?? v))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{T.allModules}</SelectItem>
            {HEALTH_MODULES.map((m) => (
              <SelectItem key={m} value={m}>
                {T.modules[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.key} className="flex flex-col gap-1 rounded-lg border p-3">
            <dt className="text-muted-foreground text-xs">{tile.label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{tile.value}</dd>
            {tile.hint ? <dd className="text-muted-foreground text-xs">{tile.hint}</dd> : null}
          </div>
        ))}
      </dl>
      {rows.length === 0 ? (
        <ExplainEmpty icon={Activity} title={T.title} description={T.empty} className="rounded-xl border" />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{T.table.place}</TableHead>
                <TableHead className="text-right">{T.table.volume}</TableHead>
                <TableHead className="text-right">{T.table.hidden}</TableHead>
                <TableHead className="text-right">{T.table.reports}</TableHead>
                <TableHead className="text-right">{T.table.decisions}</TableHead>
                <TableHead className="text-right">{T.table.response}</TableHead>
                <TableHead className="text-right">{T.table.appeals}</TableHead>
                {showCredits ? <TableHead className="text-right">{T.table.credits}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{placeName(r)}</span>
                      <span className="text-muted-foreground text-xs">{T.kinds[r.kind]}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <div className="flex flex-col items-end">
                      <span>{num.format(r.items)}</span>
                      <span className="text-muted-foreground text-xs">
                        {fill(T.tiles.perMinute, { value: dec.format(perMinute(r.items, start, end)) })}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{pct(hiddenPct(r))}</TableCell>
                  <TableCell className="text-right tabular-nums">{num.format(r.reports)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {num.format(r.byCosmos)} / {num.format(r.byFilter)} / {num.format(r.byPeople)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{shortDuration(avgResponse(r))}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {num.format(r.appeals)}
                    {r.appealsOverdue > 0 ? (
                      <span className="text-destructive ml-1 text-xs" title={T.columns.appealsOverdue}>
                        ({num.format(r.appealsOverdue)})
                      </span>
                    ) : null}
                  </TableCell>
                  {showCredits ? (
                    <TableCell className="text-right tabular-nums">{dec.format(r.credits)}</TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </SettingsSection>
  );
}
