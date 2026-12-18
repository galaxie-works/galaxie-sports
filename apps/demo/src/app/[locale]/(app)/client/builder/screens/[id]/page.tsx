import type { ScreenDocument } from '@galaxie/widgets';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { EditorSkeleton } from '@/components/app-shell/skeletons';
import { ClientArea } from '@/components/client/client-area';
import { ScreenEditor } from '@/components/client/screen-editor';
import { Skeleton } from '@/components/ui/skeleton';
import { marketsFor } from '@/lib/builder/config';
import { SCREEN_REF_WIDGET_KINDS, kindsOutsidePlan, screenContextOf } from '@/lib/builder/screens';
import {
  builderDb,
  getScreen,
  getScreenVersion,
  listScreens,
  listScreenVersions,
  listWidgets,
} from '@/lib/builder/store';
import { requireClientContext } from '@/lib/client/session';
import { isUuid } from '@/lib/client/tenants';
import { getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.screens.meta.editor };
}

type Params = PageProps<'/[locale]/client/builder/screens/[id]'>['params'];

async function Editor({ params }: { params: Params }) {
  const [{ id }, t, ctx, timeZone] = await Promise.all([
    params,
    getT(),
    requireClientContext(),
    getTimeZone(),
  ]);
  const db = builderDb();
  const screen = isUuid(id) ? await getScreen(db, id) : null;
  // Screen de outro tenant (ou arquivada) não existe para quem está vendo.
  if (!screen || !ctx.tenant || screen.tenantId !== ctx.tenant.id || screen.archivedAt) notFound();
  const [versions, published, widgets, all] = await Promise.all([
    listScreenVersions(db, screen.tenantId, screen.id),
    screen.publishedVersion
      ? getScreenVersion(db, screen.tenantId, screen.id, screen.publishedVersion)
      : null,
    listWidgets(db, screen.tenantId),
    listScreens(db, screen.tenantId),
  ]);
  // Screens de jogo publicadas da marca, para a de campeonato ou de time abrir os jogos nelas (#2545)
  const eventScreens =
    screenContextOf(screen.draft) === 'event'
      ? []
      : (
          await Promise.all(
            all
              .filter((o) => o.id !== screen.id && !o.archivedAt && o.publishedVersion)
              .map(async (o) => {
                const v = await getScreenVersion(db, o.tenantId, o.id, o.publishedVersion!);
                return v && screenContextOf(v.document) === 'event'
                  ? { id: o.id, name: o.name, document: v.document as unknown }
                  : null;
              }),
          )
        ).filter((o) => o !== null);
  return (
    <>
      <PageHeader
        title={screen.name}
        kind="cliente"
        parents={[
          { path: '/client', label: t.client.title, kind: 'cliente' },
          { path: '/client/builder', label: t.client.builder.title, kind: 'cliente' },
          { path: '/client/builder/screens', label: t.screens.title, kind: 'cliente' },
        ]}
      />
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
        <ClientArea section="builder">
          {({ tenant }) => (
            <ScreenEditor
              // salvar, publicar ou voltar versão muda a revisão: o editor recomeça do que o banco tem
              key={`${screen.id}:${screen.draftRevision}:${screen.publishedVersion ?? 0}`}
              id={screen.id}
              name={screen.name}
              revision={screen.draftRevision}
              draft={screen.draft as ScreenDocument}
              published={
                published
                  ? {
                      version: published.version,
                      publishedAt: published.publishedAt.toISOString(),
                      document: published.document,
                    }
                  : null
              }
              versions={versions.map((v) => ({
                version: v.version,
                publishedAt: v.publishedAt.toISOString(),
                restoredFrom: v.restoredFrom,
              }))}
              markets={marketsFor(tenant.markets)}
              eventScreens={eventScreens}
              outsidePlan={kindsOutsidePlan(tenant.modules)}
              savedWidgets={widgets
                .filter((w) => (SCREEN_REF_WIDGET_KINDS as readonly string[]).includes(w.kind))
                .map((w) => ({ id: w.id, kind: w.kind, name: w.name }))}
              timeZone={timeZone}
            />
          )}
        </ClientArea>
      </div>
    </>
  );
}

export default function ScreenEditorPage({ params }: PageProps<'/[locale]/client/builder/screens/[id]'>) {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader title={<Skeleton className="h-4 w-32" />} />
          <LoadingStatus className="mx-auto w-full max-w-7xl p-4 md:p-6">
            <EditorSkeleton />
          </LoadingStatus>
        </>
      }
    >
      <Editor params={params} />
    </Suspense>
  );
}
