'use client';

import {
  AchievementShelf,
  CardAlbum,
  CommunityFeed,
  CommunityPlay,
  CampaignBoard,
  AiContext,
  ChannelGuide,
  GalaxieWidgetProvider,
  HeadToHead,
  LiveList,
  Countdown,
  MatchCard,
  MatchStakes,
  MatchTimeline,
  MatchStats,
  RelatedVideos,
  ScoreTicker,
  StandingsTable,
  TeamSchedule,
  TeamCard,
  TeamSquad,
  TransferMarket,
  AthleteProfile,
  FightCard,
  EquestrianResults,
  EquestrianRanking,
  EquestrianCalendar,
  RiderProfile,
  HorseProfile,
  MedalTable,
  CountryToday,
  GamesSchedule,
  CountryAthletes,
  MedalHistory,
  Sidelined,
  ChampionsGallery,
  CompetitionLeaders,
  PlayerProfile,
  Lineups,
  MatchPrediction,
  MatchOdds,
  TeamStats,
  Bracket,
  UpcomingDerbies,
  CompetitionFixtures,
  ShopTheGame,
  LiveChat,
  PREVIEW_FAN_TOKEN,
  useGalaxieWidget,
  PREVIEW_IDS,
  RaceResult,
  RaceWeekend,
  SeasonCalendar,
  WIDGET_CATALOG,
  WhereToWatch,
  createPreviewFetch,
  optionProps,
  parseLiveListOptions,
  parseStandingsOptions,
  parseWidgetOptions,
  widgetKindIsAllSports,
  widgetKindIsMultiSport,
  type LiveListOptions,
  type StandingsOptions,
  type WidgetOptions,
} from '@galaxie/widgets';
import { ArrowLeft, Info, Save, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { saveWidgetAction } from '@/app/[locale]/(app)/client/actions';
import { LanguageOption } from '@/components/app-shell/language-select';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { Badge } from '@/components/reui/badge';
import { InstallGuide } from '@/components/cosmos/install-guide';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

import { TvPreviewStage } from './tv-preview-stage';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ENTITY_TYPES,
  NAME_MAX,
  PUBLISHABLE_KEY_ENV,
  ENTITY_REQUIRED_ANY,
  REQUIRED_ENTITY,
  OFFERED_WIDGET_KINDS,
  WIDGET_KINDS,
  WIDGET_LOCALES,
  defaultsFromEntity,
  themeOverridesOf,
  embedSnippet,
  installCommand,
  usageSnippet,
  type WidgetLocale,
  parseShopConfig,
} from '@/lib/builder/config';
import { searchSport, sportChoices, sportOnKindChange } from '@/lib/builder/sports';
import type {
  BrandThemeItem,
  ShopStoreChoice,
  WidgetKind,
  WidgetShopConfig,
  WidgetTheme,
} from '@/lib/builder/types';
import { useI18n } from '@/lib/i18n/client';
import { fill, rich } from '@/lib/i18n/text';
import { countryName } from '@/lib/navigation';

import { BrandThemePicker } from './brand-theme-picker';
import { CodeSnippet } from './code-snippet';
import { EntityPicker, type EntityValue } from './entity-picker';
import { LiveListOptionsEditor } from './live-list-options-editor';
import { ShopWidgetEditor } from './shop-widget-editor';
import { StandingsZonesEditor } from './standings-zones-editor';
import { ThemeEditor } from './theme-editor';
import { WidgetOptionsEditor, hasWidgetOptions, type OptionEntities } from './widget-options-editor';
import { KIND_ICONS, useKindTexts } from './widgets-panel';

/** Valor do seletor de esporte para "todos os esportes" (o widget não grava esporte). */
const ALL_SPORTS = 'all';

export interface EditorDraft {
  name: string;
  kind: WidgetKind;
  /** Esporte do widget nos tipos de vários esportes (Jogos do dia, placar, tabela...); null = todos. */
  sport: string | null;
  /** Tema efetivo (o da marca com os ajustes deste widget, ou o tema só dele). */
  theme: WidgetTheme;
  /** Tema da marca que o widget segue; null = tema só deste widget. */
  brandThemeId: string | null;
  locale: WidgetLocale;
  market: string;
  entity: EntityValue | null;
  /** Legenda e cores das zonas (só vale na tabela de classificação). */
  standings: StandingsOptions;
  /** Modo, agrupamento, atualização e dados extras (só vale na lista de jogos). */
  liveList: LiveListOptions;
  /** Opções de conteúdo do tipo (`WIDGET_OPTIONS`): campos liga/desliga, quantidades, filtros. */
  options: WidgetOptions;
  /** Nome e escudo das entidades escolhidas nas opções (só para exibir; o banco guarda o id). */
  optionEntities: OptionEntities;
  /** Shopping (#925): lojas, caminho de cada uma e checagem de destino (só vale no `shop_the_game`). */
  shop?: WidgetShopConfig | undefined;
}

/** Configuração do Shopping que vai para o banco (nenhuma nos outros tipos). */
const shopOf = (d: EditorDraft) => (d.kind === 'shop_the_game' ? parseShopConfig(d.shop) : undefined);

/** Opções da lista de jogos que vão para o banco (nenhuma nos outros tipos). */
const liveListOf = (d: EditorDraft) =>
  d.kind === 'live_list' ? parseLiveListOptions(d.liveList) : undefined;

/** Opções de conteúdo que vão para o banco (só as do tipo, válidas e diferentes do padrão). */
const optionsOf = (d: EditorDraft) => parseWidgetOptions(d.kind, d.options);

/** Opções da tabela que vão para o banco (nenhuma nos outros tipos). */
const standingsOf = (d: EditorDraft) =>
  d.kind === 'standings' ? parseStandingsOptions(d.standings) : undefined;

export interface SavedInfo {
  id: string;
  version: number;
}

/** O que vai para o banco (a comparação com a última gravação ignora o rótulo e a imagem da entidade). */
const snapshot = (d: EditorDraft) =>
  JSON.stringify({
    name: d.name.trim(),
    kind: d.kind,
    theme: d.theme,
    brandThemeId: d.brandThemeId,
    locale: d.locale,
    market: d.market,
    defaults: defaultsFromEntity(d.entity, { kind: d.kind, sport: d.sport }),
    standings: standingsOf(d),
    liveList: liveListOf(d),
    options: optionsOf(d),
    shop: shopOf(d),
  });

/**
 * Pré-visualização com dados reais: o `fetch` vai ao proxy da demo (`/api/galaxie/v1/...`), que injeta a
 * chave interna no servidor. Nenhuma chave vai ao navegador (o header da chave publicável segue vazio e o
 * proxy não o repassa).
 */
const proxyFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * Rótulo do idioma do widget, com o mesmo visual do seletor da demo. O francês (#1113) existe só no widget: a demo
 * ainda não o tem, então o rótulo dele é montado aqui, no próprio idioma.
 */
function WidgetLanguageOption({ value }: { value: WidgetLocale }) {
  if (value !== 'fr') return <LanguageOption value={value} />;
  return (
    <span className="flex items-center gap-2">
      <span className="text-muted-foreground rounded border px-1 text-[10px] leading-4 font-medium">FR</span>
      <span lang="fr-CA">{FRENCH_LABEL}</span>
    </span>
  );
}
const FRENCH_LABEL = 'Français (Canada)';

/**
 * O componente do tipo de widget. Com a entidade padrão, os dados reais dela; sem ela, os dados de exemplo
 * do pacote (`exampleProps`), menos na lista de jogos, que funciona sem recorte.
 */
function PreviewWidget({
  kind,
  sport,
  entity,
  market,
  standings,
  liveList,
  options,
}: {
  kind: WidgetKind;
  sport: string | null;
  entity: EntityValue | null;
  market: string;
  standings: StandingsOptions;
  liveList: LiveListOptions;
  options: WidgetOptions;
}) {
  const zones = { showLegend: standings.showLegend, zoneColors: standings.zoneColors };
  const o = optionProps(kind, options);
  if (!entity) {
    switch (kind) {
      case 'match_card':
        return (
          <MatchCard
            {...o}
            eventId={
              sport === 'mma' ? PREVIEW_IDS.fightEvent : WIDGET_CATALOG.match_card.exampleProps.eventId
            }
          />
        );
      case 'match_timeline':
        return <MatchTimeline {...o} {...WIDGET_CATALOG.match_timeline.exampleProps} />;
      case 'where_to_watch':
        return <WhereToWatch {...o} {...WIDGET_CATALOG.where_to_watch.exampleProps} />;
      case 'standings':
        return (
          <StandingsTable
            {...WIDGET_CATALOG.standings.exampleProps}
            {...(sport === 'formula-1' ? { competitionId: PREVIEW_IDS.raceCompetition } : {})}
            {...o}
            {...zones}
          />
        );
      case 'live_list':
        return <LiveList {...liveList} sport={sport ?? undefined} />;
      case 'score_ticker':
        return <ScoreTicker {...o} sport={sport ?? undefined} />;
      case 'ai_context':
        // a corrida ou a luta de exemplo nas abas da F1 e do MMA (#1493)
        return (
          <AiContext
            {...o}
            eventId={
              sport === 'formula-1'
                ? PREVIEW_IDS.raceEvent
                : sport === 'mma'
                  ? PREVIEW_IDS.fightEvent
                  : WIDGET_CATALOG.ai_context.exampleProps.eventId
            }
          />
        );
      case 'match_stakes':
        return <MatchStakes {...o} {...WIDGET_CATALOG.match_stakes.exampleProps} />;
      case 'related_videos':
        return <RelatedVideos {...o} {...WIDGET_CATALOG.related_videos.exampleProps} />;
      case 'head_to_head':
        return <HeadToHead {...o} {...WIDGET_CATALOG.head_to_head.exampleProps} />;
      case 'team_schedule':
        return <TeamSchedule {...o} {...WIDGET_CATALOG.team_schedule.exampleProps} />;
      case 'team_card':
        return <TeamCard {...o} {...WIDGET_CATALOG.team_card.exampleProps} />;
      case 'race_result':
        return <RaceResult {...o} {...WIDGET_CATALOG.race_result.exampleProps} />;
      case 'race_weekend':
        return <RaceWeekend {...o} {...WIDGET_CATALOG.race_weekend.exampleProps} />;
      case 'season_calendar':
        return (
          <SeasonCalendar
            {...o}
            competitionId={sport === 'mma' ? PREVIEW_IDS.fightCompetition : PREVIEW_IDS.raceCompetition}
          />
        );
      case 'athlete_profile':
        return <AthleteProfile {...o} teamId={sport === 'mma' ? PREVIEW_IDS.fighter : PREVIEW_IDS.driver} />;
      case 'fight_card':
        return <FightCard {...o} {...WIDGET_CATALOG.fight_card.exampleProps} />;
      case 'equestrian_results':
        return <EquestrianResults {...o} />;
      case 'equestrian_ranking':
        return <EquestrianRanking {...o} />;
      case 'equestrian_calendar':
        return <EquestrianCalendar {...o} />;
      case 'rider_profile':
        return <RiderProfile {...o} />;
      case 'horse_profile':
        return <HorseProfile {...o} />;
      case 'medal_table':
        return <MedalTable {...o} />;
      case 'country_today':
        return <CountryToday {...o} />;
      case 'games_schedule':
        return <GamesSchedule {...o} />;
      case 'country_athletes':
        return <CountryAthletes {...o} />;
      case 'medal_history':
        return <MedalHistory {...o} />;
      case 'sidelined':
        return <Sidelined {...o} {...WIDGET_CATALOG.sidelined.exampleProps} />;
      case 'champions_gallery':
        return <ChampionsGallery {...o} {...WIDGET_CATALOG.champions_gallery.exampleProps} />;
      case 'competition_leaders':
        return <CompetitionLeaders {...WIDGET_CATALOG.competition_leaders.exampleProps} {...o} />;
      case 'countdown':
        return (
          <Countdown
            {...o}
            eventId={
              sport === 'mma' ? PREVIEW_IDS.nextFightEvent : WIDGET_CATALOG.countdown.exampleProps.eventId
            }
          />
        );
      case 'team_squad':
        return <TeamSquad {...o} {...WIDGET_CATALOG.team_squad.exampleProps} />;
      case 'player_profile':
        return <PlayerProfile {...o} {...WIDGET_CATALOG.player_profile.exampleProps} />;
      case 'lineups':
        return <Lineups {...o} {...WIDGET_CATALOG.lineups.exampleProps} />;
      case 'match_prediction':
        return <MatchPrediction {...o} {...WIDGET_CATALOG.match_prediction.exampleProps} />;
      case 'match_odds':
        return <MatchOdds {...o} {...WIDGET_CATALOG.match_odds.exampleProps} />;
      case 'team_stats':
        return <TeamStats {...o} {...WIDGET_CATALOG.team_stats.exampleProps} />;
      case 'transfer_market':
        return <TransferMarket {...o} {...WIDGET_CATALOG.transfer_market.exampleProps} />;
      case 'bracket':
        return <Bracket {...WIDGET_CATALOG.bracket.exampleProps} {...o} />;
      case 'channel_guide':
        return <ChannelGuidePreview o={o} sport={sport} />;
      case 'match_stats':
        return <MatchStats {...o} {...WIDGET_CATALOG.match_stats.exampleProps} />;
      case 'upcoming_derbies':
        return <UpcomingDerbies {...o} />;
      case 'shop_the_game':
        return <ShopPreview o={o} />;
      case 'live_chat':
        return <LiveChat {...o} {...WIDGET_CATALOG.live_chat.exampleProps} />;
      case 'fan_achievements':
        return <FanShelfPreview o={o} sport={sport} />;
      case 'fan_cards':
        return <FanShelfPreview o={o} sport={sport} album />;
      case 'community_feed':
        return <FanShelfPreview o={o} sport={sport} community />;
      case 'community_play':
        return <FanShelfPreview o={o} sport={sport} play />;
      case 'fan_campaigns':
        return <FanShelfPreview o={o} sport={sport} campaigns />;
      case 'competition_fixtures':
        return <CompetitionFixtures {...o} {...WIDGET_CATALOG.competition_fixtures.exampleProps} />;
    }
  }
  switch (kind) {
    case 'match_card':
      return <MatchCard {...o} eventId={entity.id} />;
    case 'match_timeline':
      return <MatchTimeline {...o} eventId={entity.id} />;
    case 'where_to_watch':
      return <WhereToWatch {...o} eventId={entity.id} market={market} />;
    case 'standings':
      return <StandingsTable season="current" {...o} competitionId={entity.id} {...zones} />;
    case 'live_list':
      return entity.type === 'team' ? (
        <LiveList {...liveList} teamId={entity.id} sport={sport ?? undefined} />
      ) : (
        <LiveList {...liveList} competitionId={entity.id} sport={sport ?? undefined} />
      );
    case 'score_ticker':
      return <ScoreTicker {...o} competitionId={entity.id} sport={sport ?? undefined} />;
    case 'ai_context':
      return <AiContext {...o} eventId={entity.id} />;
    case 'match_stakes':
      return <MatchStakes {...o} eventId={entity.id} />;
    case 'related_videos':
      return <RelatedVideos {...o} eventId={entity.id} />;
    case 'head_to_head':
      return <HeadToHead {...o} eventId={entity.id} />;
    case 'team_schedule':
      return <TeamSchedule {...o} teamId={entity.id} />;
    case 'team_card':
      return <TeamCard {...o} teamId={entity.id} />;
    case 'race_result':
      return <RaceResult {...o} eventId={entity.id} />;
    case 'race_weekend':
      return <RaceWeekend {...o} eventId={entity.id} />;
    case 'season_calendar':
      return <SeasonCalendar {...o} competitionId={entity.id} />;
    case 'competition_fixtures':
      return <CompetitionFixtures {...o} competitionId={entity.id} />;
    case 'champions_gallery':
      return <ChampionsGallery {...o} competitionId={entity.id} />;
    case 'athlete_profile':
      return <AthleteProfile {...o} teamId={entity.id} />;
    case 'team_squad':
      return <TeamSquad {...o} teamId={entity.id} />;
    case 'fight_card':
      return <FightCard {...o} eventId={entity.id} />;
    case 'sidelined':
      return entity.type === 'team' ? (
        <Sidelined {...o} teamId={entity.id} />
      ) : (
        <Sidelined {...o} eventId={entity.id} />
      );
    case 'competition_leaders':
      return <CompetitionLeaders {...o} competitionId={entity.id} />;
    case 'countdown':
      return <Countdown {...o} eventId={entity.id} />;
    case 'player_profile':
      return <PlayerProfile {...o} personId={entity.id} />;
    case 'lineups':
      return <Lineups {...o} eventId={entity.id} />;
    case 'match_prediction':
      return <MatchPrediction {...o} eventId={entity.id} />;
    case 'match_odds':
      return <MatchOdds {...o} eventId={entity.id} />;
    case 'team_stats':
      return <TeamStats {...o} teamId={entity.id} />;
    case 'transfer_market':
      return entity.type === 'team' ? (
        <TransferMarket {...o} teamId={entity.id} />
      ) : (
        <TransferMarket {...o} competitionId={entity.id} />
      );
    case 'bracket':
      return <Bracket season="current" {...o} competitionId={entity.id} />;
    case 'match_stats':
      return <MatchStats {...o} eventId={entity.id} />;
    // hipismo e Jogos não têm entidade: a escolha fica nas opções
    case 'equestrian_results':
    case 'equestrian_ranking':
    case 'equestrian_calendar':
    case 'rider_profile':
    case 'horse_profile':
    case 'medal_table':
    case 'country_today':
    case 'games_schedule':
    case 'country_athletes':
    case 'medal_history':
    case 'upcoming_derbies':
      return <StandalonePreview kind={kind} o={o} />;
    case 'channel_guide':
      return <ChannelGuidePreview o={o} sport={sport} />;
    case 'shop_the_game':
      return <ShopPreview o={o} />;
    case 'live_chat':
      return <LiveChat {...o} eventId={entity.id} />;
    case 'fan_achievements':
      return <FanShelfPreview o={o} sport={sport} />;
    case 'fan_cards':
      return <FanShelfPreview o={o} sport={sport} album />;
    case 'community_feed':
      return <FanShelfPreview o={o} sport={sport} community />;
    case 'community_play':
      return <FanShelfPreview o={o} sport={sport} play />;
    case 'fan_campaigns':
      return <FanShelfPreview o={o} sport={sport} campaigns />;
  }
}

/** Exemplo da estante, também na prévia com dados reais: a demo não tem torcedor logado (o Builder é do cliente). */
const fanPreviewFetch = createPreviewFetch();

/**
 * Prévia da estante de Conquistas e do Ranking (#919): sempre um torcedor de exemplo (token só da prévia), com o
 * tema, o idioma e o mercado do editor.
 */
function FanShelfPreview({
  o,
  sport,
  album = false,
  community = false,
  campaigns = false,
  play = false,
}: {
  o: Record<string, unknown>;
  sport: string | null;
  album?: boolean;
  /** Feed da Comunidade (#939): a Comunidade de exemplo, só leitura. */
  community?: boolean;
  campaigns?: boolean;
  /** Enquetes e trivia da Comunidade (#1936): as da Comunidade de exemplo. */
  play?: boolean;
}) {
  const ctx = useGalaxieWidget();
  return (
    <GalaxieWidgetProvider
      baseUrl={ctx.baseUrl}
      publishableKey=""
      fetch={fanPreviewFetch}
      theme={ctx.theme}
      locale={ctx.locale}
      market={ctx.market}
      fanToken={PREVIEW_FAN_TOKEN}
    >
      {community ? (
        <CommunityFeed {...o} {...WIDGET_CATALOG.community_feed.exampleProps} />
      ) : play ? (
        <CommunityPlay {...o} {...WIDGET_CATALOG.community_play.exampleProps} />
      ) : campaigns ? (
        <CampaignBoard {...o} />
      ) : album ? (
        <CardAlbum {...o} sport={sport ?? undefined} />
      ) : (
        <AchievementShelf {...o} sport={sport ?? undefined} />
      )}
    </GalaxieWidgetProvider>
  );
}

/**
 * Prévia do Shopping: sempre com produtos de exemplo (lojas fictícias). As lojas reais saem da configuração salva,
 * que só a API lê; depois de salvar, o embed e o registry usam a rota presa ao widget.
 */
function ShopPreview({ o }: { o: Record<string, unknown> }) {
  return <ShopTheGame {...o} {...WIDGET_CATALOG.shop_the_game.exampleProps} />;
}

/**
 * Prévia da grade nos canais: sempre com os dados de exemplo (canais fictícios). A grade real sai da lista de
 * canais do tenant, que a prévia da demo não alcança; depois de salvar, o embed e o registry usam a rota presa
 * ao widget.
 */
function ChannelGuidePreview({ o, sport }: { o: Record<string, unknown>; sport: string | null }) {
  return <ChannelGuide {...o} {...WIDGET_CATALOG.channel_guide.exampleProps} sport={sport ?? undefined} />;
}

/** Prévia dos tipos sem entidade (hipismo e Jogos), com a escolha nas opções. */
function StandalonePreview({ kind, o }: { kind: WidgetKind; o: Record<string, unknown> }) {
  switch (kind) {
    case 'equestrian_results':
      return <EquestrianResults {...o} />;
    case 'equestrian_ranking':
      return <EquestrianRanking {...o} />;
    case 'equestrian_calendar':
      return <EquestrianCalendar {...o} />;
    case 'rider_profile':
      return <RiderProfile {...o} />;
    case 'horse_profile':
      return <HorseProfile {...o} />;
    case 'medal_table':
      return <MedalTable {...o} />;
    case 'country_today':
      return <CountryToday {...o} />;
    case 'games_schedule':
      return <GamesSchedule {...o} />;
    case 'country_athletes':
      return <CountryAthletes {...o} />;
    case 'medal_history':
      return <MedalHistory {...o} />;
    case 'upcoming_derbies':
      return <UpcomingDerbies {...o} />;
    default:
      return null;
  }
}

/**
 * Builder de um widget: identidade, tema e conteúdo à esquerda; à direita, a pré-visualização ao vivo
 * (dados reais pelo proxy `/api/galaxie`, que injeta a chave interna da demo no servidor) e a instalação
 * (comando do shadcn, uso no código e a variável da chave publicável), que aparece depois de salvar.
 */
export function WidgetEditor({
  initial,
  saved: savedInitial,
  markets,
  sports = [],
  guideChannels = [],
  shopStores = [],
  brandThemes: brandThemesInitial = [],
  cosmosInstall = null,
}: {
  initial: EditorDraft;
  saved: SavedInfo | null;
  /** Mercados que o plano permite. */
  markets: string[];
  /** Esportes que o plano permite (vazio = todos). */
  sports?: string[];
  /** Canais da lista confirmada do tenant (a escolha de canais da grade nos canais). */
  guideChannels?: string[];
  /** Lojas do Shopping liberadas para clientes (a escolha de lojas do `shop_the_game`). */
  shopStores?: ShopStoreChoice[];
  /** Temas da marca do tenant. */
  brandThemes?: BrandThemeItem[];
  /** Instalação com a Cosmos (#1005); null = sem a Cosmos (módulo, cargo ou função fora do catálogo). */
  cosmosInstall?: { minCredits: number | null } | null;
}) {
  const router = useRouter();
  const { t, locale: uiLocale } = useI18n();
  const e = t.client.editor;
  const b = t.client.builder;
  const [draft, setDraft] = useState(initial);
  const [brandThemes, setBrandThemes] = useState(brandThemesInitial);
  /** Só o que este widget muda em relação ao tema da marca (o banco aplica sobre o tema atual). */
  const overridesOf = (d: EditorDraft) => {
    const brand = brandThemes.find((x) => x.id === d.brandThemeId);
    return brand ? themeOverridesOf(d.theme, brand.theme) : {};
  };
  const [saved, setSaved] = useState(savedInitial);
  const [savedSnapshot, setSavedSnapshot] = useState(savedInitial ? snapshot(initial) : null);
  // o guia de instalação usa a última versão gravada (o comando baixa a gravada; o uso tem de casar com ela)
  const [savedWidget, setSavedWidget] = useState(
    savedInitial ? { kind: initial.kind, name: initial.name.trim() } : null,
  );
  const [pending, startTransition] = useTransition();
  const kindTexts = useKindTexts();
  // dados de exemplo no jeito do esporte escolhido (placar com sets no vôlei, tabela por vitórias...)
  const previewSport = searchSport(draft.kind, draft.sport) ?? 'football';
  const sampleFetch = useMemo(() => createPreviewFetch({ sport: previewSport }), [previewSport]);
  // prévia do modo TV (#697): só a prévia; nada disso é salvo no widget
  const [previewScreen, setPreviewScreen] = useState<'web' | 'tv'>('web');
  const entityTypes = ENTITY_TYPES[draft.kind];
  const dirty = savedSnapshot !== snapshot(draft);
  const set = <K extends keyof EditorDraft>(key: K, value: EditorDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const kinds = WIDGET_KINDS.filter(
    (k) => k === draft.kind || (OFFERED_WIDGET_KINDS as readonly string[]).includes(k),
  ).map((k) => ({
    value: k,
    label: kindTexts(k).name,
  }));
  const marketItems = markets.map((m) => ({
    value: m,
    label: countryName(t, uiLocale, m),
  }));
  const localeItems = WIDGET_LOCALES.map((l) => ({ value: l, label: l }));
  // esporte: nos tipos de vários esportes ("Todos os esportes" só nos que valem para todos); nos de um
  // esporte só, ele é implícito
  const multiSport = widgetKindIsMultiSport(draft.kind);
  const sportItems = [
    ...(widgetKindIsAllSports(draft.kind) ? [{ value: ALL_SPORTS, label: e.sportAll }] : []),
    ...sportChoices(sports, draft.kind).map(({ sport }) => ({
      value: sport,
      label: t.nav.sports[sport as keyof typeof t.nav.sports] ?? sport,
    })),
  ];
  const config = {
    theme: draft.theme,
    ...(draft.brandThemeId ? { brandThemeId: draft.brandThemeId, themeOverrides: overridesOf(draft) } : {}),
    locale: draft.locale,
    market: draft.market,
    defaults: defaultsFromEntity(draft.entity, { kind: draft.kind, sport: draft.sport }),
    ...(standingsOf(draft) ? { standings: standingsOf(draft) } : {}),
    ...(liveListOf(draft) ? { liveList: liveListOf(draft) } : {}),
    ...(optionsOf(draft) ? { options: optionsOf(draft) } : {}),
    ...(shopOf(draft) ? { shop: shopOf(draft) } : {}),
  };
  const usage = usageSnippet({ kind: draft.kind, id: saved?.id });
  // lista de jogos, faixa de placares, hipismo e Jogos funcionam sem recorte (dados reais); os outros, sem
  // entidade, mostram os dados de exemplo; a grade nos canais mostra sempre o exemplo (a lista de canais do
  // tenant não passa pelo proxy da demo)
  const realData =
    draft.kind !== 'channel_guide' &&
    draft.kind !== 'shop_the_game' &&
    (Boolean(draft.entity) ||
      draft.kind === 'live_list' ||
      draft.kind === 'score_ticker' ||
      entityTypes.length === 0);

  function save() {
    startTransition(async () => {
      const res = await saveWidgetAction({
        id: saved?.id ?? null,
        kind: draft.kind,
        name: draft.name,
        config,
      });
      if (!res.ok || !res.widget) return void toast.error(res.error ?? t.client.errors.generic);
      toast.success(fill(e.saved, { n: res.widget.version }));
      setSaved({ id: res.widget.id, version: res.widget.version });
      setSavedSnapshot(snapshot(draft));
      setSavedWidget({ kind: draft.kind, name: draft.name.trim() });
      if (!saved) router.replace(`/client/builder/${res.widget.id}`);
      else router.refresh();
    });
  }

  const KindIcon = KIND_ICONS[draft.kind];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/client/builder" />}>
          <ArrowLeft />
          {e.back}
        </Button>
        <div className="flex items-center gap-2">
          {saved ? (
            <Badge variant="outline">{fill(e.version, { n: saved.version })}</Badge>
          ) : (
            <Badge variant="secondary">{e.unsaved}</Badge>
          )}
          {saved && dirty ? <Badge variant="warning-light">{e.dirty}</Badge> : null}
          <Button onClick={save} disabled={pending || !draft.name.trim() || (!!saved && !dirty)}>
            {pending ? <Spinner /> : <Save />}
            {saved ? e.save : e.saveNew}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,40rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Frame>
            <FramePanel className="flex flex-col gap-4">
              <FrameTitle>{e.identity}</FrameTitle>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="widget-name">{e.name}</FieldLabel>
                  <Input
                    id="widget-name"
                    maxLength={NAME_MAX}
                    placeholder={e.namePlaceholder}
                    value={draft.name}
                    onChange={(ev) => set('name', ev.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="widget-kind">{e.kind}</FieldLabel>
                  <Select
                    items={kinds}
                    value={draft.kind}
                    onValueChange={(v) => {
                      const kind = v as WidgetKind;
                      const types = ENTITY_TYPES[kind];
                      setDraft((d) => {
                        // o esporte fica se o novo tipo aceitar; senão, o da mesma família que ele aceita
                        const sport = sportOnKindChange(kind, d.sport);
                        return {
                          ...d,
                          kind,
                          sport,
                          // a entidade escolhida só fica se o novo tipo aceitar (e o esporte não mudou)
                          entity:
                            d.entity && types.includes(d.entity.type) && (sport === d.sport || !d.sport)
                              ? d.entity
                              : null,
                          // as opções são de cada tipo: as que o novo tipo não conhece saem
                          options: parseWidgetOptions(kind, d.options) ?? {},
                        };
                      });
                    }}
                  >
                    <SelectTrigger id="widget-kind" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {kinds.map((k) => {
                        const Icon = KIND_ICONS[k.value];
                        return (
                          <SelectItem key={k.value} value={k.value}>
                            <Icon className="text-muted-foreground" aria-hidden />
                            {k.label}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{kindTexts(draft.kind).description}</FieldDescription>
                </Field>
              </FieldGroup>
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="flex flex-col gap-4">
              <FrameTitle>{e.theme}</FrameTitle>
              <BrandThemePicker
                themes={brandThemes}
                value={draft.brandThemeId}
                theme={draft.theme}
                onChange={(brandThemeId, theme) => setDraft((d) => ({ ...d, brandThemeId, theme }))}
                onCreated={(item) =>
                  setBrandThemes((list) =>
                    [...list, item].sort((a, b) => a.name.localeCompare(b.name, uiLocale)),
                  )
                }
              />
              <ThemeEditor value={draft.theme} onChange={(theme) => set('theme', theme)} />
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="flex flex-col gap-4">
              <FrameTitle>{e.content}</FrameTitle>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="widget-locale">{e.locale}</FieldLabel>
                  <Select
                    items={localeItems}
                    value={draft.locale}
                    onValueChange={(v) => v && set('locale', v as WidgetLocale)}
                  >
                    <SelectTrigger id="widget-locale" className="w-full">
                      <SelectValue>{(v: WidgetLocale) => <WidgetLanguageOption value={v} />}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {WIDGET_LOCALES.map((l) => (
                        <SelectItem key={l} value={l}>
                          <WidgetLanguageOption value={l} />
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="widget-market">{e.market}</FieldLabel>
                  <Select
                    items={marketItems}
                    value={draft.market}
                    onValueChange={(v) => v && set('market', String(v))}
                  >
                    <SelectTrigger id="widget-market" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {marketItems.map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{e.marketHint}</FieldDescription>
                </Field>
                {multiSport ? (
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="widget-sport">{e.sport}</FieldLabel>
                    <Select
                      items={sportItems}
                      value={draft.sport ?? ALL_SPORTS}
                      onValueChange={(v) =>
                        setDraft((d) => ({
                          ...d,
                          sport: !v || v === ALL_SPORTS ? null : String(v),
                          // campeonato ou time de outro esporte sai junto
                          entity: v && v !== ALL_SPORTS && d.sport !== v ? null : d.entity,
                        }))
                      }
                    >
                      <SelectTrigger id="widget-sport" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {sportItems.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>{e.sportHint}</FieldDescription>
                  </Field>
                ) : null}
                {entityTypes.length ? (
                  <Field className="sm:col-span-2">
                    <FieldLabel>{e.entity}</FieldLabel>
                    <EntityPicker
                      types={entityTypes}
                      sport={searchSport(draft.kind, draft.sport)}
                      value={draft.entity}
                      onChange={(v) => set('entity', v)}
                    />
                    <FieldDescription>
                      {fill(
                        REQUIRED_ENTITY[draft.kind] || ENTITY_REQUIRED_ANY.has(draft.kind)
                          ? e.entityHintRequired
                          : e.entityHint,
                        {
                          types: entityTypes.map((x) => b.entityTypes[x]).join(', '),
                        },
                      )}
                    </FieldDescription>
                  </Field>
                ) : null}
              </FieldGroup>
            </FramePanel>
          </Frame>

          {hasWidgetOptions(draft.kind) ? (
            <Frame>
              <FramePanel className="flex flex-col gap-4">
                <FrameHeader className="p-0">
                  <FrameTitle>{e.options.title}</FrameTitle>
                  <FrameDescription>{e.options.description}</FrameDescription>
                </FrameHeader>
                <WidgetOptionsEditor
                  kind={draft.kind}
                  sport={searchSport(draft.kind, draft.sport)}
                  value={draft.options}
                  channels={guideChannels}
                  entities={draft.optionEntities}
                  onChange={(options, optionEntities) => setDraft((d) => ({ ...d, options, optionEntities }))}
                />
              </FramePanel>
            </Frame>
          ) : null}

          {draft.kind === 'shop_the_game' ? (
            <ShopWidgetEditor
              value={draft.shop}
              market={draft.market}
              stores={shopStores}
              onChange={(shop) => setDraft((d) => ({ ...d, shop }))}
            />
          ) : null}

          {draft.kind === 'standings' ? (
            <Frame>
              <FramePanel className="flex flex-col gap-4">
                <FrameHeader className="p-0">
                  <FrameTitle>{e.zones.title}</FrameTitle>
                  <FrameDescription>{e.zones.description}</FrameDescription>
                </FrameHeader>
                <StandingsZonesEditor
                  value={draft.standings}
                  primary={draft.theme.primary}
                  onChange={(standings) => set('standings', standings)}
                />
              </FramePanel>
            </Frame>
          ) : null}

          {draft.kind === 'live_list' ? (
            <Frame>
              <FramePanel className="flex flex-col gap-4">
                <FrameHeader className="p-0">
                  <FrameTitle>{e.liveList.title}</FrameTitle>
                  <FrameDescription>{e.liveList.description}</FrameDescription>
                </FrameHeader>
                <LiveListOptionsEditor
                  value={draft.liveList}
                  onChange={(liveList) => set('liveList', liveList)}
                />
              </FramePanel>
            </Frame>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-18 lg:self-start">
          <Frame>
            <FramePanel className="flex flex-col gap-3">
              <FrameHeader className="p-0">
                <FrameTitle className="flex items-center gap-2">
                  <KindIcon className="text-muted-foreground size-4" aria-hidden />
                  {e.preview}
                </FrameTitle>
                <FrameDescription>{realData ? e.previewNote : e.previewSample}</FrameDescription>
              </FrameHeader>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                aria-label={e.previewScreen}
                value={[previewScreen]}
                onValueChange={(next) => {
                  const v = next[0];
                  if (v === 'web' || v === 'tv') setPreviewScreen(v);
                }}
              >
                <ToggleGroupItem value="web">{e.previewWeb}</ToggleGroupItem>
                <ToggleGroupItem value="tv">{e.previewTv}</ToggleGroupItem>
              </ToggleGroup>
              {previewScreen === 'tv' ? (
                <>
                  <TvPreviewStage background={draft.theme.background}>
                    <GalaxieWidgetProvider
                      key={`${realData ? 'real' : `exemplo-${previewSport}`}-${previewScreen}`}
                      baseUrl="/api/galaxie"
                      publishableKey=""
                      fetch={realData ? proxyFetch : sampleFetch}
                      theme={draft.theme}
                      locale={draft.locale}
                      market={draft.market}
                      display={{ screen: 'tv' }}
                    >
                      <PreviewWidget
                        kind={draft.kind}
                        sport={draft.sport}
                        entity={draft.entity}
                        market={draft.market}
                        standings={draft.standings}
                        liveList={draft.liveList}
                        options={draft.options}
                      />
                    </GalaxieWidgetProvider>
                  </TvPreviewStage>
                  <p className="text-muted-foreground text-xs">{e.previewTvNote}</p>
                </>
              ) : (
                <div
                  className="rounded-lg border p-4 transition-colors"
                  style={{ background: draft.theme.background, borderColor: draft.theme.border }}
                >
                  <GalaxieWidgetProvider
                    key={`${realData ? 'real' : `exemplo-${previewSport}`}-${previewScreen}`}
                    baseUrl="/api/galaxie"
                    publishableKey=""
                    fetch={realData ? proxyFetch : sampleFetch}
                    theme={draft.theme}
                    locale={draft.locale}
                    market={draft.market}
                  >
                    <PreviewWidget
                      kind={draft.kind}
                      sport={draft.sport}
                      entity={draft.entity}
                      market={draft.market}
                      standings={draft.standings}
                      liveList={draft.liveList}
                      options={draft.options}
                    />
                  </GalaxieWidgetProvider>
                </div>
              )}
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="flex flex-col gap-3">
              <FrameHeader className="p-0">
                <FrameTitle>{e.install.title}</FrameTitle>
                <FrameDescription>{e.install.description}</FrameDescription>
              </FrameHeader>
              {saved ? (
                <>
                  {dirty ? (
                    <Alert variant="warning">
                      <TriangleAlert />
                      <AlertDescription>{e.install.dirty}</AlertDescription>
                    </Alert>
                  ) : null}
                  <Tabs defaultValue="html">
                    <TabsList>
                      <TabsTrigger value="html">{e.install.tabHtml}</TabsTrigger>
                      <TabsTrigger value="react">{e.install.tabReact}</TabsTrigger>
                      {cosmosInstall ? (
                        <TabsTrigger value="cosmos">{t.client.cosmosBuilder.install.tab}</TabsTrigger>
                      ) : null}
                    </TabsList>
                    <TabsContent value="html" className="flex flex-col gap-3 pt-1">
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{e.install.embed}</span>
                        <span className="text-muted-foreground text-xs">{e.install.embedHint}</span>
                        <CodeSnippet code={embedSnippet(saved.id)} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{e.install.embedKey}</span>
                        <span className="text-muted-foreground text-xs">
                          {rich(e.install.embedKeyHint, {
                            k: (chunk) => (
                              <Link
                                href="/client/keys"
                                className="text-foreground underline underline-offset-2"
                              >
                                {chunk}
                              </Link>
                            ),
                          })}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{e.install.embedOptions}</span>
                        <span className="text-muted-foreground text-xs">{e.install.embedOptionsHint}</span>
                      </div>
                      <Alert>
                        <Info />
                        <AlertDescription>{e.install.embedLive}</AlertDescription>
                      </Alert>
                    </TabsContent>
                    <TabsContent value="react" className="flex flex-col gap-3 pt-1">
                      <span className="text-muted-foreground text-xs">{e.install.reactDescription}</span>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{e.install.command}</span>
                        <CodeSnippet code={installCommand(saved.id)} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{e.install.usage}</span>
                        <CodeSnippet code={usage} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-sm font-medium">{e.install.env}</span>
                        <span className="text-muted-foreground text-xs">{e.install.envHint}</span>
                        <CodeSnippet code={`${PUBLISHABLE_KEY_ENV}=gs_pk_live_…`} />
                      </div>
                    </TabsContent>
                    {cosmosInstall ? (
                      <TabsContent value="cosmos" className="pt-1">
                        <InstallGuide
                          widget={{
                            id: saved.id,
                            kind: savedWidget?.kind ?? draft.kind,
                            name: savedWidget?.name || kindTexts(savedWidget?.kind ?? draft.kind).name,
                          }}
                          minCredits={cosmosInstall.minCredits}
                        />
                      </TabsContent>
                    ) : null}
                  </Tabs>
                </>
              ) : (
                <Alert>
                  <Info />
                  <AlertDescription>{e.install.saveFirst}</AlertDescription>
                </Alert>
              )}
            </FramePanel>
          </Frame>
        </div>
      </div>
    </div>
  );
}
