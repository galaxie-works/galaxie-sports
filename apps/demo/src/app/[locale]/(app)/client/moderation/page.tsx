import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { ClientArea } from '@/components/client/client-area';
import { DecisionHistory } from '@/components/moderation/decision-history';
import { HealthPanel } from '@/components/moderation/health-panel';
import { TransparencyReportView } from '@/components/moderation/transparency-report';
import { ModerationArea } from '@/components/moderation/moderation-area';
import { ReviewQueue } from '@/components/moderation/review-queue';
import { SafetyNote } from '@/components/settings';
import { Skeleton } from '@/components/ui/skeleton';
import { allowed, can, canSomewhere, placeOf } from '@/lib/client/permissions';
import { getLocale, getT, getTimeZone } from '@/lib/i18n/server';
import { loadHealth } from '@/lib/moderation/health-data';
import { healthPlaceOf, pickHealthModule, pickPeriod } from '@/lib/moderation/health-utils';
import { loadDecisions, loadModerationQueue } from '@/lib/moderation/queue-data';
import { loadTransparencyReport } from '@/lib/moderation/transparency';
import { pickMonth, reportMonths } from '@/lib/moderation/transparency-utils';
import {
  applicableDecisions,
  decisionAction,
  MODERATION_TABS,
  MUTE_HOURS,
  pickHistoryFilters,
  QUEUE_MODULES,
  type ModerationTab,
} from '@/lib/moderation/queue-utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.client.meta.moderation };
}

type Params = Awaited<PageProps<'/[locale]/client/moderation'>['searchParams']>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

async function Moderation({
  searchParams,
}: {
  searchParams: PageProps<'/[locale]/client/moderation'>['searchParams'];
}) {
  const [t, params, locale, timeZone] = await Promise.all([
    getT(),
    searchParams as Promise<Params>,
    getLocale(),
    getTimeZone(),
  ]);
  const now = new Date();
  const months = reportMonths(now, timeZone);
  const month = pickMonth(one(params.month), now, timeZone);
  const tab: ModerationTab = (MODERATION_TABS as readonly string[]).includes(one(params.tab) ?? '')
    ? (one(params.tab) as ModerationTab)
    : 'queue';
  const module = (QUEUE_MODULES as readonly string[]).includes(one(params.module) ?? '')
    ? one(params.module)!
    : null;
  const filters = pickHistoryFilters({
    module: one(params.module),
    category: one(params.category),
    action: one(params.action),
    actorKind: one(params.actorKind),
  });
  const period = pickPeriod(one(params.period));
  const healthModule = pickHealthModule(one(params.module));
  return (
    <ClientArea section="moderation">
      {async (ctx) => {
        // o tenant vem da sessão (ClientArea já exigiu `moderation.queue.view` em algum lugar do escopo)
        const canAudit = canSomewhere(ctx, 'audit.view');
        // relatório de transparência (#975): números do tenant inteiro, então só quem audita o tenant todo
        const canReport = allowed(ctx, 'audit.view').ok;
        const [queue, history, report] = await Promise.all([
          tab === 'queue' ? loadModerationQueue(ctx.tenant.id, module ? { module } : {}) : [],
          tab === 'history' && canAudit ? loadDecisions(ctx.tenant.id, filters) : null,
          tab === 'transparency' && canReport ? loadTransparencyReport(ctx.tenant.id, month, timeZone) : null,
        ]);
        // saúde (#958): os números do período, só dos lugares que o cargo abre
        const health =
          tab === 'health' ? await loadHealth(ctx.tenant.id, { period, module: healthModule, locale }) : null;
        // membro com escopo: só o que é da sala ou da comunidade dele
        const visible = queue.filter((item) => allowed(ctx, 'moderation.queue.view', placeOf(item)).ok);
        // decisões que o cargo abre no lugar de cada item e as durações de silêncio dentro do teto do cargo (o
        // servidor confere de novo ao decidir)
        const rows = visible.map((item) => {
          const muteHours = MUTE_HOURS.filter(
            (h) => allowed(ctx, 'moderation.mute', { ...placeOf(item), durationSec: h * 3600 }).ok,
          );
          return {
            ...item,
            muteHours,
            // abuso infantil (#1289): quem tira do ar marca a suspeita; só o admin e a Galaxie denunciam
            canFlag: !item.childSafety && allowed(ctx, 'moderation.hide', placeOf(item)).ok,
            canReport:
              !item.authorityReported &&
              (ctx.actor?.kind === 'galaxie_staff' || allowed(ctx, 'moderation.ban', placeOf(item)).ok),
            decisions: applicableDecisions(item).filter((d) =>
              d === 'mute' ? muteHours.length > 0 : allowed(ctx, decisionAction(d), placeOf(item)).ok,
            ),
          };
        });
        const decisions = history
          ? {
              ...history,
              items: history.items
                .filter((d) => allowed(ctx, 'audit.view', placeOf(d)).ok)
                // desfazer daqui: só onde o cargo esconde conteúdo (o servidor confere as punições de novo)
                .map((d) => ({
                  ...d,
                  undoable: d.undoable && allowed(ctx, 'moderation.hide', placeOf(d)).ok,
                })),
            }
          : null;
        const showCredits = can(ctx, 'cosmos.view');
        return (
          <ModerationArea
            tab={tab}
            queue={
              // apelidos e mensagens denunciadas não vão ao assistente da Cosmos (#2064)
              <div data-cosmos-ignore className="contents">
                <ReviewQueue items={rows} module={module} />
              </div>
            }
            history={
              decisions ? (
                <div data-cosmos-ignore className="contents">
                  {/* apelido do punido e motivo do moderador: fora do assistente da Cosmos (#2064) */}
                  <DecisionHistory
                    key={JSON.stringify(filters)}
                    items={decisions.items}
                    next={decisions.next}
                    filters={filters}
                    // caso já fechado que se revela abuso infantil (#1296): só o admin do cliente e a Galaxie denunciam
                    canReport={ctx.actor?.kind === 'galaxie_staff' || canSomewhere(ctx, 'moderation.ban')}
                  />
                </div>
              ) : (
                <SafetyNote>{t.moderation.history.denied}</SafetyNote>
              )
            }
            health={
              health ? (
                <HealthPanel
                  // sem cosmos.view, os créditos nem chegam ao navegador (a prop vai serializada no HTML)
                  rows={health.rows
                    .filter((r) => allowed(ctx, 'moderation.queue.view', healthPlaceOf(r)).ok)
                    .map((r) => (showCredits ? r : { ...r, credits: 0 }))}
                  from={health.from}
                  to={health.to}
                  period={period}
                  module={healthModule}
                  showCredits={showCredits}
                />
              ) : (
                <span />
              )
            }
            transparency={
              report ? (
                <TransparencyReportView
                  report={report}
                  months={months}
                  current={months[0]!}
                  locale={locale}
                  t={t.moderation}
                />
              ) : (
                <SafetyNote>{t.moderation.transparency.denied}</SafetyNote>
              )
            }
          />
        );
      }}
    </ClientArea>
  );
}

export default async function ClientModerationPage({
  searchParams,
}: {
  searchParams: PageProps<'/[locale]/client/moderation'>['searchParams'];
}) {
  const t = await getT();
  return (
    <>
      <PageHeader
        title={t.client.nav.moderation}
        kind="cliente"
        parents={[{ path: '/client', label: t.client.title, kind: 'cliente' }]}
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        {/* Lê a sessão (headers): fica fora do shell estático. */}
        <Suspense
          fallback={
            <LoadingStatus>
              <Skeleton className="h-64 w-full rounded-xl" />
            </LoadingStatus>
          }
        >
          <Moderation searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
