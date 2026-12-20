import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { UsageMeter } from '@/components/settings';
import type { TierUsageView } from '@/lib/client/tier-usage';
import type { Locale } from '@/lib/i18n/config';
import { numberFormat } from '@/lib/i18n/format';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { fill } from '@/lib/i18n/text';

const LEVEL_BADGE = {
  ok: 'success-light',
  warn: 'warning-light',
  full: 'warning-light',
  over: 'destructive-light',
} as const;

/**
 * Uso do mês contra as faixas contratadas da marca (#1138): uso, faixa, projeção até o fim do mês e o excedente
 * previsto. Nada desliga: passar da faixa vira excedente no fechamento do mês.
 */
export function TierUsage({
  view,
  locale,
  region = null,
  t,
}: {
  view: TierUsageView | null;
  locale: Locale;
  /** Mercado dos números quando a tela está em `es` (país da organização). */
  region?: string | null;
  t: Pick<Dictionary, 'client'>;
}) {
  if (!view?.rows.length) return null;
  const o = t.client.overview;
  const x = o.tiers;
  const num = numberFormat({ locale, region });
  return (
    <Frame className="lg:col-span-3">
      <FramePanel className="flex flex-col gap-4">
        <FrameHeader className="p-0">
          <FrameTitle>{x.title}</FrameTitle>
          <FrameDescription>{x.description}</FrameDescription>
        </FrameHeader>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]">
          {view.rows.map((r) => {
            const metric = r.metric ? x.metrics[r.metric as keyof typeof x.metrics] : undefined;
            const owner = r.module ? o.moduleNames[r.module] : x.capacity;
            return (
              <div key={r.key} className="flex flex-col gap-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">{metric ?? r.key}</span>
                    <span className="text-muted-foreground text-xs">{owner}</span>
                  </span>
                  <Badge variant={LEVEL_BADGE[r.level]} size="sm">
                    {x.levels[r.level]}
                  </Badge>
                </div>
                <UsageMeter label={x.used} used={r.used} total={r.limit} />
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground text-xs">{x.projected}</dt>
                    <dd className="font-semibold tabular-nums">{num.format(r.projected)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground text-xs">{x.overage}</dt>
                    <dd className="font-semibold tabular-nums">
                      {r.overage > 0
                        ? num.format(r.overage)
                        : r.projectedOverage > 0
                          ? fill(x.overageForecast, { n: num.format(r.projectedOverage) })
                          : '—'}
                    </dd>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
        <p className="text-muted-foreground text-xs">{x.note}</p>
      </FramePanel>
    </Frame>
  );
}
