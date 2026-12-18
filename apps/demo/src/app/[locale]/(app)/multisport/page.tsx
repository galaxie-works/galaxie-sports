import type { GamesSummary } from '@galaxie/contracts';
import { Medal } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { EntryCardsSkeleton } from '@/components/app-shell/skeletons';
import { Badge } from '@/components/reui/badge';
import { Section } from '@/components/sport/section';
import { Card, CardContent } from '@/components/ui/card';
import { gamesRequest, getGames } from '@/lib/galaxie/multisport';
import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Formatters } from '@/lib/i18n/format';
import { getFormatters, getI18n, getT } from '@/lib/i18n/server';
import { fill, plural } from '@/lib/i18n/text';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).multisport.title };
}

type T = Dictionary['multisport'];

/** Ordem das famílias de Jogos na página: as Olimpíadas primeiro, depois o ciclo pan-americano. */
const TYPE_ORDER: GamesSummary['type'][] = ['OG', 'PAN', 'PARAPAN', 'YOG', 'PAN_JR'];

const STATUS_VARIANT = {
  in_progress: 'success-light',
  upcoming: 'info-light',
  completed: 'secondary',
} as const;

function GamesCard({ g, t, f }: { g: GamesSummary; t: T; f: Formatters }) {
  return (
    <Link href={`/multisport/${g.slug}`} className="group/entry">
      <Card size="sm" className="group-hover/entry:bg-accent h-full transition-colors">
        <CardContent className="flex flex-col gap-1.5">
          <span className="font-medium">{g.name}</span>
          <span className="text-muted-foreground text-xs">
            {fill(t.period, { start: f.calendarDate(g.start_date), end: f.calendarDate(g.end_date) })}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={STATUS_VARIANT[g.status]}>{t.status[g.status]}</Badge>
            <Badge variant="outline">{t.seasons[g.season]}</Badge>
            <span className="text-muted-foreground text-xs">{fill(t.host, { city: g.host_city })}</span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

async function Content() {
  const { locale, t } = await getI18n();
  const tm = t.multisport;
  const f = await getFormatters();
  const games = await getGames(locale).catch((err: unknown) => {
    console.error('Olimpíadas e Pan: não foi possível ler as edições', err);
    return null;
  });
  if (!games) return <p className="text-muted-foreground p-4 text-sm md:p-6">{tm.unavailable}</p>;
  const api = gamesRequest(locale);
  const groups = TYPE_ORDER.map((type) => ({
    type,
    games: games.filter((g) => g.type === type).toSorted((a, b) => b.start_date.localeCompare(a.start_date)),
  })).filter((g) => g.games.length);

  return (
    <div className="flex flex-col gap-8 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{tm.title}</h1>
        <p className="text-muted-foreground max-w-3xl text-sm text-pretty">{tm.intro}</p>
      </div>
      {groups.length ? (
        groups.map(({ type, games: list }) => (
          <Section
            key={type}
            title={tm.types[type]}
            description={plural(locale, list.length, tm.editions)}
            icon={<Medal className="size-4" />}
            api={api}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {list.map((g) => (
                <GamesCard key={g.slug} g={g} t={tm} f={f} />
              ))}
            </div>
          </Section>
        ))
      ) : (
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-sm">{tm.empty}</p>
      )}
    </div>
  );
}

/** Olimpíadas e Pan (#70): as edições de cada família de Jogos, da mais recente à mais antiga. */
export default async function Page() {
  const t = await getT();
  return (
    <>
      <PageHeader title={t.multisport.title} kind="esporte" />
      <Suspense
        fallback={
          <LoadingStatus>
            <div className="p-4 md:p-6">
              <EntryCardsSkeleton />
            </div>
          </LoadingStatus>
        }
      >
        <Content />
      </Suspense>
    </>
  );
}
