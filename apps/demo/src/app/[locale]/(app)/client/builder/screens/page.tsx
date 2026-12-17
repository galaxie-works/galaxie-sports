import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { ClientArea } from '@/components/client/client-area';
import { ScreensPanel } from '@/components/client/screens-panel';
import { marketsFor, toWidgetLocale } from '@/lib/builder/config';
import { sameDocument, screenContextOf } from '@/lib/builder/screens';
import { builderDb, getScreenVersion, listScreens } from '@/lib/builder/store';
import { getI18n, getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.screens.meta.list };
}

async function Screens() {
  const [timeZone, { locale }] = await Promise.all([getTimeZone(), getI18n()]);
  return (
    <ClientArea section="builder">
      {async ({ tenant }) => {
        const db = builderDb();
        const screens = await listScreens(db, tenant.id);
        // rascunho diferente do que está no ar (a versão publicada é imutável; restaurar deixa os dois iguais)
        const published = await Promise.all(
          screens.map((s) =>
            s.publishedVersion ? getScreenVersion(db, tenant.id, s.id, s.publishedVersion) : null,
          ),
        );
        return (
          <ScreensPanel
            timeZone={timeZone}
            locale={toWidgetLocale(locale)}
            market={marketsFor(tenant.markets)[0] ?? 'BR'}
            screens={screens.map((s, i) => ({
              id: s.id,
              name: s.name,
              context: screenContextOf(s.draft),
              updatedAt: s.updatedAt.toISOString(),
              publishedVersion: s.publishedVersion,
              changed: sameDocument(s.draft, published[i]?.document) === false,
            }))}
          />
        );
      }}
    </ClientArea>
  );
}

export default async function ScreensPage() {
  const t = await getT();
  return (
    <>
      <PageHeader
        title={t.screens.title}
        kind="cliente"
        parents={[
          { path: '/client', label: t.client.title, kind: 'cliente' },
          { path: '/client/builder', label: t.client.builder.title, kind: 'cliente' },
        ]}
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        <Suspense
          fallback={
            <LoadingStatus>
              <TablePanelSkeleton rows={4} />
            </LoadingStatus>
          }
        >
          <Screens />
        </Suspense>
      </div>
    </>
  );
}
