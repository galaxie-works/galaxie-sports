import { Trophy } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { ClientArea } from '@/components/client/client-area';
import { GamificationPanel } from '@/components/client/gamification-panel';
import { Button } from '@/components/ui/button';
import { isStaffRole } from '@/lib/auth/roles';
import { gamificationOverview } from '@/lib/client/gamification';
import { getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.gamification.meta.title };
}

async function Gamification({ searchParams }: { searchParams: Promise<{ country?: string | string[] }> }) {
  // o searchParams é lido aqui, dentro do Suspense (cacheComponents: dado da requisição fora dele quebra o build)
  const raw = (await searchParams).country;
  const country = typeof raw === 'string' ? raw.toUpperCase() : undefined;
  return (
    <ClientArea section="gamification">
      {async ({ tenant, role }) => {
        // O tenant vem da sessão (ClientArea): o cliente só vê e muda os programas dele.
        const [data, timeZone] = await Promise.all([gamificationOverview(tenant.id, country), getTimeZone()]);
        return <GamificationPanel data={data} timeZone={timeZone} staff={isStaffRole(role)} />;
      }}
    </ClientArea>
  );
}

export default async function ClientGamificationPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string | string[] }>;
}) {
  const t = await getT();
  return (
    <>
      <PageHeader
        title={t.gamification.title}
        kind="cliente"
        parents={[{ path: '/client', label: t.client.title, kind: 'cliente' }]}
      >
        <Button
          variant="outline"
          size="sm"
          render={<Link href="/client/gamification/campaigns" />}
          nativeButton={false}
        >
          <Trophy />
          {t.campaigns.link}
        </Button>
      </PageHeader>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        {/* Lê a sessão (headers): fica fora do shell estático. */}
        <Suspense
          fallback={
            <LoadingStatus>
              <TablePanelSkeleton action rows={6} columns={['flex-1', 'w-28', 'w-24', 'w-16']} />
            </LoadingStatus>
          }
        >
          <Gamification searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
