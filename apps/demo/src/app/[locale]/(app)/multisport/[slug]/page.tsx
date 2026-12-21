import type { ScheduleUnit } from '@galaxie/contracts';
import { CalendarDays, ChevronLeft, Medal } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { SectionSkeleton, TableCardSkeleton } from '@/components/app-shell/skeletons';
import { MedalTable } from '@/components/multisport/medal-table';
import { Badge } from '@/components/reui/badge';
import { Section } from '@/components/sport/section';
import { Button, buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  getGamesDetail,
  getLatamNocs,
  getMedals,
  getSchedule,
  getScheduleSports,
  medalsRequest,
  scheduleFilters,
  scheduleRequest,
  type ScheduleFilters,
} from '@/lib/galaxie/multisport';
import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Formatters } from '@/lib/i18n/format';
import { getFormatters, getI18n } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';

type Props = PageProps<'/[locale]/multisport/[slug]'>;
type T = Dictionary['multisport'];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ slug }, { locale }] = await Promise.all([params, getI18n()]);
  const g = await getGamesDetail(slug, locale).catch(() => null);
  return { title: g?.name ?? (await getI18n()).t.multisport.title };
}

const SELECT =
  'border-input bg-background h-8 rounded-md border px-2 text-sm shadow-xs focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none';

async function Medals({ slug }: { slug: string }) {
  const { locale, t } = await getI18n();
  const tm = t.multisport.medals;
  const loaded = await Promise.all([getMedals(slug, locale), getLatamNocs(slug, locale)]).catch(() => null);
  if (!loaded) {
    return (
      <Section title={tm.title} icon={<Medal className="size-4" />} api={medalsRequest(slug, locale)}>
        <p className="text-muted-foreground text-sm">{tm.unavailable}</p>
      </Section>
    );
  }
  const [table, latam] = loaded;
  const q = table.data_quality;
  return (
    <Section
      title={tm.title}
      description={tm.description}
      icon={<Medal className="size-4" />}
      api={medalsRequest(slug, locale)}
    >
      {q.notice ? <p className="text-muted-foreground text-sm">{q.notice}</p> : null}
      {!q.publishable ? (
        q.notice ? null : (
          <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-sm">
            {tm.notPublishable}
          </p>
        )
      ) : (
        <>
          {q.level === 'partial' && q.coverage !== null && !q.notice ? (
            <p className="text-muted-foreground text-sm">
              {fill(tm.partial, { coverage: `${Math.round(q.coverage * 100)}%` })}
            </p>
          ) : null}
          <MedalTable rows={table.data} latamCodes={latam} labels={tm} />
        </>
      )}
      {table.sources.length ? (
        <p className="text-muted-foreground text-xs">
          {fill(tm.sources, {
            sources: table.sources
              .map((s) => (s.license ? `${s.source} (${s.license})` : s.source))
              .join(', '),
          })}
        </p>
      ) : null}
    </Section>
  );
}

function unitTitle(u: ScheduleUnit, t: T): string {
  const discipline = u.event.discipline?.name;
  return [discipline, u.event.name, t.schedule.genders[u.event.gender]].filter(Boolean).join(' · ');
}

function scheduleHref(slug: string, f: ScheduleFilters): string {
  const q = new URLSearchParams();
  if (f.sport) q.set('sport', f.sport);
  if (f.noc) q.set('noc', f.noc);
  if (f.medal_only) q.set('medal', '1');
  if (f.cursor) q.set('cursor', f.cursor);
  const s = q.toString();
  return `/multisport/${slug}${s ? `?${s}` : ''}#agenda`;
}

async function Schedule({ slug, filters }: { slug: string; filters: ScheduleFilters }) {
  const { locale, t } = await getI18n();
  const ts = t.multisport.schedule;
  const f: Formatters = await getFormatters();
  const [page, sports, medals] = await Promise.all([
    getSchedule(slug, locale, filters).catch(() => null),
    getScheduleSports(slug, locale),
    getMedals(slug, locale).catch(() => null),
  ]);
  const nocs = (medals?.data ?? [])
    .map((r) => r.noc)
    .toSorted((a, b) => a.name.localeCompare(b.name, locale));
  // o filtro da URL fica no seletor mesmo quando não está na lista (país sem medalha, modalidade fora da leitura)
  const sportMissing = filters.sport && !sports.some((s) => s.code === filters.sport);
  const nocMissing = filters.noc && !nocs.some((n) => n.code === filters.noc);
  const filtered = Boolean(filters.sport || filters.noc || filters.medal_only);
  // edição sem agenda carregada: filtro não ajuda, e "com esses filtros" engana
  if (page && !page.data.length && !filtered && !filters.cursor) {
    return (
      <Section
        title={ts.title}
        description={ts.description}
        icon={<CalendarDays className="size-4" />}
        api={scheduleRequest(slug, locale, filters)}
      >
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-sm">
          {ts.noSchedule}
        </p>
      </Section>
    );
  }
  return (
    <Section
      title={ts.title}
      description={ts.description}
      icon={<CalendarDays className="size-4" />}
      api={scheduleRequest(slug, locale, filters)}
    >
      <form action={`/multisport/${slug}#agenda`} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{ts.sport}</span>
          <select name="sport" defaultValue={filters.sport ?? ''} className={SELECT}>
            <option value="">{ts.allSports}</option>
            {sportMissing ? <option value={filters.sport}>{filters.sport}</option> : null}
            {sports.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{ts.noc}</span>
          {nocs.length ? (
            <select name="noc" defaultValue={filters.noc ?? ''} className={SELECT}>
              <option value="">{ts.allNocs}</option>
              {nocMissing ? <option value={filters.noc}>{filters.noc}</option> : null}
              {nocs.map((n) => (
                <option key={n.code} value={n.code}>
                  {n.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              name="noc"
              defaultValue={filters.noc ?? ''}
              placeholder={ts.nocCode}
              maxLength={3}
              pattern="[A-Za-z]{3}"
              autoComplete="off"
              className={`${SELECT} w-36 uppercase`}
            />
          )}
        </label>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="medal" value="1" defaultChecked={filters.medal_only} />
          {ts.medalOnly}
        </label>
        <Button type="submit" size="sm">
          {ts.apply}
        </Button>
        {filtered ? (
          <Link
            href={`/multisport/${slug}#agenda`}
            className={buttonVariants({ size: 'sm', variant: 'ghost' })}
          >
            {ts.clear}
          </Link>
        ) : null}
      </form>
      {!page ? (
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-sm">
          {ts.unavailable}
        </p>
      ) : page.data.length ? (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{ts.when}</TableHead>
                <TableHead>{ts.event}</TableHead>
                <TableHead>{ts.phase}</TableHead>
                <TableHead>{ts.venue}</TableHead>
                <TableHead className="text-right">{ts.medalUnit}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.data.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="whitespace-nowrap tabular-nums" data-volatile>
                    {u.starts_at ? f.dayTime(u.starts_at) : ts.noTime}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span>{unitTitle(u, t.multisport)}</span>
                      {u.status === 'live' || u.status === 'delayed' || u.status === 'cancelled' ? (
                        <Badge variant={u.status === 'live' ? 'success-light' : 'warning-light'}>
                          {ts.unitStatus[u.status]}
                        </Badge>
                      ) : null}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{u.phase.name}</TableCell>
                  <TableCell className="text-muted-foreground">{u.venue ?? ''}</TableCell>
                  <TableCell className="text-right">
                    {u.is_medal_unit ? (
                      <>
                        <Medal className="ml-auto size-4" aria-hidden />
                        <span className="sr-only">{ts.medalUnit}</span>
                      </>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-3 text-sm">{ts.empty}</p>
      )}
      {page?.next_cursor || filters.cursor ? (
        <div className="flex gap-2">
          {filters.cursor ? (
            <Link
              href={scheduleHref(slug, { ...filters, cursor: undefined })}
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              {ts.first}
            </Link>
          ) : null}
          {page?.next_cursor ? (
            <Link
              href={scheduleHref(slug, { ...filters, cursor: page.next_cursor })}
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              {ts.more}
            </Link>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

async function Header({ slug }: { slug: string }) {
  const { locale, t } = await getI18n();
  const tm = t.multisport;
  const f = await getFormatters();
  const g = await getGamesDetail(slug, locale);
  return (
    <div className="flex flex-col gap-2">
      <Link
        href="/multisport"
        className="text-muted-foreground hover:text-foreground flex w-fit items-center gap-1 text-xs transition-colors"
      >
        <ChevronLeft className="size-3.5" />
        {tm.back}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{g.name}</h1>
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline">{tm.types[g.type]}</Badge>
        <span>
          {fill(tm.period, { start: f.calendarDate(g.start_date), end: f.calendarDate(g.end_date) })}
        </span>
        <span>· {fill(tm.host, { city: g.host_city })}</span>
        <Badge variant="secondary">{tm.status[g.status]}</Badge>
      </div>
    </div>
  );
}

/**
 * Uma edição dos Jogos (#70): o quadro de medalhas (ordem, recorte da América Latina e busca por país) e a agenda,
 * filtrada por modalidade, país e provas que valem medalha. Funciona com as edições históricas: sem agenda carregada, a
 * seção diz que não há provas, e o quadro só aparece quando os dados de medalhas são publicáveis.
 */
export default function Page({ params, searchParams }: Props) {
  return (
    <Suspense
      fallback={
        <LoadingStatus>
          <div className="flex flex-col gap-8 p-4 md:p-6">
            <SectionSkeleton>{null}</SectionSkeleton>
            <TableCardSkeleton />
          </div>
        </LoadingStatus>
      }
    >
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: Pick<Props, 'params' | 'searchParams'>) {
  const [{ slug }, sp, { t }] = await Promise.all([params, searchParams, getI18n()]);
  // o mesmo formato que a API aceita: slug fora dele não chega a ela (seria 400, não 404)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) notFound();
  const filters = scheduleFilters(sp);
  return (
    <>
      <PageHeader title={t.multisport.title} kind="esporte" />
      <div className="flex flex-col gap-8 p-4 md:p-6">
        <Suspense fallback={<SectionSkeleton>{null}</SectionSkeleton>}>
          <Header slug={slug} />
        </Suspense>
        <Suspense
          fallback={
            <LoadingStatus>
              <TableCardSkeleton />
            </LoadingStatus>
          }
        >
          <Medals slug={slug} />
        </Suspense>
        <div id="agenda" className="scroll-mt-20">
          <Suspense
            fallback={
              <LoadingStatus>
                <TableCardSkeleton />
              </LoadingStatus>
            }
          >
            <Schedule slug={slug} filters={filters} />
          </Suspense>
        </div>
      </div>
    </>
  );
}
