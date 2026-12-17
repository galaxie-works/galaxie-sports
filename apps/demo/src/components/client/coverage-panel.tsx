import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { readCoverageSummary } from '@/lib/client/coverage';
import { canContractModules, canManageBilling } from '@/lib/client/permissions';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { getLocale } from '@/lib/i18n/server';
import { formatMoney } from '@/lib/i18n/format';
import { fill } from '@/lib/i18n/text';

import type { ClientAreaContext } from './client-area';
import { CoverageCountries, CoveragePackageButton } from './coverage-controls';

/**
 * Cobertura de dados em Planos e módulos (#1763, fase 3): os países de liga que a marca escolhe (o plano inclui um
 * número, o pacote de país soma) e os pacotes por região ou esporte à venda, com o preço de Ajustes. Comprar cobra o
 * proporcional na hora; tirar vale no fim do ciclo; uma troca por ciclo. O portal do Stripe não muda assinatura de
 * vários produtos, por isso os botões ficam aqui.
 */
export async function CoveragePanel({ ctx, t }: { ctx: ClientAreaContext; t: Dictionary }) {
  const { tenant } = ctx;
  if (!tenant.organizationId) return null;
  const c = t.client.planStore.coverage;
  const s = t.client.planStore.subscription;
  const locale = await getLocale();
  const summary = await readCoverageSummary(tenant.id, tenant.organizationId, locale).catch(
    (err: unknown) => {
      console.error('Planos e módulos: não foi possível ler a cobertura', err);
      return null;
    },
  );
  if (!summary) return null;
  const money = (minor: number, currency: string) =>
    formatMoney(minor / 100, currency, { locale, region: tenant.organizationCountry });
  const canBuy = canManageBilling(ctx) && summary.hasSubscription;
  const included = summary.allowed - summary.extraCountries;

  return (
    <Frame>
      <FramePanel className="flex flex-col gap-3">
        <FrameHeader className="p-0">
          <FrameTitle>
            <h2 id="cobertura">{c.title}</h2>
          </FrameTitle>
          <FrameDescription>{c.description}</FrameDescription>
        </FrameHeader>
        {summary.all ? (
          <p className="text-sm">{c.all}</p>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-medium">{c.countriesTitle}</h3>
              <p className="text-muted-foreground text-xs">
                {fill(c.countriesHint, { included, allowed: summary.allowed })}
              </p>
              {!summary.defined ? <p className="text-muted-foreground text-xs">{c.notDefined}</p> : null}
              <CoverageCountries
                allowed={summary.allowed}
                initial={summary.countries}
                options={summary.countryOptions}
                canEdit={canContractModules(ctx)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <h3 id="cobertura-pacotes" className="text-sm font-medium">
                {c.packagesTitle}
              </h3>
              {!summary.hasSubscription ? (
                <p className="text-muted-foreground text-xs">{c.needsSubscription}</p>
              ) : null}
              <ul aria-labelledby="cobertura-pacotes" className="divide-border flex flex-col divide-y">
                {summary.packages.map((p) => (
                  <li key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium">{p.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {p.price
                          ? fill(p.price.interval === 'year' ? s.perYear : s.perMonth, {
                              price: money(p.price.amountMinor, p.price.currency),
                            })
                          : c.noPrice}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {p.subscribed ? <Badge variant="success-light">{c.subscribed}</Badge> : null}
                      {canBuy && p.price && (p.kind === 'country' || !p.subscribed) ? (
                        <CoveragePackageButton
                          pkg={p.key}
                          name={p.name}
                          action="add"
                          label={p.kind === 'country' ? c.addCountry : c.add}
                        />
                      ) : null}
                      {canBuy && p.subscribed ? (
                        <CoveragePackageButton
                          pkg={p.key}
                          name={p.name}
                          action="remove"
                          label={p.kind === 'country' ? c.removeCountry : c.remove}
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </FramePanel>
    </Frame>
  );
}
