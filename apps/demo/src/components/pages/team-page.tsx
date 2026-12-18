import type { Photo, TeamColors, TeamSeason, TeamSemantic } from '@galaxie/contracts';
import { Calendar, History, MapPin, Megaphone, Quote, Users } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { permanentRedirect } from 'next/navigation';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import {
  AvatarInfoSkeleton,
  DetailsSkeleton,
  EventCardsSkeleton,
  SectionSkeleton,
} from '@/components/app-shell/skeletons';
import { Badge } from '@/components/reui/badge';
import { CampaignCard } from '@/components/sport/campaign-card';
import { CopyButton } from '@/components/sport/copy-button';
import { CountryFlag } from '@/components/sport/country-flag';
import { DriverHero } from '@/components/sport/driver-hero';
import { DriverMomentsCard, DriverStyleCard } from '@/components/sport/driver-profile';
import { CareerStatsCard, DriverBioCard, SeasonStatsCard } from '@/components/sport/driver-stats';
import { Crest } from '@/components/sport/crest';
import { EventCard } from '@/components/sport/event-card';
import { ChampionshipCard } from '@/components/sport/race';
import { CareerSection, PhotoGallery, PortraitCard } from '@/components/sport/race-career';
import { FormChips } from '@/components/sport/form-chips';
import { Intensity } from '@/components/sport/intensity';
import { SeasonSelect, type SeasonOption } from '@/components/sport/season-select';
import { SquadCard } from '@/components/sport/squad-card';
import { TeamBand } from '@/components/sport/team-band';
import { Section } from '@/components/sport/section';
import { ApiCodeButton } from '@/components/docs/api-code-button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  squadRequest,
  teamCareerRequest,
  teamEditorialRequest,
  teamOverviewRequest,
  teamPhotosRequest,
  teamSemanticRequest,
  teamTraitsRequest,
} from '@/lib/galaxie/api';
import type { ApiRequest } from '@/lib/galaxie/request';
import { contentLocale, contentLocaleNeedsCountry, defaultMarket, type Locale } from '@/lib/i18n/config';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { calendarDate } from '@/lib/i18n/format';
import { getI18n } from '@/lib/i18n/server';
import { ShopShelf } from '@/components/shop/shop-shelf';
import { fill, plural } from '@/lib/i18n/text';
import { heroPhotos } from '@/lib/driver-hero';
import { countryHref, isIndividualKind, participantHref, sportParent } from '@/lib/navigation';

/** Título da aba do navegador (e do histórico): o nome da página, não só "Galaxie Sports". */
export async function teamMetadata(id: string, source: DataSource): Promise<Metadata> {
  const { locale } = await getI18n();
  try {
    return { title: (await source.getTeamOverview(id, locale)).team.name };
  } catch {
    return {};
  }
}

/** `?season=2025` da URL (o primeiro valor, se repetido); fora de um ano inteiro, nada. */
function seasonParam(raw: string | string[] | undefined): number | undefined {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return raw !== undefined && Number.isInteger(n) ? n : undefined;
}

/**
 * Rótulo da temporada: o do fornecedor; num ano com rótulos diferentes (Paulista 2020 e Brasileirão
 * 2020/21), o que cruza o ano, que cobre o período inteiro.
 */
import type { DataSource } from '@/lib/galaxie/source';
import type { PageContentProps } from './types';
import { safeExternalUrl } from '@/lib/safe-external-url';

const seasonLabel = (s: TeamSeason) =>
  s.labels.reduce((a, b) => (b.length > a.length ? b : a), s.labels[0] ?? String(s.year));

/** Cores do clube como vêm da base semântica (nomes em pt-BR, sem acento: ver `colorKey`). */
const COLOR_HEX: Record<string, string> = {
  verde: '#16a34a',
  branco: '#ffffff',
  preto: '#0a0a0a',
  vermelho: '#dc2626',
  azul: '#2563eb',
  'azul-celeste': '#7dd3fc',
  celeste: '#7dd3fc',
  amarelo: '#facc15',
  dourado: '#d4a017',
  grena: '#7f1d1d',
  vinho: '#7f1d1d',
  laranja: '#f97316',
  roxo: '#7c3aed',
  cinza: '#9ca3af',
  'azul-marinho': '#1e3a8a',
  rosa: '#ec4899',
  prata: '#c0c0c0',
  creme: '#f5f0dc',
};

/** Nomes em espanhol (times hispânicos na base) → nome em pt-BR, a chave do mapa acima e do dicionário. */
const COLOR_ALIAS: Record<string, string> = {
  blanco: 'branco',
  negro: 'preto',
  rojo: 'vermelho',
  amarillo: 'amarelo',
  oro: 'dourado',
  dorado: 'dourado',
  grana: 'grena',
  granate: 'grena',
  bordo: 'vinho',
  vinotinto: 'vinho',
  naranja: 'laranja',
  violeta: 'roxo',
  morado: 'roxo',
  gris: 'cinza',
  'azul marino': 'azul-marinho',
  plata: 'prata',
  crema: 'creme',
};

/** Chave da cor: minúscula e sem acento ("Grená" → "grena"), com os nomes em espanhol levados ao pt-BR. */
const colorKey = (raw: string) => {
  const plain = raw.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  return COLOR_ALIAS[plain] ?? plain;
};

function Fact({ icon: Icon, children }: { icon: typeof MapPin; children: React.ReactNode }) {
  return (
    <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
      <Icon className="size-3.5" aria-hidden />
      {children}
    </span>
  );
}

/** Gradiente sugerido (cores do escudo). `withLabel` quando aparece sozinho, fora da grade de dados. */
function SuggestedGradient({
  colors,
  t,
  withLabel = true,
}: {
  colors: TeamColors;
  t: Dictionary;
  withLabel?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {withLabel ? (
        <span className="text-muted-foreground text-xs">{t.team.identity.suggestedGradient}</span>
      ) : null}
      <div className="flex items-center gap-3">
        <span
          className="border-border size-6 shrink-0 rounded-full border"
          style={{ background: colors.gradient }}
        />
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {[colors.primary, colors.secondary]
            .filter((c) => c !== null)
            .map((c) => (
              <span key={c} className="flex items-center gap-1">
                <span className="border-border size-3 rounded-full border" style={{ background: c }} />
                {c}
              </span>
            ))}
          {colors.monochrome ? (
            <Badge variant="outline" radius="full">
              {t.team.identity.monochrome}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-1">
        <code className="bg-muted text-muted-foreground min-w-0 flex-1 truncate rounded-md px-2 py-1 font-mono text-xs">
          {colors.gradient}
        </code>
        <CopyButton value={colors.gradient} label={t.team.identity.copyGradient} />
      </div>
    </div>
  );
}

function IdentityCard({
  s,
  colors,
  api,
  t,
  locale,
  facts = true,
}: {
  s: TeamSemantic | null;
  colors: TeamColors | null;
  api: ApiRequest;
  t: Dictionary;
  locale: Locale;
  facts?: boolean;
}) {
  if (!s && !colors) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.team.identity.title}</CardTitle>
        <CardAction>
          <ApiCodeButton request={api} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {s ? (
          <SemanticIdentity s={s} colors={colors} t={t} locale={locale} facts={facts} />
        ) : colors ? (
          <SuggestedGradient colors={colors} t={t} />
        ) : null}
      </CardContent>
    </Card>
  );
}

function SemanticIdentity({
  s,
  colors,
  t,
  locale,
  facts,
}: {
  s: TeamSemantic;
  colors: TeamColors | null;
  t: Dictionary;
  locale: Locale;
  facts: boolean;
}) {
  const tx = t.team.identity;
  return (
    <>
      {s.rallying_cries.length ? (
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <Megaphone className="size-3.5" aria-hidden /> {tx.rallyingCry}
          </span>
          {s.rallying_cries.map((c) => (
            <p key={c} className="text-primary text-xl font-semibold tracking-tight">
              {c}
            </p>
          ))}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {s.mascot ? (
          <div>
            <dt className="text-muted-foreground text-xs">{tx.mascot}</dt>
            <dd>{s.mascot}</dd>
          </div>
        ) : null}
        {s.fans.demonym ? (
          <div>
            <dt className="text-muted-foreground text-xs">{tx.demonym}</dt>
            <dd>{s.fans.demonym}</dd>
          </div>
        ) : null}
        {s.fans.group_nicknames.length ? (
          <div>
            <dt className="text-muted-foreground text-xs">{tx.fanGroups}</dt>
            <dd>{s.fans.group_nicknames.join(', ')}</dd>
          </div>
        ) : null}
        {s.stadium ? (
          <div>
            <dt className="text-muted-foreground text-xs">{tx.stadium}</dt>
            <dd>
              {s.stadium.name}
              {s.stadium.nicknames.length ? (
                <span className="text-muted-foreground"> ({s.stadium.nicknames.join(', ')})</span>
              ) : null}
              {s.stadium.former_names?.length ? (
                <span className="text-muted-foreground block text-xs">
                  {fill(t.team.formerNames, {
                    names: s.stadium.former_names
                      .map((n) =>
                        fill(t.team.formerName, { name: n.name, until: calendarDate(locale, n.until) }),
                      )
                      .join(', '),
                  })}
                </span>
              ) : null}
            </dd>
          </div>
        ) : null}
        {s.colors.length ? (
          // com o degradê ao lado, Cores abre a linha: com número ímpar de campos antes, o degradê cairia
          // na linha seguinte
          <div className={colors ? 'col-start-1' : undefined}>
            <dt className="text-muted-foreground text-xs">{tx.colors}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {s.colors.map((c) => {
                const key = colorKey(c);
                return (
                  <span key={c} className="flex items-center gap-1">
                    <span
                      className="border-border size-3 rounded-full border"
                      style={{ background: COLOR_HEX[key] ?? 'transparent' }}
                    />
                    {/* nome exibido no idioma da demo; cor fora do dicionário aparece como veio */}
                    {t.team.colors[key] ?? c}
                  </span>
                );
              })}
            </dd>
          </div>
        ) : null}
        {colors ? (
          // ao lado das cores do clube: as cores do escudo e o gradiente pronto para uso
          <div className="min-w-0">
            <dt className="text-muted-foreground mb-1 text-xs">{tx.suggestedGradient}</dt>
            <dd>
              <SuggestedGradient colors={colors} t={t} withLabel={false} />
            </dd>
          </div>
        ) : null}
        {s.world_cup_titles ? (
          <div>
            <dt className="text-muted-foreground text-xs">{tx.worldCups}</dt>
            <dd>{s.world_cup_titles}</dd>
          </div>
        ) : null}
      </dl>
      {facts && s.identity.length ? (
        <ul className="flex flex-col gap-2">
          {s.identity.map((fact) => (
            <li key={fact} className="text-muted-foreground flex gap-2">
              <Quote className="text-primary mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{fact}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-muted-foreground text-xs">
        {fill(tx.source, { status: tx.reviewStatus[s.review_status] ?? s.review_status })}
      </p>
    </>
  );
}

function RivalsCard({ s, t }: { s: TeamSemantic; t: Dictionary }) {
  if (!s.rivals.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.team.rivals.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        {s.rivals.map((r) => {
          const body = (
            <>
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{r.team.name}</span>
                {r.derby ? (
                  <span className="text-muted-foreground truncate text-xs">{r.derby.name}</span>
                ) : null}
              </div>
              <Intensity value={r.intensity ?? r.derby?.intensity} className="ml-auto" />
            </>
          );
          // com clássico, a página dele (que leva aos dois times); só rivalidade, o time rival
          const href = r.derby
            ? `/derbies/${r.derby.slug}`
            : r.team.participant_id
              ? `/teams/${r.team.participant_id}`
              : null;
          return href ? (
            <Link
              key={r.team.slug}
              href={href}
              className="hover:bg-accent -mx-2 flex items-center gap-3 rounded-md px-2 py-2 transition-colors"
            >
              {body}
            </Link>
          ) : (
            <div key={r.team.slug} className="flex items-center gap-3 py-2">
              {body}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

export async function TeamContent({
  params,
  searchParams,
  source,
  redirectIndividuals = false,
}: PageContentProps & {
  /** Rota /teams: piloto e lutador vão para /drivers e /fighters (links antigos e da busca). */
  redirectIndividuals?: boolean;
}) {
  const [{ id }, query, { locale, t }] = await Promise.all([params, searchParams, getI18n()]);
  // grito, torcida, apelidos e tags na voz do país do time (Boca em es-AR, Universidad Católica em
  // es-CL), com a interface no idioma escolhido
  // (só o espanhol depende do país: em pt-BR e en a busca do país não entra na frente das outras, #2145)
  const content = contentLocale(
    locale,
    contentLocaleNeedsCountry(locale) ? await source.getTeamCountry(id) : null,
  );
  const [latest, semantic] = await Promise.all([
    source.getTeamOverview(id, content),
    source.getTeamSemantic(id, content),
  ]);
  // API anterior ao seletor (sem `seasons`): só a temporada atual, sem combobox
  const seasons = latest.seasons ?? [];
  // só anos com jogos do time; a temporada corrente é a visão padrão (sem `?temporada`)
  const past = seasons.find((s) => s.year === seasonParam(query.season) && !s.current);
  const year = past?.year;
  // o elenco sempre de um ano (o escolhido ou o corrente), para vir com jogos e gols
  const squadYear = year ?? seasons.find((s) => s.current)?.year;
  if (redirectIndividuals && isIndividualKind(latest.team.kind)) {
    const qs = new URLSearchParams(
      Object.entries(query).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])),
    ).toString();
    permanentRedirect(`${participantHref(latest.team, latest.team.kind)}${qs ? `?${qs}` : ''}`);
  }
  // F1: carreira (piloto ou construtor) e fotos de licença livre, com crédito; piloto: traços calculados (todo
  // piloto) e o perfil editorial aprovado (lendas e regulares). O tipo já vem na visão atual: tudo num estágio só.
  const racing =
    latest.team.sport === 'formula-1' &&
    (latest.team.kind === 'driver' || latest.team.kind === 'constructor');
  const driver = racing && latest.team.kind === 'driver';
  const [overview, squad, career, photos, traits, editorial] = await Promise.all([
    year === undefined ? latest : source.getTeamOverview(id, content, year),
    source.getSquad(id, content, squadYear),
    racing ? source.getTeamCareer(id, content) : null,
    racing ? source.getTeamPhotos(id) : null,
    driver ? source.getTeamTraits(id, content) : null,
    driver ? source.getTeamEditorial(id, content) : null,
  ]);
  const { team } = overview;
  const tsx = t.team.season;
  const label = past ? seasonLabel(past) : undefined;
  const nicknames = semantic?.nicknames.length ? semantic.nicknames : team.nicknames;
  const upcoming = [overview.live_event, overview.next_event].filter((e) => e !== null);
  // API anterior à campanha (sem `competitions`): a seção some em vez de quebrar a página
  const competitions = overview.competitions ?? [];
  const overviewApi = teamOverviewRequest(id, locale, year, content);
  const basePath = participantHref(team, team.kind);
  const options: SeasonOption[] = seasons.map((s) => ({
    year: s.year,
    label: seasonLabel(s),
    hint: [plural(locale, s.events, tsx.events), s.has_incidents ? null : tsx.noIncidents]
      .filter(Boolean)
      .join(' · '),
    current: s.current,
  }));
  const shownYear = year ?? seasons.find((s) => s.current)?.year;

  // só nomes anteriores confirmados pela curadoria; os derivados do fornecedor são pistas e ficam fora da tela
  // API anterior aos nomes curados (sem `former_names`): nada a mostrar em vez de quebrar a página
  const formerNames = (team.former_names ?? []).filter((f) => f.origin === 'curated');
  const sport = sportParent(team.sport, t);
  const country = team.country_ref ? countryHref(team.country_ref.code) : null;

  // F1: o piloto ganha o heading com o carro da temporada mais marcante (no lugar do escudo e do retrato lateral)
  const hero = team.kind === 'driver' && career && career.totals.races > 0;
  // o heading não leva crédito: o carro e o retrato dele vão para a galeria, com o crédito da licença
  const heroShots = hero ? heroPhotos(career, year) : null;
  const heroPinned = [heroShots?.car, heroShots?.portrait].filter((p): p is Photo => !!p);
  const seasonControls =
    (options.length && shownYear !== undefined) || label ? (
      <>
        {options.length && shownYear !== undefined ? (
          <SeasonSelect
            options={options}
            value={shownYear}
            basePath={basePath}
            texts={{ label: tsx.label, search: tsx.search, empty: tsx.empty, current: tsx.current }}
          />
        ) : null}
        {label ? (
          <span className="flex items-center gap-2">
            <Badge variant="warning-light" size="lg" radius="full">
              <History aria-hidden />
              {fill(tsx.badge, { season: label })}
            </Badge>
            <Link href={basePath} scroll={false} className="text-muted-foreground text-xs hover:underline">
              {tsx.backToCurrent}
            </Link>
          </span>
        ) : null}
      </>
    ) : null;

  return (
    <>
      <PageHeader
        title={team.name}
        label={label ? `${team.name} · ${label}` : undefined}
        kind="time"
        parents={sport ? [sport] : undefined}
        api={overviewApi}
      />
      <div className="relative isolate flex flex-col gap-8 p-4 md:p-6">
        {hero ? (
          <DriverHero
            name={team.name}
            career={career!}
            year={year}
            country={
              team.country_ref
                ? { code: team.country_ref.code, name: team.country_ref.name, href: country }
                : null
            }
          >
            {seasonControls ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{seasonControls}</div>
            ) : null}
          </DriverHero>
        ) : (
          <>
            {team.colors ? <TeamBand colors={team.colors} /> : null}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <Crest src={team.logo} name={team.name} size="xl" round={team.kind === 'fighter'} />
              <div className="flex flex-col gap-2">
                <div className="flex flex-col">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <h1 className="text-2xl font-semibold tracking-tight">{team.name}</h1>
                    {seasonControls}
                  </div>
                  {semantic?.official_name && semantic.official_name !== team.name ? (
                    <span className="text-muted-foreground text-sm">{semantic.official_name}</span>
                  ) : null}
                  {formerNames.length ? (
                    <span className="text-muted-foreground text-xs">
                      {fill(t.team.formerNames, {
                        names: formerNames
                          .map((n) => fill(t.team.formerName, { name: n.name, until: n.until.slice(0, 4) }))
                          .join(', '),
                      })}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  {team.country_ref && country ? (
                    <Link href={country} className="hover:underline">
                      {/* bandeira do país no lugar do ícone de mapa */}
                      <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
                        <CountryFlag code={team.country_ref.code} />
                        {[semantic?.city, semantic?.region, team.country_ref.name].filter(Boolean).join(', ')}
                      </span>
                    </Link>
                  ) : null}
                  {team.founded ? (
                    <Fact icon={Calendar}>{fill(t.team.founded, { year: team.founded })}</Fact>
                  ) : null}
                  {team.venue ? (
                    <Link href={`/venues/${team.venue.id}`} className="hover:underline">
                      <Fact icon={Users}>{team.venue.name}</Fact>
                    </Link>
                  ) : null}
                </div>
                {/* logo da Commons (ex.: construtores históricos da F1): o crédito que a licença pede */}
                {team.logo_credit ? (
                  <a
                    href={safeExternalUrl(team.logo_credit.page_url)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted-foreground w-fit text-xs hover:underline"
                  >
                    {team.logo_credit.text}
                  </a>
                ) : null}
                {nicknames.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {nicknames.map((n) => (
                      <Badge key={n} variant="primary-light" radius="full">
                        {n}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="flex flex-col gap-6 lg:col-span-2">
            {hero ? (
              <>
                <SeasonStatsCard career={career!} api={teamCareerRequest(id, locale, content)} />
                <CareerStatsCard career={career!} api={teamCareerRequest(id, locale, content)} />
              </>
            ) : null}
            {traits ? (
              <DriverStyleCard
                traits={traits}
                editorial={editorial}
                api={teamTraitsRequest(id, locale, content)}
              />
            ) : null}
            {editorial ? (
              <DriverMomentsCard editorial={editorial} api={teamEditorialRequest(id, locale, content)} />
            ) : null}
            {career ? (
              <CareerSection
                career={career}
                api={teamCareerRequest(id, locale, content)}
                stats={!hero}
                // cada ano leva às corridas daquela temporada (só os anos que a página sabe mostrar)
                seasonHref={(y) => {
                  const o = options.find((x) => x.year === y);
                  return o ? (o.current ? basePath : `${basePath}?season=${y}`) : undefined;
                }}
              />
            ) : null}
            {photos?.photos.length || heroPinned.length ? (
              <PhotoGallery
                photos={photos?.photos ?? []}
                pinned={heroPinned}
                api={teamPhotosRequest(id, locale)}
              />
            ) : null}
            {overview.form.length ? (
              <Section
                title={t.team.form.title}
                description={
                  label ? fill(t.team.form.descriptionSeason, { season: label }) : t.team.form.description
                }
                api={overviewApi}
              >
                <FormChips
                  items={overview.form.map((f) => ({
                    result: f.result,
                    eventId: f.event_id,
                    score: f.score,
                  }))}
                />
              </Section>
            ) : null}

            {competitions.length ? (
              <Section
                title={t.team.competitions.title}
                description={
                  label
                    ? fill(t.team.competitions.descriptionSeason, { season: label })
                    : t.team.competitions.description
                }
                api={overviewApi}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {competitions.map((c) => (
                    <CampaignCard key={`${c.competition.id}-${c.season.year}`} entry={c} />
                  ))}
                </div>
              </Section>
            ) : null}

            {upcoming.length ? (
              <Section title={t.team.nextMatch} api={overviewApi}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {upcoming.map((e) => (
                    <EventCard key={e.id} event={e} />
                  ))}
                </div>
              </Section>
            ) : null}

            {overview.last_events.length ? (
              <Section
                title={
                  team.kind === 'fighter'
                    ? t.team.lastFights
                    : team.kind === 'driver'
                      ? t.team.lastRaces
                      : t.team.lastMatches
                }
                description={label ? fill(t.team.lastMatchesSeason, { season: label }) : undefined}
                api={overviewApi}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {overview.last_events.map((e) => (
                    <EventCard key={e.id} event={e} />
                  ))}
                </div>
              </Section>
            ) : null}
          </div>

          <div className="flex flex-col gap-6">
            {hero ? (
              <DriverBioCard
                profile={career!.profile ?? null}
                identity={semantic?.identity ?? []}
                bio={editorial?.bio ?? null}
              />
            ) : (
              <PortraitCard
                photo={career?.portrait ?? photos?.photos.find((p) => p.role === 'portrait') ?? null}
              />
            )}
            {/* Shopping (#921): fora do exemplo público; sem produto, o bloco não aparece */}
            {source.showcase ? null : (
              <Suspense fallback={null}>
                <ShopShelf
                  entities={[{ kind: 'participant', id: team.id, name: team.name }]}
                  country={defaultMarket(locale)}
                />
              </Suspense>
            )}
            <ChampionshipCard standings={overview.standings} />
            <IdentityCard
              s={semantic}
              colors={team.colors}
              // sem semântico o card mostra só as cores do overview: o código aponta para essa fonte
              api={semantic ? teamSemanticRequest(id, locale, content) : overviewApi}
              t={t}
              locale={locale}
              // piloto: o texto de identidade já está na biografia
              facts={!hero}
            />
            {semantic ? <RivalsCard s={semantic} t={t} /> : null}
          </div>
        </div>
        {/* elenco é de clube e seleção: piloto e lutador ficavam com um card vazio. Fora da coluna lateral, na
            largura toda: 40+ nomes na lateral deixavam a coluna principal com um vão enorme embaixo */}
        {squad && (team.kind === 'club' || team.kind === 'national_team') ? (
          <SquadCard
            squad={squad}
            api={squadRequest(id, locale, squadYear, content)}
            locale={locale}
            t={t}
            season={
              label ??
              (squadYear !== undefined ? options.find((o) => o.year === squadYear)?.label : undefined)
            }
            seasonYear={year}
          />
        ) : null}
      </div>
    </>
  );
}

export function TeamFallback() {
  return (
    <>
      <PageHeader title={<Skeleton className="h-4 w-32" />} />
      <LoadingStatus className="flex flex-col gap-6 p-4 md:p-6">
        <AvatarInfoSkeleton avatarClassName="size-24 rounded-md" lines={['h-7 w-56', 'h-4 w-72']} />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <SectionSkeleton className="lg:col-span-2" description={false}>
            <EventCardsSkeleton count={4} className="grid-cols-1 md:grid-cols-2" />
          </SectionSkeleton>
          <div className="flex flex-col gap-6">
            <DetailsSkeleton rows={5} />
            <DetailsSkeleton rows={4} />
          </div>
        </div>
      </LoadingStatus>
    </>
  );
}
