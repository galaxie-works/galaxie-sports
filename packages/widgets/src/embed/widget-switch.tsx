/**
 * Um widget pela configuração (tipo, opções e entidades) e pelos atributos do elemento: o mesmo desenho no
 * `<galaxie-widget>` e em cada bloco da `<galaxie-screen>`.
 */
import type {
  LiveListOptions,
  StandingsOptions,
  WidgetDefaults,
  WidgetKind,
  WidgetLocale,
} from '../core/model.js';
import { normalizeLocale } from '../core/model.js';
import { optionProps, type WidgetOptions } from '../options.js';
import { AiContext } from '../widgets/ai-context.js';
import { AthleteProfile } from '../widgets/athlete-profile.js';
import { Countdown } from '../widgets/countdown.js';
import { LiveChat } from '../widgets/live-chat.js';
import { AchievementShelf } from '../widgets/achievement-shelf.js';
import { CardAlbum } from '../widgets/card-album.js';
import { CommunityFeed } from '../widgets/community-feed.js';
import { CommunityPlay } from '../widgets/community-play.js';
import { CampaignBoard } from '../widgets/campaign-board.js';
import { FightCard } from '../widgets/fight-card.js';
import { MatchTimeline } from '../widgets/match-timeline.js';
import { EquestrianResults } from '../widgets/equestrian-results.js';
import { EquestrianRanking } from '../widgets/equestrian-ranking.js';
import { EquestrianCalendar } from '../widgets/equestrian-calendar.js';
import { RiderProfile } from '../widgets/rider-profile.js';
import { HorseProfile } from '../widgets/horse-profile.js';
import { MedalTable } from '../widgets/medal-table.js';
import { MatchStats } from '../widgets/match-stats.js';
import { CountryToday } from '../widgets/country-today.js';
import { GamesSchedule } from '../widgets/games-schedule.js';
import { CountryAthletes } from '../widgets/country-athletes.js';
import { MedalHistory } from '../widgets/medal-history.js';
import { Sidelined } from '../widgets/sidelined.js';
import { ChampionsGallery } from '../widgets/champions-gallery.js';
import { CompetitionLeaders } from '../widgets/competition-leaders.js';
import { PlayerProfile } from '../widgets/player-profile.js';
import { Lineups } from '../widgets/lineups.js';
import { MatchPrediction } from '../widgets/match-prediction.js';
import { MatchOdds } from '../widgets/match-odds.js';
import { TeamStats } from '../widgets/team-stats.js';
import { TransferMarket } from '../widgets/transfer-market.js';
import { Bracket } from '../widgets/bracket.js';
import { ChannelGuide } from '../widgets/channel-guide.js';
import { HeadToHead } from '../widgets/head-to-head.js';
import { LiveList } from '../widgets/live-list.js';
import { MatchCard } from '../widgets/match-card.js';
import { MatchStakes } from '../widgets/match-stakes.js';
import { RaceResult } from '../widgets/race-result.js';
import { RaceWeekend } from '../widgets/race-weekend.js';
import { RelatedVideos } from '../widgets/related-videos.js';
import { ScoreTicker } from '../widgets/score-ticker.js';
import { SeasonCalendar } from '../widgets/season-calendar.js';
import { CompetitionFixtures } from '../widgets/competition-fixtures.js';
import { StandingsTable } from '../widgets/standings-table.js';
import { TeamCard } from '../widgets/team-card.js';
import { TeamSchedule } from '../widgets/team-schedule.js';
import { ShopTheGame } from '../widgets/shop-the-game.js';
import { TeamSquad } from '../widgets/team-squad.js';
import { UpcomingDerbies } from '../widgets/upcoming-derbies.js';
import { WhereToWatch } from '../widgets/where-to-watch.js';

export interface EmbedOverrides {
  locale?: string | null;
  market?: string | null;
  eventId?: string | null;
  competitionId?: string | null;
  teamId?: string | null;
  personId?: string | null;
  /** `tv`: o chat vira a faixa só leitura da smart TV (#983). */
  mode?: string | null;
  joinUrl?: string | null;
}

/** Configuração salva + atributos do elemento → idioma, mercado e props do componente. */
export function resolveEmbed(config: WidgetSlotConfig, overrides: EmbedOverrides = {}) {
  // atributo `locale` fora da lista vai ao idioma base ou ao inglês, nunca é descartado em silêncio (#2485)
  const attr = typeof overrides.locale === 'string' ? overrides.locale.trim() : '';
  const locale = attr ? normalizeLocale(attr) : config.locale;
  const market = (
    /^[A-Za-z]{2}$/.test(overrides.market ?? '') ? overrides.market! : config.market
  ).toUpperCase();
  const eventId = overrides.eventId || config.defaults.eventId;
  const competitionId = overrides.competitionId || config.defaults.competitionId;
  const teamId = overrides.teamId || config.defaults.teamId;
  const personId = overrides.personId || config.defaults.personId;
  return { locale, market, eventId, competitionId, teamId, personId, sport: config.defaults.sport };
}

/** O que o desenho de um widget precisa da configuração: o embed passa a dele, a Screen monta uma por bloco. */
export interface WidgetSlotConfig {
  id: string;
  kind: WidgetKind;
  locale: WidgetLocale;
  market: string;
  defaults: WidgetDefaults;
  /** Legenda e cores das zonas (só na tabela de classificação). */
  standings?: StandingsOptions | undefined;
  /** Modo, agrupamento, atualização e dados extras (só na lista de jogos). */
  liveList?: LiveListOptions | undefined;
  /** Opções de conteúdo do tipo (`WIDGET_OPTIONS`): campos liga/desliga, quantidades, filtros. */
  options?: WidgetOptions | undefined;
}

/** Um widget pela configuração (tipo, opções e entidades) e pelos atributos do elemento. */
export function EmbeddedWidget({
  config,
  overrides,
}: {
  config: WidgetSlotConfig;
  overrides: EmbedOverrides;
}) {
  const { eventId, competitionId, teamId, personId, market, sport } = resolveEmbed(config, overrides);
  const o = optionProps(config.kind, config.options);
  switch (config.kind) {
    case 'match_card':
      return <MatchCard {...o} eventId={eventId ?? ''} />;
    case 'where_to_watch':
      return <WhereToWatch {...o} eventId={eventId ?? ''} market={market} />;
    case 'standings':
      return (
        <StandingsTable
          season="current"
          {...o}
          competitionId={competitionId ?? ''}
          showLegend={config.standings?.showLegend}
          zoneColors={config.standings?.zoneColors}
        />
      );
    case 'live_list':
      return <LiveList {...config.liveList} competitionId={competitionId} teamId={teamId} sport={sport} />;
    case 'score_ticker':
      return <ScoreTicker {...o} competitionId={competitionId} sport={sport} />;
    case 'ai_context':
      return <AiContext {...o} eventId={eventId ?? ''} />;
    case 'match_stakes':
      return <MatchStakes {...o} eventId={eventId ?? ''} />;
    case 'related_videos':
      return <RelatedVideos {...o} eventId={eventId ?? ''} />;
    case 'head_to_head':
      return <HeadToHead {...o} eventId={eventId ?? ''} />;
    case 'team_schedule':
      return <TeamSchedule {...o} teamId={teamId ?? ''} />;
    case 'team_card':
      return <TeamCard {...o} teamId={teamId ?? ''} />;
    case 'race_result':
      return <RaceResult {...o} eventId={eventId ?? ''} />;
    case 'race_weekend':
      return <RaceWeekend {...o} eventId={eventId ?? ''} />;
    case 'competition_fixtures':
      return <CompetitionFixtures {...o} competitionId={competitionId ?? ''} />;
    case 'season_calendar':
      return <SeasonCalendar {...o} competitionId={competitionId ?? ''} />;
    case 'athlete_profile':
      return <AthleteProfile {...o} teamId={teamId ?? ''} />;
    case 'fight_card':
      return <FightCard {...o} eventId={eventId ?? ''} />;
    case 'match_timeline':
      return <MatchTimeline {...o} eventId={eventId ?? ''} />;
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
      return eventId ? <Sidelined {...o} eventId={eventId} /> : <Sidelined {...o} teamId={teamId} />;
    case 'champions_gallery':
      return <ChampionsGallery {...o} competitionId={competitionId ?? ''} />;
    case 'competition_leaders':
      return <CompetitionLeaders {...o} competitionId={competitionId ?? ''} />;
    case 'countdown':
      return <Countdown {...o} eventId={eventId ?? ''} />;
    case 'team_squad':
      return <TeamSquad {...o} teamId={teamId ?? ''} />;
    case 'player_profile':
      return <PlayerProfile {...o} personId={personId ?? ''} />;
    case 'lineups':
      return <Lineups {...o} eventId={eventId ?? ''} />;
    case 'match_prediction':
      return <MatchPrediction {...o} eventId={eventId ?? ''} />;
    case 'match_odds':
      return <MatchOdds {...o} eventId={eventId ?? ''} />;
    case 'team_stats':
      return <TeamStats {...o} teamId={teamId ?? ''} />;
    case 'transfer_market':
      return <TransferMarket {...o} teamId={teamId} competitionId={teamId ? undefined : competitionId} />;
    case 'bracket':
      return <Bracket {...o} competitionId={competitionId ?? ''} />;
    case 'channel_guide':
      // a grade sai da rota presa a este widget (a lista de canais fica na API)
      return <ChannelGuide {...o} widgetId={config.id} sport={sport} />;
    case 'match_stats':
      return <MatchStats {...o} eventId={eventId ?? ''} />;
    case 'live_chat':
      return (
        <LiveChat
          {...o}
          eventId={eventId ?? ''}
          {...(overrides.mode === 'tv' ? { tv: true, joinUrl: overrides.joinUrl ?? undefined } : {})}
        />
      );
    case 'fan_achievements':
      return <AchievementShelf {...o} sport={sport} />;
    case 'fan_cards':
      return <CardAlbum {...o} sport={sport} />;
    case 'community_feed':
      return (
        <CommunityFeed
          {...o}
          teamId={teamId}
          competitionId={competitionId}
          personId={personId}
          sport={sport}
        />
      );
    case 'community_play':
      return (
        <CommunityPlay
          {...o}
          teamId={teamId}
          competitionId={competitionId}
          personId={personId}
          sport={sport}
        />
      );
    case 'fan_campaigns':
      return <CampaignBoard {...o} />;
    case 'upcoming_derbies':
      return <UpcomingDerbies {...o} />;
    case 'shop_the_game':
      // lojas e checagem de destino ficam na configuração que só a API lê (rota presa a este widget)
      return (
        <ShopTheGame
          {...o}
          widgetId={config.id}
          eventId={eventId}
          teamId={eventId ? undefined : teamId}
          competitionId={eventId || teamId ? undefined : competitionId}
          personId={eventId || teamId ? undefined : personId}
        />
      );
  }
}
