import type { Metadata } from 'next';
import { Suspense } from 'react';

import { PricesTable } from '@/components/admin/prices-table';
import { SettingsArea } from '@/components/admin/settings-nav';
import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { listActivePrices, priceItemOptions } from '@/lib/admin/prices';
import { requireStaff } from '@/lib/auth/admin';
import { roleOf } from '@/lib/auth/roles';
import { getT } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.ops.nav.plans };
}

async function Prices() {
  // a equipe vê; só o admin grava (a ação confere de novo)
  const me = await requireStaff();
  return (
    <PricesTable
      rows={await listActivePrices()}
      options={priceItemOptions()}
      canEdit={roleOf((me as { role?: unknown }).role) === 'admin'}
    />
  );
}

/** Ajustes → Comercial → Planos e preços (F4 #1638): o preço de lista do que se assina sozinho pelo Stripe. */
export default async function PlansPage() {
  const t = await getT();
  return (
    <>
      <PageHeader title={t.ops.nav.plans} kind="ajustes" />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        <SettingsArea active="plans">
          <Suspense
            fallback={
              <LoadingStatus>
                <TablePanelSkeleton rows={6} columns={['flex-1', 'w-24', 'w-24', 'w-24']} />
              </LoadingStatus>
            }
          >
            <Prices />
          </Suspense>
        </SettingsArea>
      </div>
    </>
  );
}
