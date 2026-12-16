import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TenantOverviewSkeleton } from '@/components/app-shell/skeletons';
import { ClientArea } from '@/components/client/client-area';
import { focusModuleOf } from '@/lib/client/plans-focus';
import { PlansPanel } from '@/components/client/plans-panel';
import { getI18n, getT } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.client.meta.plans };
}

async function Plans({
  searchParams,
}: {
  searchParams: PageProps<'/[locale]/client/plans'>['searchParams'];
}) {
  const [{ t }, { module }] = await Promise.all([getI18n(), searchParams]);
  const focusModule = focusModuleOf(module);
  return (
    <ClientArea section="plans">
      {(ctx) => <PlansPanel ctx={ctx} t={t} focusModule={focusModule} />}
    </ClientArea>
  );
}

/**
 * Planos e módulos do tenant: a loja de features (plataforma comercial, #1137). É o destino do `upgrade_url` dos erros
 * da API: com `?module=<módulo>`, o cartão do módulo pedido aparece destacado e a tela rola até ele.
 */
export default async function ClientPlansPage({ searchParams }: PageProps<'/[locale]/client/plans'>) {
  const t = await getT();
  return (
    <>
      <PageHeader title={t.client.planStore.title} kind="cliente" />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        {/* Lê a sessão (headers): fica fora do shell estático. */}
        <Suspense
          fallback={
            <LoadingStatus>
              <TenantOverviewSkeleton />
            </LoadingStatus>
          }
        >
          <Plans searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
