import { listCatalogForCuration, listCatalogRevisions } from '@galaxie/db/game';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { CatalogCurationPanel } from '@/components/admin/catalog-curation-panel';
import { SettingsArea } from '@/components/admin/settings-nav';
import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { FramePanelSkeleton, TableSkeleton } from '@/components/app-shell/skeletons';
import { requireAdmin } from '@/lib/auth/admin';
import { gameDb } from '@/lib/client/gamification';
import { getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.catalogCuration.meta.title };
}

async function Content() {
  // Sessão de admin (headers) e fuso (cookie): fica fora do shell estático.
  await requireAdmin();
  const timeZone = await getTimeZone();
  const db = gameDb();
  const [items, log] = await Promise.all([
    listCatalogForCuration(db),
    listCatalogRevisions(db, { limit: 50 }),
  ]);
  return (
    <CatalogCurationPanel
      timeZone={timeZone}
      items={items.map((a) => ({
        ...a,
        curatedAt: a.curatedAt?.toISOString() ?? null,
        updatedAt: a.updatedAt.toISOString(),
        steps: a.steps.map((s) => ({ ...s, curatedAt: s.curatedAt?.toISOString() ?? null })),
      }))}
      log={log.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))}
    />
  );
}

/** Ajustes → Engajamento → Gamificação (#910): a curadoria do Catálogo de Conquistas, com histórico. */
export default async function GamificationSettingsPage() {
  const t = await getT();
  return (
    <>
      <PageHeader title={t.ops.nav.gamification} kind="ajustes" />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        <SettingsArea active="gamification">
          <Suspense
            fallback={
              <LoadingStatus className="flex flex-col gap-4">
                <FramePanelSkeleton>
                  <TableSkeleton rows={10} />
                </FramePanelSkeleton>
                <FramePanelSkeleton>
                  <TableSkeleton rows={5} />
                </FramePanelSkeleton>
              </LoadingStatus>
            }
          >
            <Content />
          </Suspense>
        </SettingsArea>
      </div>
    </>
  );
}
