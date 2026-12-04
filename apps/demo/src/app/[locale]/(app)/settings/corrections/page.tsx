import type { Metadata } from 'next';
import { Suspense } from 'react';

import { EventCorrections } from '@/components/admin/event-corrections';
import { SettingsArea } from '@/components/admin/settings-nav';
import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { SearchListSkeleton } from '@/components/app-shell/skeletons';
import { requireAdmin } from '@/lib/auth/admin';
import {
  countDivergentCorrections,
  listCorrections,
  searchCorrectionEvents,
} from '@/lib/event-overrides/server';
import { parseCorrectionFilter } from '@/lib/event-overrides/types';
import { getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.eventCorrections.meta.title };
}

type SearchParams = PageProps<'/[locale]/settings/corrections'>['searchParams'];

async function Content({ searchParams }: { searchParams: SearchParams }) {
  // sessão de admin (headers), busca e filtro (URL) e fuso (cookie): fora do shell estático
  await requireAdmin();
  const params = await searchParams;
  const query = typeof params.q === 'string' ? params.q.slice(0, 80) : '';
  const filter = parseCorrectionFilter(params.show);
  const searching = query.trim().length >= 2;
  const [rows, divergent, events, timeZone] = await Promise.all([
    listCorrections(filter),
    countDivergentCorrections(),
    searching ? searchCorrectionEvents(query) : Promise.resolve([]),
    getTimeZone(),
  ]);
  return (
    <EventCorrections
      key={`${query}|${filter}`}
      rows={rows}
      filter={filter}
      divergent={divergent}
      query={query}
      events={events}
      searching={searching}
      timeZone={timeZone}
    />
  );
}

/** Ajustes → Dados → Correções de jogos (#1690): status e placar corrigidos à mão, com histórico (#1372). */
export default async function CorrectionsPage({ searchParams }: PageProps<'/[locale]/settings/corrections'>) {
  const t = await getT();
  return (
    <>
      <PageHeader title={t.eventCorrections.page.title} kind="ajustes" />
      <div className="flex w-full min-w-0 flex-col gap-4 p-4 md:p-6">
        <SettingsArea
          active="corrections"
          title={t.eventCorrections.page.title}
          description={t.eventCorrections.page.description}
        >
          <Suspense
            fallback={
              <LoadingStatus>
                <SearchListSkeleton />
              </LoadingStatus>
            }
          >
            <Content searchParams={searchParams} />
          </Suspense>
        </SettingsArea>
      </div>
    </>
  );
}
