import type { Event } from '@galaxie/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';

import { EmptyState } from '@/components/app-shell/empty-state';
import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { AvatarInfoSkeleton, TableCardSkeleton } from '@/components/app-shell/skeletons';
import { Badge } from '@/components/reui/badge';
import { CountryFlag } from '@/components/sport/country-flag';
import { CompetitionStakes, hasStakes } from '@/components/sport/competition-stakes';
import { Crest } from '@/components/sport/crest';
import { EventCard } from '@/components/sport/event-card';
import { FilterChip } from '@/components/sport/filter-chip';
import { KnockoutBracket } from '@/components/sport/knockout-bracket';
import { SeasonSelect } from '@/components/sport/season-select';
import { ScrollRow } from '@/components/sport/scroll-row';
import { ChampionshipTable, championshipOrder } from '@/components/sport/race';
import { RaceHub } from '@/components/sport/race-hub';
import { Section } from '@/components/sport/section';
import { StandingsTable } from '@/components/sport/standings-table';
import { UrlTabs } from '@/components/sport/url-tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  bracketRequest,
  COMPETITION_EVENTS_MAX,
  competitionContextRequest,
  competitionEventsRequest,
  competitionRequest,
  standingsRequest,
} from '@/lib/galaxie/api';
import { apiLocale, contentLocale } from '@/lib/i18n/config';
import { getI18n } from '@/lib/i18n/server';
import { fill, plural } from '@/lib/i18n/text';
import { countryHref, sportParent } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { numberFormat } from '@/lib/i18n/format';

/** Título da aba do navegador (e do histórico): o nome da página, não só "Galaxie Sports". */
export async function competitionMetadata(id: string, source: DataSource): Promise<Metadata> {
  const { locale } = await getI18n();
  try {
    return { title: (await source.getCompetition(id, locale)).name };
  } catch {
    return {};
  }
}

/** Quantas temporadas (das mais recentes) a demo verifica e oferece. */
import type { DataSource } from '@/lib/galaxie/source';
import type { PageContentProps } from './types';
import { safeExternalUrl } from '@/lib/safe-external-url';

const MAX_SEASONS = 6;

interface Round {
  name: string;
  events: Event[];
}

/** Agrupa os jogos por rodada/fase, na ordem em que acontecem (`fallback` nomeia os jogos sem fase). */
function groupByRound(events: Event[], fallback: string): Round[] {
  const rounds = new Map<string, Event[]>();
  for (const e of [...events].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
    const name = e.stage?.name ?? fallback;
    // push, não spread: até 2.000 jogos por temporada (#2154)
    const list = rounds.get(name);
    if (list) list.push(e);
    else rounds.set(name, [e]);
  }
  return [...rounds].map(([name, evs]) => ({ name, events: evs }));
}

/** Status que não mudam mais (mesmo conjunto de TERMINAL_STATUSES em @galaxie/providers). */
const TERMINAL = new Set(['finished', 'postponed', 'cancelled', 'abandoned']);

/** Rodada em destaque: a primeira com jogo ainda por acontecer ou em andamento; senão, a última. */
function defaultRound(rounds: Round[]) {
  return rounds.find((r) => r.events.some((e) => !TERMINAL.has(e.status))) ?? rounds.at(-1);
}

/** Valores das abas: os mesmos na URL (`?tab=`), no `UrlTabs` e nos `TabsTrigger`/`TabsContent` (#1645). */
const TAB = { standings: 'standings', bracket: 'bracket', matches: 'matches' } as const;
type CompetitionTab = (typeof TAB)[keyof typeof TAB];

/** Aba na URL (`?tab=matches`): o link do jogo de volta para a competição abre direto nos jogos. */
const TAB_PARAM = 'tab';

/**
 * Competição única de uma família de esporte (a F1 em Automobilismo): o hub dela é a própria página da
 * família, com o título do menu, na rota da família (os filtros de temporada ficam nela).
 */
export interface CompetitionMount {
  basePath: string;
  title: string;
}

/** Bloco a mais da página: se a leitura falhar, ele some e o resto continua. Fora do `'use cache'`: a falha não fica guardada. */
async function optional<T>(name: string, read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    unstable_rethrow(err);
    console.error(`[competição] sem ${name}`, err);
    return null;
  }
}

export async function CompetitionContent({
  params,
  searchParams,
  source,
  mount,
}: PageContentProps & { mount?: CompetitionMount }) {
  const [{ id }, query, { locale, t }] = await Promise.all([params, searchParams, getI18n()]);
  const tc = t.pages.competition;
  const first = await source.getCompetition(id, locale);
  // nomes, fases e tags na voz do país da competição (Primera División do Chile em es-CL); continentais
  // (sem país) ficam no espanhol padrão; em pt-BR, tudo em português
  const content = contentLocale(locale, first.country?.code);
  const competition = content === apiLocale(locale) ? first : await source.getCompetition(id, content);

  const allWindows = competition.seasons
    .filter((s) => s.start_date && s.end_date)
    .sort((a, b) => b.year - a.year)
    .map((s) => ({ year: s.year, start: s.start_date!, end: s.end_date! }));
  // `?date=` (link vindo de um jogo): a temporada que contém a data do jogo
  const date = typeof query.date === 'string' ? query.date : null;
  const dated = date ? allWindows.find((w) => w.start <= date && date <= w.end)?.year : undefined;
  const requested = Number(query.season) || dated;
  // as mais recentes e, se pedida, uma temporada antiga (ex.: F1 de 1988, a partir do card de campeonato)
  const windows = allWindows.filter((w, i) => i < MAX_SEASONS || w.year === requested);
  // sem resposta (cópia do exemplo sem a leitura), a página abre sem temporadas em vez de cair
  const available = (await source.getSeasonsWithData(competition.id, windows, content)) ?? [];
  // Sem escolha explícita: a temporada mais recente com classificação (a mais completa para a demo).
  const selected =
    available.find((s) => s.year === requested) ??
    available.find((s) => s.hasStandings) ??
    available.find((s) => s.year === competition.current_season?.year) ??
    available[0];
  const window = windows.find((w) => w.year === selected?.year);

  // a F1 tem os campeonatos no lugar da tabela: sem mata-mata nem "o que está em jogo"
  const hasKnockout = competition.sport !== 'formula-1';
  const [standings, events, knockout, stakes] =
    selected && window
      ? await Promise.all([
          selected.hasStandings ? source.getStandings(competition.id, selected.year, content) : null,
          source.getCompetitionEvents(competition.id, window.start, window.end, content),
          hasKnockout
            ? optional('chaveamento', source.getBracket(competition.id, selected.year, content))
            : null,
          // o que está em jogo é da temporada em andamento
          hasKnockout && selected.year === competition.current_season?.year
            ? optional('contexto', source.getCompetitionContext(competition.id, selected.year, content))
            : null,
        ])
      : [null, [] as Event[], null, null];

  const rounds = groupByRound(events, tc.matches);
  const round = rounds.find((r) => r.name === query.round) ?? defaultRound(rounds);
  // F1: campeonatos de pilotos e de construtores no lugar da tabela de pontos corridos; GPs com sessões
  const championship = (standings?.groups ?? []).some(
    (g) => g.name === 'drivers' || g.name === 'constructors',
  );
  const sessions = events.some((e) => !!e.session);
  const groups = (
    championship ? championshipOrder(standings?.groups ?? []) : (standings?.groups ?? [])
  ).filter((g) => g.rows.length > 0);
  const base = mount?.basePath ?? `/competitions/${competition.slug}`;
  const seasonQuery = selected ? `season=${selected.year}` : '';
  const bracket = knockout?.rounds.some((r) => r.ties.length > 0) ? knockout : null;
  // sem aba na URL: a tabela; sem tabela (copa), o chaveamento; sem os dois, os jogos
  const asked = query[TAB_PARAM];
  const fallback = groups.length ? TAB.standings : bracket ? TAB.bracket : TAB.matches;
  const tab: CompetitionTab = asked === TAB.matches || (asked === TAB.bracket && bracket) ? asked : fallback;
  const sport = sportParent(competition.sport, t);
  const country = competition.country ? countryHref(competition.country.code) : null;

  return (
    <>
      {mount ? (
        // é a página da família no menu: abre trilha nova, como as outras páginas de esporte
        <PageHeader title={mount.title} kind="esporte" api={competitionRequest(id, locale, content)} />
      ) : (
        <PageHeader
          title={competition.name}
          kind="competição"
          parents={sport ? [sport] : undefined}
          api={competitionRequest(id, locale, content)}
        />
      )}
      <div className="flex flex-col gap-8 p-4 md:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          {competition.logo_source === 'commons' && competition.logo ? (
            // logo da Commons (a F1): marca horizontal, sem a moldura quadrada dos escudos
            <img
              src={competition.logo}
              alt={competition.name}
              draggable={false}
              className="h-14 w-auto max-w-56 self-start object-contain sm:self-center"
            />
          ) : (
            <Crest src={competition.logo} name={competition.name} size="xl" />
          )}
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{competition.name}</h1>
            <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline">{t.sport.competitionType[competition.type] ?? competition.type}</Badge>
              {championship && selected ? (
                <span>
                  {fill(t.race.season.title, {
                    year: competition.seasons.find((x) => x.year === selected.year)?.label ?? selected.year,
                  })}
                </span>
              ) : null}
              {competition.country && country ? (
                <Link href={country} className="inline-flex items-center gap-1.5 hover:underline">
                  <CountryFlag code={competition.country.code} />
                  {competition.country.name}
                </Link>
              ) : competition.country && competition.country.code !== 'WORLD' ? (
                // mundiais (F1) não têm país: "World" não diz nada a mais
                <span className="inline-flex items-center gap-1.5">
                  <CountryFlag code={competition.country.code} />
                  {competition.country.name}
                </span>
              ) : null}
              {competition.official_name && competition.official_name !== competition.name ? (
                <span>· {fill(tc.officialName, { name: competition.official_name })}</span>
              ) : null}
              {competition.trophy_nickname ? (
                <span>· {fill(tc.trophy, { name: competition.trophy_nickname })}</span>
              ) : null}
            </div>
            {competition.logo_credit ? (
              <a
                href={safeExternalUrl(competition.logo_credit.page_url)}
                target="_blank"
                rel="noreferrer"
                title={tc.hub.logoCredit}
                className="text-muted-foreground w-fit text-xs hover:underline"
              >
                {competition.logo_credit.text}
              </a>
            ) : null}
            {competition.nicknames.length ? (
              <div className="flex flex-wrap gap-1.5">
                {competition.nicknames.map((n) => (
                  <Badge key={n} variant="primary-light" radius="full">
                    {n}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {available.length === 0 ? (
          <EmptyState title={tc.noData.title} description={tc.noData.description} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tc.season}>
              <span className="text-muted-foreground text-xs" aria-hidden>
                {tc.season}
              </span>
              {available.map((s) => (
                <FilterChip
                  key={s.year}
                  href={`${base}?season=${s.year}`}
                  active={s.year === selected?.year}
                  keep={[TAB_PARAM]}
                >
                  {competition.seasons.find((x) => x.year === s.year)?.label ?? s.year}
                </FilterChip>
              ))}
              {allWindows.length > windows.length ? (
                // temporadas antigas (F1 desde 1950): todas no seletor, só a escolhida é conferida na API
                <SeasonSelect
                  options={allWindows.map((w) => ({
                    year: w.year,
                    label: competition.seasons.find((x) => x.year === w.year)?.label ?? String(w.year),
                    hint: '',
                    current: false,
                  }))}
                  value={selected?.year ?? allWindows[0]!.year}
                  basePath={base}
                  texts={{
                    label: t.team.season.label,
                    search: t.team.season.search,
                    empty: t.team.season.empty,
                    current: t.team.season.current,
                  }}
                />
              ) : null}
            </div>

            {championship ? (
              // F1: hub do campeonato (próximo GP, pilotos e construtores, calendário) no lugar das abas
              <RaceHub
                sport={competition.sport}
                events={events}
                groups={groups}
                focus={typeof query.round === 'string' ? query.round : null}
                current={selected?.year === competition.current_season?.year}
                standingsApi={
                  selected ? standingsRequest(competition.id, selected.year, locale, content) : undefined
                }
                eventsApi={
                  window
                    ? competitionEventsRequest(competition.id, window.start, window.end, locale, content)
                    : undefined
                }
              />
            ) : (
              <>
                {stakes && selected && hasStakes(stakes) ? (
                  <Section
                    title={tc.stakes.title}
                    description={tc.stakes.description}
                    api={competitionContextRequest(competition.id, selected.year, locale, content)}
                  >
                    <CompetitionStakes context={stakes} />
                  </Section>
                ) : null}
                <UrlTabs key={selected?.year} param={TAB_PARAM} value={tab}>
                  <TabsList>
                    <TabsTrigger value={TAB.standings} disabled={!groups.length}>
                      {tc.standings}
                    </TabsTrigger>
                    {bracket ? <TabsTrigger value={TAB.bracket}>{tc.bracket}</TabsTrigger> : null}
                    {/* F1: a aba das sessões se chama "Corridas" (a URL segue `?tab=matches`) */}
                    <TabsTrigger value={TAB.matches}>{sessions ? tc.races : tc.matches}</TabsTrigger>
                  </TabsList>

                  <TabsContent
                    value={TAB.standings}
                    // fase de grupos: dois grupos por linha só em telas bem largas, onde cada tabela cabe inteira (as colunas têm largura fixa, iguais em
                    // todos os grupos); tabela única ocupa a largura toda
                    className={cn(
                      'grid grid-cols-1 gap-6 pt-4',
                      groups.length > 1 && !championship && 'min-[1900px]:grid-cols-2',
                    )}
                  >
                    {groups.map((g) => (
                      <Section
                        key={g.name ?? 'geral'}
                        title={
                          championship && g.name
                            ? (t.race.championship[g.name] ?? g.name)
                            : // nome da API: o do regulamento ("Apertura · Zona A") ou o reservado ("Tabela anual")
                              (g.display_name ?? (groups.length > 1 && g.name ? g.name : tc.standings))
                        }
                        api={
                          selected
                            ? standingsRequest(competition.id, selected.year, locale, content)
                            : undefined
                        }
                      >
                        {championship ? (
                          <ChampionshipTable group={g} />
                        ) : (
                          <StandingsTable rows={g.rows} sport={competition.sport} />
                        )}
                      </Section>
                    ))}
                  </TabsContent>

                  {bracket && selected ? (
                    <TabsContent value={TAB.bracket} className="pt-4">
                      <Section
                        title={tc.bracket}
                        api={bracketRequest(competition.id, selected.year, locale, content)}
                      >
                        <KnockoutBracket bracket={bracket} />
                      </Section>
                    </TabsContent>
                  ) : null}

                  <TabsContent value={TAB.matches} className="flex flex-col gap-4 pt-4">
                    {events.length >= COMPETITION_EVENTS_MAX ? (
                      <p className="text-muted-foreground text-xs" role="status">
                        {fill(tc.eventsCapped, {
                          count: numberFormat(locale).format(COMPETITION_EVENTS_MAX),
                        })}
                      </p>
                    ) : null}
                    {rounds.length > 1 ? (
                      // a largura dos chips (45 cards de MMA, 24 GPs) não alarga a página: a fileira rola, sem barra nativa
                      <ScrollRow
                        className="gap-2 py-0.5"
                        label={tc.rounds}
                        previous={t.common.scrollPrevious}
                        next={t.common.scrollNext}
                      >
                        {rounds.map((r) => (
                          <FilterChip
                            key={r.name}
                            href={`${base}?${seasonQuery}&${TAB_PARAM}=matches&round=${encodeURIComponent(r.name)}`}
                            active={r.name === round?.name}
                          >
                            {r.name}
                          </FilterChip>
                        ))}
                      </ScrollRow>
                    ) : null}
                    {round ? (
                      <Section
                        title={round.name}
                        description={plural(
                          locale,
                          round.events.length,
                          sessions ? t.race.sessions : tc.matchCount,
                        )}
                        api={
                          window
                            ? competitionEventsRequest(
                                competition.id,
                                window.start,
                                window.end,
                                locale,
                                content,
                              )
                            : undefined
                        }
                      >
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                          {round.events.map((e) => (
                            <EventCard key={e.id} event={e} showCompetition={false} />
                          ))}
                        </div>
                      </Section>
                    ) : (
                      <EmptyState title={tc.noMatches} />
                    )}
                  </TabsContent>
                </UrlTabs>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function CompetitionFallback() {
  return (
    <>
      <PageHeader title={<Skeleton className="h-4 w-40" />} />
      <LoadingStatus className="flex flex-col gap-6 p-4 md:p-6">
        <AvatarInfoSkeleton avatarClassName="size-24 rounded-md" lines={['h-7 w-64', 'h-4 w-40']} />
        <div className="flex flex-col gap-4">
          <div className="flex gap-2">
            <Skeleton className="h-8 w-28 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
          </div>
          <TableCardSkeleton rows={10} columns={['w-6', 'flex-1', 'w-8', 'w-8', 'w-8', 'w-8', 'w-10']} />
        </div>
      </LoadingStatus>
    </>
  );
}
