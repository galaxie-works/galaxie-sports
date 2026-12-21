import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { MediaCardSkeleton, StatPairsSkeleton } from '@/components/app-shell/skeletons';
import { Crest } from '@/components/sport/crest';
import { EventCard } from '@/components/sport/event-card';
import { Section } from '@/components/sport/section';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getVenue, getVenueEvents, venueEventsRequest, venueRequest } from '@/lib/galaxie/api';
import { getFormatters, getI18n } from '@/lib/i18n/server';
import { fill, plural } from '@/lib/i18n/text';
import { countryHref } from '@/lib/navigation';

/** Gramado como vem da API (texto livre do provedor) → chave do dicionário. */
const SURFACE_KEY: Record<string, 'grass' | 'artificial' | 'hybrid'> = {
  grass: 'grass',
  'artificial turf': 'artificial',
  artificial: 'artificial',
  hybrid: 'hybrid',
};

/** Título da aba do navegador (e do histórico): o nome da página, não só "Galaxie Sports". */
export async function generateMetadata({ params }: PageProps<'/[locale]/venues/[id]'>): Promise<Metadata> {
  const [{ id }, { locale }] = await Promise.all([params, getI18n()]);
  try {
    return { title: (await getVenue(id, locale)).name };
  } catch {
    return {};
  }
}

/** Jogos mostrados em cada lado (próximos e últimos). */
const MAX_EVENTS = 6;
const OVER = new Set(['finished', 'cancelled', 'abandoned', 'postponed']);

async function VenueEvents({ id }: { id: string }) {
  const { locale, t } = await getI18n();
  const tv = t.pages.venue;
  const { upcoming, past, events } = await getVenueEvents(id, locale);
  const next = events.filter((e) => !OVER.has(e.status)).slice(0, MAX_EVENTS);
  const last = events
    .filter((e) => e.status === 'finished')
    .slice(-MAX_EVENTS)
    .reverse();
  return (
    <>
      {[
        { title: tv.nextMatches, list: next, window: upcoming },
        { title: tv.lastMatches, list: last, window: past },
      ].map(({ title, list, window }) =>
        list.length ? (
          <Section key={title} title={title} api={venueEventsRequest(id, window, locale)}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {list.map((e) => (
                <EventCard key={e.id} event={e} />
              ))}
            </div>
          </Section>
        ) : null,
      )}
    </>
  );
}

async function Content({ params }: { params: PageProps<'/[locale]/venues/[id]'>['params'] }) {
  const { id } = await params;
  const { locale, t } = await getI18n();
  const tv = t.pages.venue;
  const [venue, f] = await Promise.all([getVenue(id, locale), getFormatters()]);
  const surface = venue.surface ? SURFACE_KEY[venue.surface.toLowerCase()] : undefined;
  const country = venue.country ? countryHref(venue.country.code) : null;
  // só nomes anteriores confirmados pela curadoria; os derivados do fornecedor são pistas e ficam fora da tela
  const formerNames = (venue.former_names ?? []).filter((n) => n.origin === 'curated');
  const facts = [
    venue.city ? [tv.city, venue.city] : null,
    venue.capacity
      ? [tv.capacity, plural(locale, venue.capacity, tv.seats, { count: f.number(venue.capacity) })]
      : null,
    venue.surface ? [tv.surface, surface ? tv.surfaces[surface] : venue.surface] : null,
  ].filter((f): f is [string, string] => f !== null);

  return (
    <>
      <PageHeader
        title={venue.name}
        kind="local"
        parents={
          country && venue.country ? [{ path: country, label: venue.country.name, kind: 'país' }] : undefined
        }
        api={venueRequest(id, locale)}
      />
      <div className="flex flex-col gap-6 p-4 md:p-6">
        {venue.image ? (
          <Card className="py-0">
            {/* Foto do estádio vinda do espelho de mídia (S3); não passa pelo otimizador do Next. */}
            <img src={venue.image} alt={venue.name} className="h-64 w-full object-cover" />
          </Card>
        ) : null}
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{venue.name}</h1>
          {venue.country && country ? (
            <Link href={country} className="text-muted-foreground text-sm hover:underline">
              {venue.country.name}
            </Link>
          ) : venue.country ? (
            <span className="text-muted-foreground text-sm">{venue.country.name}</span>
          ) : null}
        </div>
        {formerNames.length ? (
          <div className="flex flex-col gap-1">
            <h2 className="text-muted-foreground text-xs">{tv.formerNames}</h2>
            <ul className="flex flex-col gap-0.5 text-sm">
              {formerNames.map((n) => (
                <li key={`${n.name}-${n.until}`}>
                  <span className="font-medium">{n.name}</span>{' '}
                  <span className="text-muted-foreground">
                    (
                    {n.from
                      ? fill(tv.formerRange, { from: f.calendarDate(n.from), until: f.calendarDate(n.until) })
                      : fill(tv.formerUntil, { until: f.calendarDate(n.until) })}
                    )
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {facts.length ? (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {facts.map(([k, v]) => (
              <div key={k} className="flex flex-col gap-0.5">
                <dt className="text-muted-foreground text-xs">{k}</dt>
                <dd className="text-sm font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {venue.home_teams?.length ? (
          <Section title={tv.homeTeams} api={venueRequest(id, locale)}>
            <ul className="flex flex-wrap gap-2">
              {venue.home_teams.map((team) => (
                <li key={team.id}>
                  <Link
                    href={`/teams/${team.id}`}
                    className="hover:bg-accent flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors"
                  >
                    <Crest src={team.logo} name={team.name} size="sm" />
                    {team.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        <Suspense fallback={null}>
          <VenueEvents id={id} />
        </Suspense>
      </div>
    </>
  );
}

export default function VenuePage({ params }: PageProps<'/[locale]/venues/[id]'>) {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader title={<Skeleton className="h-4 w-32" />} />
          <LoadingStatus className="flex flex-col gap-6 p-4 md:p-6">
            <MediaCardSkeleton header={false} mediaClassName="h-64" />
            <div className="flex flex-col gap-1">
              <Skeleton className="h-8 w-56 max-w-full" />
              <Skeleton className="h-4 w-24" />
            </div>
            <StatPairsSkeleton count={3} className="grid-cols-2 sm:grid-cols-3" />
          </LoadingStatus>
        </>
      }
    >
      <Content params={params} />
    </Suspense>
  );
}
