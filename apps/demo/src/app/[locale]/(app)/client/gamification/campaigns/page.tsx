import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { CampaignsPanel } from '@/components/client/campaigns-panel';
import { ClientArea } from '@/components/client/client-area';
import { campaignsOverview } from '@/lib/client/campaigns';
import { getT } from '@/lib/i18n/server';

type Search = Promise<{ country?: string | string[]; campaign?: string | string[] }>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.campaigns.meta.title };
}

async function Campaigns({ searchParams }: { searchParams: Search }) {
  // o searchParams é lido aqui, dentro do Suspense (cacheComponents: dado da requisição fora dele quebra o build)
  const sp = await searchParams;
  const country = typeof sp.country === 'string' ? sp.country.toUpperCase() : undefined;
  const campaign = typeof sp.campaign === 'string' ? sp.campaign : undefined;
  return (
    <ClientArea section="gamification">
      {async ({ tenant }) => {
        // O tenant vem da sessão (ClientArea): o cliente só vê e muda as Campanhas dele.
        const data = await campaignsOverview(tenant, country, campaign);
        return <CampaignsPanel data={data} />;
      }}
    </ClientArea>
  );
}

export default async function ClientCampaignsPage({ searchParams }: { searchParams: Search }) {
  const t = await getT();
  return (
    <>
      <PageHeader
        title={t.campaigns.title}
        kind="cliente"
        parents={[
          { path: '/client', label: t.client.title, kind: 'cliente' },
          { path: '/client/gamification', label: t.gamification.title, kind: 'cliente' },
        ]}
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        {/* Lê a sessão (headers): fica fora do shell estático. */}
        <Suspense
          fallback={
            <LoadingStatus>
              <TablePanelSkeleton action rows={6} columns={['flex-1', 'w-28', 'w-24', 'w-16']} />
            </LoadingStatus>
          }
        >
          <Campaigns searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
