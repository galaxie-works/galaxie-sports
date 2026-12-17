import type { Metadata } from 'next';
import { LayoutPanelTop } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { CardGridSkeleton, FramePanelSkeleton, TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { ClientArea } from '@/components/client/client-area';
import { WidgetsPanel } from '@/components/client/widgets-panel';
import { WidgetComposer } from '@/components/cosmos/widget-composer';
import { Button } from '@/components/ui/button';
import { entityFromDefaults } from '@/lib/builder/config';
import { CATALOG_TAB_PARAM, widgetFamily } from '@/lib/builder/sports';
import { builderDb, listWidgets } from '@/lib/builder/store';
import { widgetTaskAccess, widgetTaskMinimums } from '@/lib/cosmos/widget-tasks';
import { getT, getTimeZone } from '@/lib/i18n/server';
import { isStaffRole } from '@/lib/auth/roles';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.client.meta.builder };
}

async function Widgets({
  searchParams,
}: {
  searchParams: PageProps<'/[locale]/client/builder'>['searchParams'];
}) {
  const [timeZone, params] = await Promise.all([getTimeZone(), searchParams]);
  const tab = params[CATALOG_TAB_PARAM];
  return (
    <ClientArea section="builder">
      {async (ctx) => {
        const { tenant } = ctx;
        // Cosmos (#1005): só para quem pode usar e com a função cadastrada no catálogo
        const [widgets, minimums] = await Promise.all([
          listWidgets(builderDb(), tenant.id),
          widgetTaskAccess(ctx) ? null : widgetTaskMinimums(),
        ]);
        return (
          <div className="flex flex-col gap-4">
            {minimums?.compose != null ? (
              <WidgetComposer minCredits={isStaffRole(ctx.role) ? null : minimums.compose} />
            ) : null}
            <WidgetsPanel
              timeZone={timeZone}
              sports={tenant.sports}
              tab={typeof tab === 'string' ? tab : undefined}
              widgets={widgets.map((w) => ({
                id: w.id,
                kind: w.kind,
                name: w.name,
                version: w.version,
                updatedAt: w.updatedAt.toISOString(),
                entity: entityFromDefaults(w.config.defaults),
                family: widgetFamily(w.kind, w.config.defaults)?.id ?? null,
              }))}
            />
          </div>
        );
      }}
    </ClientArea>
  );
}

export default async function ClientBuilderPage({ searchParams }: PageProps<'/[locale]/client/builder'>) {
  const t = await getT();
  return (
    <>
      <PageHeader
        title={t.client.builder.title}
        kind="cliente"
        parents={[{ path: '/client', label: t.client.title, kind: 'cliente' }]}
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        {/* Screens (#2535): telas com vários widgets, colunas e abas, montadas a partir dos widgets daqui */}
        <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
          <p className="text-muted-foreground max-w-2xl text-sm">{t.screens.intro}</p>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/client/builder/screens" />}
          >
            <LayoutPanelTop aria-hidden />
            {t.screens.openFromBuilder}
          </Button>
        </div>
        <Suspense
          fallback={
            <LoadingStatus className="flex flex-col gap-4">
              <FramePanelSkeleton>
                <CardGridSkeleton bare count={6} media={null} footer={false} />
              </FramePanelSkeleton>
              <TablePanelSkeleton rows={4} />
            </LoadingStatus>
          }
        >
          <Widgets searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
