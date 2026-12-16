import { canStartModuleTrial, type StoreItem, type StoreState } from '@galaxie/billing';

import { Badge } from '@/components/reui/badge';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { buttonVariants } from '@/components/ui/button';
import { getTenantPlanStore } from '@/lib/client/entitlements';
import { canContractModules } from '@/lib/client/permissions';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { getFormatters } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';
import { CONTACT_EMAIL } from '@/lib/site';

import type { ClientAreaContext } from './client-area';
import { FocusModule } from './focus-module';
import { ModuleTrialButton } from './module-trial-button';
import { CoveragePanel } from './coverage-panel';
import { SubscriptionPanel } from './subscription-panel';

type BadgeVariant =
  'success-light' | 'info-light' | 'primary-light' | 'warning-light' | 'outline' | 'secondary';

/** Cor do estado: o que o tenant tem em verde, o que dá para contratar em azul, o resto neutro. */
const STATE_VARIANT: Record<StoreState, BadgeVariant> = {
  included: 'success-light',
  trial: 'info-light',
  available: 'primary-light',
  needs_plan: 'warning-light',
  contract: 'outline',
  soon: 'secondary',
  closed: 'outline',
  blocked: 'outline',
};

/**
 * Loja de features do tenant: cada módulo do catálogo com o estado para este tenant (#1137). Desde a F3 (decisão 9),
 * o cartão disponível com teste ganha "Ativar teste de N dias" para quem contrata (`canContractModules`), e o cartão em
 * teste mostra o prazo e "Contratar antes do fim" (o checkout é da F4: o botão abre o contato com a Galaxie).
 * `focusModule` (do `upgrade_url` da API) destaca o cartão do módulo que a requisição pediu e rola a tela até ele.
 */
export async function PlansPanel({
  ctx,
  t,
  focusModule,
}: {
  ctx: ClientAreaContext;
  t: Dictionary;
  focusModule?: string;
}) {
  const { tenant } = ctx;
  const p = t.client.planStore;
  const o = t.client.overview;
  const [store, fmt] = await Promise.all([
    getTenantPlanStore(tenant.id).catch((err: unknown) => {
      // catálogo ausente ou inválido, banco fora: aparece no log, não só na tela
      console.error('Planos e módulos: não foi possível ler os direitos do tenant', err);
      return null;
    }),
    getFormatters(),
  ]);
  if (!store) return <p className="text-muted-foreground text-sm">{p.unavailable}</p>;
  const canContract = canContractModules(ctx);

  const planName = (plan: string) => o.plans[plan as keyof typeof o.plans] ?? plan;
  const moduleName = (item: StoreItem) =>
    o.moduleNames[item.module as keyof typeof o.moduleNames] ?? item.name;
  const groups = [
    { id: 'data', title: p.data, items: store.items.filter((i) => i.kind === 'data') },
    { id: 'engage', title: p.engage, items: store.items.filter((i) => i.kind === 'engage') },
  ];
  // módulo fora do catálogo (link antigo ou digitado): sem destaque nem aviso; conta sem acesso (`blocked`): só o
  // destaque, o aviso de conta bloqueada acima já explica
  const focused = focusModule ? store.items.find((i) => i.module === focusModule) : undefined;
  const contractHref = (item: StoreItem) =>
    `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(fill(p.contractSubject, { module: moduleName(item), tenant: tenant.name }))}`;

  return (
    <div className="flex flex-col gap-4">
      <Frame>
        <FramePanel className="flex flex-col gap-2">
          <FrameHeader className="p-0">
            <FrameTitle>{p.title}</FrameTitle>
            <FrameDescription>{p.description}</FrameDescription>
          </FrameHeader>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{p.current}</span>
            <Badge variant="secondary">{planName(store.entitlements.plan)}</Badge>
          </div>
          {store.items.some((i) => i.state === 'blocked') ? (
            <p role="status" className="text-warning-foreground text-sm">
              {p.blockedNotice}
            </p>
          ) : null}
          {focused && focused.state !== 'blocked' ? (
            <p role="status" className="text-sm">
              {fill(
                focused.state === 'included' || focused.state === 'trial' ? p.focusIncluded : p.focusNotice,
                {
                  module: moduleName(focused),
                },
              )}{' '}
              <a href={`#modulo-${focused.module}`} className="text-primary underline underline-offset-4">
                {p.focusLink}
              </a>
            </p>
          ) : null}
        </FramePanel>
      </Frame>
      {focused ? <FocusModule id={`modulo-${focused.module}`} /> : null}
      <SubscriptionPanel ctx={ctx} t={t} />
      <CoveragePanel ctx={ctx} t={t} />
      {groups.map((g) => (
        <Frame key={g.id}>
          <FramePanel className="flex flex-col gap-3">
            <FrameHeader className="p-0">
              <FrameTitle>
                <h2 id={`planos-${g.id}`}>{g.title}</h2>
              </FrameTitle>
            </FrameHeader>
            <ul aria-labelledby={`planos-${g.id}`} className="divide-border flex flex-col divide-y">
              {g.items.map((item) => (
                <li
                  key={item.module}
                  id={`modulo-${item.module}`}
                  aria-current={item === focused ? 'true' : undefined}
                  className={
                    item === focused
                      ? 'bg-primary/5 ring-primary -mx-2 flex scroll-mt-24 flex-wrap items-center justify-between gap-2 rounded-md px-2 py-2.5 ring-1'
                      : 'flex scroll-mt-24 flex-wrap items-center justify-between gap-2 py-2.5'
                  }
                >
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium">{moduleName(item)}</span>
                    {item.state === 'needs_plan' && item.plans?.length ? (
                      <span className="text-muted-foreground text-xs">
                        {fill(p.needsPlan, { plans: planName(item.plans[0]!) })}
                      </span>
                    ) : null}
                    {item.state === 'available' && item.trialDays ? (
                      <span className="text-muted-foreground text-xs">
                        {fill(p.trialDays, { days: item.trialDays })}
                        {canContract ? ` · ${p.trialHint}` : ''}
                      </span>
                    ) : null}
                    {item.state === 'trial' && item.trialEndsAt ? (
                      <span className="text-muted-foreground text-xs" data-volatile>
                        {fill(p.trialEnds, { date: fmt.date(item.trialEndsAt) })}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {item.state === 'trial' && canContract ? (
                      <a
                        href={contractHref(item)}
                        className={buttonVariants({ size: 'sm', variant: 'outline' })}
                      >
                        {p.contractBeforeEnd}
                      </a>
                    ) : null}
                    {canContract && canStartModuleTrial(item) ? (
                      <ModuleTrialButton module={item.module} days={item.trialDays!} />
                    ) : null}
                    <Badge variant={STATE_VARIANT[item.state]}>{p.states[item.state]}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          </FramePanel>
        </Frame>
      ))}
    </div>
  );
}
