import type { EngageModule } from '@galaxie/db/engage-modules';

import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { UsageMeter } from '@/components/settings';
import type { EngageModuleInfo } from '@/lib/client/tenants';
import type { Locale } from '@/lib/i18n/config';
import { numberFormat } from '@/lib/i18n/format';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { fill } from '@/lib/i18n/text';

/** A partir de quanto da faixa o painel avisa que o pico está perto (#987). */
const PEAK_NEAR = 0.8;

/** O que cada módulo mede no mês (o pico do chat aparece no medidor da faixa). */
const METRICS: Record<
  EngageModule,
  readonly ('active_fans' | 'clicks' | 'credits' | 'age_checks_estimate' | 'age_checks_document')[]
> = {
  live_chat: ['active_fans'],
  communities: ['active_fans'],
  gamification: ['active_fans'],
  shopping: ['clicks'],
  cosmos_ai: ['credits'],
  age_verification: ['age_checks_estimate', 'age_checks_document'],
};

/** Nomes dos países no idioma da tela, em lista ("Canadá e Estados Unidos"). */
function countryList(codes: string[], locale: Locale, others?: string): string {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  const list = codes.map((c) => names.of(c) ?? c);
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(others ? [...list, others] : list);
}

/**
 * Módulos de engajamento do tenant (#1018): faixa contratada e uso do mês, para o cliente e para a Galaxie (que vê
 * o mesmo painel escolhendo o tenant). Sem preço: o cliente vê faixa e uso. Some quando nenhum está contratado.
 */
export function EngageModules({
  modules,
  locale,
  region = null,
  t,
}: {
  modules: EngageModuleInfo[];
  locale: Locale;
  /** Mercado dos números quando a tela está em `es` (país da organização). */
  region?: string | null;
  t: Dictionary;
}) {
  if (!modules.length) return null;
  const o = t.client.overview;
  const e = o.engage;
  const num = numberFormat({ locale, region });
  return (
    <Frame className="lg:col-span-3">
      <FramePanel className="flex flex-col gap-4">
        <FrameHeader className="p-0">
          <FrameTitle>{e.title}</FrameTitle>
          <FrameDescription>{e.description}</FrameDescription>
        </FrameHeader>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]">
          {modules.map((m) => {
            const peak = m.limits.find((l) => l.key === 'live_chat.peak_connections');
            const others = m.limits.filter((l) => l !== peak);
            return (
              <div key={m.module} className="flex flex-col gap-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{o.moduleNames[m.module]}</span>
                  <Badge variant="success-light" size="sm">
                    {e.on}
                  </Badge>
                </div>
                {peak ? (
                  <UsageMeter
                    label={e.limits[peak.key]}
                    used={m.usage.peak_connections ?? 0}
                    total={peak.value}
                  />
                ) : null}
                {peak && m.overflow?.rooms ? (
                  <p className="text-destructive text-sm" role="status">
                    {fill(e.peakOverflow, {
                      rooms: num.format(m.overflow.rooms),
                      n: num.format(m.overflow.connections),
                    })}
                  </p>
                ) : peak && (m.usage.peak_connections ?? 0) >= peak.value * PEAK_NEAR ? (
                  <p className="text-warning-foreground text-sm" role="status">
                    {fill(e.peakNear, { pct: Math.round(PEAK_NEAR * 100) })}
                  </p>
                ) : null}
                {others.map((l) => (
                  <div key={l.key} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">{e.limits[l.key]}</span>
                    <span className="text-muted-foreground tabular-nums">{num.format(l.value)}</span>
                  </div>
                ))}
                {m.unavailableIn?.length ? (
                  <p className="text-muted-foreground text-sm">
                    {fill(e.ageVerificationUnavailable, { countries: countryList(m.unavailableIn, locale) })}
                  </p>
                ) : null}
                {m.unavailableAbroad?.length || m.unavailableElsewhere ? (
                  <p className="text-muted-foreground text-sm">
                    {fill(e.ageVerificationUnavailableAbroad, {
                      countries: countryList(
                        m.unavailableAbroad ?? [],
                        locale,
                        m.unavailableElsewhere ? e.ageVerificationOtherCountries : undefined,
                      ),
                    })}
                  </p>
                ) : null}
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  {METRICS[m.module].map((metric) => (
                    <div key={metric} className="flex flex-col gap-0.5">
                      <dt className="text-muted-foreground text-xs">{e.metrics[metric]}</dt>
                      <dd className="font-semibold tabular-nums">{num.format(m.usage[metric] ?? 0)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </div>
      </FramePanel>
    </Frame>
  );
}
