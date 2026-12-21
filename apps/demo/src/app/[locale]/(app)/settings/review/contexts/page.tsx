import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SettingsArea } from '@/components/admin/settings-nav';
import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { SearchListSkeleton } from '@/components/app-shell/skeletons';
import { ContextReviews } from '@/components/review/context-reviews';
import { ReviewTabs } from '@/components/review/review-tabs';
import { requireAdmin } from '@/lib/auth/admin';
import { listContextReviews } from '@/lib/context-review/server';
import { parseContextReviewFilter } from '@/lib/context-review/types';
import { getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.review.contexts.title };
}

type SearchParams = PageProps<'/[locale]/settings/review/contexts'>['searchParams'];

async function Content({ searchParams }: { searchParams: SearchParams }) {
  // sessão de admin (headers), filtro (URL) e fuso (cookie): fora do shell estático
  await requireAdmin();
  const filter = parseContextReviewFilter((await searchParams).show);
  const [rows, timeZone] = await Promise.all([listContextReviews(filter), getTimeZone()]);
  return <ContextReviews key={filter} rows={rows} filter={filter} timeZone={timeZone} />;
}

/** Ajustes → Revisão → Textos de contexto (#2641): o cenário e o resumo da IA que o validador reprovou. */
export default async function ContextReviewsPage({
  searchParams,
}: PageProps<'/[locale]/settings/review/contexts'>) {
  const t = await getT();
  return (
    <>
      <PageHeader title={t.review.contexts.title} kind="ajustes" />
      <div className="flex w-full min-w-0 flex-col gap-4 p-4 md:p-6">
        <SettingsArea
          active="review"
          title={t.review.contexts.title}
          description={t.review.contexts.description}
          tabs={<ReviewTabs active="contexts" />}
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
