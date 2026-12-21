// ─── Modelo dos widgets Galaxie Sports ───────────────────────────────────────────────────────────
// Tipos, tema (CSS variables `--gs-*`), textos e utilitários sem React. Este arquivo e o `react.tsx`
// formam o `galaxie-core.tsx` que vai para o app da operadora pelo registry shadcn (scripts/embed-sources.mjs):
// não importe nada aqui.

// ─── configuração (mesmo formato salvo no banco pelo Builder) ───────────────────────────────────

export const WIDGET_KINDS = [
  'match_card',
  'match_timeline',
  'live_list',
  'score_ticker',
  'standings',
  'where_to_watch',
  'ai_context',
  'match_stakes',
  'related_videos',
  'head_to_head',
  'team_schedule',
  'team_card',
  'race_result',
  'race_weekend',
  'season_calendar',
  'athlete_profile',
  'fight_card',
  'equestrian_results',
  'equestrian_ranking',
  'equestrian_calendar',
  'rider_profile',
  'horse_profile',
  'medal_table',
  'country_today',
  'games_schedule',
  'country_athletes',
  'medal_history',
  'sidelined',
  'champions_gallery',
  'competition_leaders',
  'countdown',
  'team_squad',
  'player_profile',
  'lineups',
  'match_prediction',
  'match_odds',
  'team_stats',
  'transfer_market',
  'bracket',
  'channel_guide',
  'match_stats',
  'upcoming_derbies',
  'shop_the_game',
  'live_chat',
  'fan_achievements',
  'fan_cards',
  'community_feed',
  'community_play',
  'fan_campaigns',
  'competition_fixtures',
] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];

/**
 * Idiomas do widget. `fr` (francês do Québec) foi antecipado do #1024 por decisão do Wagner (05/12/2026, #1113): a lei
 * do Québec pede francês ao consumidor. Os dados da API (nomes, fases) vêm em inglês até a API ter o francês.
 */
export const WIDGET_LOCALES = ['pt-BR', 'es', 'en', 'fr'] as const;
export type WidgetLocale = (typeof WIDGET_LOCALES)[number];

/**
 * Idioma que o widget fala para um valor qualquer (#2466): o exato da lista; senão o idioma base (`pt-PT` e `pt`
 * viram pt-BR; `es-MX`, `en-US` e `fr-CA` viram es, en e fr); fora disso, o inglês. É o mesmo critério do aviso
 * de widget indisponível no embed.
 */
export function normalizeLocale(value: unknown): WidgetLocale {
  if (typeof value !== 'string') return 'en';
  if ((WIDGET_LOCALES as readonly string[]).includes(value)) return value as WidgetLocale;
  const base = value.trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'pt') return 'pt-BR';
  if (base === 'es' || base === 'en' || base === 'fr') return base;
  return 'en';
}

/**
 * Idiomas do Builder e do catálogo (o painel do cliente): sem o francês por enquanto. Um widget em `fr` usa os
 * rótulos em inglês ali.
 */
export const BUILDER_LOCALES = ['pt-BR', 'es', 'en'] as const;
export type BuilderLocale = (typeof BUILDER_LOCALES)[number];
export const builderLocale = (locale: WidgetLocale): BuilderLocale => (locale === 'fr' ? 'en' : locale);

export type WidgetDensity = 'compact' | 'comfortable';
export type WidgetMode = 'light' | 'dark';

export interface WidgetTheme {
  primary: string;
  background: string;
  surface: string;
  foreground: string;
  mutedForeground: string;
  border: string;
  /** Raio dos cantos, em px. */
  radius: number;
  fontFamily: string;
  density: WidgetDensity;
  mode: WidgetMode;
}

export interface WidgetDefaults {
  competitionId?: string | undefined;
  teamId?: string | undefined;
  eventId?: string | undefined;
  /** Jogador ou técnico (`/v1/people/{id}`), na ficha do jogador. */
  personId?: string | undefined;
  sport?: string | undefined;
}

/**
 * Faixas da tabela, uma cor por degrau: vaga direta (Libertadores, Champions, acesso), vaga pela fase
 * prévia, segunda copa continental (Sul-Americana, Europa League), terceira (Conference League), playoff
 * contra a queda e queda. As mesmas da tabela da demo.
 */
export const STANDINGS_ZONE_TONES = [
  'direct',
  'qualifying',
  'second',
  'third',
  'relegationPlayoff',
  'relegation',
] as const;
export type StandingsZoneTone = (typeof STANDINGS_ZONE_TONES)[number];
/** Cor de cada faixa (`#rrggbb` ou `#rrggbbaa`); o que faltar usa `DEFAULT_ZONE_COLORS`. */
export type StandingsZoneColors = Partial<Record<StandingsZoneTone, string>>;

/** Opções da tabela salvas no Builder. */
export interface StandingsOptions {
  /** Legenda das zonas embaixo da tabela (padrão: sim). */
  showLegend?: boolean | undefined;
  zoneColors?: StandingsZoneColors | undefined;
}

/** Dados extras que cada linha da lista de jogos pode mostrar (liga/desliga no Builder). */
export const LIVE_LIST_FIELDS = [
  'showCompetitionLogo',
  'showRound',
  'showVenue',
  'showCity',
  'showDerby',
  'showStakes',
  'showReferee',
  'showPenalties',
  'showChannels',
] as const;
export type LiveListField = (typeof LIVE_LIST_FIELDS)[number];

/** Padrão de cada dado extra: o logo do campeonato já aparecia; rodada, estádio e cidade entram ao ligar. */
export const LIVE_LIST_FIELD_DEFAULTS: Record<LiveListField, boolean> = {
  showCompetitionLogo: true,
  showRound: false,
  showVenue: false,
  showCity: false,
  showDerby: false,
  showStakes: false,
  showReferee: false,
  showPenalties: true,
  showChannels: false,
};

/** Quais jogos entram: todos do dia, só ao vivo, só os que ainda vão começar ou só os encerrados. */
export const LIVE_LIST_MODES = ['all', 'live', 'upcoming', 'finished'] as const;
export type LiveListMode = (typeof LIVE_LIST_MODES)[number];

/** Dia da lista, no fuso do widget. */
export const LIVE_LIST_DAYS = ['yesterday', 'today', 'tomorrow'] as const;
export type LiveListDay = (typeof LIVE_LIST_DAYS)[number];

/** Ordem: horário (padrão) ou relevância no país do widget (importância do jogo + interesse do mercado). */
export const LIVE_LIST_ORDERS = ['time', 'relevance'] as const;
export type LiveListOrder = (typeof LIVE_LIST_ORDERS)[number];

/** Nome dos times: completo ou curto (cai no completo quando não há curto). */
export const LIVE_LIST_TEAM_NAMES = ['full', 'short'] as const;
export type LiveListTeamName = (typeof LIVE_LIST_TEAM_NAMES)[number];

/** Endereço modelo do link de cada jogo: só https, com `{eventId}`. */
const EVENT_LINK_MAX = 300;
export function isEventLinkTemplate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > EVENT_LINK_MAX || !value.includes('{eventId}'))
    return false;
  if (/[\s"'<>`]/.test(value)) return false;
  try {
    const url = new URL(value.replaceAll('{eventId}', 'x'));
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Link de um jogo a partir do modelo salvo (o id vai codificado). */
export function eventLinkFor(template: string, eventId: string): string {
  return template.replaceAll('{eventId}', encodeURIComponent(eventId));
}

/** Limites do número de jogos da lista. */
export const LIVE_LIST_LIMIT = { min: 1, max: 200, default: 30 } as const;

/** Opções da lista de jogos salvas no Builder (mesmos nomes das props do `LiveList`). */
export interface LiveListOptions extends Partial<Record<LiveListField, boolean | undefined>> {
  /** Quais jogos entram (padrão: todos). */
  mode?: LiveListMode | undefined;
  /** Dia da lista (padrão: hoje; não vale no modo ao vivo). */
  day?: LiveListDay | undefined;
  /** Ordem dos jogos (padrão: horário). */
  order?: LiveListOrder | undefined;
  /** Só jogos com relevância no país a partir deste valor (0–100; padrão: todos). */
  minRelevance?: number | undefined;
  /** Só competições deste país (ISO2). */
  country?: string | undefined;
  /** Nome dos times (padrão: completo). */
  teamName?: LiveListTeamName | undefined;
  /** Link de cada jogo no site do cliente (`https://…{eventId}…`). */
  eventLink?: string | undefined;
  /** Abre o link do jogo em outra aba. */
  eventLinkNewTab?: boolean | undefined;
  /** Agrupa os jogos por campeonato (padrão: sim). */
  groupByCompetition?: boolean | undefined;
  /** Atualiza sozinho enquanto há jogo rolando (padrão: sim). */
  autoRefresh?: boolean | undefined;
  /** Máximo de jogos (padrão 30). */
  limit?: number | undefined;
}

/** Configuração salva do widget (mesmo formato do banco: locale e market obrigatórios). */
export interface WidgetConfig {
  theme: WidgetTheme;
  locale: WidgetLocale;
  /** País ISO2 (onde assistir, relevância e variante do espanhol). */
  market: string;
  defaults: WidgetDefaults;
  /** Só na tabela de classificação. */
  standings?: StandingsOptions | undefined;
  /** Só na lista de jogos. */
  liveList?: LiveListOptions | undefined;
}

// ─── respostas da API pública (o recorte que os widgets leem; ver @galaxie/contracts) ─────────────

export type GsEventStatus =
  | 'scheduled'
  | 'starting'
  | 'live'
  | 'break'
  | 'finished'
  | 'postponed'
  | 'cancelled'
  | 'suspended'
  | 'abandoned';

export interface GsSidePair {
  home: number | null;
  away: number | null;
}

export interface GsParticipant {
  side: string;
  id: string;
  name: string;
  short_name: string | null;
  logo: string | null;
  winner: boolean | null;
  /** Tags do torcedor ("Na briga pelo título"), por relevância. */
  fan_tags?: GsFanTag[] | undefined;
  /** Grito curto da torcida no mercado da resposta. */
  cheer?: { text: string } | null | undefined;
  /** Corridas (F1, lado `grid`): posição final na sessão. */
  position?: number | null | undefined;
  /** Corridas (F1): tempo, diferença, voltas, largada, paradas e a equipe. */
  result?: GsParticipantResult | null | undefined;
  /** Corridas (F1): retrato do piloto. */
  photo?: { url: string | null } | null | undefined;
}

export interface GsParticipantResult {
  time: string | null;
  gap: string | null;
  laps: number | null;
  grid: number | null;
  pits: number | null;
  team: { id: string | null; name: string; logo: string | null } | null;
}

/** Sessão do fim de semana de corrida (F1): o GP é a fase (`stage`), a sessão é o evento. */
export interface GsSession {
  type: 'practice' | 'qualifying' | 'sprint_qualifying' | 'sprint' | 'race';
  number: number | null;
  /** Nome no idioma da resposta ("Corrida", "Treino livre 2"). */
  name: string;
  laps: number | null;
  distance: string | null;
  fastest_lap: { participant_id: string | null; time: string | null } | null;
}

/** Luta de MMA: card, segmento, categoria e desfecho. */
export interface GsFight {
  card: { id: string; name: string } | null;
  segment: 'main_card' | 'prelims' | 'early_prelims';
  main_event: boolean;
  weight_class: { code: string; name: string } | null;
  result: {
    method: string;
    method_name: string;
    detail: string | null;
    round: number | null;
    time: string | null;
    scorecards: string[];
  } | null;
}

/** Card de MMA (`/v1/events/{id}/card`): a noite de lutas. */
export interface GsFightCard {
  card: { id: string; name: string; starts_at: string; ends_at: string };
  fights: GsEvent[];
}

/** Carreira na F1 (`/v1/teams/{id}/career`), só o que o perfil usa. */
export interface GsRaceCareer {
  participant_id: string;
  kind: 'driver' | 'constructor';
  profile: {
    first_name: string;
    last_name: string;
    number: number | null;
    birth_date: string | null;
    birth_country: { code: string; name: string; flag: string | null } | null;
  } | null;
  current_season: number | null;
  totals: {
    seasons: number;
    races: number;
    wins: number;
    poles: number;
    podiums: number;
    fastest_laps: number;
    points: number | null;
  };
  titles: number[];
  best_finish: number | null;
  teams: { id: string; name: string; logo: string | null; from: number; to: number }[];
  seasons: {
    year: number;
    position: number | null;
    final: boolean;
    points: number | null;
    races: number;
    wins: number;
    podiums: number;
    poles: number;
  }[];
  portrait: { url: string | null } | null;
}

/** Competição (`/v1/competitions/{id}`), só o que os widgets usam. */
export interface GsCompetition {
  id: string;
  slug: string;
  sport: string;
  name: string;
  logo: string | null;
  seasons?:
    | { year: number; label: string; start_date: string | null; end_date: string | null; current: boolean }[]
    | undefined;
}

// ─── hipismo (`/v1/equestrian/*`) ───────────────────────────────────────────────────────────────

export interface GsEqCountry {
  code: string;
  iso2: string | null;
  name: string | null;
  flag_url: string | null;
}

export interface GsEqAthleteRef {
  id: string;
  name: string;
  country: GsEqCountry | null;
}

export interface GsEqHorseRef {
  id: string;
  name: string;
  breed: string | null;
  born_year: number | null;
  age: number | null;
}

export interface GsEqCompetition {
  id: string;
  name: string;
  level: string | null;
  date: string | null;
  venue: string | null;
  country: GsEqCountry | null;
  height_cm: number | null;
  is_grand_prix: boolean;
  show?: { start: string | null; end: string | null } | null | undefined;
}

export interface GsEqResult {
  id: string;
  date: string | null;
  competition: GsEqCompetition | null;
  athlete: GsEqAthleteRef | null;
  athlete_name_as_published: string;
  horse: GsEqHorseRef | null;
  horse_name_as_published: string | null;
  country: GsEqCountry | null;
  position: number | null;
  position_raw: string | null;
  status: string;
  score: {
    raw: string | null;
    penalties: number | null;
    time_seconds: number | null;
  };
  prize: { amount: number | null; currency: string | null; raw: string | null } | null;
}

export interface GsEqCompetitionDetail extends GsEqCompetition {
  standings: GsEqResult[];
}

export interface GsEqRanking {
  id: string;
  ranking: string;
  athlete: GsEqAthleteRef | null;
  horse: GsEqHorseRef | null;
  horse_name_as_published: string | null;
  rank: number | null;
  points: number | null;
  edition: string | null;
}

export interface GsEqAthlete extends GsEqAthleteRef {
  stats: { results: number; classified: number; wins: number; podiums: number; last_result: string | null };
  horses: (GsEqHorseRef & { results: number; best_position: number | null })[];
  rankings: GsEqRanking[];
}

export interface GsEqHorse extends GsEqHorseRef {
  gender: string | null;
  color: string | null;
  studbook: string | null;
  sire: string | null;
  dam: string | null;
  dam_sire: string | null;
  riders: (GsEqAthleteRef & { results: number })[];
  stats: { results: number; wins: number; podiums: number };
}

export interface GsEqOverview {
  highlights: GsEqAthleteRef[];
  recent_competitions: GsEqCompetition[];
}

export interface GsPage<T> {
  data: T[];
  next_cursor?: string | null | undefined;
}

// ─── Olimpíadas e Pan (`/v1/multisport/*`) ──────────────────────────────────────────────────────

export interface GsGames {
  slug: string;
  type: string;
  season: string;
  year: number;
  name: string;
  host_city: string;
  start_date: string;
  end_date: string;
  tz: string;
  status: 'completed' | 'in_progress' | 'upcoming';
}

export interface GsNoc {
  code: string;
  name: string;
  iso2: string | null;
}

export interface GsMedalCounts {
  gold: number;
  silver: number;
  bronze: number;
  total: number;
}

export interface GsMedalQuality {
  level: string | null;
  publishable?: boolean | undefined;
}

export interface GsMedalTable {
  games: GsGames;
  data_quality: GsMedalQuality;
  data: (GsMedalCounts & { rank: number; noc: GsNoc })[];
}

export interface GsScheduleUnit {
  id: string;
  name: string | null;
  starts_at: string | null;
  status: 'scheduled' | 'live' | 'finished' | 'delayed' | 'cancelled';
  venue: string | null;
  is_medal_unit: boolean;
  phase: { code: string; name: string };
  event: {
    id: string;
    name: string;
    discipline: { code: string; name: string; sport: { code: string; name: string } } | null;
  };
}

export interface GsGamesMedal {
  medal: 'G' | 'S' | 'B';
  participant: { id: string; name: string };
  event?: { id: string; name: string } | undefined;
  revoked: boolean;
}

export interface GsNocToday {
  games: GsGames;
  noc: GsNoc;
  date: string;
  units: GsScheduleUnit[];
  medals: GsGamesMedal[];
}

export interface GsDelegation {
  games: GsGames;
  noc: GsNoc;
  data: {
    person_id: string;
    name: string;
    medals: GsMedalCounts;
    events: { id: string; name: string; medal: 'G' | 'S' | 'B' | null }[];
  }[];
}

export interface GsMedalHistory {
  nocs: GsNoc[];
  data: (GsMedalCounts & {
    games: { slug: string; type: string; season: string; year: number; name: string };
    noc: string;
    rank_by_gold: number;
  })[];
  totals: (GsMedalCounts & { noc: string })[];
  withheld: { slug: string; name: string }[];
}

/** Ficha da pessoa (`/v1/people/{id}/overview`), só o que a ficha do jogador usa. */
export interface GsPersonNumbers {
  appearances: number;
  starts: number;
  minutes: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  rating: number | null;
}

export interface GsTransferTeam {
  id: string | null;
  name: string;
  logo: string | null;
}

export interface GsPersonOverview {
  person: {
    id: string;
    name: string;
    birth_date: string | null;
    age: number | null;
    nationality: string | null;
    height_cm: number | null;
    photo: string | null;
  };
  /** País da nacionalidade (código ISO2, para a bandeira). */
  nationality_ref: { code: string; name: string } | null;
  role: string | null;
  position: string | null;
  number: number | null;
  current_team: { id: string; name: string; logo: string | null } | null;
  season: number | null;
  seasons: { year: number; appearances: number; goals: number }[];
  totals: GsPersonNumbers | null;
  career: {
    team: { id: string; name: string; logo: string | null };
    from: number;
    to: number;
    appearances: number;
    goals: number;
    current: boolean;
  }[];
  transfers: { date: string | null; type: string | null; from: GsTransferTeam; to: GsTransferTeam }[];
  trophies?: { league: string; country: string | null; season: string; place: string | null }[] | undefined;
}

/** Vai e vem do mercado (`/v1/teams|competitions/{id}/transfers`, #832). */
export type GsTransferKind = 'loan' | 'loan_return' | 'free' | 'fee' | 'transfer';
export interface GsTransferClub {
  id: string | null;
  name: string;
  logo: string | null;
}
export interface GsTransfer {
  person: { id: string; name: string; photo: string | null };
  date: string | null;
  direction: 'in' | 'out';
  kind: GsTransferKind | null;
  fee: string | null;
  type: string | null;
  from: GsTransferClub;
  to: GsTransferClub;
}
export interface GsTransferList {
  scope: { type: 'team' | 'competition'; id: string; name: string; logo: string | null };
  since: string;
  data: GsTransfer[];
}

/** Time ou atleta (`/v1/teams/{id}`), só o que o perfil usa. */
export interface GsTeam {
  id: string;
  sport: string;
  kind: string;
  name: string;
  short_name: string | null;
  logo: string | null;
  country_ref?: { code: string; name: string; flag: string | null } | null | undefined;
}

/** Posições do futebol na ordem do elenco (chave do fornecedor, em inglês). */
export const SQUAD_POSITIONS = ['Goalkeeper', 'Defender', 'Midfielder', 'Attacker'] as const;

/** Pessoa do elenco (`/v1/teams/{id}/squad`), só o que o widget usa. */
export interface GsSquadMember {
  person: {
    id: string;
    name: string;
    photo: string | null;
    nationality: string | null;
    nationality_ref: { code: string; name: string } | null;
    age: number | null;
  };
  number: number | null;
  position: string | null;
}

/** Elenco do time (`/v1/teams/{id}/squad`). */
export interface GsSquad {
  team_id: string;
  season: number | null;
  players: GsSquadMember[];
  coaches: GsSquadMember[];
}

/** Rótulo no locale da resposta (`{ "pt-BR": "…" }`). */
export type GsLocalizedText = Record<string, string>;

export interface GsFanTag {
  code: string;
  priority: number;
  text: GsLocalizedText;
}

/** O que está em jogo para cada time (motor de regras). */
export interface GsStake {
  team: 'home' | 'away' | 'both';
  team_id: string | null;
  code: string;
  text: GsLocalizedText;
  phase: 'pre_match' | 'result';
  salient: boolean;
}

/** AFL: gols (6 pontos) e behinds (1 ponto) de cada lado. */
export interface GsGoalsBehinds {
  home: { goals: number | null; behinds: number | null };
  away: { goals: number | null; behinds: number | null };
}

export interface GsEvent {
  id: string;
  sport: string;
  competition: {
    id: string;
    slug: string;
    name: string;
    logo: string | null;
    nickname?: string | null | undefined;
    country?: { code: string; name: string; flag: string | null } | null | undefined;
  } | null;
  /** Temporada do jogo (ausente em API antiga): a tabela de um jogo passado usa esta, não a atual. */
  season?: { year: number; label: string; current: boolean } | null | undefined;
  stage: { name: string | null } | null;
  starts_at: string;
  status: GsEventStatus;
  clock: { minute: number | null; extra: number | null; period: string | null } | null;
  participants: GsParticipant[];
  score: GsSidePair & {
    penalty: GsSidePair | null;
    halftime?: GsSidePair | null | undefined;
    aggregate?: GsSidePair | null | undefined;
    periods?:
      | {
          code: string;
          home: number | null;
          away: number | null;
          goals_behinds?: GsGoalsBehinds | undefined;
        }[]
      | null
      | undefined;
    /** AFL: gols e behinds do placar final. */
    goals_behinds?: GsGoalsBehinds | undefined;
    /** Beisebol: rebatidas e erros (o H e o E do R/H/E). */
    hits_errors?:
      | {
          home: { hits: number | null; errors: number | null };
          away: { hits: number | null; errors: number | null };
        }
      | undefined;
  };
  venue: { name: string; city: string | null; timezone?: string | null | undefined } | null;
  /** Importância do jogo (0–100). */
  importance?: number | undefined;
  /** Relevância no mercado pedido (`market`). */
  relevance?: { market: string; score: number } | null | undefined;
  referee?: { name: string; country?: string | null | undefined } | null | undefined;
  derby?: { slug: string; name: string; intensity: number } | null | undefined;
  stakes?: GsStake[] | undefined;
  /** F1: a sessão do fim de semana. */
  session?: GsSession | null | undefined;
  /** MMA: card, categoria e desfecho da luta. */
  fight?: GsFight | null | undefined;
  /** Onde assistir no mercado, quando a lista é pedida com `include=broadcasts` (#676). */
  broadcasts?: GsEventBroadcasts | undefined;
}

/** Resumo do onde assistir de um jogo na lista (`include=broadcasts`). */
export interface GsEventBroadcasts {
  country: string;
  /** `to_confirm`: só quem tem os direitos, sem o canal deste jogo confirmado. */
  status: 'confirmed' | 'to_confirm' | 'unknown';
  channels: (GsAvailabilityLogo & { medium: string })[];
}

/** Lance do minuto a minuto (`/v1/events/{id}/timeline`), só o que os widgets usam. */
export interface GsTimelineIncident {
  sequence: number;
  kind: string;
  minute: number | null;
  extra: number | null;
  player: GsTimelinePerson | null;
  team: GsTimelineTeam | null;
  scoring_team?: GsTimelineTeam | null | undefined;
  /** Assistência (na substituição, quem entra: prefira `player_in`). */
  assist?: GsTimelinePerson | null | undefined;
  /** Todas as assistências, quando há mais de uma (hóquei). */
  assists?: GsTimelinePerson[] | undefined;
  /** Período fora do futebol (`q1`, `p2`): o minuto conta dentro dele. */
  game_period?: string | null | undefined;
  player_in?: GsTimelinePerson | null | undefined;
  player_out?: GsTimelinePerson | null | undefined;
  /** Texto do fornecedor ("Yellow Card", "Goal cancelled"…). */
  detail?: string | null | undefined;
  clock?: GsMatchClock | undefined;
  score_after?: { home: number; away: number } | null | undefined;
  key_moment?: boolean | undefined;
  /** Gol anulado pelo VAR que continua na lista: não soma no placar. */
  disallowed?: boolean | undefined;
  /** Frase pronta do lance no idioma pedido (#1167). */
  narration?: string | null | undefined;
}

export interface GsTimelinePerson {
  id?: string | null | undefined;
  name: string;
  number?: number | null | undefined;
}

export interface GsTimelineTeam {
  id: string | null;
  side: string | null;
  name?: string | null | undefined;
  logo?: string | null | undefined;
}

/** Relógio de jogo do lance ou do marco: período, minuto e acréscimo. */
export interface GsMatchClock {
  period: string | null;
  minute: number | null;
  extra_minute: number | null;
  display: string | null;
}

/** Marco do jogo (início, intervalo, 2º tempo, prorrogação, pênaltis, fim). */
export interface GsTimelineMarker {
  kind: GsTimelineMarkerKind;
  clock: GsMatchClock;
}

export type GsTimelineMarkerKind =
  | 'kickoff'
  | 'halftime'
  | 'second_half'
  | 'end_of_regulation'
  | 'extra_time'
  | 'penalty_shootout'
  | 'full_time';

export interface GsTimeline {
  event_id: string;
  incidents: GsTimelineIncident[];
  /** Os campos abaixo vêm sempre da API; opcionais só para o placar, que usa só os lances. */
  status?: GsEventStatus | undefined;
  live?: boolean | undefined;
  clock?: GsMatchClock | null | undefined;
  score?: GsSidePair | undefined;
  markers?: GsTimelineMarker[] | undefined;
}

/** Estatísticas do jogo (`/v1/events/{id}/stats`): por time, com o código estável. */
export interface GsEventStats {
  event_id: string;
  available: boolean;
  teams: {
    team: { id: string | null; side: string | null };
    statistics: {
      code: string | null;
      value: number | string | null;
      /** `type` cru do fornecedor ("Ball Possession"). */
      type?: string | undefined;
      /** Rótulo no idioma da resposta. */
      label?: string | undefined;
      /** Valor numérico ("54%" → 54); null sem número. */
      numeric?: number | null | undefined;
    }[];
  }[];
}

/** Escalações (`/v1/events/{id}/lineups`): só a formação. */
export interface GsLineups {
  event_id: string;
  available: boolean;
  lineups: { team: { id: string | null; side?: string | null }; formation: string | null }[];
}

/** Lado e linha de gols do palpite (`over` = mais de, `under` = menos de). */
export interface GsGoalsLine {
  side: 'over' | 'under';
  line: number;
}

/** Chaves da comparação dos times no palpite, na ordem da API. */
export const PREDICTION_COMPARISON = [
  'form',
  'attack',
  'defense',
  'poisson',
  'h2h',
  'goals',
  'total',
] as const;
export type GsPredictionComparisonKey = (typeof PREDICTION_COMPARISON)[number];

/** Palpite do jogo (`/v1/events/{id}/predictions`), só o que o widget usa. */
export interface GsEventPredictions {
  event_id: string;
  sport: string;
  home: { id: string; name: string; short_name: string | null; logo: string | null } | null;
  away: { id: string; name: string; short_name: string | null; logo: string | null } | null;
  prediction: {
    winner: { side: 'home' | 'away'; participant_id: string; win_or_draw: boolean } | null;
    probabilities: { home: number | null; draw: number | null; away: number | null };
    goals: { total: GsGoalsLine | null; home: GsGoalsLine | null; away: GsGoalsLine | null };
    comparison: { key: GsPredictionComparisonKey; home: number | null; away: number | null }[];
  } | null;
  updated_at: string | null;
}

/** Mercados de odds que o widget mostra (chaves da API). */
export const ODDS_WIDGET_MARKETS = [
  'match_winner',
  'double_chance',
  'goals_over_under',
  'both_teams_score',
] as const;
export type GsOddsMarketKey = (typeof ODDS_WIDGET_MARKETS)[number];

/** Odds do jogo (`/v1/events/{id}/odds`): só o consenso entre as casas, sem identificá-las. */
export interface GsEventOdds {
  event_id: string;
  sport: string;
  home: { id: string; name: string; short_name: string | null; logo: string | null } | null;
  away: { id: string; name: string; short_name: string | null; logo: string | null } | null;
  markets: {
    key: string;
    selections: { key: string; line: number | null; average: number; best: number; bookmakers: number }[];
  }[];
  bookmakers: number;
  updated_at: string | null;
}

/** Situação do campeonato (`/v1/competitions/{id}/context`), só líder e jogos decisivos. */
export interface GsCompetitionContext {
  groups: {
    name: string | null;
    leader: {
      rank: number;
      points: number;
      participant: { id: string; name: string; short_name: string | null; logo: string | null };
    } | null;
  }[];
  decisive_events?: GsEvent[] | undefined;
}

/** Card do time (`/v1/teams/{id}/overview`): posição e forma. */
export interface GsTeamOverview {
  standings: { competition: { id: string; name: string }; rank: number | null }[];
  form: { event_id: string; result: 'W' | 'D' | 'L'; score: string }[];
  /** O time (escudo, país, estádio): o cartão do time usa; a agenda só lê a posição e a forma. */
  team?: GsTeamOverviewTeam | undefined;
  /** Campanha em cada competição da temporada atual (em disputa primeiro). */
  competitions?: GsTeamCompetition[] | undefined;
  live_event?: GsEvent | null | undefined;
  next_event?: GsEvent | null | undefined;
}

/** Em casa, fora e no total (`/v1/teams/{id}/statistics`); null = o dado não veio. */
export interface GsHomeAwayTotal {
  home: number | null;
  away: number | null;
  total: number | null;
}

/** Quantos numa faixa de minutos; `from`/`to` nulos = minuto não informado. */
export interface GsMinuteRange {
  from: number | null;
  to: number | null;
  count: number;
}

/** Placar visto pelo time. */
export interface GsScoreLine {
  for: number;
  against: number;
}

/** Estatísticas do time numa competição e temporada (`/v1/teams/{id}/statistics`, #893). */
export interface GsTeamSeasonStats {
  competition: { id: string; slug: string; name: string; logo: string | null };
  season: { year: number; label: string };
  /** W/D/L do mais recente ao mais antigo. */
  form: string | null;
  record: { played: GsHomeAwayTotal; won: GsHomeAwayTotal; drawn: GsHomeAwayTotal; lost: GsHomeAwayTotal };
  goals: {
    scored: GsHomeAwayTotal;
    conceded: GsHomeAwayTotal;
    scored_average: GsHomeAwayTotal;
    conceded_average: GsHomeAwayTotal;
    scored_by_minute: GsMinuteRange[];
    conceded_by_minute: GsMinuteRange[];
  };
  clean_sheets: GsHomeAwayTotal;
  failed_to_score: GsHomeAwayTotal;
  streaks: { wins: number | null; draws: number | null; losses: number | null };
  biggest: {
    win: { home: GsScoreLine | null; away: GsScoreLine | null };
    loss: { home: GsScoreLine | null; away: GsScoreLine | null };
  };
  penalties: { scored: number | null; missed: number | null; total: number | null };
  formations: { formation: string; played: number }[];
  cards: {
    yellow: number | null;
    red: number | null;
    yellow_by_minute: GsMinuteRange[];
    red_by_minute: GsMinuteRange[];
  };
  updated_at: string;
}

/** Resposta de `/v1/teams/{id}/statistics`: a temporada escolhida (ou null) e o que existe. */
export interface GsTeamStatistics {
  team_id: string;
  sport: string;
  data: GsTeamSeasonStats | null;
  available: { competition: { id: string; name: string }; season: { year: number; label: string } }[];
}

export interface GsTeamOverviewTeam extends GsTeam {
  founded?: number | null | undefined;
  venue?: { name: string; city: string | null } | null | undefined;
}

/** Competição que o time disputa, com a situação da campanha (`/v1/teams/{id}/overview`). */
export interface GsTeamCompetition {
  competition: { id: string; slug: string; name: string; logo: string | null };
  season: { year: number; label: string };
  campaign: { status: string; label: GsLocalizedText; ongoing: boolean; rank: number | null };
}

/** Cenário pré-jogo e resumo pós-jogo de IA (`/v1/events/{id}/context`). */
export interface GsEventContextText {
  kind: 'scenario' | 'recap';
  locale: string;
  text: string;
  origin: 'llm' | 'fallback';
  generated_at: string;
}

export interface GsEventContext {
  event_id: string;
  locale: string;
  data: GsEventContextText[];
}

/** Vídeo relacionado ao evento (`/v1/events/{id}/related`). */
export interface GsRelatedItem {
  id: string;
  url: string;
  embed_url: string | null;
  title: string;
  content_type: string;
  content_type_label: string;
  format: 'short' | 'long';
  aspect_ratio: '16:9' | '9:16' | '4:3' | '1:1';
  duration_seconds: number | null;
  published_at: string;
  thumbnail_url: string | null;
  channel: { title: string; source_tier: string };
}

export interface GsRelated {
  event_id: string;
  data: GsRelatedItem[];
  updated_at: string | null;
}

/** Confronto direto (`/v1/events/{id}/h2h`). */
export interface GsHeadToHead {
  event_id: string;
  participants: { id: string; name: string; logo: string | null }[];
  summary: {
    since: number | null;
    played: number;
    draws: number;
    teams: { id: string; wins: number; goals: number }[];
  };
  all_time: {
    derby: { slug: string; name: string } | null;
    matches: number;
    draws: number;
    teams: { id: string; wins: number; goals: number | null }[];
    as_of: string;
  } | null;
  events: GsEvent[];
}

/** Um desfalque (`/v1/events/{id}/sidelined` e `/v1/teams/{id}/sidelined`). */
export interface GsSidelinedPlayer {
  person: { id: string | null; name: string; photo: string | null };
  position: string | null;
  number: number | null;
  status: 'out' | 'doubtful';
  category: 'injury' | 'suspension' | 'illness' | 'other';
  reason: string | null;
  reason_label: string | null;
  since: string | null;
  until: string | null;
  source: 'match' | 'history';
}

export interface GsSidelinedTeam {
  id: string | null;
  name: string | null;
  side: 'home' | 'away' | null;
  logo: string | null;
}

/** Desfalques dos dois times do jogo. */
export interface GsEventSidelined {
  event_id: string;
  available: boolean;
  /** `available` do time: `false` com `players` vazio é desconhecido (ausente em respostas antigas em cache). */
  teams: { team: GsSidelinedTeam; available?: boolean; players: GsSidelinedPlayer[] }[];
}

/** Desfalques atuais de um time. */
export interface GsTeamSidelined {
  team: GsSidelinedTeam;
  as_of: string;
  available: boolean;
  next_event_id: string | null;
  players: GsSidelinedPlayer[];
}

/** Grade nos canais do cliente (`/v1/widgets/{id}/channel-guide`), só o que o widget usa. */
export interface GsChannelGuide {
  widget_id: string;
  date: string;
  country: string;
  /** `no_channel_list` = o tenant ainda não confirmou a lista de canais. */
  status: 'ok' | 'no_channel_list';
  /** Canais com algum jogo no dia, em ordem alfabética. */
  channels: string[];
  entries: { event: GsEvent; channels: string[] }[];
}

/** Produtos oficiais de uma entidade nas lojas que o cliente ligou (`/v1/widgets/{id}/shop`, #925). */
export interface GsShopEntity {
  entity: { kind: GsShopEntityKind; id: string };
  stores: {
    store: { id: string; name: string; country: string };
    /** `qr` em TV: no máximo o QR code da loja, nunca o botão. */
    display?: 'link' | 'qr';
    products: {
      id: string;
      product_type: string;
      title: string;
      season: string | null;
      price: number | null;
      currency: string | null;
      image_url: string | null;
      fetched_at: string | null;
      source: 'curated' | 'live';
      buy_url: string;
    }[];
  }[];
  disclosure: 'affiliate';
}

export type GsShopEntityKind = 'competition' | 'participant' | 'person';

/** Clássico marcado para os próximos dias (`/v1/derbies/upcoming`). */
export interface GsUpcomingDerby {
  event_id: string;
  starts_at: string;
  status: string;
  competition: { id: string; slug: string; name: string } | null;
  participants: { side: string; id: string; name: string; slug: string | null }[];
  derby: {
    slug: string;
    name: string;
    aliases: string[];
    scope: GsDerbyScope;
    /** 1–5 (5 = a maior rivalidade do país). */
    intensity: number;
    teams: { slug: string; participant_id: string | null; name: string; country: string }[];
  };
}

export type GsDerbyScope = 'city' | 'state' | 'national' | 'continental' | 'international';

export interface GsEventList {
  data: GsEvent[];
}

export interface GsStandingRow {
  rank: number;
  participant: { id: string; name: string; short_name: string | null; logo: string | null };
  points: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goal_diff: number;
  goals_for?: number | undefined;
  goals_against?: number | undefined;
  /** Hóquei: das vitórias/derrotas, as na prorrogação ou nos pênaltis. */
  ot_won?: number | null | undefined;
  ot_lost?: number | null | undefined;
  /** Rúgbi: pontos bônus já somados em `points` (null quando a linha não fecha). */
  bonus_points?: number | null | undefined;
  /** Corridas (F1): retrato do piloto, equipe da temporada e pódios. */
  photo?: { url: string | null } | null | undefined;
  season_team?: { id: string | null; name: string; livery: { primary: string } | null } | null | undefined;
  podiums?: number | null | undefined;
  form: string | null;
  description: string | null;
}

/** Categoria da artilharia e líderes (`/v1/competitions/{id}/seasons/{season}/leaders`). */
export const LEADER_CATEGORIES = ['goals', 'assists', 'cards'] as const;
export type GsLeaderCategory = (typeof LEADER_CATEGORIES)[number];

export interface GsLeaderRow {
  rank: number;
  person: { id: string; name: string; photo: string | null };
  team: { id: string; name: string; short_name: string | null; logo: string | null } | null;
  value: number;
  appearances: number;
  minutes: number;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
}

export interface GsCompetitionLeaders {
  competition_id: string;
  sport: string;
  season: { year: number; label: string };
  category: GsLeaderCategory;
  data: GsLeaderRow[];
  updated_at: string | null;
}

export interface GsStandings {
  competition_id: string;
  /** Esporte da competição (ausente em respostas antigas = futebol). */
  sport?: string | undefined;
  season: { year: number; label: string };
  groups: {
    /** Nome do grupo no fornecedor ("Apertura - Group A", "annual"): chave, não texto para exibir. */
    name: string | null;
    /** Nome exibido no idioma pedido ("Apertura · Zona A", "Tabela anual", "Grupo A"). */
    display_name?: string | null;
    /** Papel da tabela pelo regulamento: `phase`, `annual`, `relegation_average`, `other` ou null. */
    table?: string | null | undefined;
    rows: GsStandingRow[];
  }[];
  updated_at: string | null;
}

/** Chaveamento do mata-mata (`/v1/competitions/{id}/seasons/{season}/bracket`, #829). */
export interface GsBracketPair {
  home: number | null;
  away: number | null;
}

export interface GsBracketTeam {
  id: string;
  name: string;
  short_name: string | null;
  logo: string | null;
}

export interface GsBracketTie {
  id: string;
  /** Mandante da ida (ou do jogo 1); null enquanto não definido. */
  home: GsBracketTeam | null;
  away: GsBracketTeam | null;
  format: 'single' | 'two_legs' | 'series';
  legs: {
    event_id: string;
    leg: number;
    starts_at: string;
    status: GsEventStatus;
    home_id: string | null;
    score: GsBracketPair;
    penalty: GsBracketPair | null;
  }[];
  aggregate: GsBracketPair | null;
  wins: GsBracketPair | null;
  penalties: GsBracketPair | null;
  winner_id: string | null;
  status: 'scheduled' | 'in_progress' | 'decided';
}

export interface GsBracketRound {
  stage_id: string;
  kind: string;
  name: string;
  ties: GsBracketTie[];
}

export interface GsBracket {
  competition_id: string;
  sport: string;
  season: { year: number; label: string };
  rounds: GsBracketRound[];
  updated_at: string | null;
}

/** Fases que o widget de chaveamento oferece como "a partir de", na ordem do torneio. */
export const BRACKET_PHASES = [
  'playoff',
  'knockout_round',
  'round_of_128',
  'round_of_64',
  'round_of_32',
  'round_of_16',
  'quarter_final',
  'semi_final',
  'third_place',
  'final',
] as const;

/** Cor padrão de cada faixa; `null` = a cor primária do tema. */
export const DEFAULT_ZONE_COLORS: Record<StandingsZoneTone, string | null> = {
  direct: null,
  qualifying: '#38bdf8',
  second: '#f97316',
  third: '#22c55e',
  relegationPlayoff: '#eab308',
  relegation: '#ef4444',
};

/** Código da zona nas regras (`config/rules/*.yaml`, `zones[].id`) → faixa. */
const ZONE_TONE_BY_CODE: Record<string, StandingsZoneTone> = {
  libertadores: 'direct',
  libertadores_group_stage: 'direct',
  champions_league: 'direct',
  round_of_16: 'direct',
  round_of_32: 'direct',
  semi_finals: 'direct',
  quarter_finals: 'direct',
  promotion: 'direct',
  playoffs: 'direct',
  liguilla: 'direct',
  quadrangulars: 'direct',
  championship_group: 'direct',
  libertadores_qualifying: 'qualifying',
  champions_league_qualifying: 'qualifying',
  knockout_playoff: 'qualifying',
  playoff: 'qualifying',
  play_in: 'qualifying',
  sudamericana: 'second',
  sudamericana_knockout_playoff: 'second',
  europa_league: 'second',
  europa_league_knockout_playoff: 'second',
  conference_league: 'third',
  relegation_playoff: 'relegationPlayoff',
  relegation: 'relegation',
  elimination: 'relegation',
};

/** Copa continental principal de cada confederação (e o Mundial de Clubes). */
const FIRST_CUP =
  /libertadores|\bchampions\b|club world cup|mundial de clubes|concacaf champions|afc champions league elite|ofc champions/;
/** Segunda copa: Sul-Americana, Europa League, Copa da Confederação da CAF, AFC Champions League Two… */
const SECOND_CUP =
  /sudamericana|sul-americana|europa league|uefa cup|confederation cup|afc cup|champions league two|leagues cup|concacaf league/;
/** Fase prévia / preliminar de uma copa (não a fase principal). */
const QUALIFYING =
  /qualif|prelim|clasificatoria|pre-?libertadores|pré-?libertadores|knockout round play|knockout play-?off|repechaje|repescagem|play[\s-]?in/;

/**
 * Faixa de uma zona, para qualquer campeonato. A tabela calculada traz o id da regra
 * (`libertadores_group_stage`); a do fornecedor traz texto livre, em geral no formato da api-sports:
 * "Promotion - Champions League (League phase: )", "Promotion - Copa Sudamericana (Group Stage: )",
 * "Promotion - Championship (Play Offs: )", "Relegation - 2. Bundesliga", "Bundesliga (Relegation: )",
 * "Liguilla", "Championship Round"… Ordem: queda, terceira e segunda copa, copa principal, acesso e
 * mata-mata da própria competição. Nada reconhecido → null (cor neutra).
 */
export function standingsZoneTone(description: string): StandingsZoneTone | null {
  const d = description.trim().toLowerCase();
  if (!d) return null;
  if (Object.hasOwn(ZONE_TONE_BY_CODE, d)) return ZONE_TONE_BY_CODE[d]!;
  if (/relegat|rebaix|descenso|descend|abstieg|retroced|eliminat|eliminad/.test(d)) {
    // "Relegation - Championship", "Descenso": cai; "Relegation Round", "Bundesliga (Relegation: )",
    // "Promotion - Relegation", "Relegation Play-off": ainda disputa
    const falls =
      /^(relegation|rebaixamento|rebaixado|descenso|descendido|eliminated|eliminado)\b/.test(d) &&
      !/play|round|ronda|liguilla|promotion|torneo|quadrangular|cuadrangular|repechaje/.test(d);
    return falls ? 'relegation' : 'relegationPlayoff';
  }
  if (/conference/.test(d)) return 'third';
  if (SECOND_CUP.test(d)) return 'second';
  if (FIRST_CUP.test(d)) return QUALIFYING.test(d) ? 'qualifying' : 'direct';
  if (QUALIFYING.test(d)) return 'qualifying';
  if (/^(promotion|ascenso|acesso|classifica|clasifica)/.test(d)) {
    // acesso pelo playoff ("Promotion - Championship (Play Offs: )") vs. mata-mata com fase dita
    // ("Promotion - Paulista (Play Offs: Quarter-finals)", que é vaga direta nas quartas)
    return /\(play ?-?offs?:\s*\)|playoff\)?$|play ?offs?\)?$/.test(d) ? 'qualifying' : 'direct';
  }
  if (
    /play ?-?offs?|liguilla|quadrangular|cuadrangular|championship round|championship group|final series|final round|next round|knockout|mata-mata|round of \d|1\/\d+-finals|quarter|semi-?final|octavos|cuartos|title|campe[aã]o|campeón/.test(
      d,
    )
  )
    return 'direct';
  return null;
}

/** `#rrggbb` ou, com transparência, `#rrggbbaa`. */
const ZONE_HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

/** Cor CSS da faixa: a escolhida no Builder (`#rrggbb` ou `#rrggbbaa`), senão a padrão; zona desconhecida fica neutra. */
export function standingsZoneColor(
  tone: StandingsZoneTone | null,
  colors?: StandingsZoneColors | undefined,
): string {
  if (!tone) return 'var(--gs-muted-foreground)';
  const custom = colors?.[tone];
  if (custom && ZONE_HEX.test(custom)) return custom;
  return DEFAULT_ZONE_COLORS[tone] ?? 'var(--gs-primary)';
}

/**
 * Opções da tabela vindas de fora (banco, navegador, JSON do embed): só faixas conhecidas com `#rrggbb`/`#rrggbbaa`
 * (minúsculo) e `showLegend` booleano. Nada aproveitável → undefined.
 */
export function parseStandingsOptions(raw: unknown): StandingsOptions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: StandingsOptions = {};
  if (typeof r.showLegend === 'boolean') out.showLegend = r.showLegend;
  if (r.zoneColors && typeof r.zoneColors === 'object') {
    const colors: StandingsZoneColors = {};
    for (const tone of STANDINGS_ZONE_TONES) {
      const value = (r.zoneColors as Record<string, unknown>)[tone];
      if (typeof value === 'string' && ZONE_HEX.test(value)) colors[tone] = value.toLowerCase();
    }
    if (Object.keys(colors).length) out.zoneColors = colors;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Opções da lista de jogos vindas de fora (banco, navegador, JSON do embed): só booleanos nas chaves
 * conhecidas e `limit` inteiro dentro dos limites. Nada aproveitável → undefined.
 */
export function parseLiveListOptions(raw: unknown): LiveListOptions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: LiveListOptions = {};
  for (const key of ['groupByCompetition', 'autoRefresh', 'eventLinkNewTab', ...LIVE_LIST_FIELDS] as const)
    if (typeof r[key] === 'boolean') out[key] = r[key];
  const pick = <T extends string>(values: readonly T[], v: unknown) =>
    (values as readonly unknown[]).includes(v) ? (v as T) : undefined;
  const mode = pick(LIVE_LIST_MODES, r.mode) ?? (r.liveOnly === true ? 'live' : undefined);
  if (mode) out.mode = mode;
  const day = pick(LIVE_LIST_DAYS, r.day);
  if (day) out.day = day;
  const order = pick(LIVE_LIST_ORDERS, r.order);
  if (order) out.order = order;
  const teamName = pick(LIVE_LIST_TEAM_NAMES, r.teamName);
  if (teamName) out.teamName = teamName;
  if (
    typeof r.minRelevance === 'number' &&
    Number.isInteger(r.minRelevance) &&
    r.minRelevance >= 0 &&
    r.minRelevance <= 100
  )
    out.minRelevance = r.minRelevance;
  if (typeof r.country === 'string' && /^[A-Za-z]{2}$/.test(r.country)) out.country = r.country.toUpperCase();
  if (isEventLinkTemplate(r.eventLink)) out.eventLink = r.eventLink;
  if (
    typeof r.limit === 'number' &&
    Number.isInteger(r.limit) &&
    r.limit >= LIVE_LIST_LIMIT.min &&
    r.limit <= LIVE_LIST_LIMIT.max
  )
    out.limit = r.limit;
  return Object.keys(out).length ? out : undefined;
}

/** Frase genérica do fornecedor (em inglês) → chave do dicionário de zonas. */
const ZONE_PHRASE: Record<string, string> = {
  'group stage': 'group_stage',
  'group phase': 'group_stage',
  'league phase': 'league_phase',
  'league stage': 'league_phase',
  playoff: 'playoffs',
  playoffs: 'playoffs',
  'promotion playoff': 'playoffs',
  'promotion playoffs': 'playoffs',
  'knockout playoff': 'knockout_playoff',
  'knockout playoffs': 'knockout_playoff',
  'knockout round playoff': 'knockout_playoff',
  'knockout round playoffs': 'knockout_playoff',
  qualification: 'qualification',
  qualifying: 'qualification',
  'qualifying round': 'qualification',
  'qualification round': 'qualification',
  'preliminary round': 'qualification',
  preliminaries: 'qualification',
  'round of 16': 'round_of_16',
  'round of 32': 'round_of_32',
  'quarter finals': 'quarter_finals',
  quarterfinals: 'quarter_finals',
  'semi finals': 'semi_finals',
  semifinals: 'semi_finals',
  final: 'final',
  finals: 'final',
  'final round': 'final_round',
  'final series': 'final_series',
  'next round': 'next_round',
  'relegation round': 'relegation_round',
  'relegation group': 'relegation_round',
  'championship round': 'championship_group',
  'championship group': 'championship_group',
  promotion: 'promotion',
  relegation: 'relegation',
  'relegation playoff': 'relegation_playoff',
  'relegation playoffs': 'relegation_playoff',
  'play in': 'play_in',
  elimination: 'elimination',
};

/** Frase genérica conhecida, no idioma do dicionário; senão null. */
function zonePhrase(text: string, labels: Record<string, string>): string | null {
  const key = text
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\bplay (offs?|in)\b/g, (_, rest: string) => (rest === 'in' ? 'play in' : `play${rest}`))
    .replace(/\s+/g, ' ')
    .trim();
  const code = Object.hasOwn(ZONE_PHRASE, key) ? ZONE_PHRASE[key]! : null;
  return (code && labels[code]) || null;
}

/** Palavra que só diz a fase ("Upper Group A", "Second Stage", "Final Four"), nunca um nome próprio. */
const GENERIC_WORD =
  /^(stage|phase|round|rounds|play|playoffs?|offs?|in|group|groups|finals?|four|upper|lower|next|first|second|third|qualif\w*|preliminar\w*|promotion|relegation|knockout|series|of|the|[a-z]|\d+)$/i;

/**
 * Texto livre do fornecedor: a frase conhecida, traduzida; "Nome + frase" ("Copa Libertadores Group Stage",
 * "NBA - Play Offs") vira o nome com a frase traduzida; só palavras genéricas sem tradução → null; o resto
 * (nome próprio) como veio. Com `keep` (dicionário no idioma do fornecedor) nada se perde: o que não é frase
 * conhecida fica como veio.
 */
function zoneFree(
  text: string,
  labels: Record<string, string>,
  keep: boolean,
): { name: string | null; phases: string[] } | null {
  const t = text.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return { name: null, phases: [] };
  const whole = zonePhrase(t, labels);
  if (whole) return { name: null, phases: [whole] };
  if (keep) return { name: t, phases: [] };
  const words = t.split(' ');
  const generic = (w: string[]) => w.every((x) => GENERIC_WORD.test(x.replace(/[^\p{L}\p{N}-]/gu, '')));
  for (let k = Math.min(4, words.length - 1); k >= 1; k--) {
    const phrase = zonePhrase(words.slice(-k).join(' '), labels);
    if (!phrase) continue;
    const prefix = words
      .slice(0, -k)
      .join(' ')
      .replace(/[\s\-–:]+$/, '');
    if (!prefix) break;
    if (generic(prefix.split(' '))) return null;
    return { name: prefix, phases: [phrase] };
  }
  return generic(words) ? null : { name: t, phases: [] };
}

/**
 * Nome da zona na legenda, no idioma do widget: o código da regra pelo dicionário; texto do fornecedor
 * (em inglês, formato da api-sports) com as frases genéricas traduzidas ("Promotion - Paulista (Play Offs:
 * Quarter-finals)" vira "Paulista (Playoffs · Quartas de final)"), sem tirar o destino (um acesso ao Paulista
 * não vira "Libertadores"); queda pura vira "Rebaixamento". Fase só com palavras genéricas sem tradução sai do
 * parêntese; destino assim vira o nome da faixa ("Classificação"), e sem faixa, "" (a linha fica só com a cor,
 * sem entrada na legenda). Dicionário com `provider_text: 'keep'` (inglês, o idioma do fornecedor) não perde
 * nada: o texto desconhecido fica como veio.
 */
export function standingsZoneLabel(description: string, labels: Record<string, string>): string {
  const text = description.trim();
  const lower = text.toLowerCase();
  const byCode = Object.hasOwn(labels, lower) ? labels[lower] : undefined;
  if (byCode) return byCode;
  const whole = zonePhrase(text, labels);
  if (whole) return whole;
  const tone = standingsZoneTone(text);
  if (tone === 'relegation' && labels.relegation && /^(relegation|descenso)\b/.test(lower))
    return labels.relegation;
  if (tone === 'relegationPlayoff' && labels.relegation_playoff && /relegation/.test(lower))
    return labels.relegation_playoff;
  const keep = labels.provider_text === 'keep';
  const promoted = /^promotion\s*-\s*(.+)$/i.exec(text);
  const core = (promoted ? promoted[1]! : text).replace(/\s+/g, ' ').trim();
  // "Destino (Fase: Detalhe)", "Destino (Fase: )"
  const paren = /^(.*?)\s*\(([^():]*?)(?::\s*([^()]*?))?\s*\)$/.exec(core);
  const dest = zoneFree(paren ? paren[1]! : core, labels, keep);
  const phases = paren
    ? [paren[2], paren[3]].flatMap((p) => {
        const part = p?.trim() ? zoneFree(p, labels, keep) : null;
        if (!part) return [];
        return part.name ? [[part.name, ...part.phases].join(' · ')] : part.phases;
      })
    : [];
  const all = dest ? [...dest.phases, ...phases] : phases;
  const name = dest?.name ?? (dest ? all.shift() : undefined);
  if (!name) {
    const generic =
      tone === 'relegation'
        ? labels.relegation
        : tone === 'relegationPlayoff'
          ? labels.relegation_playoff
          : tone
            ? labels[`tone_${tone}`]
            : undefined;
    return generic ?? '';
  }
  const label = all.length ? `${name} (${all.join(' · ')})` : name;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const BROADCAST_MEDIA = [
  'free_tv',
  'pay_tv',
  'streaming_svod',
  'streaming_free',
  'youtube',
  'official_app',
  'radio',
] as const;
export type GsBroadcastMedium = (typeof BROADCAST_MEDIA)[number];
export type GsAccessModel = 'free' | 'subscription' | 'ppv' | 'unknown';

/**
 * Canal da lista do cliente que leva a emissora (`client_channels`, só com a lista de canais confirmada), com o id e o
 * número do canal na operadora quando a lista traz (#702).
 */
export interface GsClientChannelRef {
  index: number;
  name: string;
  match: string;
  operator_channel_id?: string | null | undefined;
  operator_channel_number?: string | null | undefined;
}

/** O canal na operadora do cliente (id e número na grade dele), da lista de canais confirmada (#702). */
export interface GsOperatorChannel {
  id: string | null;
  number: string | null;
}

export interface GsWatchOption {
  id: string;
  provider: string;
  /** Id da emissora na biblioteca (liga a opção aos canais do bloco `availability`). */
  provider_id?: string | null;
  channel: string | null;
  medium: GsBroadcastMedium;
  access_model: GsAccessModel;
  region: string | null;
  watch_url: string | null;
  logo: string | null;
  logo_dark: string | null;
  client_channels?: GsClientChannelRef[] | undefined;
  /** Canal da operadora que passa a opção (mesmo feed), da lista de canais confirmada (#702). */
  operator_channel?: GsOperatorChannel | null | undefined;
}

export interface GsWatchToConfirm {
  provider: string;
  provider_id?: string | null;
  medium: GsBroadcastMedium;
  access_model: GsAccessModel;
  logo: string | null;
  logo_dark: string | null;
  client_channels?: GsClientChannelRef[] | undefined;
  operator_channel?: GsOperatorChannel | null | undefined;
}

/** Canal ou streaming da biblioteca de emissoras (bloco `availability`). */
export interface GsAvailabilityLogo {
  id: string;
  name: string;
  logo: string | null;
  logo_dark: string | null;
}

export type GsPlanAccess = 'included' | 'addon';
export type GsPlatformKind = 'pay_tv_operator' | 'vmvpd' | 'telco_bundle' | 'streaming';

export interface GsPlatform {
  id: string;
  name: string;
  kind: GsPlatformKind;
  broadcaster_id: string | null;
  logo: string | null;
  logo_dark: string | null;
  /** Crédito do logo da Commons (null no acervo oficial); `text` pronto para exibir. */
  logo_credit?: { text: string; page_url: string; attribution_required: boolean } | null;
}

export interface GsAvailabilityPlan {
  id: string;
  name: string;
  access: GsPlanAccess;
  via_channels: (GsAvailabilityLogo & { access: GsPlanAccess })[];
  included_services: GsAvailabilityLogo[];
}

/** Complemento da plataforma (contratado à parte por qualquer plano), "a partir de" o menor preço. */
export interface GsPlatformAddon extends GsAvailabilityLogo {
  kind: 'service' | 'channel';
  channel: string | null;
  price_from: number | null;
  currency: string | null;
}

export interface GsPlatformAvailability {
  platform: GsPlatform;
  plans: GsAvailabilityPlan[];
  /** Ausente nas respostas antigas da API. */
  addons?: GsPlatformAddon[] | undefined;
}

/** Canal deste jogo por momento (antes, ao vivo, encerrado), com a melhor fonte. */
export interface GsMatchChannel {
  phase: 'pre' | 'live' | 'post';
  state: 'confirmed' | 'to_confirm' | 'not_confirmed';
  headline: string;
  hint: string | null;
  channels: {
    id: string;
    name: string;
    source: { publisher: string; url: string; kind: string } | null;
  }[];
}

/** Onde assistir agrupado: TV aberta, canais pagos e as plataformas ("disponível também em"). */
export interface GsAvailability {
  free_tv: GsAvailabilityLogo[];
  pay_tv_channels: GsAvailabilityLogo[];
  platforms: GsPlatformAvailability[];
  your_operator: GsPlatformAvailability | null;
  /** `to_confirm`: o canal do jogo não foi confirmado; os grupos são os dos detentores dos direitos. */
  channel_status?: 'confirmed' | 'to_confirm';
  /** Ausente nas respostas antigas da API. */
  match_channel?: GsMatchChannel | null;
}

export interface GsWhereToWatch {
  event_id: string;
  country: string;
  status: 'resolved' | 'unknown';
  message: string | null;
  options: GsWatchOption[];
  to_confirm: GsWatchToConfirm[];
  /** Ausente em respostas antigas (cópias em cache): o widget cai para a lista por mídia. */
  availability?: GsAvailability | null;
}

// ─── tema ────────────────────────────────────────────────────────────────────────────────────────

/** Header da chave publicável (a única credencial que vai para o navegador). */
export const PUBLISHABLE_KEY_HEADER = 'x-galaxie-publishable-key';

export const THEME_PRESET_IDS = ['dark', 'light', 'emerald', 'sunset'] as const;
export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

const SYSTEM_FONT = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Presets do Builder: escuro e claro na linha da demo e duas marcas genéricas. */
export const DEFAULT_THEMES: Record<ThemePresetId, WidgetTheme> = {
  dark: {
    primary: '#7c6cff',
    background: '#0b0d12',
    surface: '#131722',
    foreground: '#f3f5fa',
    mutedForeground: '#8d95a8',
    border: '#252b39',
    radius: 12,
    fontFamily: SYSTEM_FONT,
    density: 'comfortable',
    mode: 'dark',
  },
  light: {
    primary: '#5b4bff',
    background: '#f6f7fb',
    surface: '#ffffff',
    foreground: '#10131a',
    mutedForeground: '#5f6779',
    border: '#e3e6ee',
    radius: 12,
    fontFamily: SYSTEM_FONT,
    density: 'comfortable',
    mode: 'light',
  },
  emerald: {
    primary: '#12b76a',
    background: '#06140e',
    surface: '#0c2219',
    foreground: '#eafbf2',
    mutedForeground: '#86a99a',
    border: '#1a3a2c',
    radius: 6,
    fontFamily: SYSTEM_FONT,
    density: 'compact',
    mode: 'dark',
  },
  sunset: {
    primary: '#f05a28',
    background: '#fff8f3',
    surface: '#ffffff',
    foreground: '#1f1410',
    mutedForeground: '#7a6258',
    border: '#f1e1d6',
    radius: 18,
    fontFamily: SYSTEM_FONT,
    density: 'comfortable',
    mode: 'light',
  },
};

export const THEME_PRESET_LABELS: Record<ThemePresetId, Record<BuilderLocale, string>> = {
  dark: { 'pt-BR': 'Escuro', es: 'Oscuro', en: 'Dark' },
  light: { 'pt-BR': 'Claro', es: 'Claro', en: 'Light' },
  emerald: { 'pt-BR': 'Marca esmeralda', es: 'Marca esmeralda', en: 'Emerald brand' },
  sunset: { 'pt-BR': 'Marca pôr do sol', es: 'Marca atardecer', en: 'Sunset brand' },
};

/** CSS variables do widget. As chaves são estáveis: o app da operadora pode sobrescrever qualquer uma. */
export type GsCssVars = Record<`--gs-${string}`, string>;

function parseHex(color: string): [number, number, number] | null {
  const hex = color.trim().replace(/^#/, '');
  const full =
    hex.length === 3 || hex.length === 4
      ? hex
          .slice(0, 3)
          .split('')
          .map((c) => c + c)
          .join('')
      : hex.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** Opacidade de um hex `#rgba`/`#rrggbbaa` (0–1); 1 para cor opaca ou outro formato. */
function hexAlpha(color: string): number {
  const hex = color.trim().replace(/^#/, '');
  const a = hex.length === 4 ? hex[3]! + hex[3]! : hex.length === 8 ? hex.slice(6) : null;
  if (!a || !/^[0-9a-f]{2}$/i.test(a)) return 1;
  return parseInt(a, 16) / 255;
}

type Rgb = [number, number, number];

/** Luminância relativa WCAG de um RGB (0 a 255). */
function luminanceOf(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrastOf = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Cor do tema misturada sobre a de baixo quando tem transparência (`#rrggbbaa`); null quando não é hex. */
function flatten(color: string, under: Rgb): Rgb | null {
  const rgb = parseHex(color);
  const alpha = hexAlpha(color);
  return rgb && (rgb.map((v, i) => v * alpha + under[i]! * (1 - alpha)) as Rgb);
}

/**
 * Cor de estado usada como texto: a 1ª da lista com 4,5:1 sobre o cartão e o fundo do tema. O cartão manda, porque é
 * nele que o texto fica: a luminância dele diz qual lista vem primeiro (claro → tons escuros; escuro → claros) e, quando nenhuma
 * passa nos dois, vale a que passa no cartão ou, sem nenhuma, a de maior contraste nele. Cor fora do hex não entra na
 * conta; sem nenhuma, decide o modo do tema. `tint` é quanto da própria cor tinge o fundo do selo (0 a 1): com ele, o
 * texto precisa passar no fundo puro e no tingido.
 */
function stateColorFor(
  background: string,
  surface: string,
  mode: WidgetTheme['mode'],
  colors: { light: readonly string[]; dark: readonly string[] },
  tint = 0,
): string {
  const base: Rgb = mode === 'dark' ? [0, 0, 0] : [255, 255, 255];
  const page = flatten(background, base);
  const card = flatten(surface, page ?? base) ?? page;
  if (!card) return colors[mode][0]!;
  const options =
    luminanceOf(card) > 0.18 ? [...colors.light, ...colors.dark] : [...colors.dark, ...colors.light];
  const worstOn = (color: string, under: Rgb) => {
    const text = parseHex(color)!;
    const tinted = under.map((v, i) => text[i]! * tint + v * (1 - tint)) as Rgb;
    return Math.min(...[under, tinted].map((bg) => contrastOf(luminanceOf(text), luminanceOf(bg))));
  };
  return (
    options.find((o) => worstOn(o, card) >= 4.5 && worstOn(o, page ?? card) >= 4.5) ??
    options.find((o) => worstOn(o, card) >= 4.5) ??
    options.reduce((a, b) => (worstOn(b, card) > worstOn(a, card) ? b : a))
  );
}

/** Cor do aviso (#2190): texto sobre o fundo e o cartão do tema. */
export function warnColorFor(
  background: string,
  surface: string,
  mode: WidgetTheme['mode'] = 'light',
): string {
  return stateColorFor(background, surface, mode, {
    light: ['#b45309', '#92400e', '#78350f'],
    dark: ['#f59e0b', '#fbbf24', '#fde68a'],
  });
}

/** Quanto do vermelho tinge o fundo do selo do ao vivo (`.gs-badge[data-tone=live]`). */
const LIVE_BADGE_TINT = 0.12;

/** Vermelho do ao vivo (#2857): texto do ticker sobre o cartão e do selo sobre o fundo tingido pela própria cor. */
export function liveColorFor(
  background: string,
  surface: string,
  mode: WidgetTheme['mode'] = 'light',
): string {
  return stateColorFor(
    background,
    surface,
    mode,
    { light: ['#b91c1c', '#991b1b', '#7f1d1d'], dark: ['#ff6b6b', '#ff9b9b', '#ffc9c9'] },
    LIVE_BADGE_TINT,
  );
}

/**
 * Texto legível sobre a cor primária (luminância relativa WCAG). Primária com transparência
 * (`#rrggbbaa`) é misturada sobre `backdrop` (o fundo do widget) antes do cálculo.
 */
export function readableOn(color: string, backdrop?: string): string {
  const rgb = parseHex(color);
  if (!rgb) return '#ffffff';
  const alpha = hexAlpha(color);
  const under = alpha < 1 && backdrop ? parseHex(backdrop) : null;
  const mixed = under
    ? (rgb.map((v, i) => v * alpha + under[i]! * (1 - alpha)) as [number, number, number])
    : rgb;
  const [r, g, b] = mixed.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.4 ? '#0b0d12' : '#ffffff';
}

/** Converte o tema salvo nas CSS variables `--gs-*` que os widgets usam. */
export function themeToCssVars(theme: WidgetTheme): GsCssVars {
  const compact = theme.density === 'compact';
  const radius = Number.isFinite(theme.radius) ? Math.min(Math.max(theme.radius, 0), 32) : 12;
  return {
    '--gs-primary': theme.primary,
    '--gs-primary-foreground': readableOn(theme.primary, theme.background),
    '--gs-background': theme.background,
    '--gs-surface': theme.surface,
    '--gs-foreground': theme.foreground,
    '--gs-muted-foreground': theme.mutedForeground,
    '--gs-border': theme.border,
    '--gs-live': liveColorFor(theme.background, theme.surface, theme.mode),
    // cores de estado com contraste AA (#2190): aviso como texto sobre o fundo e o cartão do tema; vitória e derrota como
    // fundo de texto branco
    '--gs-warn': warnColorFor(theme.background, theme.surface, theme.mode),
    '--gs-win': '#15803d',
    '--gs-loss': '#c62828',
    '--gs-radius': `${radius}px`,
    '--gs-font-family': theme.fontFamily,
    '--gs-font-size': compact ? '13px' : '14px',
    '--gs-gap': compact ? '8px' : '12px',
    '--gs-pad': compact ? '12px' : '16px',
    '--gs-crest': compact ? '32px' : '44px',
  };
}

/** Folha de estilo dos widgets: só classes `gs-*` e as variables do tema, sem Tailwind. */
export const WIDGET_CSS = `
.gs-root{font-family:var(--gs-font-family);font-size:var(--gs-font-size);line-height:1.4;color:var(--gs-foreground);-webkit-font-smoothing:antialiased}
.gs-root[data-gs-mode=dark]{color-scheme:dark}.gs-root[data-gs-mode=light]{color-scheme:light}
/* exibição fora do site (#697, #699): a escala inteira pelo zoom (vale também para as medidas em px) e o cartão transparente */
.gs-root[data-gs-zoom]{zoom:var(--gs-screen-zoom,1)}
.gs-root[data-gs-transparent] .gs-card{background:transparent;border-color:transparent}
/* foco do controle remoto (#698): borda grossa na cor principal e leve aumento, visível a 3 metros */
.gs-root[data-gs-screen=tv] a:focus,.gs-root[data-gs-screen=tv] button:focus,.gs-root[data-gs-screen=tv] input:focus,.gs-root[data-gs-screen=tv] select:focus,.gs-root[data-gs-screen=tv] textarea:focus,.gs-root[data-gs-screen=tv] [tabindex]:focus{outline:4px solid var(--gs-primary);outline-offset:3px;transform:scale(1.04);transition:transform .12s;position:relative;z-index:1}
/* letras da TV (#697): título com 38 px e rótulos e selos com 20 px em Full HD, já com a escala de 1,7 */
.gs-root[data-gs-screen=tv] .gs-title{font-size:calc(var(--gs-font-size)*1.6);line-height:1.25}
.gs-root[data-gs-screen=tv] :is(.gs-small,.gs-meta,.gs-badge,.gs-tag,.gs-group-title,.gs-legend,.gs-line-pen,.gs-tl-marker,.gs-medal,.gs-result,.gs-thumb-badge,.gs-thumb-type,.gs-lu-formation,.gs-lu-pos,.gs-row-tag){font-size:calc(var(--gs-font-size)*.86)}
.gs-root[data-gs-screen=tv] .gs-countdown-unit small{font-size:calc(var(--gs-scale,1)*var(--gs-font-size)*.86)}
.gs-root *,.gs-root *::before,.gs-root *::after{box-sizing:border-box}
.gs-card{display:flex;flex-direction:column;gap:var(--gs-gap);padding:var(--gs-pad);background:var(--gs-surface);border:1px solid var(--gs-border);border-radius:var(--gs-radius);min-width:0}
.gs-header{display:flex;align-items:center;gap:8px;min-width:0;color:var(--gs-muted-foreground);font-size:.85em}
.gs-title{margin:0;font-size:1em;font-weight:700;color:var(--gs-foreground)}
.gs-spacer{flex:1}
.gs-grow{flex:1;min-width:0}
.gs-muted{color:var(--gs-muted-foreground)}
.gs-small{font-size:.8em}
.gs-truncate{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gs-crest{flex:none;width:var(--gs-crest);height:var(--gs-crest);object-fit:contain}
.gs-crest[data-size=sm]{width:20px;height:20px}
.gs-crest[data-size=xs]{width:16px;height:16px}
.gs-crest[data-size=lg]{width:56px;height:56px;border-radius:calc(var(--gs-radius)/1.5)}
.gs-profile{display:flex;align-items:center;gap:var(--gs-gap)}
.gs-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(64px,1fr));gap:var(--gs-gap)}
.gs-list>[data-next],.gs-list>[data-live]{box-shadow:inset 3px 0 0 var(--gs-primary)}
.gs-initials{display:inline-grid;place-items:center;border-radius:calc(var(--gs-radius)/2);background:color-mix(in srgb,var(--gs-foreground) 9%,transparent);color:var(--gs-muted-foreground);font-weight:700;font-size:.8em;letter-spacing:.02em}
.gs-initials[data-size=sm],.gs-initials[data-size=xs]{font-size:8px}
.gs-match{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:var(--gs-gap)}
.gs-team{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0;text-align:center;font-weight:600}
.gs-team[data-lost]{color:var(--gs-muted-foreground)}
.gs-team[data-won]{font-weight:800}
.gs-score{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:1.9em;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}
.gs-score[data-live]{color:var(--gs-primary)}
.gs-score small{font-size:.38em;font-weight:600;color:var(--gs-muted-foreground)}
.gs-versus{font-size:1.1em;font-weight:700;color:var(--gs-muted-foreground)}
.gs-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;color:var(--gs-muted-foreground);font-size:.85em}
.gs-badge{display:inline-flex;align-items:center;gap:6px;padding:2px 9px;border:1px solid var(--gs-border);border-radius:999px;font-size:.78em;font-weight:700;white-space:nowrap;color:var(--gs-muted-foreground)}
.gs-badge[data-tone=live]{color:var(--gs-live);border-color:color-mix(in srgb,var(--gs-live) 45%,transparent);background:color-mix(in srgb,var(--gs-live) ${LIVE_BADGE_TINT * 100}%,transparent)}
.gs-badge[data-tone=done]{color:var(--gs-foreground);background:color-mix(in srgb,var(--gs-foreground) 7%,transparent);border-color:transparent}
.gs-badge[data-tone=warn]{color:var(--gs-warn);border-color:color-mix(in srgb,var(--gs-warn) 45%,transparent)}
.gs-badge[data-tone=primary]{color:var(--gs-primary-foreground);background:var(--gs-primary);border-color:transparent}
.gs-dot{width:6px;height:6px;border-radius:50%;background:currentColor;animation:gs-pulse 1.4s ease-in-out infinite}
@keyframes gs-pulse{50%{opacity:.3}}
.gs-card[data-gs-widget=score_ticker]{padding:0;background:none;border:0;container-type:inline-size}
.gs-ticker{display:flex;align-items:stretch;min-width:0;overflow:hidden;background:var(--gs-surface);border:1px solid var(--gs-border);border-radius:var(--gs-radius);font-size:22px;line-height:1.25;font-weight:600}
@supports (font-size:clamp(16px,2cqw,44px)){.gs-ticker{font-size:calc(var(--gs-scale,1)*clamp(16px,2cqw,44px))}}
.gs-ticker[data-transparent]{background:transparent;border-color:transparent;text-shadow:0 1px 3px rgba(0,0,0,.55)}
.gs-ticker-label{flex:none;display:flex;align-items:center;gap:.4em;padding:.45em .7em;background:var(--gs-primary);color:var(--gs-primary-foreground);font-weight:800;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap;text-shadow:none}
.gs-ticker-label .gs-dot{width:.4em;height:.4em}
.gs-ticker-viewport{flex:1;min-width:0;overflow:hidden;display:flex;align-items:center}
.gs-ticker-empty{flex:1;display:flex;align-items:center;padding:.45em .7em;color:var(--gs-muted-foreground)}
.gs-ticker-track{display:flex;width:max-content}
.gs-ticker-track[data-running]{animation:gs-ticker linear infinite;will-change:transform}
.gs-ticker-viewport:hover .gs-ticker-track,.gs-ticker-viewport:focus-within .gs-ticker-track{animation-play-state:paused}
.gs-ticker-viewport:focus-visible{outline:2px solid var(--gs-primary);outline-offset:-2px}
@keyframes gs-ticker{to{transform:translateX(-50%)}}
@media (prefers-reduced-motion:reduce){.gs-ticker-track[data-running]{animation:none}.gs-ticker-viewport{overflow-x:auto}}
.gs-ticker-items{display:flex;align-items:center;gap:1.2em;margin:0;padding:.45em 1.2em .45em .7em;list-style:none;white-space:nowrap}
.gs-ticker-group{display:flex;align-items:center;gap:1.2em}
.gs-ticker-competition{display:inline-flex;align-items:center;gap:.35em;padding:.1em .45em;border-radius:calc(var(--gs-radius)/2);background:color-mix(in srgb,var(--gs-foreground) 10%,transparent);color:var(--gs-muted-foreground);font-size:.72em;font-weight:800;letter-spacing:.05em;text-transform:uppercase}
.gs-ticker-item{display:inline-flex;align-items:center;gap:.45em;font-variant-numeric:tabular-nums}
.gs-ticker-status{font-size:.72em;font-weight:800;color:var(--gs-muted-foreground)}
.gs-ticker-item[data-live] .gs-ticker-status{color:var(--gs-live)}
.gs-ticker-team{display:inline-flex;align-items:center;gap:.35em}
.gs-ticker-team[data-lost]{color:var(--gs-muted-foreground)}
.gs-ticker-score{font-weight:800}
.gs-ticker-item[data-live] .gs-ticker-score{color:var(--gs-primary)}
.gs-ticker .gs-crest{width:1.15em;height:1.15em}
.gs-ticker .gs-initials{font-size:.45em;width:2.55em;height:2.55em}
.gs-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.gs-group{display:flex;flex-direction:column;gap:4px}
.gs-group+.gs-group{margin-top:var(--gs-gap)}
.gs-group-title{display:flex;align-items:center;gap:6px;font-size:.72em;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--gs-muted-foreground)}
.gs-row{display:grid;grid-template-columns:64px 1fr;align-items:center;gap:var(--gs-gap);padding:calc(var(--gs-gap)*.7) 0;border-top:1px solid var(--gs-border)}
.gs-row:first-child{border-top:0}
/* na TV o selo cresce: a coluna alarga, também na linha clicável, e o texto mais longo quebra em vez de cobrir o escudo */
.gs-root[data-gs-screen=tv] .gs-row,.gs-root[data-gs-screen=tv] .gs-row-link{grid-template-columns:calc(var(--gs-scale,1)*112px) 1fr}
.gs-root[data-gs-screen=tv] .gs-row-status .gs-badge{white-space:normal}
.gs-row-status{display:flex;justify-content:flex-start;font-size:.85em;font-variant-numeric:tabular-nums;color:var(--gs-muted-foreground)}
.gs-row-teams{display:flex;flex-direction:column;gap:4px;min-width:0}
.gs-line{display:flex;align-items:center;gap:8px;min-width:0}
.gs-line[data-lost]{color:var(--gs-muted-foreground)}
.gs-row-meta{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;min-width:0;font-size:.75em;color:var(--gs-muted-foreground)}
.gs-row-meta>span{display:inline-flex;align-items:center;gap:4px;min-width:0}
.gs-row-meta>span+span::before{content:'·';margin-right:2px}
.gs-row-tags{display:flex;flex-wrap:wrap;gap:4px}
.gs-row-channels{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:.72em;color:var(--gs-muted-foreground)}
.gs-channel-logo{flex:none;width:44px;height:18px;object-fit:contain;object-position:left center}
.gs-row-channels .gs-row-tag{font-size:1em}
.gs-row-channels-note{font-style:italic}
.gs-row-tag{padding:1px 7px;border:1px solid var(--gs-border);border-radius:999px;font-size:.72em;color:var(--gs-muted-foreground)}
.gs-row-tag[data-tag=derby]{border-color:color-mix(in srgb,var(--gs-primary) 60%,transparent);color:var(--gs-primary);font-weight:700}
.gs-row[data-linked]{display:block;padding:0}
.gs-row-link{display:grid;grid-template-columns:64px 1fr;align-items:center;gap:var(--gs-gap);padding:calc(var(--gs-gap)*.7) 0;color:inherit;text-decoration:none;border-radius:calc(var(--gs-radius)/2);transition:background-color .15s}
.gs-row-link:hover,.gs-row-link:focus-visible{background:color-mix(in srgb,var(--gs-foreground) 5%,transparent)}
.gs-row-button{width:100%;font:inherit;text-align:start;background:none;border:0;cursor:pointer}
button.gs-link{border:0;font-family:inherit;cursor:pointer}button.gs-tile{background:transparent;font-family:inherit;cursor:pointer}
.gs-pager{display:flex;align-items:center;justify-content:center;gap:12px;margin-top:8px;font-size:.85em;color:var(--gs-muted-foreground)}.gs-pager button{border:1px solid var(--gs-border);border-radius:var(--gs-radius);background:transparent;color:var(--gs-foreground);font:inherit;padding:4px 14px;cursor:pointer}.gs-pager button[aria-disabled=true]{opacity:.4;cursor:default}
button.gs-row-link{width:100%;border:0;font:inherit;text-align:inherit;cursor:pointer;background:transparent}
button.gs-row-link:hover,button.gs-row-link:focus-visible{background:color-mix(in srgb,var(--gs-foreground) 5%,transparent)}
.gs-line-pen{font-size:.75em;font-weight:600;color:var(--gs-muted-foreground);margin-left:3px}
.gs-line-score{margin-left:auto;font-weight:700;font-variant-numeric:tabular-nums}
.gs-scroll{overflow-x:auto;margin:0 calc(var(--gs-pad)*-1);padding:0 var(--gs-pad)}
.gs-table{width:100%;color:inherit;font-size:inherit;border-collapse:collapse;font-variant-numeric:tabular-nums}
.gs-table th{padding:4px 6px;border-bottom:1px solid var(--gs-border);font-size:.75em;font-weight:700;text-align:right;color:var(--gs-muted-foreground)}
.gs-table td{padding:calc(var(--gs-gap)*.55) 6px;border-bottom:1px solid var(--gs-border);text-align:right}
.gs-table tr:last-child td{border-bottom:0}
.gs-table .gs-left{text-align:left}
.gs-table .gs-strong{font-weight:800}
.gs-linescore th[scope=row]{font-size:1em;font-weight:600;color:var(--gs-foreground);border-bottom:1px solid var(--gs-border);max-width:9em}
.gs-linescore tr:last-child th{border-bottom:0}
.gs-rank{width:28px;color:var(--gs-muted-foreground)}
.gs-rank[data-zone]{box-shadow:inset 3px 0 0 var(--gs-zone,var(--gs-primary));color:var(--gs-foreground);font-weight:700}
.gs-legend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0;padding:0;list-style:none;font-size:.75em;color:var(--gs-muted-foreground)}
.gs-legend li{display:flex;align-items:center;gap:6px}
.gs-legend-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--gs-zone,var(--gs-primary))}
.gs-form{display:inline-flex;gap:2px}
.gs-form span{width:6px;height:6px;border-radius:50%;background:var(--gs-muted-foreground)}
.gs-form span[data-r=W]{background:var(--gs-win)}.gs-form span[data-r=L]{background:var(--gs-loss)}
.gs-watch{display:flex;align-items:center;gap:var(--gs-gap);padding:calc(var(--gs-gap)*.7) 0;border-top:1px solid var(--gs-border)}
.gs-watch:first-child{border-top:0}
.gs-logo{flex:none;width:72px;height:32px;object-fit:contain;object-position:left center}
.gs-logo.gs-initials{width:72px;height:32px}
.gs-watch-text{display:flex;flex-direction:column;min-width:0;flex:1}
.gs-link{display:inline-flex;align-items:center;padding:4px 12px;border-radius:999px;background:var(--gs-primary);color:var(--gs-primary-foreground);font-size:.82em;font-weight:700;text-decoration:none;white-space:nowrap}
.gs-link:hover{filter:brightness(1.08)}
.gs-link:focus-visible,.gs-button:focus-visible{outline:2px solid var(--gs-primary);outline-offset:2px}
.gs-state{display:flex;flex-direction:column;align-items:center;gap:10px;padding:calc(var(--gs-pad)*1.2) var(--gs-pad);text-align:center;color:var(--gs-muted-foreground)}
.gs-button{appearance:none;padding:4px 14px;border:1px solid var(--gs-border);border-radius:999px;background:transparent;color:var(--gs-foreground);font:inherit;font-size:.85em;font-weight:600;cursor:pointer}
.gs-button:hover{border-color:var(--gs-primary)}
.gs-button:disabled{opacity:.4;cursor:default;border-color:var(--gs-border)}
.gs-skeleton{display:block;height:12px;border-radius:999px;background:linear-gradient(90deg,color-mix(in srgb,var(--gs-foreground) 6%,transparent) 0%,color-mix(in srgb,var(--gs-foreground) 13%,transparent) 50%,color-mix(in srgb,var(--gs-foreground) 6%,transparent) 100%);background-size:200% 100%;animation:gs-shimmer 1.3s linear infinite}
@keyframes gs-shimmer{to{background-position:-200% 0}}
@media (prefers-reduced-motion:reduce){.gs-dot,.gs-skeleton{animation:none}}
.gs-tiles{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
.gs-tile{display:flex;flex-direction:column;align-items:center;gap:6px;width:96px;padding:8px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.75);text-align:center;font-size:.8em;font-weight:600;line-height:1.2;color:var(--gs-foreground);text-decoration:none}
.gs-tile[data-to-confirm]{border-style:dashed}
a.gs-tile:hover{border-color:var(--gs-primary)}
.gs-tile .gs-logo{width:72px;height:32px;object-position:center}
.gs-cards{display:flex;flex-direction:column;gap:8px}
.gs-platform{display:flex;flex-direction:column;gap:8px;padding:calc(var(--gs-pad)*.75);border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.75);min-width:0}
.gs-platform[data-mine]{border-color:color-mix(in srgb,var(--gs-primary) 55%,transparent);background:color-mix(in srgb,var(--gs-primary) 7%,transparent)}
.gs-platform-head{display:flex;flex-wrap:wrap;align-items:center;gap:var(--gs-gap);min-width:0}
.gs-platform-head .gs-watch-text{min-width:8em}
.gs-platform-name{overflow-wrap:break-word;line-height:1.2}
.gs-plan{display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid var(--gs-border)}
.gs-plan-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-weight:600}
.gs-pill{display:inline-flex;padding:1px 8px;border-radius:999px;font-size:.72em;font-weight:700;color:#15803d;background:color-mix(in srgb,#16a34a 14%,transparent)}
.gs-pill[data-access=addon]{color:#b45309;background:color-mix(in srgb,#d97706 15%,transparent)}
.gs-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.gs-chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:3px 8px 3px 4px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)/2);font-size:.8em}
.gs-chip .gs-logo,.gs-chip .gs-logo.gs-initials{width:36px;height:20px;font-size:8px}
.gs-notice{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px dashed var(--gs-border);border-radius:calc(var(--gs-radius)*.75);background:color-mix(in srgb,var(--gs-foreground) 4%,transparent)}
.gs-notice strong{font-size:.9em}
.gs-credit{font-size:.68em;color:var(--gs-muted-foreground);text-decoration:none}
.gs-credit:hover{text-decoration:underline}
.gs-sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);border:0}
.gs-prose{margin:0;line-height:1.55;overflow-wrap:break-word}
.gs-seg{display:inline-flex;gap:2px;padding:2px;border:1px solid var(--gs-border);border-radius:999px}
.gs-seg button{appearance:none;padding:2px 10px;border:0;border-radius:999px;background:transparent;color:var(--gs-muted-foreground);font:inherit;font-size:.78em;font-weight:700;cursor:pointer}
.gs-seg button[aria-pressed=true]{background:var(--gs-primary);color:var(--gs-primary-foreground)}
.gs-seg button:focus-visible,.gs-thumb:focus-visible{outline:2px solid var(--gs-primary);outline-offset:2px}
.gs-sides{display:flex;flex-wrap:wrap;gap:var(--gs-gap)}
.gs-side{display:flex;flex-direction:column;gap:8px;flex:1 1 12em;min-width:0;padding:calc(var(--gs-pad)*.75);border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.75)}
.gs-side-head{display:flex;align-items:center;gap:8px;min-width:0;font-weight:700}
.gs-tag{display:inline-flex;padding:2px 8px;border-radius:999px;font-size:.75em;font-weight:700;color:var(--gs-primary);background:color-mix(in srgb,var(--gs-primary) 13%,transparent)}
.gs-bullets{display:flex;flex-direction:column;gap:4px;margin:0;padding-left:1.1em}
.gs-cheer{margin:0;padding-left:10px;border-left:3px solid var(--gs-primary);font-style:italic;font-weight:600}
.gs-videos{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:var(--gs-gap);margin:0;padding:0;list-style:none}
.gs-video{display:flex;flex-direction:column;gap:6px;min-width:0}
.gs-thumb{position:relative;display:block;width:100%;aspect-ratio:16/9;padding:0;border:0;border-radius:calc(var(--gs-radius)*.6);overflow:hidden;background:color-mix(in srgb,var(--gs-foreground) 8%,transparent);cursor:pointer}
.gs-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.gs-thumb-badge{position:absolute;right:6px;bottom:6px;padding:1px 6px;border-radius:4px;background:rgba(0,0,0,.75);color:#fff;font-size:.72em;font-weight:700}
.gs-thumb-type{position:absolute;left:6px;top:6px;padding:1px 6px;border-radius:4px;background:var(--gs-primary);color:var(--gs-primary-foreground);font-size:.68em;font-weight:700}
.gs-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-weight:600;font-size:.85em;line-height:1.3}
.gs-player{display:block;width:100%;min-width:200px;min-height:200px;aspect-ratio:16/9;border:0;border-radius:calc(var(--gs-radius)*.6);background:#000}
.gs-player[data-vertical]{max-width:320px;aspect-ratio:9/16;margin:0 auto}
.gs-sidelined{display:grid;gap:var(--gs-gap)}
.gs-sidelined[data-gs-sidelined=event]{grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.gs-sidelined-who{display:flex;flex-direction:column;flex:1;min-width:0;gap:2px}
.gs-sidelined>.gs-group+.gs-group{margin-top:0}
.gs-sidelined-why{font-size:.8em;color:var(--gs-muted-foreground);overflow-wrap:anywhere}
.gs-h2h{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:var(--gs-gap);text-align:center}
.gs-h2h[data-no-draws]{grid-template-columns:1fr 1fr}
.gs-stat{display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0}
.gs-stat strong{font-size:1.6em;font-weight:800;line-height:1;font-variant-numeric:tabular-nums}
.gs-bar{display:flex;height:8px;border-radius:999px;overflow:hidden;background:color-mix(in srgb,var(--gs-foreground) 8%,transparent)}
.gs-bar span{display:block;height:100%}
.gs-bar [data-part=home]{background:var(--gs-primary)}.gs-bar [data-part=draw]{background:var(--gs-muted-foreground)}.gs-bar [data-part=away]{background:color-mix(in srgb,var(--gs-foreground) 40%,transparent)}
.gs-fixture{display:flex;align-items:center;gap:var(--gs-gap);padding:calc(var(--gs-gap)*.7) 0;border-top:1px solid var(--gs-border);min-width:0}
.gs-fixture:first-child{border-top:0}
.gs-meeting{display:flex;flex:1;align-items:center;justify-content:center;gap:6px;min-width:0}
.gs-meeting strong{flex:none;font-variant-numeric:tabular-nums}
.gs-meeting [data-lost]{color:var(--gs-muted-foreground)}
.gs-meeting [data-won]{font-weight:800}
.gs-bout{display:flex;flex-direction:column;gap:2px;padding:calc(var(--gs-gap)*.5) 0;border-bottom:1px solid var(--gs-border)}
.gs-bout:last-child{border-bottom:0}
.gs-bout>.gs-meta{text-align:center}
.gs-fixture-date{flex:none;width:6.5em;font-size:.8em;color:var(--gs-muted-foreground);font-variant-numeric:tabular-nums}
.gs-result{display:inline-grid;place-items:center;flex:none;min-width:22px;height:22px;padding:0 4px;border-radius:6px;font-size:.75em;font-weight:800;color:var(--gs-background);background:var(--gs-muted-foreground)}
.gs-result[data-r=W]{color:#fff;background:var(--gs-win)}.gs-result[data-r=L]{color:#fff;background:var(--gs-loss)}
.gs-extras{display:flex;flex-direction:column;gap:6px;font-size:.85em}
.gs-incidents{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;margin:0;padding:0;list-style:none;font-size:.85em}
.gs-incidents li{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gs-incidents [data-side=away]{grid-column:2;text-align:right}.gs-incidents [data-side=home]{grid-column:1}
.gs-card-red{display:inline-block;width:8px;height:11px;margin-right:4px;border-radius:2px;background:#dc2626;vertical-align:-1px}
.gs-card-yellow{display:inline-block;width:8px;height:11px;border-radius:2px;background:#facc15;vertical-align:-1px}
.gs-leader-team{display:flex;align-items:center;gap:4px;font-size:.85em;opacity:.75;min-width:0}
.gs-tl{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.gs-tl-item{display:grid;grid-template-columns:3.2em 22px 1fr auto;align-items:start;gap:8px;padding:calc(var(--gs-gap)*.6) 0;border-top:1px solid var(--gs-border)}
.gs-tl-item:first-child,.gs-tl-marker+.gs-tl-item{border-top:0}
.gs-tl-item{padding-left:6px}
.gs-tl-item[data-key]{box-shadow:inset 3px 0 0 var(--gs-primary)}
.gs-tl-item[data-disallowed] .gs-tl-head .gs-truncate{text-decoration:line-through;opacity:.7}
.gs-tl-min{padding-top:2px;font-size:.85em;font-weight:700;font-variant-numeric:tabular-nums;color:var(--gs-muted-foreground);text-align:right}
.gs-tl-icon{display:inline-grid;place-items:center;width:22px;height:22px;border:1px solid var(--gs-border);border-radius:50%;font-size:.7em;font-weight:800;line-height:1;color:var(--gs-muted-foreground)}
.gs-tl-icon[data-icon=goal]{border-color:color-mix(in srgb,#16a34a 55%,transparent);color:#16a34a}
.gs-tl-icon[data-icon=goal]::before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
.gs-tl-icon[data-icon=own_goal]{border-color:color-mix(in srgb,#d97706 55%,transparent);color:#d97706}
.gs-tl-icon[data-icon=own_goal]::before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
.gs-tl-icon[data-icon=var]{font-size:.5em;letter-spacing:-.02em}
.gs-tl-icon[data-icon=miss]{border-color:color-mix(in srgb,var(--gs-live) 55%,transparent);color:var(--gs-live)}
.gs-tl-icon[data-icon=yellow]::before,.gs-tl-icon[data-icon=red]::before,.gs-tl-icon[data-icon=second_yellow]::before{content:'';width:8px;height:11px;border-radius:2px;background:#eab308}
.gs-tl-icon[data-icon=red]::before{background:#dc2626}
.gs-tl-icon[data-icon=second_yellow]::before{background:linear-gradient(135deg,#eab308 50%,#dc2626 50%)}
.gs-tl-body{display:flex;flex-direction:column;gap:2px;min-width:0}
.gs-tl-head{display:flex;align-items:center;gap:6px;min-width:0;font-size:.75em;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:var(--gs-muted-foreground)}
.gs-tl-who{font-weight:600;overflow-wrap:anywhere}
.gs-tl-score{padding-top:2px;font-weight:800;font-variant-numeric:tabular-nums}
.gs-tl-marker{display:flex;align-items:center;gap:8px;padding:6px 0;font-size:.72em;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--gs-muted-foreground)}
.gs-tl-marker::before,.gs-tl-marker::after{content:'';flex:1;height:1px;background:var(--gs-border)}
.gs-tl-match{display:flex;align-items:center;gap:8px;min-width:0;font-weight:700}
.gs-tl-match .gs-tl-score{padding:0 2px}
.gs-statrow{display:grid;grid-template-columns:3em 1fr 3em;align-items:center;gap:8px;font-size:.85em;font-variant-numeric:tabular-nums}
.gs-statrow>span:first-child{text-align:left}.gs-statrow>span:last-child{text-align:right}
.gs-statrow>span:nth-child(2){text-align:center;color:var(--gs-muted-foreground)}
.gs-mstats{display:flex;flex-direction:column;gap:calc(var(--gs-gap)*.75);margin:0;padding:0;list-style:none}
.gs-mstat{display:flex;flex-direction:column;gap:4px}
.gs-mstat .gs-bar{height:4px}
.gs-mstat [data-best]{font-weight:800;color:var(--gs-primary)}
.gs-mstats-teams{display:flex;justify-content:space-between;gap:var(--gs-gap);font-weight:700;font-size:.9em;min-width:0}
.gs-mstats-team{display:flex;align-items:center;gap:6px;min-width:0}
.gs-form{display:inline-flex;gap:2px}
.gs-form .gs-result{min-width:18px;height:18px;font-size:.75em}
.gs-highlight td{background:color-mix(in srgb,var(--gs-primary) 12%,transparent)}
.gs-gap td{text-align:center;color:var(--gs-muted-foreground);padding-block:0;line-height:1.2}
.gs-table abbr{text-decoration:none;cursor:help}
.gs-flag{font-size:1.1em;line-height:1}
.gs-medal{display:inline-grid;place-items:center;width:1.4em;height:1.4em;border-radius:999px;font-size:.75em;font-weight:800;color:#1a1a1a}
.gs-medal[data-medal=G]{background:#e6c24a}
.gs-medal[data-medal=S]{background:#c4c8cf}
.gs-medal[data-medal=B]{background:#cf8a52}
.gs-meta{color:var(--gs-muted-foreground);font-size:.8em}
.gs-shirt{flex:none;width:1.6em;text-align:right;font-size:.8em;font-weight:700;color:var(--gs-muted-foreground);font-variant-numeric:tabular-nums}
.gs-crest.gs-photo{border-radius:999px;object-fit:cover}
[data-gs-widget=team_squad] .gs-strong{font-weight:700}
[data-gs-widget=match_prediction] .gs-strong{font-weight:700;margin:0}
.gs-odds-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(5.5em,1fr));gap:6px}
.gs-odd{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 4px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.6);min-width:0;text-align:center}
.gs-odd strong{font-size:1.15em;font-variant-numeric:tabular-nums}
.gs-odd .gs-truncate{max-width:100%}
[data-gs-widget=match_odds] .gs-odds-notice{margin:0;font-size:.8em;color:var(--gs-muted-foreground);border-top:1px solid var(--gs-border);padding-top:6px}
.gs-prediction-odds{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--gs-gap);text-align:center}
.gs-prediction-odds[data-no-draws]{grid-template-columns:repeat(2,1fr)}
.gs-prediction-odds strong{font-size:1.4em;font-variant-numeric:tabular-nums}
.gs-compare{display:grid;grid-template-columns:2.5em 1fr 2.5em;align-items:center;gap:6px;font-size:.85em;font-variant-numeric:tabular-nums}
.gs-compare>span:last-child{text-align:right}
.gs-compare-label{grid-column:1/-1;color:var(--gs-muted-foreground);font-size:.9em}
.gs-button[data-gs-calendar=compact]{flex:none;padding:2px 8px;font-size:.72em}
.gs-countdown{display:flex;flex-direction:column;align-items:center;gap:calc(var(--gs-scale,1)*6px)}
.gs-countdown-units{display:flex;justify-content:center;gap:calc(var(--gs-scale,1)*6px)}
.gs-countdown-unit{font-size:calc(var(--gs-scale,1)*1em);display:flex;flex-direction:column;align-items:center;min-width:3.2em;padding:calc(var(--gs-scale,1)*6px) calc(var(--gs-scale,1)*4px);border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)/2);background:var(--gs-background)}
.gs-countdown-unit strong{font-size:1.6em;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums}
.gs-countdown-unit small{font-size:.7em;color:var(--gs-muted-foreground)}
[data-gs-widget=channel_guide] .gs-row{grid-template-columns:calc(var(--gs-scale,1)*64px) 1fr}
[data-gs-widget=channel_guide] .gs-group-title time,[data-gs-widget=channel_guide] .gs-row-status time{font-size:calc(var(--gs-scale,1)*1em)}
.gs-minutes{display:grid;grid-template-columns:auto 1fr 1fr;align-items:center;gap:4px 8px;font-size:.8em;font-variant-numeric:tabular-nums}
.gs-minutes>.gs-meta{white-space:nowrap}
.gs-mbar{display:flex;align-items:center;gap:4px;min-width:0}
.gs-mbar>span:first-child{display:block;height:8px;min-width:2px;border-radius:999px;background:var(--gs-primary)}
.gs-mbar[data-side=against]>span:first-child{background:color-mix(in srgb,var(--gs-foreground) 40%,transparent)}
.gs-mbar[data-side=yellow]>span:first-child{background:#eab308}.gs-mbar[data-side=red]>span:first-child{background:#dc2626}
.gs-mbar[data-zero]>span:first-child{opacity:.25}
.gs-kv{display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-top:1px solid var(--gs-border);font-size:.85em}
.gs-kv:first-child{border-top:0}.gs-kv>strong{font-variant-numeric:tabular-nums;white-space:nowrap}
.gs-transfer-dir{display:inline-grid;place-items:center;flex:none;width:22px;height:22px;border-radius:6px;font-size:.8em;font-weight:800;color:#fff;background:var(--gs-win)}
.gs-transfer-dir[data-dir=out]{background:var(--gs-loss)}
.gs-bracket{display:flex;align-items:stretch;gap:10px;overflow-x:auto;scroll-snap-type:x proximity;margin:0 calc(var(--gs-pad)*-1);padding:0 var(--gs-pad) 4px;-webkit-overflow-scrolling:touch}
.gs-bracket-round{display:flex;flex-direction:column;gap:6px;flex:0 0 min(210px,82%);min-width:0;scroll-snap-align:start}
.gs-bracket-ties{display:flex;flex-direction:column;justify-content:space-around;gap:8px;flex:1;margin:0;padding:0;list-style:none}
.gs-tie{display:flex;flex-direction:column;gap:3px;padding:6px 8px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.6);background:var(--gs-background);min-width:0}
.gs-tie[data-highlight]{border-color:color-mix(in srgb,var(--gs-primary) 60%,transparent);box-shadow:inset 3px 0 0 var(--gs-primary)}
.gs-tie[data-live]{border-color:color-mix(in srgb,var(--gs-live) 55%,transparent)}
.gs-tie-line{display:flex;align-items:center;gap:6px;min-width:0;font-size:.88em;font-weight:600}
.gs-tie-line[data-lost]{color:var(--gs-muted-foreground);font-weight:500}
.gs-tie-line[data-won]{font-weight:800}
.gs-tie-score{display:flex;align-items:baseline;gap:6px;margin-left:auto;flex:none;font-variant-numeric:tabular-nums}
.gs-tie-score small{font-size:.78em;font-weight:500;color:var(--gs-muted-foreground)}
.gs-tie-score strong{min-width:1.2em;text-align:right}
.gs-tie-meta{display:flex;flex-wrap:wrap;gap:2px 8px;font-size:.72em;color:var(--gs-muted-foreground);font-variant-numeric:tabular-nums}
.gs-bracket-list{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style:none}
.gs-seg[data-gs-rounds]{max-width:100%;overflow-x:auto;border-radius:calc(var(--gs-radius)*.75)}
.gs-seg[data-gs-rounds] button{white-space:nowrap}
.gs-derbies{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.gs-derby{display:flex;flex-direction:column;gap:6px;padding:var(--gs-gap) 0;border-top:1px solid var(--gs-border);min-width:0}
.gs-derby:first-child{border-top:0;padding-top:0}
.gs-derby-head,.gs-derby-match{display:flex;align-items:center;gap:8px;min-width:0}
.gs-derby-history{display:flex;flex-direction:column;gap:4px}
.gs-intensity{flex:none;display:inline-flex;gap:3px}
.gs-intensity span{width:6px;height:6px;border-radius:999px;background:color-mix(in srgb,var(--gs-foreground) 15%,transparent)}
.gs-intensity span[data-on]{background:var(--gs-primary)}
.gs-shop{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--gs-gap)}
.gs-shop-col{display:flex;flex-direction:column;gap:8px;min-width:0}
.gs-shop-list{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style:none}
.gs-shop-item{display:flex;align-items:center;gap:10px;min-width:0}
.gs-shop-img{flex:none;width:48px;height:48px;border-radius:calc(var(--gs-radius)*.5);object-fit:contain;background:var(--gs-surface)}
.gs-shop-info{display:flex;flex-direction:column;flex:1;min-width:0}
.gs-shop-item .gs-button{flex:none;text-decoration:none}
.gs-shop-note{margin:var(--gs-gap) 0 0;font-size:.72em;color:var(--gs-muted-foreground)}
.gs-chat{display:flex;flex-direction:column;gap:var(--gs-gap);min-height:0}
.gs-chat-log{display:flex;flex-direction:column;gap:6px;overflow-y:auto;min-height:120px;overscroll-behavior:contain}
.gs-chat-list{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.gs-chat-msg{display:flex;gap:8px;align-items:flex-start;min-width:0}
.gs-chat-msg[data-gs-held]{opacity:.7}
.gs-chat-avatar{flex:none;width:24px;height:24px;border-radius:999px;object-fit:cover;background:var(--gs-border)}
.gs-chat-body{min-width:0;overflow-wrap:anywhere}
.gs-chat-author{font-weight:600;margin-right:6px}
.gs-chat-game{display:flex;gap:8px;align-items:center;padding:6px 8px;border-radius:calc(var(--gs-radius)/1.5);background:var(--gs-background);font-size:.85em}
.gs-chat-game[data-gs-cancelled] .gs-chat-body{text-decoration:line-through}
.gs-chat-sponsor{display:flex;align-items:center;gap:8px;padding:6px 8px;border-left:3px solid var(--gs-chat-brand,var(--gs-primary));background:var(--gs-background);font-size:.85em}
.gs-chat-sponsor a{display:inline-flex;align-items:center;gap:6px;color:inherit;text-decoration:none}
.gs-chat-sponsor a:focus-visible{outline:2px solid var(--gs-primary);outline-offset:2px}
.gs-chat-sponsor img{max-height:24px;max-width:96px;object-fit:contain}
.gs-chat-sponsor-msg{border-left-color:var(--gs-chat-brand,var(--gs-primary))}
.gs-chat-pinned{display:flex;gap:6px;padding:6px 8px;border-left:3px solid var(--gs-primary);background:var(--gs-background);font-size:.85em}
.gs-chat-form{display:flex;gap:8px;align-items:flex-end}
.gs-chat-input{flex:1;min-width:0;resize:none;padding:6px 10px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)/1.5);background:var(--gs-background);color:var(--gs-foreground);font:inherit}
.gs-chat-reactions{display:flex;flex-wrap:wrap;gap:4px}
.gs-chat-reaction{appearance:none;display:inline-flex;gap:4px;align-items:center;padding:2px 8px;border:1px solid var(--gs-border);border-radius:999px;background:transparent;color:var(--gs-foreground);font:inherit;font-size:.85em;cursor:pointer}
.gs-chat-reaction:disabled{cursor:default;opacity:.6}
.gs-chat-tv{display:flex;flex-direction:column;gap:var(--gs-gap);padding:var(--gs-tv-safe,5vh 5vw);box-sizing:border-box;font-size:clamp(20px,1.5vw,32px);line-height:1.35}
.gs-chat-tv .gs-chat-log{overflow:hidden}
.gs-chat-tv .gs-chat-avatar{width:1.4em;height:1.4em}
.gs-root .gs-chat-tv .gs-small{font-size:.8em}
.gs-chat-reaction[data-gs-static]{cursor:default}
.gs-chat-join{display:flex;align-items:center;gap:var(--gs-gap);margin:0}
.gs-chat-join svg{flex:none;width:clamp(96px,8vw,160px);height:auto;border-radius:calc(var(--gs-radius)/1.5)}
.gs-chat-join figcaption{font-weight:600}
.gs-chat-poll{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)/1.5);background:var(--gs-background);font-size:.9em}
.gs-chat-poll-q{font-weight:600}
.gs-chat-poll-options{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none;max-height:180px;overflow-y:auto}
.gs-chat-poll-option{appearance:none;width:100%;text-align:start;padding:4px 10px;border:1px solid var(--gs-border);border-radius:999px;background:transparent;color:var(--gs-foreground);font:inherit;cursor:pointer}
.gs-chat-poll-option:focus-visible{outline:2px solid var(--gs-primary);outline-offset:1px}
.gs-chat-poll-option:disabled{cursor:default;opacity:.6}
.gs-chat-poll-result{display:flex;flex-direction:column;gap:2px}
.gs-chat-poll-row{display:flex;justify-content:space-between;gap:8px}
.gs-chat-poll-result[data-gs-mine] .gs-chat-poll-row{font-weight:600}
.gs-chat-poll-bar{height:6px;border-radius:999px;background:var(--gs-border);overflow:hidden}
.gs-chat-poll-fill{height:100%;background:var(--gs-primary)}
.gs-chat-note{margin:0;font-size:.8em;color:var(--gs-muted-foreground)}
.gs-chat-error{margin:0;font-size:.8em;color:var(--gs-danger,#d33)}
.gs-chat-guidelines{margin:0;padding:.75em;border:1px solid var(--gs-border,#ddd);border-radius:.5em;font-size:.85em;max-height:18em;overflow:auto}
.gs-chat-guidelines h3{margin:0 0 .4em;font-size:1em}
.gs-chat-report{margin-left:.4em;padding:0;border:0;background:none;color:inherit;font:inherit;font-size:.75em;text-decoration:underline;opacity:.7;cursor:pointer}
.gs-chat-report-form{display:flex;flex-wrap:wrap;gap:.4em;align-items:center;margin:.3em 0 0;font-size:.8em}
.gs-chat-guidelines p{margin:.3em 0}
.gs-com-post{display:flex;flex-direction:column;gap:6px;padding:8px 0;border-bottom:1px solid var(--gs-border)}
.gs-com-post[data-gs-held]{opacity:.7}
.gs-com-text{display:block;white-space:pre-wrap}
.gs-com-photo{display:block;max-width:100%;max-height:320px;margin-top:6px;border-radius:calc(var(--gs-radius)/1.5);object-fit:contain}
.gs-com-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding-left:32px}
.gs-com-actions .gs-chat-reaction[aria-pressed=true]{border-color:var(--gs-primary);color:var(--gs-primary)}
.gs-com-comments{display:flex;flex-direction:column;gap:6px;padding-left:32px}
.gs-com-terms{white-space:pre-wrap}
.gs-chat-guidelines ul{margin:.3em 0;padding-left:1.2em}
.gs-ach-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.gs-profile-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:6px 0;border-bottom:1px solid var(--gs-border)}
.gs-profile-row:last-child{border-bottom:0}
.gs-profile-opts{display:flex;flex-wrap:wrap;gap:6px}
.gs-profile-opts button[aria-checked=true]{border-color:var(--gs-primary);color:var(--gs-primary)}
.gs-profile-opts button:disabled,.gs-profile-opts button[aria-disabled="true"]{opacity:.5;cursor:not-allowed}
.gs-ach-family{margin:calc(var(--gs-gap)*.6) 0 6px;font-size:.78em;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--gs-muted-foreground)}
.gs-ach-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:0;padding:0;list-style:none}
.gs-ach-item{appearance:none;display:flex;flex-direction:column;gap:6px;width:100%;min-height:100%;padding:10px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.75);background:var(--gs-surface);color:var(--gs-foreground);font:inherit;text-align:left;cursor:pointer;transition:border-color .2s cubic-bezier(.22,1,.36,1)}
.gs-ach-item:hover{border-color:var(--gs-primary)}
.gs-ach-item:focus-visible{outline:2px solid var(--gs-primary);outline-offset:2px}
.gs-ach-item[data-locked]{color:var(--gs-muted-foreground)}
.gs-ach-medal{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:999px;border:3px solid var(--gs-ach-color,var(--gs-border));background:color-mix(in srgb,var(--gs-ach-color,var(--gs-border)) 18%,transparent);font-size:.8em;font-weight:800;color:var(--gs-foreground)}
.gs-ach-item[data-locked] .gs-ach-medal{border-style:dashed;background:transparent;color:var(--gs-muted-foreground)}
.gs-ach-name{font-weight:700;font-size:.9em;line-height:1.25}
.gs-ach-bar{display:block;height:6px;border-radius:999px;background:color-mix(in srgb,var(--gs-foreground) 10%,transparent);overflow:hidden}
.gs-ach-bar>span{display:block;height:100%;border-radius:inherit;background:var(--gs-ach-color,var(--gs-primary))}
.gs-ach-detail{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--gs-border);border-radius:calc(var(--gs-radius)*.75);background:var(--gs-surface)}
.gs-ach-steps{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none;font-size:.85em}
.gs-ach-steps li[data-done]{font-weight:700}
.gs-ach-earners{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.gs-ach-toast{padding:8px 12px;border-radius:calc(var(--gs-radius)*.75);background:var(--gs-primary);color:var(--gs-primary-foreground);font-weight:700;font-size:.85em;animation:gs-ach-in .2s cubic-bezier(.22,1,.36,1)}
.gs-rank-row{display:grid;grid-template-columns:2.5em 1fr auto;align-items:center;gap:8px;padding:6px 8px;border-radius:calc(var(--gs-radius)/2);font-variant-numeric:tabular-nums}
.gs-rank-row[data-me]{background:color-mix(in srgb,var(--gs-primary) 14%,transparent);font-weight:700}
.gs-rank-pos{color:var(--gs-muted-foreground);font-weight:700}
.gs-album-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px;margin:0;padding:0;list-style:none}
.gs-album-card{appearance:none;position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;width:100%;aspect-ratio:3/4;padding:8px;border:2px solid var(--gs-ach-color,var(--gs-border));border-radius:calc(var(--gs-radius)*.6);background:radial-gradient(circle at 50% 30%,color-mix(in srgb,var(--gs-ach-color,var(--gs-primary)) 35%,transparent),transparent 65%),linear-gradient(160deg,#151a3a,#0b1020);color:#fff;font:inherit;font-size:.72em;text-align:left;cursor:pointer;overflow:hidden;transition:border-color .2s cubic-bezier(.22,1,.36,1)}
.gs-album-card:focus-visible{outline:2px solid var(--gs-primary);outline-offset:2px}
.gs-album-card[data-missing]{border-style:dashed;background:var(--gs-surface);color:var(--gs-muted-foreground)}
.gs-album-card strong{font-size:1.05em;line-height:1.2}
.gs-album-card[data-art]{background:#0b1020}
.gs-album-card[data-art]>strong,.gs-album-card[data-art]>span:not(.gs-album-copies){position:relative;text-shadow:0 1px 3px rgba(0,0,0,.85)}
.gs-album-art{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none}
.gs-album-card[data-art]::after{content:"";position:absolute;inset:0;background:linear-gradient(transparent 55%,rgba(0,0,0,.7));pointer-events:none}
.gs-album-card[data-art]>strong,.gs-album-card[data-art]>span,.gs-album-card[data-art]>.gs-album-copies{z-index:1}
.gs-album-detail-art{display:block;width:100%;max-width:300px;aspect-ratio:3/4;margin:0 auto 8px;border:2px solid var(--gs-ach-color,var(--gs-border));border-radius:calc(var(--gs-radius)*.6);object-fit:cover}
.gs-card-frame{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.gs-card-plate{fill:#23262B;fill-opacity:.6}
.gs-album-card[data-frame]{border:0;border-radius:0;padding:10% 8% 7%}
.gs-album-card[data-frame]::after{content:none}
.gs-album-card[data-frame]>.gs-card-frame{z-index:0}
.gs-album-card[data-frame]>strong,.gs-album-card[data-frame]>span:not(.gs-album-copies){position:relative;z-index:1}
.gs-album-card[data-frame]>.gs-album-copies{z-index:1;top:7%;right:auto;left:7%}
.gs-album-card[data-frame][data-art]>strong,.gs-album-card[data-frame][data-art]>span:not(.gs-album-copies){text-shadow:0 1px 2px rgba(0,0,0,.6)}
.gs-album-card[data-frame="legendary"]{box-shadow:0 0 10px color-mix(in srgb,var(--gs-card-legendary-2,#B98CFF) 55%,transparent)}
.gs-album-card[data-frame="historic"]{box-shadow:0 0 8px color-mix(in srgb,var(--gs-card-historic,#D08A1B) 40%,transparent)}
.gs-album-detail-card{position:relative;width:100%;max-width:300px;aspect-ratio:3/4;margin:0 auto 8px}
.gs-album-detail-card>.gs-album-detail-art{border:0;border-radius:0;margin:0;height:100%}
.gs-album-copies{position:absolute;top:6px;right:6px;padding:0 6px;border-radius:999px;background:rgba(0,0,0,.45);font-weight:700}
@media (prefers-reduced-motion:reduce){.gs-album-card{transition:none}}
@keyframes gs-ach-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.gs-ach-toast{animation:none}.gs-ach-item{transition:none}}
`;

// ─── textos ──────────────────────────────────────────────────────────────────────────────────────

export interface WidgetTexts {
  status: Record<GsEventStatus, string>;
  loading: string;
  error: string;
  notFound: string;
  missingKey: string;
  invalidKey: string;
  forbidden: string;
  /** Recursos do torcedor (token `gft_`, #1020). */
  fan: {
    signIn: string;
    signInAction: string;
    readOnly: string;
    restricted: string;
    /** Adolescente sem a autorização do responsável (`needs_guardian`) e sem o pedido ligado no site (#1909). */
    needsGuardian: string;
    expired: string;
    /** Comprovação de idade feita pela Galaxie (#1109): aviso de biometria, consentimento e estados. */
    ageCheck: {
      title: string;
      /** Aviso v2 (#1855): quem oferece (`{client}`), onde, o que fica e o que é apagado. */
      notice: string;
      noticeFace: string;
      noticeKeep: string;
      noticeOptional: string;
      /** Só com o caminho do documento ligado (#1842). */
      noticeDocument: string;
      noticeWithout: string;
      /** Antes do link da política de privacidade do cliente; sem a URL, o item não aparece. */
      noticeRights: string;
      noticePrivacyLink: string;
      /** `{client}` quando a API não diz o nome. */
      clientFallback: string;
      consent: string;
      start: string;
      starting: string;
      pending: string;
      waiting: string;
      check: string;
      review: string;
      failed: string;
      retry: string;
      limit: string;
      error: string;
      /** Caminho só por documento, sem rosto (#1842). */
      documentTitle: string;
      documentNotice: string;
      documentStart: string;
      /** Desligada no país do torcedor (#1857): a comprovação é a do site. */
      notInCountry: string;
    };
    /**
     * Pedido de autorização ao responsável pelo fluxo da Galaxie (#1108, aviso ao adolescente do #1113): só com a
     * prop `guardianRequest` ligada. Linguagem para quem tem de 13 a 17 anos.
     */
    guardianRequest: {
      title: string;
      notice: string;
      noticeEmail: string;
      noticeKeep: string;
      noticeLimits: string;
      noticeCancel: string;
      emailLabel: string;
      /** Quando a ficha do país pede para ouvir o menor (`hearMinor`). */
      voiceQuestion: string;
      voiceYes: string;
      voiceUnsure: string;
      voiceHint: string;
      send: string;
      sending: string;
      /** `{date}`: até quando o link vale. */
      pending: string;
      otherEmail: string;
      /** `{date}`: quando pode pedir de novo. */
      denied: string;
      invalidEmail: string;
      voiceRequired: string;
      limit: string;
      /** O responsável já autorizou (o widget relê a sessão; o que ele não liberou segue fechado). */
      alreadyGranted: string;
      error: string;
      /** O próprio adolescente cancela a autorização (#1112, #1909): link, confirmação e resultado. */
      revoke: string;
      revokeConfirm: string;
      revokeYes: string;
      revokeNo: string;
      revoked: string;
    };
  };
  retry: string;
  /** Páginas da lista na TV (#697). */
  previousPage: string;
  nextPage: string;
  /** Rótulo da paginação e da posição, ex.: "Página {page} de {pages}". */
  pagination: string;
  pageOf: string;
  versus: string;
  penalties: string;
  emptyLive: string;
  emptyDay: string;
  emptyStandings: string;
  emptyWatch: string;
  liveNow: string;
  todayGames: string;
  games: string;
  results: string;
  tomorrowGames: string;
  yesterdayGames: string;
  upcomingGames: string;
  todayResults: string;
  yesterdayResults: string;
  referee: string;
  derby: string;
  standings: string;
  whereToWatch: string;
  toConfirm: string;
  watch: string;
  updated: string;
  columns: {
    team: string;
    points: string;
    played: string;
    won: string;
    drawn: string;
    lost: string;
    goalDiff: string;
  };
  /** Nome por extenso das siglas do cabeçalho da classificação, para o `<abbr>` e o leitor de tela (#2202). */
  /**
   * Nome por extenso de cada coluna da tabela, para o `<abbr title>` e o leitor de tela. Pró, contra e saldo
   * por unidade do placar.
   */
  columnTitles: {
    rank: string;
    points: string;
    played: string;
    won: string;
    drawn: string;
    lost: string;
    otLosses: string;
    bonusPoints: string;
    percentage: string;
    winPct: string;
    ratio: string;
    gamesBehind: string;
    units: Record<SportScoreUnit, { for: string; against: string; diff: string }>;
  };
  /** Linha das reticências antes do time destacado que ficou abaixo do corte. */
  standingsGap: string;
  /** Legenda da tabela pelo código da regra (`config/rules`); código desconhecido vira texto. */
  zones: Record<string, string>;
  media: Record<GsBroadcastMedium, string>;
  access: Record<GsAccessModel, string>;
  /** Onde assistir agrupado (bloco `availability`). */
  watchGroups: {
    freeTv: string;
    payTv: string;
    alsoOn: string;
    included: string;
    addon: string;
    includedServices: string;
    /** "Disponível como complemento" (contratado à parte). */
    addonsAvailable: string;
    /** "a partir de {price}". */
    priceFrom: string;
    /** Complemento de preço 0 (grátis). */
    free: string;
    yourOperator: string;
    notInYourOperator: string;
    toConfirmTitle: string;
    toConfirmHint: string;
    /** Sem a frase "sai mais perto da partida" (ao vivo). */
    toConfirmLiveHint: string;
    notConfirmedTitle: string;
    /** "Passa em {channels}", "Ao vivo em {channels}", "Transmitido por {channels}". */
    confirmedPre: string;
    confirmedLive: string;
    confirmedPost: string;
    /** "Fonte: {publisher}". */
    confirmedSource: string;
    kind: Record<GsPlatformKind, string>;
  };
  /** Contexto de IA: cenário antes do jogo e resumo depois. */
  /**
   * Contexto de IA: as palavras do jogo (coletivos) e, em `race` e `fight`, as da corrida (F1) e da luta
   * (MMA). `contextTexts` escolhe pelo esporte.
   */
  context: ContextWords & { race: ContextWords; fight: ContextWords };
  /** O que está em jogo: stakes, tags do torcedor e o grito da torcida. */
  stakes: { title: string; empty: string; cheer: string; derby: string };
  /** Estatísticas do jogo (`/v1/events/{id}/stats`). */
  matchStats: { title: string; empty: string; notStarted: string };
  /** Vídeos do jogo (conteúdo relacionado). "Assistir: {title}". */
  videos: { title: string; empty: string; play: string; close: string };
  /** Confronto direto. "{n} jogos desde {year}", "Histórico geral: {n} jogos". */
  h2h: {
    title: string;
    wins: string;
    draws: string;
    since: string;
    played: string;
    allTime: string;
    recent: string;
    empty: string;
  };
  /** Contagem regressiva para o jogo: "Começa em", "Vai começar" e as unidades (dias, horas…). */
  countdown: { startsIn: string; starting: string; units: { d: string; h: string; m: string; s: string } };
  /** Agenda do time: próximos jogos e últimos resultados (V/E/D). */
  schedule: {
    title: string;
    next: string;
    recent: string;
    empty: string;
    home: string;
    away: string;
    result: { W: string; D: string; L: string };
  };
  /** Jogos do campeonato (#2552): rodadas ou dias, aberto na rodada da data corrente. */
  fixtures: {
    title: string;
    previous: string;
    next: string;
    current: string;
    empty: string;
    emptyRound: string;
    /** Navegação quando agrupado por dia. */
    previousDay: string;
    nextDay: string;
  };
  /** Screen que navega (#2545): voltar do detalhe do jogo para a lista. */
  screen: {
    back: string;
    /** Rótulos das abas dos modelos prontos de Screen (#2537). */
    tabs: Record<
      | 'round'
      | 'table'
      | 'leaders'
      | 'bracket'
      | 'live'
      | 'stats'
      | 'lineups'
      | 'preview'
      | 'schedule'
      | 'squad',
      string
    >;
  };
  /** Cartão do time: escudo, forma recente, próximo jogo e campeonatos. */
  teamCard: {
    title: string;
    form: string;
    next: string;
    live: string;
    competitions: string;
    noNext: string;
  };
  /** Estatísticas do time na temporada (#893). "{n} jogos", "{x} por jogo". */
  teamStats: {
    title: string;
    summary: string;
    played: string;
    won: string;
    drawn: string;
    lost: string;
    goalsFor: string;
    goalsAgainst: string;
    perGame: string;
    form: string;
    homeAway: string;
    home: string;
    away: string;
    cleanSheets: string;
    failedToScore: string;
    goalsByMinute: string;
    scored: string;
    conceded: string;
    /** "{from}–{to}'" */
    minuteRange: string;
    unknownMinute: string;
    highlights: string;
    winStreak: string;
    drawStreak: string;
    lossStreak: string;
    biggestWin: string;
    biggestLoss: string;
    penalties: string;
    /** "{scored} de {total}" */
    penaltiesScored: string;
    formations: string;
    /** "{n} jogos" */
    games: string;
    cards: string;
    yellow: string;
    red: string;
    updated: string;
    empty: string;
  };
  /** Campos opcionais ligados no Builder (placar, tabela, agenda…). */
  extra: {
    referee: string;
    /** "1º T {home}–{away}". */
    halftime: string;
    /** "Agregado {home}–{away}". */
    aggregate: string;
    /** "Hora local: {time}". */
    venueTime: string;
    addToCalendar: string;
    /** Rótulo curto do botão nas linhas de jogo (o completo fica no aria-label). */
    calendarShort: string;
    ownGoal: string;
    penalty: string;
    possession: string;
    shots: string;
    onTarget: string;
    formation: string;
    goalsFor: string;
    goalsAgainst: string;
    form: string;
    percentage: string;
    leader: string;
    decisive: string;
    /** "{rank}º · {competition}". */
    position: string;
    /** "Escrito às {time}". */
    writtenAt: string;
    intensity: string;
  };
  /** Termos dos outros esportes (épico #731): parciais, colunas da tabela por unidade do placar. */
  sport: {
    /** Rótulo curto de cada parcial; `{n}` = número. q: quarto; s: set; h: tempo; p: período; i: entrada. */
    period: { q: string; s: string; h: string; p: string; i: string; ot: string; so: string; extra: string };
    /** Coluna do total na tabela de parciais. */
    total: string;
    /** Pró, contra e saldo pela unidade do placar (os gols usam `extra.goalsFor` e `columns.goalDiff`). */
    units: Record<'points' | 'runs' | 'sets', { for: string; against: string; diff: string }>;
    /** Derrotas na prorrogação ou nos pênaltis (hóquei). */
    otLosses: string;
    /** Pontos bônus (rúgbi). */
    bonusPoints: string;
    /** Aproveitamento por vitórias (basquete, beisebol, futebol americano). */
    winPct: string;
    /** Percentual da AFL (pontos pró ÷ contra × 100). */
    ratio: string;
    /** Beisebol: corridas, rebatidas e erros (R/H/E) no placar por entradas. */
    rhe: { r: string; h: string; e: string };
    /** Beisebol: jogos atrás do líder (GB). */
    gamesBehind: string;
  };
  /** Corridas (F1): resultado, fim de semana, classificação, calendário e perfil do piloto. */
  racing: {
    result: string;
    weekend: string;
    calendar: string;
    position: string;
    driver: string;
    team: string;
    time: string;
    grid: string;
    laps: string;
    pits: string;
    fastestLap: string;
    points: string;
    wins: string;
    podiums: string;
    poles: string;
    races: string;
    titles: string;
    drivers: string;
    constructors: string;
    empty: string;
    emptyCalendar: string;
    /** "Venceu: {name}". */
    winner: string;
    /** "{n}º no campeonato". */
    championship: string;
    /** "Temporada {year}". */
    season: string;
    career: string;
    bestFinish: string;
    next: string;
  };
  /** MMA: card do evento, resultado da luta, calendário e perfil do lutador. */
  fights: {
    card: string;
    mainEvent: string;
    segments: Record<'main_card' | 'prelims' | 'early_prelims', string>;
    /** "R{round} · {time}". */
    roundTime: string;
    /** "Cartões: {cards}". */
    scorecards: string;
    record: string;
    lastFights: string;
    upcoming: string;
    empty: string;
    emptyCalendar: string;
    /** "{w}-{l}-{d}" vitórias, derrotas, empates. */
    recordValue: string;
    win: string;
    loss: string;
    draw: string;
    /** "vs. {name}". */
    versus: string;
  };
  /** Lance a lance (`match_timeline`): tipos de lance, marcos do jogo e estados. */
  timeline: {
    title: string;
    kinds: Record<
      | 'goal'
      | 'own_goal'
      | 'penalty_goal'
      | 'penalty_missed'
      | 'yellow_card'
      | 'second_yellow'
      | 'red_card'
      | 'substitution'
      | 'var'
      | 'shootout_scored'
      | 'shootout_missed'
      | 'touchdown'
      | 'field_goal'
      | 'safety'
      | 'behind'
      | 'penalty'
      | 'other',
      string
    >;
    markers: Record<GsTimelineMarkerKind, string>;
    /** Revisões do VAR pelo texto do fornecedor em minúsculas ("goal cancelled" → "Gol anulado"). */
    var: Record<string, string>;
    /** VAR sem texto conhecido. */
    varReview: string;
    /** Selo do gol anulado pelo VAR. */
    disallowed: string;
    /** "Assistência: {name}". */
    assist: string;
    playerIn: string;
    playerOut: string;
    empty: string;
    notStarted: string;
  };
  /** Hipismo: resultados, ranking, calendário e perfis do cavaleiro e do cavalo. */
  equestrian: {
    results: string;
    ranking: string;
    calendar: string;
    rider: string;
    horse: string;
    combination: string;
    faults: string;
    time: string;
    prize: string;
    points: string;
    starts: string;
    wins: string;
    podiums: string;
    horses: string;
    riders: string;
    recent: string;
    pedigree: string;
    sire: string;
    dam: string;
    damSire: string;
    /** "{age} anos". */
    age: string;
    gender: Record<'mare' | 'stallion' | 'gelding' | 'male', string>;
    grandPrix: string;
    empty: string;
    emptyCalendar: string;
    emptyRanking: string;
  };
  /** Artilharia e líderes do campeonato (#828). */
  /** Palpite do jogo: chances, quem deve vencer, linha de gols e comparação. "{team} vence", "{line}". */
  prediction: {
    title: string;
    home: string;
    draw: string;
    away: string;
    /** "{team} vence" / "{team} vence ou empata". */
    wins: string;
    winsOrDraws: string;
    /** Sem favorito apontado. */
    open: string;
    /** "Mais de {line} gols" / "Menos de {line} gols" (no jogo). */
    over: string;
    under: string;
    /** "{team}: mais de {line} gols". */
    teamOver: string;
    teamUnder: string;
    goals: string;
    comparisonTitle: string;
    comparison: Record<GsPredictionComparisonKey, string>;
    probabilities: string;
    /** Aviso de que é um palpite estatístico. */
    note: string;
    empty: string;
    updatedAt: string;
  };
  /** Odds do jogo (consenso entre as casas). "{n} casas", "{line}". */
  odds: {
    title: string;
    markets: Record<'match_winner' | 'double_chance' | 'goals_over_under' | 'both_teams_score', string>;
    home: string;
    draw: string;
    away: string;
    homeDraw: string;
    homeAway: string;
    drawAway: string;
    over: string;
    under: string;
    yes: string;
    no: string;
    /** "Maior {odd}". */
    best: string;
    /** "Média de {n} casas" (plural), no título do mercado quando todas as seleções têm a mesma conta. */
    bookmakers: PluralText;
    /** "{n} casas" (plural), em cada seleção quando as contas do mercado diferem. */
    bookmakersShort: PluralText;
    /** Aviso de jogo responsável. */
    notice: string;
    empty: string;
    updatedAt: string;
  };
  leaders: {
    goals: string;
    assists: string;
    cards: string;
    /** Cabeçalho da coluna do número (gols, assistências). */
    goalsCol: string;
    assistsCol: string;
    player: string;
    team: string;
    /** Abreviação de jogos na coluna. */
    appearances: string;
    appearancesLong: string;
    yellow: string;
    red: string;
    empty: string;
    /** Rodapé com a data da última atualização dos números. */
    updatedAt: string;
  };
  /** Olimpíadas e Pan: quadro de medalhas, o dia do país, programação, atletas e histórico. */
  olympics: {
    medals: string;
    /** "{country} hoje". */
    today: string;
    schedule: string;
    /** "Atletas · {country}". */
    athletes: string;
    history: string;
    edition: string;
    country: string;
    gold: string;
    silver: string;
    bronze: string;
    total: string;
    medalEvent: string;
    medalsToday: string;
    /** "Nenhuma prova de {country} neste dia." */
    noUnits: string;
    emptySchedule: string;
    noAthletes: string;
    withheld: string;
    /** "Soma de {n} edições". */
    totals: string;
  };
  /** Desfalques: lesionados, suspensos e dúvidas (#830). */
  sidelined: {
    title: string;
    out: string;
    doubtful: string;
    category: Record<'injury' | 'suspension' | 'illness' | 'other', string>;
    /** "Volta prevista: {date}". */
    until: string;
    noReturn: string;
    /** "Desde {date}". */
    since: string;
    empty: string;
    /** O fornecedor ainda não publicou a lista e não há histórico dos elencos. */
    unknown: string;
    /** Sem jogo nem time escolhido. */
    pick: string;
  };
  /** Elenco do time (#825): grupos por posição e os técnicos. "{age} anos", "{n} jogadores". */
  squad: {
    title: string;
    /** Pela posição do fornecedor (`SQUAD_POSITIONS`). */
    positions: Record<string, string>;
    others: string;
    coaches: string;
    age: string;
    players: string;
    season: string;
    number: string;
    empty: string;
  };
  /** Ficha do jogador (futebol): números da temporada, clubes, temporadas, títulos e transferências. */
  player: {
    /** "Temporada {year}". */
    season: string;
    appearances: string;
    goals: string;
    assists: string;
    minutes: string;
    yellow: string;
    red: string;
    rating: string;
    clubs: string;
    seasons: string;
    trophies: string;
    transfers: string;
    current: string;
    coach: string;
    /** "{age} anos". */
    age: string;
    /** "{n} jogo(s)", com singular e plural (`pluralText`); técnico mostra só os jogos. */
    apps: PluralText;
    /** "{n} gol(s)", com singular e plural (`pluralText`); vem depois dos jogos na linha do clube e da temporada. */
    goalsCount: PluralText;
    /** "e mais {count}". */
    more: string;
    empty: string;
    positions: Record<'Goalkeeper' | 'Defender' | 'Midfielder' | 'Attacker', string>;
    places: Record<string, string>;
    transferTypes: Record<string, string>;
  };
  /** Vai e vem do mercado: contratações e saídas de um time ou de um campeonato. */
  transfers: {
    title: string;
    /** "Mercado · {name}". */
    titleOf: string;
    arrivals: string;
    departures: string;
    /** Rótulo curto de quem chegou e de quem saiu (o completo vai no aria-label). */
    in: string;
    out: string;
    /** "de {club}" / "para {club}". */
    from: string;
    to: string;
    kind: Record<'loan' | 'loan_return' | 'free' | 'fee' | 'transfer', string>;
    empty: string;
    /** Sem time nem campeonato escolhido. */
    pick: string;
  };
  /** Chaveamento do mata-mata. */
  bracket: {
    title: string;
    empty: string;
    /** Rótulo da escolha de fase no modo fase por fase. */
    rounds: string;
    aggregate: string;
    /** "Ida", "Volta" (ida e volta) e "Jogo {n}" (série). */
    firstLeg: string;
    secondLeg: string;
    game: string;
    /** Vitórias na série ("Série 3–1"). */
    series: string;
    /** Abreviação dos pênaltis, depois do número ("(4 pên.)"). */
    penaltiesShort: string;
    tbd: string;
    /** Quem avançou (leitor de tela). */
    advanced: string;
  };
  /** Grade de esportes nos canais do cliente (operadoras e streamings). */
  channelGuide: {
    /** Título de hoje ("Hoje nos seus canais"). */
    today: string;
    tomorrow: string;
    /** Título de outro dia: "{date} nos seus canais". */
    day: string;
    empty: string;
    noList: string;
    /** Rótulo da lista de canais de um jogo (leitor de tela). */
    channels: string;
  };
  /** Shopping no site do cliente (`/v1/widgets/{id}/shop`, #925). */
  shop: {
    title: string;
    /** "Produtos do {name}". */
    productsOf: string;
    buy: string;
    /** "preço de {when}". */
    priceAt: string;
    /** Aviso de parceiro, sempre visível. */
    disclosure: string;
    empty: string;
    /** TV: produto sem botão ("Na loja {store}"). */
    inStore: string;
  };
  /** Clássicos da semana (`/v1/derbies/upcoming`). */
  derbies: {
    title: string;
    /** "Clássicos dos próximos {n} dias". */
    titleDays: string;
    /** "Nenhum clássico nos próximos {n} dias." */
    empty: string;
    /** "Rivalidade {n} de 5". */
    intensity: string;
    /** "{n} empates". */
    draws: string;
    scopes: Record<GsDerbyScope, string>;
  };
  /** Campanhas e Prêmios do torcedor (#941, #945). */
  campaigns: {
    title: string;
    tabCampaigns: string;
    tabPrizes: string;
    empty: string;
    status: Record<'published' | 'closed', string>;
    /** "De {from} a {to}". */
    window: string;
    /** "A partir de {from}". */
    from: string;
    /** "Ranking do ano {year}". */
    year: string;
    /** "Ranking de {month}". */
    month: string;
    /** Quando o Prêmio sai: "{n}º lugar", "{from}º ao {to}º lugar", "Nível {n}", "{step} de {name}". */
    rank: string;
    rankRange: string;
    level: string;
    step: string;
    kinds: Record<GsPrizeKind, string>;
    /** "{n} unidades". */
    quantity: PluralText;
    /** "Valor de referência {value}". */
    value: string;
    regulation: string;
    hideRegulation: string;
    prizesEmpty: string;
    prizeStatus: Record<GsFanPrize['status'], string>;
    /** "{n}º lugar". */
    position: string;
    code: string;
    /** Sem Perfil 18+ na Conta: o organizador fala com o titular. */
    pendingNote: string;
    /** 13 a 17 anos: Prêmio é só para maiores. */
    adultsOnly: string;
    /** Grátis, sem compra e sem sorte; quem entrega é o organizador. */
    note: string;
  };
  /** Álbum de Cartas do torcedor (#926). */
  album: {
    title: string;
    /** "{n} de {total} Cartas". */
    count: string;
    /** "{n} de {total}" (por família). */
    familyCount: string;
    empty: string;
    filterLabel: string;
    filters: Record<'all' | 'owned' | 'missing', string>;
    missing: string;
    /** "x{n}" (ganhou mais de uma vez). */
    copies: string;
    /** "Ganha em {date}". */
    earnedOn: string;
    /** Como ganhar: "{step} de {name}: {threshold}". */
    howTo: string;
    close: string;
    /** Coleções (#922): o que completar destrava, "{kind}: {name}". */
    reward: string;
    /** Coleção completa: "Completa em {date}. Destravou {kind}: {name}". */
    rewardDone: string;
    /** Coleção com Conquista desligada no programa: não completa até ela voltar. */
    paused: string;
    /** Silhueta da Carta cuja Conquista está desligada. */
    unavailable: string;
    /** As Cartas que não estão em Coleção nenhuma. */
    otherCards: string;
    /** Nome de cada tipo de cosmético do Perfil. */
    cosmeticKinds: Record<GsCosmeticKind, string>;
    /** Rótulo da Carta para leitor de tela: "{name}, {step}". */
    cardLabel: string;
    /** Nome de cada raridade do Catálogo, lido junto do nome da Carta (a moldura só mostra pela cor). */
    rarities: Record<GsCardRarity, string>;
    /** Sem troca nem fabricação: a Carta é certa por Degrau. */
    note: string;
  };
  /** Estante de Conquistas e Ranking do torcedor (#919). */
  achievements: {
    title: string;
    tabShelf: string;
    tabRanking: string;
    /** Aba do Perfil (#922): cosméticos e Vitrine. */
    tabProfile: string;
    profile: {
      cosmeticsTitle: string;
      /** Tirar o cosmético equipado. */
      none: string;
      /** "Destrava no Nível {level}". */
      unlockLevel: string;
      /** "Destrava ao completar {name}". */
      unlockCollection: string;
      /** "Destrava com {step} de {name}". */
      unlockAchievement: string;
      /** Cosmético animado: o Perfil mostra o movimento; chat e Ranking, a versão parada. */
      animated: string;
      showcaseTitle: string;
      /** "{n} de {slots} espaços (Nível {level})". */
      showcaseSlots: string;
      /** Vitrine que se arruma sozinha com as peças mais recentes. */
      showcaseAuto: string;
      showcaseEmpty: string;
      add: string;
      addLabel: string;
      remove: string;
      up: string;
      down: string;
      save: string;
      /** Voltar a Vitrine para as peças mais recentes. */
      reset: string;
      saved: string;
      error: string;
      /** Cosmético e Vitrine não publicam nada: 13 a 17 anos também arrumam. */
      note: string;
    };
    /** Nenhuma Conquista ainda. */
    empty: string;
    lifetime: string;
    /** "Temporada {season}". */
    season: string;
    seasonLabel: string;
    locked: string;
    complete: string;
    /** "Sai do programa em {date}": o cliente desligou, com aviso de 30 dias (#1726). */
    endsAt: string;
    /** "{count} de {next}". */
    progress: string;
    /** "{pct} dos torcedores têm". */
    rarity: string;
    /** "{n} de {total} ganhas". */
    earned: string;
    steps: Record<GsStepName, string>;
    families: Record<GsAchievementFamily, string>;
    /** Família sem nome conhecido. */
    otherFamily: string;
    close: string;
    /** Linha de um Degrau no detalhe: "{step}: {threshold}". */
    stepLine: string;
    /** Conquista de momento (Degrau único). */
    unique: string;
    earners: string;
    /** "{n} torcedores já ganharam". */
    earnersTotal: string;
    earnersNone: string;
    share: string;
    /** Legenda do card compartilhável. */
    shareCaption: string;
    /** Aviso ao vivo: "Você chegou a {step} em {name}!" */
    reached: string;
    rankingMonth: string;
    rankingYear: string;
    /** "{n} pts". */
    points: string;
    you: string;
    /** "Você está em {position}º". */
    yourPosition: string;
    /** Ainda sem Pontos no período. */
    noPosition: string;
    rankingEmpty: string;
    anonymous: string;
  };
  /** Feed da Comunidade (#939, #946 e #951). */
  communityFeed: {
    title: string;
    notFound: string;
    /** "{n} membros". */
    members: string;
    joinHint: string;
    join: string;
    request: string;
    requested: string;
    inviteOnly: string;
    removed: string;
    termsTitle: string;
    acceptAndJoin: string;
    accept: string;
    readTerms: string;
    termsRequired: string;
    sanctioned: string;
    slowDown: string;
    placeholder: string;
    publish: string;
    feed: string;
    empty: string;
    more: string;
    pinned: string;
    onlyYou: string;
    team: string;
    unknownAuthor: string;
    /** "Curtir, {n} curtidas". */
    likeLabel: string;
    /** "{n} comentários". */
    comments: string;
    commentPlaceholder: string;
    comment: string;
    report: string;
    /** "Denunciar {name}". */
    reportLabel: string;
    reportReason: string;
    reportSend: string;
    reportSent: string;
    reportError: string;
    hide: string;
    hidden: string;
    mute: string;
    muteFor: string;
    /** "{n} min". */
    minutes: string;
    /** "Silenciado por {n} min nesta Comunidade." */
    muted: string;
    error: string;
  };
  /** Enquetes e trivia da Comunidade (#1936). */
  communityPlay: {
    title: string;
    /** "Jogar na {name}". */
    titleOf: string;
    notFound: string;
    joinHint: string;
    inviteOnly: string;
    polls: string;
    trivia: string;
    poll: string;
    emptyPolls: string;
    emptyTrivia: string;
    more: string;
    closed: string;
    closedNow: string;
    manOfMatch: string;
    /** "Votar em {option}". */
    voteFor: string;
    /** "{option}: {share}" (leitor de tela). */
    result: string;
    yourVote: string;
    oneVote: string;
    /** "{n} votos". */
    votes: string;
    voted: string;
    alreadyVoted: string;
    /** "Responder {option}". */
    answerWith: string;
    /** "{n} respostas · {c} acertos". */
    answers: string;
    right: string;
    wrong: string;
    correct: string;
    yourAnswer: string;
    alreadyAnswered: string;
    notAllowed: string;
    slowDown: string;
    error: string;
  };
  /** Chat ao vivo da sala do jogo (#976). */
  liveChat: {
    title: string;
    /** Rótulo da lista de mensagens (leitor de tela). */
    log: string;
    empty: string;
    placeholder: string;
    send: string;
    hide: string;
    show: string;
    hidden: string;
    pinned: string;
    /** Selo da faixa do patrocinador da sala (#985). */
    sponsoredBy: string;
    /** Selo da mensagem fixada do patrocinador. */
    sponsorMessage: string;
    /** Selo do destaque do anfitrião da sala (#968). */
    host: string;
    /** Mensagem retida pela moderação: só o autor vê. */
    onlyYou: string;
    /** Denúncia de mensagem (#971, #957). */
    report: string;
    reportLabel: string;
    reportReason: string;
    reportSend: string;
    reportCancel: string;
    reportSent: string;
    reportError: string;
    reportReasons: Record<
      'hate' | 'harassment' | 'threat' | 'sexual' | 'spam' | 'betting' | 'personal_data' | 'other',
      string
    >;
    unknownAuthor: string;
    reconnecting: string;
    /** Modo multidão (#979): o lote traz só uma seleção. */
    crowd: string;
    /** TV (#983): legenda do QR code que abre a sala no celular. */
    tvJoin: string;
    cancelled: string;
    states: Record<GsChatRoomState, string>;
    /** Erro genérico ao enviar. */
    sendError: string;
    /** "Espere {s} s para mandar outra mensagem." */
    slowMode: string;
    reactionsLabel: string;
    reactions: Record<GsChatReaction, string>;
    /** Rótulo do botão de reação com a contagem ("Fogo, 12"). */
    reactionCount: string;
    /** Stream recusado ou acesso revogado: a conversa não atualiza mais. */
    unavailable: string;
    /** Chave presa a um widget: lê a sala, mas o torcedor precisa da chave do site. */
    siteKey: string;
    /** Enquete da sala (#984). */
    poll: {
      label: string;
      /** Pergunta do craque do jogo (a enquete vem sem texto). */
      manOfMatch: string;
      closed: string;
      /** "{n} votos" */
      votes: string;
      oneVote: string;
      yourVote: string;
      /** "Votar em {option}" (leitor de tela) */
      voteFor: string;
      /** "{option}: {share}" (leitor de tela) */
      result: string;
      error: string;
      alreadyVoted: string;
      /** A enquete fechou antes do voto chegar. */
      closedNow: string;
      /** Recusa por sanção, idade ou consentimento do responsável. */
      notAllowed: string;
      /** Aviso ao leitor de tela depois do voto. */
      voted: string;
    };
  };
  /** Galeria de campeões (#2191). */
  champions: {
    title: string;
    champion: string;
    runnerUpLabel: string;
    /** "Vice: {name}". */
    runnerUp: string;
    ranking: string;
    /** Títulos do clube no ranking ("1 título", "{n} títulos"). */
    titles: PluralText;
    empty: string;
    /** "Últimas {n} de {total} edições", com singular ("Última edição de {total}"). */
    shown: PluralText;
  };
  /** Escalações (#2191). */
  lineups: {
    title: string;
    starters: string;
    substitutes: string;
    coach: string;
    notAnnounced: string;
    notAnnouncedHint: string;
    /** Rótulo do campo para o leitor de tela: "Escalação no campo: {teams}". */
    pitchLabel: string;
    /** Sigla da posição no campo e na lista (goleiro, defesa, meio, ataque). */
    positions: Record<string, string>;
  };
}

const TEXTS: Record<WidgetLocale, WidgetTexts> = {
  'pt-BR': {
    status: {
      scheduled: 'Agendado',
      starting: 'Começando',
      live: 'Ao vivo',
      break: 'Intervalo',
      finished: 'Encerrado',
      postponed: 'Adiado',
      cancelled: 'Cancelado',
      suspended: 'Suspenso',
      abandoned: 'Abandonado',
    },
    loading: 'Carregando…',
    error: 'Não foi possível carregar os dados agora.',
    notFound: 'Não encontramos esse conteúdo.',
    missingKey: 'Configure a chave publicável da Galaxie Sports.',
    invalidKey: 'Chave publicável inválida ou revogada.',
    fan: {
      signIn: 'Entre para participar.',
      signInAction: 'Entrar',
      readOnly: 'Perfis de 13 a 17 anos podem ler e palpitar, mas não escrever aqui.',
      restricted: 'Este recurso não está disponível para menores de 13 anos.',
      needsGuardian: 'Para usar este recurso, falta a autorização de quem é responsável por você.',
      expired: 'Sua sessão terminou. Entre de novo para participar.',
      ageCheck: {
        title: 'Confirme que você tem 18 anos ou mais para participar.',
        notice:
          'Para confirmar que você tem 18 anos ou mais, {client} usa a Galaxie Sports, que faz a verificação pela Didit, parceira especializada, na União Europeia.',
        noticeFace:
          'A Didit pede uma selfie com prova de vida e estima a sua idade. Se ficar em dúvida, pede uma foto de documento e compara com a selfie.',
        noticeKeep:
          'Ficamos só com o resultado (se você tem 18 anos ou mais). Data de nascimento, foto, documento e dados do rosto não são guardados: a Didit os apaga logo depois da decisão.',
        noticeOptional: 'Você não é obrigado a usar o rosto.',
        noticeDocument: 'Se preferir, verifique só com um documento, sem selfie.',
        noticeWithout: 'Sem verificar, você continua lendo e reagindo, mas não escreve nem recebe Prêmio.',
        noticeRights: 'Seus direitos e a política de privacidade:',
        noticePrivacyLink: 'política de privacidade de {client}',
        clientFallback: 'este site',
        consent:
          'Concordo que {client}, por meio da Galaxie Sports e da Didit (que faz a verificação), trate os meus dados biométricos (selfie, prova de vida e, se preciso, a comparação com o documento) só para confirmar se tenho 18 anos ou mais. Sei que esses dados podem ser tratados fora do meu país, que posso desistir a qualquer momento antes de terminar e, depois, pedir a {client} que revogue a concordância.',
        start: 'Verificar idade',
        starting: 'Abrindo a verificação…',
        pending: 'Conferindo a sua verificação. Isso leva poucos segundos.',
        waiting: 'Ainda não recebemos o resultado. Se você não terminou a verificação, tente de novo.',
        check: 'Atualizar',
        review: 'Sua verificação está em análise. Volte mais tarde.',
        failed: 'Não foi possível confirmar a sua idade.',
        retry: 'Tentar de novo',
        limit: 'Você atingiu o limite de tentativas. Tente de novo mais tarde.',
        error: 'A verificação está indisponível agora. Tente de novo em instantes.',
        documentTitle: 'Prefere não usar o rosto?',
        documentNotice:
          'Você pode confirmar a idade só com um documento com foto, sem selfie nem prova de vida. A Didit lê a data de nascimento e confere se o documento é válido. Guardamos só o resultado e a Didit apaga o documento depois.',
        documentStart: 'Verificar só com documento',
        notInCountry:
          'A verificação de idade não está disponível no seu país. Para confirmar a sua idade, use o caminho do próprio site.',
      },
      guardianRequest: {
        title: 'Peça a autorização de quem é responsável por você',
        notice: 'Para você participar, a lei pede a autorização de quem é responsável por você.',
        noticeEmail:
          'Vamos mandar um e-mail para essa pessoa. Ela vai ver o que você quer fazer aqui, sem o seu nome.',
        noticeKeep:
          'Guardamos a sua faixa de idade, as respostas e um código feito a partir do e-mail. Nunca o e-mail em si nem a sua data de nascimento.',
        noticeLimits: 'Até os 18, você não vai poder escrever texto livre, conversar em privado nem comprar.',
        noticeCancel:
          'Se mudar de ideia, quem é responsável por você pode cancelar pelo mesmo link, e você também pode cancelar aqui no site quando aparecer a opção.',
        emailLabel: 'E-mail de quem é responsável por você',
        voiceQuestion: 'Você quer participar?',
        voiceYes: 'Sim, quero',
        voiceUnsure: 'Ainda não sei',
        voiceHint: 'A sua resposta vai junto com o pedido.',
        send: 'Enviar o pedido',
        sending: 'Enviando…',
        pending: 'Pedido enviado. Avise a pessoa para olhar o e-mail: o link vale até {date}.',
        otherEmail: 'Mandar para outro e-mail',
        denied: 'O pedido não foi autorizado. Você pode pedir de novo a partir de {date}.',
        invalidEmail: 'Confira o e-mail.',
        voiceRequired: 'Responda se você quer participar.',
        limit: 'Muitos pedidos agora. Tente de novo mais tarde.',
        error: 'Não deu para enviar agora. Tente de novo em instantes.',
        alreadyGranted: 'Quem é responsável por você já autorizou. O que foi liberado já vale aqui.',
        revoke: 'Cancelar a autorização de quem é responsável por você',
        revokeConfirm:
          'Cancelar agora? O que foi liberado deixa de valer, e para voltar você precisa fazer um pedido novo.',
        revokeYes: 'Sim, cancelar',
        revokeNo: 'Voltar',
        revoked: 'Autorização cancelada.',
      },
    },
    forbidden: 'Esta chave não libera este conteúdo. Confira o widget e o plano no portal Galaxie.',
    retry: 'Tentar de novo',
    previousPage: 'Página anterior',
    nextPage: 'Próxima página',
    pagination: 'Páginas',
    pageOf: 'Página {page} de {pages}',
    versus: 'x',
    penalties: 'pên.',
    emptyLive: 'Nenhum jogo ao vivo agora.',
    emptyDay: 'Nenhum jogo nesta data.',
    emptyStandings: 'A tabela ainda não está disponível.',
    emptyWatch: 'Transmissão ainda não confirmada.',
    liveNow: 'Ao vivo agora',
    todayGames: 'Jogos do dia',
    games: 'Jogos',
    results: 'Resultados',
    tomorrowGames: 'Jogos de amanhã',
    yesterdayGames: 'Jogos de ontem',
    upcomingGames: 'Próximos jogos',
    todayResults: 'Resultados do dia',
    yesterdayResults: 'Resultados de ontem',
    referee: 'Árbitro',
    derby: 'Clássico',
    standings: 'Classificação',
    whereToWatch: 'Onde assistir',
    toConfirm: 'Canal a confirmar',
    watch: 'Assistir',
    updated: 'Atualizado',
    columns: { team: 'Time', points: 'P', played: 'J', won: 'V', drawn: 'E', lost: 'D', goalDiff: 'SG' },
    columnTitles: {
      rank: 'Posição',
      points: 'Pontos',
      played: 'Jogos',
      won: 'Vitórias',
      drawn: 'Empates',
      lost: 'Derrotas',
      otLosses: 'Derrotas na prorrogação ou nos pênaltis',
      bonusPoints: 'Pontos bônus',
      percentage: 'Aproveitamento',
      winPct: 'Aproveitamento de vitórias',
      ratio: 'Percentual (pontos pró ÷ contra)',
      gamesBehind: 'Jogos atrás do líder',
      units: {
        goals: { for: 'Gols pró', against: 'Gols contra', diff: 'Saldo de gols' },
        points: { for: 'Pontos pró', against: 'Pontos contra', diff: 'Saldo de pontos' },
        runs: { for: 'Corridas anotadas', against: 'Corridas sofridas', diff: 'Saldo de corridas' },
        sets: { for: 'Sets vencidos', against: 'Sets perdidos', diff: 'Saldo de sets' },
      },
    },
    standingsGap: 'Posições omitidas',
    zones: {
      libertadores: 'Libertadores',
      libertadores_group_stage: 'Libertadores (fase de grupos)',
      libertadores_qualifying: 'Libertadores (pré-Libertadores)',
      sudamericana: 'Sul-Americana',
      sudamericana_knockout_playoff: 'Sul-Americana (playoffs)',
      champions_league: 'Champions League',
      champions_league_qualifying: 'Champions League (preliminares)',
      europa_league: 'Europa League',
      europa_league_knockout_playoff: 'Europa League (playoffs)',
      conference_league: 'Conference League',
      round_of_16: 'Oitavas de final',
      round_of_32: '16 avos de final',
      semi_finals: 'Semifinais',
      quarter_finals: 'Quartas de final',
      knockout_playoff: 'Playoffs do mata-mata',
      playoff: 'Playoffs',
      promotion: 'Acesso',
      relegation_playoff: 'Playoff contra o rebaixamento',
      relegation: 'Rebaixamento',
      elimination: 'Eliminação',
      playoffs: 'Playoffs',
      liguilla: 'Liguilla',
      quadrangulars: 'Quadrangulares',
      championship_group: 'Grupo do título',
      play_in: 'Play-in',
      group_stage: 'Fase de grupos',
      league_phase: 'Fase de liga',
      qualification: 'Fase preliminar',
      final: 'Final',
      final_round: 'Fase final',
      final_series: 'Série final',
      next_round: 'Próxima fase',
      relegation_round: 'Grupo do rebaixamento',
      tone_direct: 'Classificação',
      tone_qualifying: 'Fase preliminar',
      tone_second: 'Segunda copa continental',
      tone_third: 'Terceira copa continental',
      provider_text: 'translate',
    },
    media: {
      free_tv: 'TV aberta',
      pay_tv: 'TV por assinatura',
      streaming_svod: 'Streaming',
      streaming_free: 'Streaming grátis',
      youtube: 'YouTube',
      official_app: 'App oficial',
      radio: 'Rádio',
    },
    access: { free: 'Grátis', subscription: 'Assinatura', ppv: 'Pay-per-view', unknown: '' },
    watchGroups: {
      freeTv: 'TV aberta',
      payTv: 'Canais pagos',
      alsoOn: 'Disponível também em',
      included: 'Incluso',
      addon: 'Adicional',
      includedServices: 'Streamings inclusos',
      addonsAvailable: 'Disponível como complemento',
      priceFrom: 'a partir de {price}',
      free: 'grátis',
      yourOperator: 'Sua operadora',
      notInYourOperator: 'Este jogo não está na grade da sua operadora.',
      toConfirmTitle: 'Canal deste jogo a confirmar',
      toConfirmHint:
        'Quem tem os direitos no país e onde esses canais estão. O canal do jogo sai mais perto da partida.',
      toConfirmLiveHint: 'Quem tem os direitos no país e onde esses canais estão.',
      notConfirmedTitle: 'Não confirmamos o canal deste jogo',
      confirmedPre: 'Passa em {channels}',
      confirmedLive: 'Ao vivo em {channels}',
      confirmedPost: 'Transmitido por {channels}',
      confirmedSource: 'Fonte: {publisher}',
      kind: {
        pay_tv_operator: 'Operadora de TV paga',
        vmvpd: 'TV paga pela internet',
        telco_bundle: 'Pacote de telefonia e TV',
        streaming: 'Streaming',
      },
    },
    context: {
      title: 'Contexto do jogo',
      scenario: 'Antes do jogo',
      recap: 'Depois do jogo',
      empty: 'O contexto deste jogo sai mais perto da partida.',
      aiNote: 'Texto gerado com IA a partir dos dados do jogo.',
      race: {
        title: 'Contexto da corrida',
        scenario: 'Antes da corrida',
        recap: 'Depois da corrida',
        empty: 'O contexto desta corrida sai mais perto da largada.',
        aiNote: 'Texto gerado com IA a partir dos dados da corrida.',
      },
      fight: {
        title: 'Contexto da luta',
        scenario: 'Antes da luta',
        recap: 'Depois da luta',
        empty: 'O contexto desta luta sai mais perto do evento.',
        aiNote: 'Texto gerado com IA a partir dos dados da luta.',
      },
    },
    stakes: {
      title: 'O que está em jogo',
      empty: 'Nada decisivo em jogo nesta partida.',
      cheer: 'Grito da torcida',
      derby: 'Clássico',
    },
    matchStats: {
      title: 'Estatísticas do jogo',
      empty: 'Sem estatísticas para este jogo.',
      notStarted: 'As estatísticas aparecem quando o jogo começar.',
    },
    videos: {
      title: 'Vídeos do jogo',
      empty: 'Os vídeos deste jogo aparecem aqui assim que saírem.',
      play: 'Assistir: {title}',
      close: 'Fechar vídeo',
    },
    h2h: {
      title: 'Confronto direto',
      wins: 'Vitórias',
      draws: 'Empates',
      since: '{n} jogos desde {year}',
      played: '{n} jogos',
      allTime: 'Histórico geral: {n} jogos',
      recent: 'Últimos confrontos',
      empty: 'Os times ainda não se enfrentaram.',
    },
    countdown: {
      startsIn: 'Começa em',
      starting: 'Vai começar',
      units: { d: 'dias', h: 'horas', m: 'min', s: 'seg' },
    },
    schedule: {
      title: 'Agenda',
      next: 'Próximos jogos',
      recent: 'Últimos resultados',
      empty: 'Nenhum jogo nas próximas semanas.',
      home: 'Casa',
      away: 'Fora',
      result: { W: 'V', D: 'E', L: 'D' },
    },
    screen: {
      back: 'Voltar',
      tabs: {
        round: 'Rodada',
        table: 'Tabela',
        leaders: 'Artilharia',
        bracket: 'Mata-mata',
        live: 'Minuto a minuto',
        stats: 'Estatísticas',
        lineups: 'Escalações',
        preview: 'Pré-jogo',
        schedule: 'Agenda',
        squad: 'Elenco',
      },
    },
    fixtures: {
      title: 'Jogos do campeonato',
      previous: 'Rodada anterior',
      next: 'Próxima rodada',
      current: 'Agora',
      empty: 'Nenhum jogo nesta temporada.',
      emptyRound: 'Nenhum jogo neste período.',
      previousDay: 'Dia anterior',
      nextDay: 'Próximo dia',
    },
    teamCard: {
      title: 'Cartão do time',
      form: 'Forma recente',
      next: 'Próximo jogo',
      live: 'Ao vivo',
      competitions: 'Campeonatos',
      noNext: 'Nenhum jogo marcado.',
    },
    teamStats: {
      title: 'Estatísticas do time',
      summary: 'Resumo da temporada',
      played: 'Jogos',
      won: 'Vitórias',
      drawn: 'Empates',
      lost: 'Derrotas',
      goalsFor: 'Gols pró',
      goalsAgainst: 'Gols contra',
      perGame: '{x} por jogo',
      form: 'Forma',
      homeAway: 'Casa e fora',
      home: 'Casa',
      away: 'Fora',
      cleanSheets: 'Sem sofrer gol',
      failedToScore: 'Sem marcar',
      goalsByMinute: 'Gols por faixa de minuto',
      scored: 'Marcados',
      conceded: 'Sofridos',
      minuteRange: "{from}–{to}'",
      unknownMinute: 'Sem minuto',
      highlights: 'Sequências e maiores placares',
      winStreak: 'Vitórias seguidas',
      drawStreak: 'Empates seguidos',
      lossStreak: 'Derrotas seguidas',
      biggestWin: 'Maior vitória',
      biggestLoss: 'Maior derrota',
      penalties: 'Pênaltis',
      penaltiesScored: '{scored} de {total}',
      formations: 'Formações mais usadas',
      games: '{n} jogos',
      cards: 'Cartões por faixa de minuto',
      yellow: 'Amarelos',
      red: 'Vermelhos',
      updated: 'Atualizado em {date}',
      empty: 'Sem estatísticas deste time para a temporada.',
    },
    extra: {
      referee: 'Árbitro',
      halftime: '1º T {home}–{away}',
      aggregate: 'Agregado {home}–{away}',
      venueTime: 'Hora local: {time}',
      addToCalendar: 'Adicionar ao calendário',
      calendarShort: '+ Calendário',
      ownGoal: 'contra',
      penalty: 'pên.',
      possession: 'Posse',
      shots: 'Finalizações',
      onTarget: 'No alvo',
      formation: 'Formação',
      goalsFor: 'GP',
      goalsAgainst: 'GC',
      form: 'Forma',
      percentage: '%',
      leader: 'Líder',
      decisive: 'Jogos decisivos',
      position: '{rank}º · {competition}',
      writtenAt: 'Escrito às {time}',
      intensity: 'Intensidade',
    },
    sport: {
      period: {
        q: '{n}Q',
        s: '{n}S',
        h: '{n}T',
        p: '{n}P',
        i: '{n}',
        ot: 'Prorr.',
        so: 'Pên.',
        extra: 'Extra',
      },
      total: 'Total',
      units: {
        points: { for: 'PP', against: 'PC', diff: 'SP' },
        runs: { for: 'CP', against: 'CC', diff: 'SC' },
        sets: { for: 'SV', against: 'SP', diff: 'SS' },
      },
      otLosses: 'DP',
      bonusPoints: 'PB',
      winPct: '%V',
      ratio: '%',
      rhe: { r: 'C', h: 'H', e: 'E' },
      gamesBehind: 'JA',
    },
    racing: {
      result: 'Resultado',
      weekend: 'Fim de semana do GP',
      calendar: 'Calendário',
      position: 'Pos.',
      driver: 'Piloto',
      team: 'Equipe',
      time: 'Tempo',
      grid: 'Larg.',
      laps: 'Voltas',
      pits: 'Paradas',
      fastestLap: 'Volta mais rápida',
      points: 'Pts',
      wins: 'Vitórias',
      podiums: 'Pódios',
      poles: 'Poles',
      races: 'Corridas',
      titles: 'Títulos',
      drivers: 'Pilotos',
      constructors: 'Construtores',
      empty: 'O resultado sai quando a sessão terminar.',
      emptyCalendar: 'Sem provas nesta temporada.',
      winner: 'Venceu: {name}',
      championship: '{n}º no campeonato',
      season: 'Temporada {year}',
      career: 'Carreira',
      bestFinish: 'Melhor resultado',
      next: 'Próxima',
    },
    fights: {
      card: 'Card do evento',
      mainEvent: 'Luta principal',
      segments: {
        main_card: 'Card principal',
        prelims: 'Preliminares',
        early_prelims: 'Preliminares iniciais',
      },
      roundTime: 'R{round} · {time}',
      scorecards: 'Juízes: {cards}',
      record: 'Cartel',
      lastFights: 'Últimas lutas',
      upcoming: 'Próximos eventos',
      empty: 'O card ainda não foi divulgado.',
      emptyCalendar: 'Sem eventos marcados.',
      recordValue: '{w}-{l}-{d}',
      win: 'V',
      loss: 'D',
      draw: 'E',
      versus: 'vs. {name}',
    },
    timeline: {
      title: 'Lance a lance',
      kinds: {
        goal: 'Gol',
        own_goal: 'Gol contra',
        penalty_goal: 'Gol de pênalti',
        penalty_missed: 'Pênalti perdido',
        yellow_card: 'Cartão amarelo',
        second_yellow: 'Segundo amarelo',
        red_card: 'Cartão vermelho',
        substitution: 'Substituição',
        var: 'VAR',
        shootout_scored: 'Pênalti convertido',
        shootout_missed: 'Pênalti perdido',
        touchdown: 'Touchdown',
        field_goal: 'Field goal',
        safety: 'Safety',
        behind: 'Behind',
        penalty: 'Penalidade',
        other: 'Lance',
      },
      markers: {
        kickoff: 'Início do jogo',
        halftime: 'Intervalo',
        second_half: 'Segundo tempo',
        end_of_regulation: 'Fim do tempo normal',
        extra_time: 'Prorrogação',
        penalty_shootout: 'Disputa de pênaltis',
        full_time: 'Fim de jogo',
      },
      var: {
        'goal cancelled': 'Gol anulado',
        'goal confirmed': 'Gol confirmado',
        'goal disallowed': 'Gol anulado',
        'goal disallowed - offside': 'Gol anulado por impedimento',
        'goal disallowed - foul': 'Gol anulado por falta',
        'penalty confirmed': 'Pênalti confirmado',
        'penalty cancelled': 'Pênalti anulado',
        'penalty awarded': 'Pênalti marcado',
        'card upgrade': 'Cartão aumentado para vermelho',
        'card reviewed': 'Cartão revisado',
        'red card cancelled': 'Vermelho anulado',
        'goal disallowed - handball': 'Gol anulado por mão na bola',
        'goal disallowed - video review': 'Gol anulado pelo VAR',
        'goal under review - offside': 'Gol em revisão por impedimento',
        'card upgrade confirmed': 'Vermelho confirmado após revisão',
        'card upgrade cancelled': 'Cartão mantido após revisão',
        'red card confirmed': 'Vermelho confirmado',
        'original decision changed': 'Decisão do árbitro alterada',
      },
      varReview: 'Revisão',
      disallowed: 'Anulado',
      assist: 'Assistência: {name}',
      playerIn: 'Entra',
      playerOut: 'Sai',
      empty: 'Nenhum lance registrado neste jogo.',
      notStarted: 'Os lances aparecem aqui assim que o jogo começar.',
    },
    equestrian: {
      results: 'Resultados',
      ranking: 'Ranking',
      calendar: 'Calendário de provas',
      rider: 'Cavaleiro',
      horse: 'Cavalo',
      combination: 'Conjunto',
      faults: 'Faltas',
      time: 'Tempo',
      prize: 'Prêmio',
      points: 'Pts',
      starts: 'Provas',
      wins: 'Vitórias',
      podiums: 'Pódios',
      horses: 'Cavalos',
      riders: 'Cavaleiros',
      recent: 'Últimos resultados',
      pedigree: 'Pedigree',
      sire: 'Pai',
      dam: 'Mãe',
      damSire: 'Avô materno',
      age: '{age} anos',
      gender: { mare: 'Égua', stallion: 'Garanhão', gelding: 'Castrado', male: 'Macho' },
      grandPrix: 'GP',
      empty: 'Sem resultados nesta prova.',
      emptyCalendar: 'Nenhuma prova no período.',
      emptyRanking: 'Ranking indisponível.',
    },
    prediction: {
      title: 'Palpite do jogo',
      home: 'Vitória do mandante',
      draw: 'Empate',
      away: 'Vitória do visitante',
      wins: '{team} vence',
      winsOrDraws: '{team} vence ou empata',
      open: 'Jogo sem favorito',
      over: 'Mais de {line} gols',
      under: 'Menos de {line} gols',
      teamOver: '{team}: mais de {line} gols',
      teamUnder: '{team}: menos de {line} gols',
      goals: 'Gols',
      comparisonTitle: 'Comparação',
      comparison: {
        form: 'Momento',
        attack: 'Ataque',
        defense: 'Defesa',
        poisson: 'Probabilidade (Poisson)',
        h2h: 'Confronto direto',
        goals: 'Gols',
        total: 'Geral',
      },
      probabilities: 'Chances de cada resultado',
      note: 'Palpite estatístico, a partir do retrospecto dos times.',
      empty: 'Palpite ainda não disponível para este jogo.',
      updatedAt: 'Atualizado em',
    },
    odds: {
      title: 'Odds do jogo',
      markets: {
        match_winner: 'Resultado final',
        double_chance: 'Dupla chance',
        goals_over_under: 'Total de gols',
        both_teams_score: 'Ambos marcam',
      },
      home: 'Mandante',
      draw: 'Empate',
      away: 'Visitante',
      homeDraw: 'Mandante ou empate',
      homeAway: 'Mandante ou visitante',
      drawAway: 'Empate ou visitante',
      over: 'Mais de {line}',
      under: 'Menos de {line}',
      yes: 'Sim',
      no: 'Não',
      best: 'Maior {odd}',
      bookmakers: { one: 'Média de {n} casa', other: 'Média de {n} casas' },
      bookmakersShort: { one: '{n} casa', other: '{n} casas' },
      notice: '18+ · Aposte com responsabilidade.',
      empty: 'Odds ainda não disponíveis para este jogo.',
      updatedAt: 'Atualizado em',
    },
    leaders: {
      goals: 'Artilharia',
      assists: 'Assistências',
      cards: 'Cartões',
      goalsCol: 'Gols',
      assistsCol: 'Assist.',
      player: 'Jogador',
      team: 'Time',
      appearances: 'J',
      appearancesLong: 'Jogos',
      yellow: 'Amarelos',
      red: 'Vermelhos',
      empty: 'Os números dos jogadores deste campeonato ainda não estão disponíveis.',
      updatedAt: 'Atualizado em',
    },
    olympics: {
      medals: 'Quadro de medalhas',
      today: '{country} hoje',
      schedule: 'Programação',
      athletes: 'Atletas · {country}',
      history: 'Histórico de medalhas',
      edition: 'Edição',
      country: 'País',
      gold: 'Ouro',
      silver: 'Prata',
      bronze: 'Bronze',
      total: 'Total',
      medalEvent: 'Vale medalha',
      medalsToday: 'Medalhas do dia',
      noUnits: 'Nenhuma prova de {country} neste dia.',
      emptySchedule: 'Nenhuma prova neste dia.',
      noAthletes: 'Nenhum atleta encontrado.',
      withheld: 'Quadro em revisão: as medalhas desta edição ainda não estão completas.',
      totals: 'Soma de {n} edições',
    },
    sidelined: {
      title: 'Desfalques',
      out: 'Fora',
      doubtful: 'Dúvida',
      category: { injury: 'Lesão', suspension: 'Suspensão', illness: 'Doença', other: 'Outro motivo' },
      until: 'Volta prevista: {date}',
      noReturn: 'Sem previsão de volta',
      since: 'Desde {date}',
      empty: 'Nenhum desfalque informado.',
      unknown: 'A lista de desfalques ainda não saiu.',
      pick: 'Escolha um jogo ou um time.',
    },
    squad: {
      title: 'Elenco',
      positions: {
        Goalkeeper: 'Goleiros',
        Defender: 'Defensores',
        Midfielder: 'Meio-campistas',
        Attacker: 'Atacantes',
      },
      others: 'Outros',
      coaches: 'Técnicos',
      age: '{age} anos',
      players: '{n} jogadores',
      season: 'Temporada {year}',
      number: 'Camisa {number}',
      empty: 'Elenco indisponível.',
    },
    player: {
      season: 'Temporada {year}',
      appearances: 'Jogos',
      goals: 'Gols',
      assists: 'Assistências',
      minutes: 'Minutos',
      yellow: 'Amarelos',
      red: 'Vermelhos',
      rating: 'Nota',
      clubs: 'Clubes',
      seasons: 'Por temporada',
      trophies: 'Títulos',
      transfers: 'Transferências',
      current: 'Atual',
      coach: 'Técnico',
      age: '{age} anos',
      apps: { one: '{n} jogo', other: '{n} jogos' },
      goalsCount: { one: '{n} gol', other: '{n} gols' },
      more: 'e mais {count}',
      empty: 'Sem jogos nesta temporada.',
      positions: {
        Goalkeeper: 'Goleiro',
        Defender: 'Defensor',
        Midfielder: 'Meio-campista',
        Attacker: 'Atacante',
      },
      places: { Winner: 'Campeão', '2nd Place': 'Vice', '3rd Place': '3º lugar', '4th Place': '4º lugar' },
      transferTypes: {
        Loan: 'Empréstimo',
        Free: 'Sem custo',
        'Back from Loan': 'Fim de empréstimo',
        Transfer: 'Transferência',
      },
    },
    transfers: {
      title: 'Vai e vem do mercado',
      titleOf: 'Mercado · {name}',
      arrivals: 'Chegadas',
      departures: 'Saídas',
      in: 'Chegou',
      out: 'Saiu',
      from: 'de {club}',
      to: 'para {club}',
      kind: {
        loan: 'Empréstimo',
        loan_return: 'Volta de empréstimo',
        free: 'Sem custo',
        fee: 'Compra',
        transfer: 'Definitiva',
      },
      empty: 'Nenhuma transferência no período.',
      pick: 'Escolha um time ou um campeonato.',
    },
    bracket: {
      title: 'Chaveamento',
      empty: 'Sem mata-mata nesta temporada (ainda).',
      rounds: 'Fases',
      aggregate: 'Agregado',
      firstLeg: 'Ida',
      secondLeg: 'Volta',
      game: 'Jogo {n}',
      series: 'Série',
      penaltiesShort: 'pên.',
      tbd: 'A definir',
      advanced: 'classificado',
    },
    channelGuide: {
      today: 'Hoje nos seus canais',
      tomorrow: 'Amanhã nos seus canais',
      day: '{date} nos seus canais',
      empty: 'Nenhum jogo nos seus canais neste dia.',
      noList: 'A grade aparece assim que a lista de canais for confirmada.',
      channels: 'Canais',
    },
    shop: {
      title: 'Produtos oficiais',
      productsOf: 'Produtos do {name}',
      buy: 'Comprar',
      priceAt: 'preço de {when}',
      disclosure:
        'Links de parceiros: podemos receber comissão pelas compras. O preço e o estoque são da loja.',
      empty: 'Nenhum produto oficial disponível agora.',
      inStore: 'Na loja {store}',
    },
    derbies: {
      title: 'Clássicos da semana',
      titleDays: 'Clássicos dos próximos {n} dias',
      empty: 'Nenhum clássico nos próximos {n} dias.',
      intensity: 'Rivalidade {n} de 5',
      draws: '{n} empates',
      scopes: {
        city: 'Da cidade',
        state: 'Estadual',
        national: 'Nacional',
        continental: 'Continental',
        international: 'Internacional',
      },
    },
    campaigns: {
      title: 'Campanhas e Prêmios',
      tabCampaigns: 'Campanhas',
      tabPrizes: 'Meus Prêmios',
      empty: 'Nenhuma Campanha aberta agora.',
      status: { published: 'Aberta', closed: 'Encerrada' },
      window: 'De {from} a {to}',
      from: 'A partir de {from}',
      year: 'Ranking do ano {year}',
      month: 'Ranking de {month}',
      rank: '{n}º lugar',
      rankRange: '{from}º ao {to}º lugar',
      level: 'Ao chegar ao Nível {n}',
      step: '{step} de {name}',
      kinds: {
        physical: 'Produto',
        coupon: 'Cupom',
        ticket: 'Ingresso',
        experience: 'Experiência',
        badge: 'Selo',
      },
      quantity: { one: '{n} unidade', other: '{n} unidades' },
      value: 'Valor de referência {value}',
      regulation: 'Ver regulamento',
      hideRegulation: 'Fechar regulamento',
      prizesEmpty: 'Você ainda não ganhou Prêmios. Palpite e suba no Ranking.',
      prizeStatus: { awarded: 'Ganho', pending_client: 'Com o organizador', delivered: 'Entregue' },
      position: '{n}º lugar',
      code: 'Código',
      pendingNote: 'O organizador entra em contato com o titular da conta para entregar.',
      adultsOnly: 'Prêmios são só para maiores de 18 anos. Você continua ganhando Conquistas e Cartas.',
      note: 'Participar é grátis: sem compra e sem sorteio. Quem entrega o Prêmio é o organizador.',
    },
    album: {
      title: 'Álbum de Cartas',
      count: '{n} de {total} Cartas',
      familyCount: '{n} de {total}',
      empty: 'Nenhuma Carta para mostrar aqui ainda.',
      filterLabel: 'Mostrar',
      filters: { all: 'Todas', owned: 'Tenho', missing: 'Faltam' },
      missing: 'Falta',
      copies: 'x{n}',
      earnedOn: 'Ganha em {date}',
      howTo: '{step} de {name}: {threshold}',
      close: 'Fechar',
      reward: 'Ao completar: {kind} {name}',
      rewardDone: 'Completa em {date}. Destravou: {kind} {name}',
      paused:
        'Uma Conquista desta Coleção está desligada no programa: ela só completa quando a Conquista voltar.',
      unavailable: 'Indisponível no momento',
      otherCards: 'Outras Cartas',
      cosmeticKinds: { frame: 'Moldura', background: 'Fundo', title: 'Título' },
      cardLabel: '{name}, {step}',
      rarities: {
        common: 'Comum',
        special: 'Especial',
        rare: 'Rara',
        historic: 'Histórica',
        legendary: 'Lendária',
      },
      note: 'Cada Carta vem de um Degrau de Conquista: sem sorteio, sem compra e sem troca.',
    },
    achievements: {
      title: 'Minhas Conquistas',
      tabShelf: 'Conquistas',
      tabRanking: 'Ranking',
      tabProfile: 'Perfil',
      profile: {
        cosmeticsTitle: 'Visual do Perfil',
        none: 'Nenhum',
        unlockLevel: 'Destrava no Nível {level}',
        unlockCollection: 'Destrava ao completar a Coleção {name}',
        unlockAchievement: 'Destrava com {step} de {name}',
        animated: 'Animada',
        showcaseTitle: 'Vitrine',
        showcaseSlots: '{n} de {slots} espaços (Nível {level})',
        showcaseAuto: 'A Vitrine mostra as peças mais recentes até você arrumar.',
        showcaseEmpty: 'Ganhe uma Conquista ou complete uma Coleção para pôr na Vitrine.',
        add: 'Adicionar',
        addLabel: 'Peça para a Vitrine',
        remove: 'Tirar',
        up: 'Subir',
        down: 'Descer',
        save: 'Salvar Vitrine',
        reset: 'Voltar às mais recentes',
        saved: 'Perfil atualizado.',
        error: 'Não deu para salvar. Tente de novo.',
        note: 'Nada aqui é vendido: moldura, fundo e título vêm de Nível, Conquista ou Coleção.',
      },
      empty: 'Você ainda não tem Conquistas. Acompanhe os jogos e palpite para ganhar a primeira.',
      lifetime: 'Todas as temporadas',
      season: 'Temporada {season}',
      seasonLabel: 'Período',
      locked: 'Bloqueada',
      complete: 'Completa',
      endsAt: 'Sai do programa em {date}. O que você já ganhou fica.',
      progress: '{count} de {next}',
      rarity: '{pct} dos torcedores têm',
      earned: '{n} de {total} ganhas',
      steps: { bronze: 'Bronze', silver: 'Prata', gold: 'Ouro', platinum: 'Platina', legendary: 'Lendário' },
      families: {
        loyalty: 'Fidelidade',
        predictions: 'Palpites',
        results: 'Resultados',
        moments: 'Momentos',
        explorer: 'Explorador',
        rhythm: 'Ritmo',
        knowledge: 'Conhecimento',
        community: 'Comunidade',
        collector: 'Colecionador',
        consumption: 'Conteúdo',
      },
      otherFamily: 'Outras',
      close: 'Fechar',
      stepLine: '{step}: {threshold}',
      unique: 'Conquista única',
      earners: 'Quem já ganhou',
      earnersTotal: '{n} torcedores já ganharam',
      earnersNone: 'Ninguém ganhou ainda. Seja o primeiro!',
      share: 'Compartilhar',
      shareCaption: 'Conquista no programa de torcedores',
      reached: 'Você chegou a {step} em {name}!',
      rankingMonth: 'Mês',
      rankingYear: 'Ano',
      points: '{n} pts',
      you: 'Você',
      yourPosition: 'Você está em {position}º',
      noPosition: 'Você ainda não pontuou neste período.',
      rankingEmpty: 'Ninguém pontuou neste período ainda.',
      anonymous: 'Torcedor',
    },
    communityFeed: {
      title: 'Comunidade',
      notFound: 'Esta página ainda não tem Comunidade.',
      members: '{n} membros',
      joinHint: 'Entre na Comunidade para ver o Feed e participar.',
      join: 'Entrar',
      request: 'Pedir para entrar',
      requested: 'Pedido enviado. A equipe da Comunidade vai responder.',
      inviteOnly: 'Esta Comunidade é só com convite.',
      removed: 'Você foi tirado desta Comunidade. Para voltar, só com convite.',
      termsTitle: 'Termos da Comunidade',
      acceptAndJoin: 'Li e aceito. Entrar',
      accept: 'Li e aceito',
      readTerms: 'Ler os termos',
      termsRequired: 'Os termos mudaram. Aceite a versão nova para escrever.',
      sanctioned: 'Você não pode escrever agora. Veja suas punições no seu Perfil.',
      slowDown: 'Espere um pouco antes de enviar de novo.',
      placeholder: 'Escreva para a Comunidade',
      publish: 'Publicar',
      feed: 'Feed da Comunidade',
      empty: 'Nada no Feed ainda. Comece a conversa!',
      more: 'Ver mais',
      pinned: 'Fixado',
      onlyYou: 'Só você vê',
      team: 'Equipe',
      unknownAuthor: 'Torcedor',
      likeLabel: 'Curtir, {n} curtidas',
      comments: '{n} comentários',
      commentPlaceholder: 'Escreva um comentário',
      comment: 'Comentar',
      report: 'Denunciar',
      reportLabel: 'Denunciar {name}',
      reportReason: 'Motivo',
      reportSend: 'Enviar denúncia',
      reportSent: 'Denúncia enviada. A moderação vai olhar.',
      reportError: 'Não deu para enviar a denúncia. Tente de novo.',
      hide: 'Esconder',
      hidden: 'Escondido. A moderação vê o que foi feito.',
      mute: 'Silenciar',
      muteFor: 'Silenciar por',
      minutes: '{n} min',
      muted: 'Silenciado por {n} min nesta Comunidade.',
      error: 'Não deu certo agora. Tente de novo.',
    },
    communityPlay: {
      title: 'Jogar',
      titleOf: 'Jogar · {name}',
      notFound: 'Esta página ainda não tem Comunidade.',
      joinHint: 'Entre na Comunidade (no Feed) para votar nas enquetes e jogar a trivia.',
      inviteOnly: 'Esta Comunidade é só por convite.',
      polls: 'Enquetes',
      trivia: 'Trivia',
      poll: 'Enquete',
      emptyPolls: 'Nenhuma enquete por aqui ainda.',
      emptyTrivia: 'Nenhuma pergunta de trivia por aqui ainda.',
      more: 'Ver mais',
      closed: 'encerrada',
      closedNow: 'A votação já fechou.',
      manOfMatch: 'Craque do jogo',
      voteFor: 'Votar em {option}',
      result: '{option}: {share}',
      yourVote: 'seu voto',
      oneVote: '1 voto',
      votes: '{n} votos',
      voted: 'Voto registrado.',
      alreadyVoted: 'Você já votou nesta enquete.',
      answerWith: 'Responder {option}',
      answers: '{n} respostas · {c} acertos',
      right: 'Você acertou!',
      wrong: 'Não foi dessa vez.',
      correct: 'resposta certa',
      yourAnswer: 'sua resposta',
      alreadyAnswered: 'Você já respondeu esta pergunta.',
      notAllowed: 'Você não pode participar agora nesta Comunidade.',
      slowDown: 'Calma: tente de novo em alguns segundos.',
      error: 'Não deu certo. Tente de novo.',
    },
    liveChat: {
      title: 'Chat do jogo',
      log: 'Mensagens do chat',
      empty: 'Ninguém escreveu ainda. Comece a conversa!',
      placeholder: 'Escreva uma mensagem',
      send: 'Enviar',
      hide: 'Esconder o chat',
      show: 'Mostrar o chat',
      hidden: 'Chat escondido.',
      pinned: 'Fixada',
      sponsoredBy: 'Patrocínio',
      sponsorMessage: 'Mensagem do patrocinador',
      host: 'Anfitrião',
      onlyYou: 'Só você vê esta mensagem',
      report: 'Denunciar',
      reportLabel: 'Denunciar a mensagem de {name}',
      reportReason: 'Motivo',
      reportSend: 'Enviar denúncia',
      reportCancel: 'Cancelar',
      reportSent: 'Denúncia enviada. A moderação vai olhar.',
      reportError: 'Não deu para enviar a denúncia. Tente de novo.',
      reportReasons: {
        hate: 'Ódio ou discriminação',
        harassment: 'Assédio',
        threat: 'Ameaça',
        sexual: 'Conteúdo sexual',
        spam: 'Spam',
        betting: 'Aposta',
        personal_data: 'Dados pessoais',
        other: 'Outro motivo',
      },
      unknownAuthor: 'Torcedor',
      reconnecting: 'Reconectando…',
      crowd: 'Muita gente falando: mostrando uma seleção das mensagens.',
      tvJoin: 'Participe pelo celular',
      cancelled: 'Anulado',
      states: {
        scheduled: 'A sala abre perto do início do jogo.',
        open: '',
        frozen: 'A moderação congelou a sala. Você pode continuar lendo.',
        read_only_peak: 'A sala está cheia e ficou só leitura.',
        closed: 'A sala foi encerrada. As mensagens ficam para leitura.',
      },
      sendError: 'Não deu para enviar agora. Tente de novo.',
      slowMode: 'Espere {s} s para mandar outra mensagem.',
      reactionsLabel: 'Reagir ao jogo',
      reactions: {
        fire: 'Fogo',
        clap: 'Aplausos',
        shock: 'Susto',
        laugh: 'Risada',
        angry: 'Raiva',
        ball: 'Bola',
      },
      reactionCount: '{reaction}, {n}',
      unavailable: 'O chat não está disponível agora. As mensagens param de atualizar.',
      siteKey: 'Para participar do chat, o site precisa da chave publicável do site (sem widget).',
      poll: {
        label: 'Enquete',
        manOfMatch: 'Quem foi o craque do jogo?',
        closed: 'Votação encerrada',
        votes: '{n} votos',
        oneVote: '1 voto',
        yourVote: 'seu voto',
        voteFor: 'Votar em {option}',
        result: '{option}: {share}',
        error: 'Não deu para votar agora. Tente de novo.',
        alreadyVoted: 'Você já votou nesta enquete.',
        closedNow: 'A votação desta enquete já fechou.',
        notAllowed: 'Você não pode votar nesta enquete agora.',
        voted: 'Voto registrado.',
      },
    },
    champions: {
      title: 'Galeria de campeões',
      champion: 'Campeão',
      runnerUpLabel: 'Vice',
      runnerUp: 'Vice: {name}',
      ranking: 'Mais títulos',
      titles: { one: '{n} título', other: '{n} títulos' },
      empty: 'Ainda não temos a lista de campeões desta competição.',
      shown: { one: 'Última edição de {total}', other: 'Últimas {n} de {total} edições' },
    },
    lineups: {
      title: 'Escalações',
      starters: 'Titulares',
      substitutes: 'Reservas',
      coach: 'Técnico',
      notAnnounced: 'Escalação ainda não divulgada.',
      notAnnouncedHint: 'Os times costumam divulgar cerca de uma hora antes do jogo.',
      pitchLabel: 'Escalação no campo: {teams}',
      positions: { G: 'GOL', D: 'DEF', M: 'MEI', F: 'ATA' },
    },
  },
  es: {
    status: {
      scheduled: 'Programado',
      starting: 'Por comenzar',
      live: 'En vivo',
      break: 'Entretiempo',
      finished: 'Finalizado',
      postponed: 'Aplazado',
      cancelled: 'Cancelado',
      suspended: 'Suspendido',
      abandoned: 'Abandonado',
    },
    loading: 'Cargando…',
    error: 'No pudimos cargar los datos ahora.',
    notFound: 'No encontramos este contenido.',
    missingKey: 'Configura la clave publicable de Galaxie Sports.',
    invalidKey: 'Clave publicable inválida o revocada.',
    fan: {
      signIn: 'Inicia sesión para participar.',
      signInAction: 'Iniciar sesión',
      readOnly: 'Los perfiles de 13 a 17 años pueden leer y pronosticar, pero no escribir aquí.',
      restricted: 'Esta función no está disponible para menores de 13 años.',
      needsGuardian: 'Para usar esta función, falta la autorización de quien es responsable de ti.',
      expired: 'Tu sesión terminó. Inicia sesión de nuevo para participar.',
      ageCheck: {
        title: 'Confirma que tienes 18 años o más para participar.',
        notice:
          'Para confirmar que tienes 18 años o más, {client} usa Galaxie Sports, que hace la verificación con Didit, socio especializado, en la Unión Europea.',
        noticeFace:
          'Didit pide una selfie con prueba de vida y estima tu edad. Si tiene dudas, pide una foto de un documento y la compara con la selfie.',
        noticeKeep:
          'Solo nos quedamos con el resultado (si tienes 18 años o más). No se guardan la fecha de nacimiento, la foto, el documento ni los datos del rostro: Didit los borra apenas decide.',
        noticeOptional: 'No estás obligado a usar tu rostro.',
        noticeDocument: 'Si prefieres, verifica solo con un documento, sin selfie.',
        noticeWithout: 'Sin verificar, sigues leyendo y reaccionando, pero no escribes ni recibes Premio.',
        noticeRights: 'Tus derechos y la política de privacidad:',
        noticePrivacyLink: 'política de privacidad de {client}',
        clientFallback: 'este sitio',
        consent:
          'Acepto que {client}, a través de Galaxie Sports y de Didit (que hace la verificación), trate mis datos biométricos (selfie, prueba de vida y, si hace falta, la comparación con el documento) solo para confirmar si tengo 18 años o más. Sé que estos datos pueden tratarse fuera de mi país, que puedo desistir en cualquier momento antes de terminar y, después, pedir a {client} que revoque la aceptación.',
        start: 'Verificar edad',
        starting: 'Abriendo la verificación…',
        pending: 'Revisando tu verificación. Tarda unos segundos.',
        waiting: 'Todavía no recibimos el resultado. Si no terminaste la verificación, inténtalo de nuevo.',
        check: 'Actualizar',
        review: 'Tu verificación está en revisión. Vuelve más tarde.',
        failed: 'No fue posible confirmar tu edad.',
        retry: 'Reintentar',
        limit: 'Alcanzaste el límite de intentos. Inténtalo de nuevo más tarde.',
        error: 'La verificación no está disponible ahora. Inténtalo de nuevo en unos instantes.',
        documentTitle: '¿Prefieres no usar tu rostro?',
        documentNotice:
          'Puedes confirmar tu edad solo con un documento con foto, sin selfie ni prueba de vida. Didit lee la fecha de nacimiento y comprueba que el documento sea válido. Solo guardamos el resultado y Didit borra el documento después.',
        documentStart: 'Verificar solo con documento',
        notInCountry:
          'La verificación de edad no está disponible en tu país. Para confirmar tu edad, usa el camino del propio sitio.',
      },
      guardianRequest: {
        title: 'Pide la autorización de quien es responsable de ti',
        notice: 'Para que participes, la ley pide la autorización de quien es responsable de ti.',
        noticeEmail:
          'Le vamos a mandar un correo a esa persona. Verá lo que quieres hacer aquí, sin tu nombre.',
        noticeKeep:
          'Guardamos tu rango de edad, las respuestas y un código hecho a partir del correo. Nunca el correo en sí ni tu fecha de nacimiento.',
        noticeLimits: 'Hasta los 18, no vas a poder escribir texto libre, chatear en privado ni comprar.',
        noticeCancel:
          'Si cambias de idea, quien es responsable de ti puede cancelarla con el mismo enlace, y tú también puedes cancelarla aquí en el sitio cuando aparezca la opción.',
        emailLabel: 'Correo de quien es responsable de ti',
        voiceQuestion: '¿Quieres participar?',
        voiceYes: 'Sí, quiero',
        voiceUnsure: 'Todavía no sé',
        voiceHint: 'Tu respuesta va junto con la solicitud.',
        send: 'Enviar la solicitud',
        sending: 'Enviando…',
        pending:
          'Solicitud enviada. Avísale a esa persona que revise su correo: el enlace vale hasta el {date}.',
        otherEmail: 'Enviar a otro correo',
        denied: 'La solicitud no fue autorizada. Puedes pedirla de nuevo a partir del {date}.',
        invalidEmail: 'Revisa el correo.',
        voiceRequired: 'Responde si quieres participar.',
        limit: 'Demasiadas solicitudes ahora. Inténtalo de nuevo más tarde.',
        error: 'No se pudo enviar ahora. Inténtalo de nuevo en un momento.',
        alreadyGranted: 'Quien es responsable de ti ya autorizó. Lo que se permitió ya vale aquí.',
        revoke: 'Cancelar la autorización de quien es responsable de ti',
        revokeConfirm:
          '¿Cancelar ahora? Lo que se permitió deja de valer, y para volver necesitas hacer una nueva solicitud.',
        revokeYes: 'Sí, cancelar',
        revokeNo: 'Volver',
        revoked: 'Autorización cancelada.',
      },
    },
    forbidden: 'Esta clave no habilita este contenido. Revisa el widget y el plan en el portal Galaxie.',
    retry: 'Reintentar',
    previousPage: 'Página anterior',
    nextPage: 'Página siguiente',
    pagination: 'Páginas',
    pageOf: 'Página {page} de {pages}',
    versus: 'vs',
    penalties: 'pen.',
    emptyLive: 'No hay partidos en vivo ahora.',
    emptyDay: 'No hay partidos en esta fecha.',
    emptyStandings: 'La tabla aún no está disponible.',
    emptyWatch: 'Transmisión aún no confirmada.',
    liveNow: 'En vivo ahora',
    todayGames: 'Partidos del día',
    games: 'Partidos',
    results: 'Resultados',
    tomorrowGames: 'Partidos de mañana',
    yesterdayGames: 'Partidos de ayer',
    upcomingGames: 'Próximos partidos',
    todayResults: 'Resultados del día',
    yesterdayResults: 'Resultados de ayer',
    referee: 'Árbitro',
    derby: 'Clásico',
    standings: 'Posiciones',
    whereToWatch: 'Dónde ver',
    toConfirm: 'Canal por confirmar',
    watch: 'Ver',
    updated: 'Actualizado',
    columns: { team: 'Equipo', points: 'Pts', played: 'PJ', won: 'G', drawn: 'E', lost: 'P', goalDiff: 'DG' },
    columnTitles: {
      rank: 'Posición',
      points: 'Puntos',
      played: 'Partidos jugados',
      won: 'Ganados',
      drawn: 'Empatados',
      lost: 'Perdidos',
      otLosses: 'Derrotas en prórroga o penales',
      bonusPoints: 'Puntos bonus',
      percentage: 'Rendimiento',
      winPct: 'Porcentaje de victorias',
      ratio: 'Porcentaje (puntos a favor ÷ en contra)',
      gamesBehind: 'Juegos detrás del líder',
      units: {
        goals: { for: 'Goles a favor', against: 'Goles en contra', diff: 'Diferencia de goles' },
        points: { for: 'Puntos a favor', against: 'Puntos en contra', diff: 'Diferencia de puntos' },
        runs: { for: 'Carreras anotadas', against: 'Carreras permitidas', diff: 'Diferencia de carreras' },
        sets: { for: 'Sets ganados', against: 'Sets perdidos', diff: 'Diferencia de sets' },
      },
    },
    standingsGap: 'Posiciones omitidas',
    zones: {
      libertadores: 'Libertadores',
      libertadores_group_stage: 'Libertadores (fase de grupos)',
      libertadores_qualifying: 'Libertadores (fase previa)',
      sudamericana: 'Sudamericana',
      sudamericana_knockout_playoff: 'Sudamericana (repechaje)',
      champions_league: 'Champions League',
      champions_league_qualifying: 'Champions League (fase previa)',
      europa_league: 'Europa League',
      europa_league_knockout_playoff: 'Europa League (repechaje)',
      conference_league: 'Conference League',
      round_of_16: 'Octavos de final',
      round_of_32: 'Dieciseisavos de final',
      semi_finals: 'Semifinales',
      quarter_finals: 'Cuartos de final',
      knockout_playoff: 'Repechaje de eliminación directa',
      playoff: 'Playoffs',
      promotion: 'Ascenso',
      relegation_playoff: 'Repechaje por el descenso',
      relegation: 'Descenso',
      elimination: 'Eliminación',
      playoffs: 'Playoffs',
      liguilla: 'Liguilla',
      quadrangulars: 'Cuadrangulares',
      championship_group: 'Grupo por el título',
      play_in: 'Play-in',
      group_stage: 'Fase de grupos',
      league_phase: 'Fase liga',
      qualification: 'Fase previa',
      final: 'Final',
      final_round: 'Fase final',
      final_series: 'Serie final',
      next_round: 'Siguiente fase',
      relegation_round: 'Grupo por la permanencia',
      tone_direct: 'Clasificación',
      tone_qualifying: 'Fase previa',
      tone_second: 'Segunda copa continental',
      tone_third: 'Tercera copa continental',
      provider_text: 'translate',
    },
    media: {
      free_tv: 'TV abierta',
      pay_tv: 'TV paga',
      streaming_svod: 'Streaming',
      streaming_free: 'Streaming gratis',
      youtube: 'YouTube',
      official_app: 'App oficial',
      radio: 'Radio',
    },
    access: { free: 'Gratis', subscription: 'Suscripción', ppv: 'Pay-per-view', unknown: '' },
    watchGroups: {
      freeTv: 'TV abierta',
      payTv: 'Canales pagos',
      alsoOn: 'Disponible también en',
      included: 'Incluido',
      addon: 'Adicional',
      includedServices: 'Streamings incluidos',
      addonsAvailable: 'Disponible como adicional',
      priceFrom: 'desde {price}',
      free: 'gratis',
      yourOperator: 'Tu operadora',
      notInYourOperator: 'Este partido no está en la grilla de tu operadora.',
      toConfirmTitle: 'Canal de este partido a confirmar',
      toConfirmHint:
        'Quién tiene los derechos en el país y dónde están esos canales. El canal del partido se conoce más cerca del encuentro.',
      toConfirmLiveHint: 'Quién tiene los derechos en el país y dónde están esos canales.',
      notConfirmedTitle: 'No confirmamos el canal de este partido',
      confirmedPre: 'Se ve por {channels}',
      confirmedLive: 'En vivo por {channels}',
      confirmedPost: 'Transmitido por {channels}',
      confirmedSource: 'Fuente: {publisher}',
      kind: {
        pay_tv_operator: 'Operadora de TV paga',
        vmvpd: 'TV paga por internet',
        telco_bundle: 'Paquete de telefonía y TV',
        streaming: 'Streaming',
      },
    },
    context: {
      title: 'Contexto del partido',
      scenario: 'Antes del partido',
      recap: 'Después del partido',
      empty: 'El contexto de este partido se publica más cerca del encuentro.',
      aiNote: 'Texto generado con IA a partir de los datos del partido.',
      race: {
        title: 'Contexto de la carrera',
        scenario: 'Antes de la carrera',
        recap: 'Después de la carrera',
        empty: 'El contexto de esta carrera se publica más cerca de la largada.',
        aiNote: 'Texto generado con IA a partir de los datos de la carrera.',
      },
      fight: {
        title: 'Contexto de la pelea',
        scenario: 'Antes de la pelea',
        recap: 'Después de la pelea',
        empty: 'El contexto de esta pelea se publica más cerca del evento.',
        aiNote: 'Texto generado con IA a partir de los datos de la pelea.',
      },
    },
    stakes: {
      title: 'Qué está en juego',
      empty: 'Nada decisivo en juego en este partido.',
      cheer: 'Grito de la hinchada',
      derby: 'Clásico',
    },
    matchStats: {
      title: 'Estadísticas del partido',
      empty: 'Sin estadísticas para este partido.',
      notStarted: 'Las estadísticas aparecen cuando empiece el partido.',
    },
    videos: {
      title: 'Videos del partido',
      empty: 'Los videos de este partido aparecen aquí apenas se publiquen.',
      play: 'Ver: {title}',
      close: 'Cerrar video',
    },
    h2h: {
      title: 'Historial',
      wins: 'Victorias',
      draws: 'Empates',
      since: '{n} partidos desde {year}',
      played: '{n} partidos',
      allTime: 'Historial completo: {n} partidos',
      recent: 'Últimos enfrentamientos',
      empty: 'Los equipos todavía no se enfrentaron.',
    },
    countdown: {
      startsIn: 'Empieza en',
      starting: 'Por comenzar',
      units: { d: 'días', h: 'horas', m: 'min', s: 'seg' },
    },
    schedule: {
      title: 'Agenda',
      next: 'Próximos partidos',
      recent: 'Últimos resultados',
      empty: 'No hay partidos en las próximas semanas.',
      home: 'Local',
      away: 'Visitante',
      result: { W: 'G', D: 'E', L: 'P' },
    },
    screen: {
      back: 'Volver',
      tabs: {
        round: 'Fecha',
        table: 'Tabla',
        leaders: 'Goleadores',
        bracket: 'Eliminatorias',
        live: 'Minuto a minuto',
        stats: 'Estadísticas',
        lineups: 'Alineaciones',
        preview: 'Previa',
        schedule: 'Calendario',
        squad: 'Plantel',
      },
    },
    fixtures: {
      title: 'Partidos de la competición',
      previous: 'Fecha anterior',
      next: 'Próxima fecha',
      current: 'Ahora',
      empty: 'No hay partidos en esta temporada.',
      emptyRound: 'No hay partidos en este período.',
      previousDay: 'Día anterior',
      nextDay: 'Día siguiente',
    },
    teamCard: {
      title: 'Ficha del equipo',
      form: 'Forma reciente',
      next: 'Próximo partido',
      live: 'En vivo',
      competitions: 'Competiciones',
      noNext: 'Ningún partido programado.',
    },
    teamStats: {
      title: 'Estadísticas del equipo',
      summary: 'Resumen de la temporada',
      played: 'Partidos',
      won: 'Victorias',
      drawn: 'Empates',
      lost: 'Derrotas',
      goalsFor: 'Goles a favor',
      goalsAgainst: 'Goles en contra',
      perGame: '{x} por partido',
      form: 'Racha',
      homeAway: 'Local y visitante',
      home: 'Local',
      away: 'Visitante',
      cleanSheets: 'Valla invicta',
      failedToScore: 'Sin marcar',
      goalsByMinute: 'Goles por tramo de minutos',
      scored: 'Marcados',
      conceded: 'Recibidos',
      minuteRange: "{from}–{to}'",
      unknownMinute: 'Sin minuto',
      highlights: 'Rachas y mayores resultados',
      winStreak: 'Victorias seguidas',
      drawStreak: 'Empates seguidos',
      lossStreak: 'Derrotas seguidas',
      biggestWin: 'Mayor victoria',
      biggestLoss: 'Mayor derrota',
      penalties: 'Penales',
      penaltiesScored: '{scored} de {total}',
      formations: 'Formaciones más usadas',
      games: '{n} partidos',
      cards: 'Tarjetas por tramo de minutos',
      yellow: 'Amarillas',
      red: 'Rojas',
      updated: 'Actualizado el {date}',
      empty: 'Sin estadísticas de este equipo para la temporada.',
    },
    extra: {
      referee: 'Árbitro',
      halftime: '1T {home}–{away}',
      aggregate: 'Global {home}–{away}',
      venueTime: 'Hora local: {time}',
      addToCalendar: 'Añadir al calendario',
      calendarShort: '+ Calendario',
      ownGoal: 'en contra',
      penalty: 'pen.',
      possession: 'Posesión',
      shots: 'Remates',
      onTarget: 'Al arco',
      formation: 'Formación',
      goalsFor: 'GF',
      goalsAgainst: 'GC',
      form: 'Racha',
      percentage: '%',
      leader: 'Líder',
      decisive: 'Partidos decisivos',
      position: '{rank}º · {competition}',
      writtenAt: 'Escrito a las {time}',
      intensity: 'Intensidad',
    },
    sport: {
      period: {
        q: 'C{n}',
        s: 'S{n}',
        h: '{n}T',
        p: 'P{n}',
        i: '{n}',
        ot: 'Prór.',
        so: 'Pen.',
        extra: 'Extra',
      },
      total: 'Total',
      units: {
        points: { for: 'PF', against: 'PC', diff: 'DIF' },
        runs: { for: 'CA', against: 'CR', diff: 'DIF' },
        sets: { for: 'SG', against: 'SP', diff: 'DIF' },
      },
      otLosses: 'PP',
      bonusPoints: 'PB',
      winPct: '%G',
      ratio: '%',
      rhe: { r: 'C', h: 'H', e: 'E' },
      gamesBehind: 'JD',
    },
    racing: {
      result: 'Resultado',
      weekend: 'Fin de semana del GP',
      calendar: 'Calendario',
      position: 'Pos.',
      driver: 'Piloto',
      team: 'Equipo',
      time: 'Tiempo',
      grid: 'Sal.',
      laps: 'Vueltas',
      pits: 'Paradas',
      fastestLap: 'Vuelta rápida',
      points: 'Pts',
      wins: 'Victorias',
      podiums: 'Podios',
      poles: 'Poles',
      races: 'Carreras',
      titles: 'Títulos',
      drivers: 'Pilotos',
      constructors: 'Constructores',
      empty: 'El resultado sale cuando termine la sesión.',
      emptyCalendar: 'Sin carreras en esta temporada.',
      winner: 'Ganó: {name}',
      championship: '{n}º en el campeonato',
      season: 'Temporada {year}',
      career: 'Carrera',
      bestFinish: 'Mejor resultado',
      next: 'Próxima',
    },
    fights: {
      card: 'Cartelera',
      mainEvent: 'Pelea estelar',
      segments: {
        main_card: 'Cartelera principal',
        prelims: 'Preliminares',
        early_prelims: 'Preliminares iniciales',
      },
      roundTime: 'R{round} · {time}',
      scorecards: 'Jueces: {cards}',
      record: 'Récord',
      lastFights: 'Últimas peleas',
      upcoming: 'Próximos eventos',
      empty: 'La cartelera aún no fue anunciada.',
      emptyCalendar: 'Sin eventos programados.',
      recordValue: '{w}-{l}-{d}',
      win: 'G',
      loss: 'P',
      draw: 'E',
      versus: 'vs. {name}',
    },
    timeline: {
      title: 'Minuto a minuto',
      kinds: {
        goal: 'Gol',
        own_goal: 'Gol en contra',
        penalty_goal: 'Gol de penal',
        penalty_missed: 'Penal errado',
        yellow_card: 'Tarjeta amarilla',
        second_yellow: 'Segunda amarilla',
        red_card: 'Tarjeta roja',
        substitution: 'Cambio',
        var: 'VAR',
        shootout_scored: 'Penal convertido',
        shootout_missed: 'Penal errado',
        touchdown: 'Touchdown',
        field_goal: 'Gol de campo',
        safety: 'Safety',
        behind: 'Behind',
        penalty: 'Penalización',
        other: 'Jugada',
      },
      markers: {
        kickoff: 'Inicio del partido',
        halftime: 'Entretiempo',
        second_half: 'Segundo tiempo',
        end_of_regulation: 'Fin del tiempo reglamentario',
        extra_time: 'Prórroga',
        penalty_shootout: 'Tanda de penales',
        full_time: 'Final del partido',
      },
      var: {
        'goal cancelled': 'Gol anulado',
        'goal confirmed': 'Gol confirmado',
        'goal disallowed': 'Gol anulado',
        'goal disallowed - offside': 'Gol anulado por offside',
        'goal disallowed - foul': 'Gol anulado por falta',
        'penalty confirmed': 'Penal confirmado',
        'penalty cancelled': 'Penal anulado',
        'penalty awarded': 'Penal sancionado',
        'card upgrade': 'Tarjeta cambiada a roja',
        'card reviewed': 'Tarjeta revisada',
        'red card cancelled': 'Roja anulada',
        'goal disallowed - handball': 'Gol anulado por mano',
        'goal disallowed - video review': 'Gol anulado por el VAR',
        'goal under review - offside': 'Gol en revisión por offside',
        'card upgrade confirmed': 'Roja confirmada tras la revisión',
        'card upgrade cancelled': 'Tarjeta mantenida tras la revisión',
        'red card confirmed': 'Roja confirmada',
        'original decision changed': 'Decisión original cambiada',
      },
      varReview: 'Revisión',
      disallowed: 'Anulado',
      assist: 'Asistencia: {name}',
      playerIn: 'Entra',
      playerOut: 'Sale',
      empty: 'No hay jugadas registradas en este partido.',
      notStarted: 'Las jugadas aparecen aquí apenas empiece el partido.',
    },
    equestrian: {
      results: 'Resultados',
      ranking: 'Ranking',
      calendar: 'Calendario de pruebas',
      rider: 'Jinete',
      horse: 'Caballo',
      combination: 'Binomio',
      faults: 'Faltas',
      time: 'Tiempo',
      prize: 'Premio',
      points: 'Pts',
      starts: 'Pruebas',
      wins: 'Victorias',
      podiums: 'Podios',
      horses: 'Caballos',
      riders: 'Jinetes',
      recent: 'Últimos resultados',
      pedigree: 'Pedigrí',
      sire: 'Padre',
      dam: 'Madre',
      damSire: 'Abuelo materno',
      age: '{age} años',
      gender: { mare: 'Yegua', stallion: 'Semental', gelding: 'Castrado', male: 'Macho' },
      grandPrix: 'GP',
      empty: 'Sin resultados en esta prueba.',
      emptyCalendar: 'Ninguna prueba en el período.',
      emptyRanking: 'Ranking no disponible.',
    },
    prediction: {
      title: 'Pronóstico del partido',
      home: 'Gana el local',
      draw: 'Empate',
      away: 'Gana el visitante',
      wins: 'Gana {team}',
      winsOrDraws: '{team} gana o empata',
      open: 'Partido sin favorito',
      over: 'Más de {line} goles',
      under: 'Menos de {line} goles',
      teamOver: '{team}: más de {line} goles',
      teamUnder: '{team}: menos de {line} goles',
      goals: 'Goles',
      comparisonTitle: 'Comparación',
      comparison: {
        form: 'Momento',
        attack: 'Ataque',
        defense: 'Defensa',
        poisson: 'Probabilidad (Poisson)',
        h2h: 'Historial',
        goals: 'Goles',
        total: 'General',
      },
      probabilities: 'Probabilidad de cada resultado',
      note: 'Pronóstico estadístico, a partir del historial de los equipos.',
      empty: 'Pronóstico aún no disponible para este partido.',
      updatedAt: 'Actualizado el',
    },
    odds: {
      title: 'Cuotas del partido',
      markets: {
        match_winner: 'Resultado final',
        double_chance: 'Doble oportunidad',
        goals_over_under: 'Total de goles',
        both_teams_score: 'Ambos marcan',
      },
      home: 'Local',
      draw: 'Empate',
      away: 'Visitante',
      homeDraw: 'Local o empate',
      homeAway: 'Local o visitante',
      drawAway: 'Empate o visitante',
      over: 'Más de {line}',
      under: 'Menos de {line}',
      yes: 'Sí',
      no: 'No',
      best: 'Máxima {odd}',
      bookmakers: { one: 'Promedio de {n} casa', other: 'Promedio de {n} casas' },
      bookmakersShort: { one: '{n} casa', other: '{n} casas' },
      notice: '+18 · Jugá con responsabilidad.',
      empty: 'Cuotas aún no disponibles para este partido.',
      updatedAt: 'Actualizado el',
    },
    leaders: {
      goals: 'Goleadores',
      assists: 'Asistencias',
      cards: 'Tarjetas',
      goalsCol: 'Goles',
      assistsCol: 'Asist.',
      player: 'Jugador',
      team: 'Equipo',
      appearances: 'PJ',
      appearancesLong: 'Partidos',
      yellow: 'Amarillas',
      red: 'Rojas',
      empty: 'Las estadísticas de jugadores de esta competición aún no están disponibles.',
      updatedAt: 'Actualizado el',
    },
    olympics: {
      medals: 'Medallero',
      today: '{country} hoy',
      schedule: 'Programación',
      athletes: 'Atletas · {country}',
      history: 'Historial de medallas',
      edition: 'Edición',
      country: 'País',
      gold: 'Oro',
      silver: 'Plata',
      bronze: 'Bronce',
      total: 'Total',
      medalEvent: 'Por medalla',
      medalsToday: 'Medallas del día',
      noUnits: 'Ninguna prueba de {country} este día.',
      emptySchedule: 'Ninguna prueba este día.',
      noAthletes: 'Ningún atleta encontrado.',
      withheld: 'Medallero en revisión: las medallas de esta edición aún no están completas.',
      totals: 'Suma de {n} ediciones',
    },
    sidelined: {
      title: 'Bajas',
      out: 'Baja',
      doubtful: 'Duda',
      category: { injury: 'Lesión', suspension: 'Sanción', illness: 'Enfermedad', other: 'Otro motivo' },
      until: 'Vuelta prevista: {date}',
      noReturn: 'Sin fecha de vuelta',
      since: 'Desde {date}',
      empty: 'No hay bajas informadas.',
      unknown: 'La lista de bajas todavía no salió.',
      pick: 'Elige un partido o un equipo.',
    },
    squad: {
      title: 'Plantel',
      positions: {
        Goalkeeper: 'Arqueros',
        Defender: 'Defensores',
        Midfielder: 'Mediocampistas',
        Attacker: 'Delanteros',
      },
      others: 'Otros',
      coaches: 'Entrenadores',
      age: '{age} años',
      players: '{n} jugadores',
      season: 'Temporada {year}',
      number: 'Camiseta {number}',
      empty: 'Plantel no disponible.',
    },
    player: {
      season: 'Temporada {year}',
      appearances: 'Partidos',
      goals: 'Goles',
      assists: 'Asistencias',
      minutes: 'Minutos',
      yellow: 'Amarillas',
      red: 'Rojas',
      rating: 'Nota',
      clubs: 'Clubes',
      seasons: 'Por temporada',
      trophies: 'Títulos',
      transfers: 'Transferencias',
      current: 'Actual',
      coach: 'Entrenador',
      age: '{age} años',
      apps: { one: '{n} partido', other: '{n} partidos' },
      goalsCount: { one: '{n} gol', other: '{n} goles' },
      more: 'y {count} más',
      empty: 'Sin partidos en esta temporada.',
      positions: {
        Goalkeeper: 'Arquero',
        Defender: 'Defensor',
        Midfielder: 'Mediocampista',
        Attacker: 'Delantero',
      },
      places: {
        Winner: 'Campeón',
        '2nd Place': 'Subcampeón',
        '3rd Place': 'Tercer puesto',
        '4th Place': 'Cuarto puesto',
      },
      transferTypes: {
        Loan: 'Préstamo',
        Free: 'Libre',
        'Back from Loan': 'Fin de préstamo',
        Transfer: 'Transferencia',
      },
    },
    transfers: {
      title: 'Altas y bajas del mercado',
      titleOf: 'Mercado · {name}',
      arrivals: 'Llegadas',
      departures: 'Salidas',
      in: 'Llegó',
      out: 'Salió',
      from: 'de {club}',
      to: 'a {club}',
      kind: {
        loan: 'Préstamo',
        loan_return: 'Vuelta de préstamo',
        free: 'Libre',
        fee: 'Compra',
        transfer: 'Definitiva',
      },
      empty: 'Ningún fichaje en el período.',
      pick: 'Elige un equipo o una competición.',
    },
    bracket: {
      title: 'Llaves',
      empty: 'Sin eliminatorias en esta temporada (todavía).',
      rounds: 'Fases',
      aggregate: 'Global',
      firstLeg: 'Ida',
      secondLeg: 'Vuelta',
      game: 'Partido {n}',
      series: 'Serie',
      penaltiesShort: 'pen.',
      tbd: 'Por definir',
      advanced: 'clasificado',
    },
    channelGuide: {
      today: 'Hoy en tus canales',
      tomorrow: 'Mañana en tus canales',
      day: '{date} en tus canales',
      empty: 'Ningún partido en tus canales este día.',
      noList: 'La grilla aparece cuando se confirme la lista de canales.',
      channels: 'Canales',
    },
    shop: {
      title: 'Productos oficiales',
      productsOf: 'Productos de {name}',
      buy: 'Comprar',
      priceAt: 'precio de {when}',
      disclosure:
        'Enlaces de socios: podemos recibir una comisión por las compras. El precio y el stock son de la tienda.',
      empty: 'No hay productos oficiales disponibles ahora.',
      inStore: 'En la tienda {store}',
    },
    derbies: {
      title: 'Clásicos de la semana',
      titleDays: 'Clásicos de los próximos {n} días',
      empty: 'No hay clásicos en los próximos {n} días.',
      intensity: 'Rivalidad {n} de 5',
      draws: '{n} empates',
      scopes: {
        city: 'De la ciudad',
        state: 'Regional',
        national: 'Nacional',
        continental: 'Continental',
        international: 'Internacional',
      },
    },
    campaigns: {
      title: 'Campañas y premios',
      tabCampaigns: 'Campañas',
      tabPrizes: 'Mis premios',
      empty: 'No hay campañas abiertas ahora.',
      status: { published: 'Abierta', closed: 'Cerrada' },
      window: 'Del {from} al {to}',
      from: 'Desde el {from}',
      year: 'Ranking del año {year}',
      month: 'Ranking de {month}',
      rank: '{n}.º puesto',
      rankRange: 'Del {from}.º al {to}.º puesto',
      level: 'Al llegar al nivel {n}',
      step: '{step} de {name}',
      kinds: {
        physical: 'Producto',
        coupon: 'Cupón',
        ticket: 'Entrada',
        experience: 'Experiencia',
        badge: 'Insignia',
      },
      quantity: { one: '{n} unidad', other: '{n} unidades' },
      value: 'Valor de referencia {value}',
      regulation: 'Ver reglamento',
      hideRegulation: 'Cerrar reglamento',
      prizesEmpty: 'Todavía no ganaste premios. Pronosticá y subí en el ranking.',
      prizeStatus: { awarded: 'Ganado', pending_client: 'Con el organizador', delivered: 'Entregado' },
      position: '{n}.º puesto',
      code: 'Código',
      pendingNote: 'El organizador se comunica con el titular de la cuenta para la entrega.',
      adultsOnly: 'Los premios son solo para mayores de 18 años. Seguís ganando logros y cartas.',
      note: 'Participar es gratis: sin compra y sin sorteo. Quien entrega el premio es el organizador.',
    },
    album: {
      title: 'Álbum de cartas',
      count: '{n} de {total} cartas',
      familyCount: '{n} de {total}',
      empty: 'Todavía no hay cartas para mostrar aquí.',
      filterLabel: 'Mostrar',
      filters: { all: 'Todas', owned: 'Tengo', missing: 'Faltan' },
      missing: 'Falta',
      copies: 'x{n}',
      earnedOn: 'Ganada el {date}',
      howTo: '{step} de {name}: {threshold}',
      close: 'Cerrar',
      reward: 'Al completarla: {kind} {name}',
      rewardDone: 'Completada el {date}. Desbloqueaste: {kind} {name}',
      paused:
        'Un logro de esta colección está apagado en el programa: solo se completa cuando el logro vuelva.',
      unavailable: 'No disponible por ahora',
      otherCards: 'Otras cartas',
      cosmeticKinds: { frame: 'Marco', background: 'Fondo', title: 'Título' },
      cardLabel: '{name}, {step}',
      rarities: {
        common: 'Común',
        special: 'Especial',
        rare: 'Rara',
        historic: 'Histórica',
        legendary: 'Legendaria',
      },
      note: 'Cada carta viene de un escalón de logro: sin sorteo, sin compra y sin intercambio.',
    },
    achievements: {
      title: 'Mis logros',
      tabShelf: 'Logros',
      tabRanking: 'Ranking',
      tabProfile: 'Perfil',
      profile: {
        cosmeticsTitle: 'Aspecto del perfil',
        none: 'Ninguno',
        unlockLevel: 'Se desbloquea en el nivel {level}',
        unlockCollection: 'Se desbloquea al completar la colección {name}',
        unlockAchievement: 'Se desbloquea con {step} de {name}',
        animated: 'Animado',
        showcaseTitle: 'Vitrina',
        showcaseSlots: '{n} de {slots} espacios (nivel {level})',
        showcaseAuto: 'La vitrina muestra las piezas más recientes hasta que la ordenes.',
        showcaseEmpty: 'Gana un logro o completa una colección para ponerlo en la vitrina.',
        add: 'Agregar',
        addLabel: 'Pieza para la vitrina',
        remove: 'Quitar',
        up: 'Subir',
        down: 'Bajar',
        save: 'Guardar vitrina',
        reset: 'Volver a las más recientes',
        saved: 'Perfil actualizado.',
        error: 'No se pudo guardar. Intenta de nuevo.',
        note: 'Nada de esto se vende: marco, fondo y título vienen de nivel, logro o colección.',
      },
      empty: 'Todavía no tienes logros. Sigue los partidos y pronostica para ganar el primero.',
      lifetime: 'Todas las temporadas',
      season: 'Temporada {season}',
      seasonLabel: 'Período',
      locked: 'Bloqueado',
      complete: 'Completo',
      endsAt: 'Sale del programa el {date}. Lo que ya ganaste se queda.',
      progress: '{count} de {next}',
      rarity: '{pct} de los hinchas lo tienen',
      earned: '{n} de {total} ganados',
      steps: { bronze: 'Bronce', silver: 'Plata', gold: 'Oro', platinum: 'Platino', legendary: 'Legendario' },
      families: {
        loyalty: 'Fidelidad',
        predictions: 'Pronósticos',
        results: 'Resultados',
        moments: 'Momentos',
        explorer: 'Explorador',
        rhythm: 'Ritmo',
        knowledge: 'Conocimiento',
        community: 'Comunidad',
        collector: 'Coleccionista',
        consumption: 'Contenido',
      },
      otherFamily: 'Otros',
      close: 'Cerrar',
      stepLine: '{step}: {threshold}',
      unique: 'Logro único',
      earners: 'Quién ya lo ganó',
      earnersTotal: '{n} hinchas ya lo ganaron',
      earnersNone: 'Nadie lo ganó todavía. ¡Sé el primero!',
      share: 'Compartir',
      shareCaption: 'Logro en el programa de hinchas',
      reached: '¡Llegaste a {step} en {name}!',
      rankingMonth: 'Mes',
      rankingYear: 'Año',
      points: '{n} pts',
      you: 'Tú',
      yourPosition: 'Estás en el puesto {position}',
      noPosition: 'Todavía no sumaste puntos en este período.',
      rankingEmpty: 'Nadie sumó puntos en este período todavía.',
      anonymous: 'Hincha',
    },
    communityFeed: {
      title: 'Comunidad',
      notFound: 'Esta página todavía no tiene Comunidad.',
      members: '{n} miembros',
      joinHint: 'Únete a la Comunidad para ver el feed y participar.',
      join: 'Unirme',
      request: 'Pedir unirme',
      requested: 'Solicitud enviada. El equipo de la Comunidad responderá.',
      inviteOnly: 'Esta Comunidad es solo con invitación.',
      removed: 'Te sacaron de esta Comunidad. Para volver, solo con invitación.',
      termsTitle: 'Términos de la Comunidad',
      acceptAndJoin: 'Leí y acepto. Unirme',
      accept: 'Leí y acepto',
      readTerms: 'Leer los términos',
      termsRequired: 'Los términos cambiaron. Acepta la nueva versión para escribir.',
      sanctioned: 'No puedes escribir ahora. Mira tus sanciones en tu perfil.',
      slowDown: 'Espera un poco antes de enviar de nuevo.',
      placeholder: 'Escribe para la Comunidad',
      publish: 'Publicar',
      feed: 'Feed de la Comunidad',
      empty: 'Todavía no hay nada en el feed. ¡Empieza la conversación!',
      more: 'Ver más',
      pinned: 'Fijado',
      onlyYou: 'Solo tú lo ves',
      team: 'Equipo',
      unknownAuthor: 'Hincha',
      likeLabel: 'Me gusta, {n} me gusta',
      comments: '{n} comentarios',
      commentPlaceholder: 'Escribe un comentario',
      comment: 'Comentar',
      report: 'Denunciar',
      reportLabel: 'Denunciar a {name}',
      reportReason: 'Motivo',
      reportSend: 'Enviar denuncia',
      reportSent: 'Denuncia enviada. La moderación la revisará.',
      reportError: 'No se pudo enviar la denuncia. Inténtalo de nuevo.',
      hide: 'Ocultar',
      hidden: 'Oculto. La moderación ve lo que se hizo.',
      mute: 'Silenciar',
      muteFor: 'Silenciar por',
      minutes: '{n} min',
      muted: 'Silenciado por {n} min en esta Comunidad.',
      error: 'No funcionó ahora. Inténtalo de nuevo.',
    },
    communityPlay: {
      title: 'Jugar',
      titleOf: 'Jugar · {name}',
      notFound: 'Esta página aún no tiene Comunidad.',
      joinHint: 'Únete a la Comunidad (en el feed) para votar en las encuestas y jugar la trivia.',
      inviteOnly: 'Esta Comunidad es solo por invitación.',
      polls: 'Encuestas',
      trivia: 'Trivia',
      poll: 'Encuesta',
      emptyPolls: 'Aún no hay encuestas.',
      emptyTrivia: 'Aún no hay preguntas de trivia.',
      more: 'Ver más',
      closed: 'cerrada',
      closedNow: 'La votación ya cerró.',
      manOfMatch: 'Figura del partido',
      voteFor: 'Votar por {option}',
      result: '{option}: {share}',
      yourVote: 'tu voto',
      oneVote: '1 voto',
      votes: '{n} votos',
      voted: 'Voto registrado.',
      alreadyVoted: 'Ya votaste en esta encuesta.',
      answerWith: 'Responder {option}',
      answers: '{n} respuestas · {c} aciertos',
      right: '¡Acertaste!',
      wrong: 'Esta vez no.',
      correct: 'respuesta correcta',
      yourAnswer: 'tu respuesta',
      alreadyAnswered: 'Ya respondiste esta pregunta.',
      notAllowed: 'Ahora no puedes participar en esta Comunidad.',
      slowDown: 'Calma: inténtalo de nuevo en unos segundos.',
      error: 'No funcionó. Inténtalo de nuevo.',
    },
    liveChat: {
      title: 'Chat del partido',
      log: 'Mensajes del chat',
      empty: 'Nadie escribió todavía. ¡Empieza la conversación!',
      placeholder: 'Escribe un mensaje',
      send: 'Enviar',
      hide: 'Ocultar el chat',
      show: 'Mostrar el chat',
      hidden: 'Chat oculto.',
      pinned: 'Fijado',
      sponsoredBy: 'Patrocinio',
      sponsorMessage: 'Mensaje del patrocinador',
      host: 'Anfitrión',
      onlyYou: 'Solo tú ves este mensaje',
      report: 'Denunciar',
      reportLabel: 'Denunciar el mensaje de {name}',
      reportReason: 'Motivo',
      reportSend: 'Enviar denuncia',
      reportCancel: 'Cancelar',
      reportSent: 'Denuncia enviada. La moderación lo va a revisar.',
      reportError: 'No se pudo enviar la denuncia. Inténtalo de nuevo.',
      reportReasons: {
        hate: 'Odio o discriminación',
        harassment: 'Acoso',
        threat: 'Amenaza',
        sexual: 'Contenido sexual',
        spam: 'Spam',
        betting: 'Apuestas',
        personal_data: 'Datos personales',
        other: 'Otro motivo',
      },
      unknownAuthor: 'Hincha',
      reconnecting: 'Reconectando…',
      crowd: 'Mucha gente hablando: mostramos una selección de los mensajes.',
      tvJoin: 'Participa desde el celular',
      cancelled: 'Anulado',
      states: {
        scheduled: 'La sala abre cerca del inicio del partido.',
        open: '',
        frozen: 'La moderación congeló la sala. Puedes seguir leyendo.',
        read_only_peak: 'La sala está llena y quedó solo de lectura.',
        closed: 'La sala cerró. Los mensajes quedan para lectura.',
      },
      sendError: 'No se pudo enviar ahora. Inténtalo de nuevo.',
      slowMode: 'Espera {s} s para enviar otro mensaje.',
      reactionsLabel: 'Reaccionar al partido',
      reactions: {
        fire: 'Fuego',
        clap: 'Aplausos',
        shock: 'Susto',
        laugh: 'Risa',
        angry: 'Enojo',
        ball: 'Pelota',
      },
      reactionCount: '{reaction}, {n}',
      unavailable: 'El chat no está disponible ahora. Los mensajes dejan de actualizarse.',
      siteKey: 'Para participar del chat, el sitio necesita la clave publicable del sitio (sin widget).',
      poll: {
        label: 'Encuesta',
        manOfMatch: '¿Quién fue la figura del partido?',
        closed: 'Votación cerrada',
        votes: '{n} votos',
        oneVote: '1 voto',
        yourVote: 'tu voto',
        voteFor: 'Votar por {option}',
        result: '{option}: {share}',
        error: 'No se pudo votar ahora. Inténtalo de nuevo.',
        alreadyVoted: 'Ya votaste en esta encuesta.',
        closedNow: 'La votación de esta encuesta ya cerró.',
        notAllowed: 'No puedes votar en esta encuesta ahora.',
        voted: 'Voto registrado.',
      },
    },
    champions: {
      title: 'Galería de campeones',
      champion: 'Campeón',
      runnerUpLabel: 'Subcampeón',
      runnerUp: 'Subcampeón: {name}',
      ranking: 'Más títulos',
      titles: { one: '{n} título', other: '{n} títulos' },
      empty: 'Todavía no tenemos la lista de campeones de esta competición.',
      shown: { one: 'Última edición de {total}', other: 'Últimas {n} de {total} ediciones' },
    },
    lineups: {
      title: 'Alineaciones',
      starters: 'Titulares',
      substitutes: 'Suplentes',
      coach: 'Entrenador',
      notAnnounced: 'Alineación aún no confirmada.',
      notAnnouncedHint: 'Los equipos suelen confirmarla una hora antes del partido.',
      pitchLabel: 'Alineación en la cancha: {teams}',
      positions: { G: 'POR', D: 'DEF', M: 'MED', F: 'DEL' },
    },
  },
  en: {
    status: {
      scheduled: 'Scheduled',
      starting: 'Starting',
      live: 'Live',
      break: 'Half-time',
      finished: 'Full time',
      postponed: 'Postponed',
      cancelled: 'Cancelled',
      suspended: 'Suspended',
      abandoned: 'Abandoned',
    },
    loading: 'Loading…',
    error: "We couldn't load the data right now.",
    notFound: "We couldn't find this content.",
    missingKey: 'Set your Galaxie Sports publishable key.',
    invalidKey: 'Invalid or revoked publishable key.',
    fan: {
      signIn: 'Sign in to take part.',
      signInAction: 'Sign in',
      readOnly: "Profiles aged 13 to 17 can read and make predictions, but can't post here.",
      restricted: "This feature isn't available to children under 13.",
      needsGuardian: 'To use this feature, you need your parent or guardian to say yes first.',
      expired: 'Your session ended. Sign in again to take part.',
      ageCheck: {
        title: 'Confirm you are 18 or older to take part.',
        notice:
          'To confirm you are 18 or older, {client} uses Galaxie Sports, which runs the check through Didit, a specialist partner, in the European Union.',
        noticeFace:
          'Didit asks for a selfie with a liveness check and estimates your age. If unsure, it asks for a photo of an ID document and compares it with the selfie.',
        noticeKeep:
          'We keep only the result (whether you are 18 or older). Your date of birth, photo, document and face data are not stored: Didit deletes them right after the decision.',
        noticeOptional: "You don't have to use your face.",
        noticeDocument: 'If you prefer, verify with an ID document only, without a selfie.',
        noticeWithout:
          "Without verifying, you can keep reading and reacting, but you can't write or receive Prizes.",
        noticeRights: 'Your rights and the privacy policy:',
        noticePrivacyLink: "{client}'s privacy policy",
        clientFallback: 'this site',
        consent:
          'I agree that {client}, through Galaxie Sports and Didit (which runs the check), may process my biometric data (selfie, liveness check and, if needed, a match with my ID) only to confirm whether I am 18 or older. I know this data may be processed outside my country, that I can stop at any time before finishing and, afterwards, ask {client} to withdraw my consent.',
        start: 'Verify age',
        starting: 'Opening the verification…',
        pending: 'Checking your verification. This takes a few seconds.',
        waiting: "We haven't received the result yet. If you didn't finish the verification, try again.",
        check: 'Refresh',
        review: 'Your verification is under review. Check back later.',
        failed: "We couldn't confirm your age.",
        retry: 'Try again',
        limit: "You've reached the attempt limit. Try again later.",
        error: 'Verification is unavailable right now. Try again in a moment.',
        documentTitle: 'Prefer not to use your face?',
        documentNotice:
          'You can confirm your age with a photo ID only, without a selfie or liveness check. Didit reads the date of birth and checks that the document is valid. We keep only the result, and Didit deletes the document afterwards.',
        documentStart: 'Verify with ID only',
        notInCountry:
          'Age verification is not available in your country. To confirm your age, use the site’s own process.',
      },
      guardianRequest: {
        title: 'Ask your parent or guardian for permission',
        notice: 'To take part, the law requires permission from your parent or guardian.',
        noticeEmail: "We'll email them. They'll see what you want to do here, without your name.",
        noticeKeep:
          'We keep your age range, the answers and a code made from the email address. Never the address itself or your date of birth.',
        noticeLimits: "Until you're 18, you can't write free text, chat in private or buy things.",
        noticeCancel:
          'If you change your mind, your parent or guardian can cancel it with the same link, and you can also cancel it here on the site when the option shows up.',
        emailLabel: "Your parent or guardian's email",
        voiceQuestion: 'Do you want to take part?',
        voiceYes: 'Yes, I do',
        voiceUnsure: "I'm not sure yet",
        voiceHint: 'Your answer goes along with the request.',
        send: 'Send the request',
        sending: 'Sending…',
        pending: 'Request sent. Let them know to check their email: the link works until {date}.',
        otherEmail: 'Send to another email',
        denied: 'The request was not approved. You can ask again from {date}.',
        invalidEmail: 'Check the email address.',
        voiceRequired: 'Tell us whether you want to take part.',
        limit: 'Too many requests right now. Try again later.',
        error: "Couldn't send right now. Try again in a moment.",
        alreadyGranted: 'Your parent or guardian has already said yes. What they allowed already works here.',
        revoke: "Cancel your parent or guardian's permission",
        revokeConfirm:
          'Cancel now? What was allowed stops working, and to get it back you need to make a new request.',
        revokeYes: 'Yes, cancel',
        revokeNo: 'Go back',
        revoked: 'Permission cancelled.',
      },
    },
    forbidden: "This key doesn't unlock this content. Check the widget and plan in the Galaxie portal.",
    retry: 'Try again',
    previousPage: 'Previous page',
    nextPage: 'Next page',
    pagination: 'Pages',
    pageOf: 'Page {page} of {pages}',
    versus: 'vs',
    penalties: 'pens',
    emptyLive: 'No live games right now.',
    emptyDay: 'No games on this date.',
    emptyStandings: 'Standings are not available yet.',
    emptyWatch: 'Broadcast not confirmed yet.',
    liveNow: 'Live now',
    todayGames: "Today's games",
    games: 'Games',
    results: 'Results',
    tomorrowGames: "Tomorrow's games",
    yesterdayGames: "Yesterday's games",
    upcomingGames: 'Upcoming games',
    todayResults: "Today's results",
    yesterdayResults: "Yesterday's results",
    referee: 'Referee',
    derby: 'Derby',
    standings: 'Standings',
    whereToWatch: 'Where to watch',
    toConfirm: 'Channel to be confirmed',
    watch: 'Watch',
    updated: 'Updated',
    columns: { team: 'Team', points: 'Pts', played: 'P', won: 'W', drawn: 'D', lost: 'L', goalDiff: 'GD' },
    columnTitles: {
      rank: 'Position',
      points: 'Points',
      played: 'Played',
      won: 'Won',
      drawn: 'Drawn',
      lost: 'Lost',
      otLosses: 'Overtime and shootout losses',
      bonusPoints: 'Bonus points',
      percentage: 'Points percentage',
      winPct: 'Win percentage',
      ratio: 'Percentage (points for ÷ against)',
      gamesBehind: 'Games behind the leader',
      units: {
        goals: { for: 'Goals for', against: 'Goals against', diff: 'Goal difference' },
        points: { for: 'Points for', against: 'Points against', diff: 'Point differential' },
        runs: { for: 'Runs scored', against: 'Runs allowed', diff: 'Run differential' },
        sets: { for: 'Sets won', against: 'Sets lost', diff: 'Set difference' },
      },
    },
    standingsGap: 'Positions not shown',
    zones: {
      libertadores: 'Libertadores',
      libertadores_group_stage: 'Libertadores (group stage)',
      libertadores_qualifying: 'Libertadores (qualifying)',
      sudamericana: 'Sudamericana',
      sudamericana_knockout_playoff: 'Sudamericana (play-offs)',
      champions_league: 'Champions League',
      champions_league_qualifying: 'Champions League (qualifying)',
      europa_league: 'Europa League',
      europa_league_knockout_playoff: 'Europa League (play-offs)',
      conference_league: 'Conference League',
      round_of_16: 'Round of 16',
      round_of_32: 'Round of 32',
      semi_finals: 'Semi-finals',
      quarter_finals: 'Quarter-finals',
      knockout_playoff: 'Knockout play-offs',
      playoff: 'Play-offs',
      promotion: 'Promotion',
      relegation_playoff: 'Relegation play-off',
      relegation: 'Relegation',
      elimination: 'Elimination',
      playoffs: 'Play-offs',
      liguilla: 'Liguilla',
      quadrangulars: 'Quadrangulars',
      championship_group: 'Championship group',
      play_in: 'Play-in',
      group_stage: 'Group stage',
      league_phase: 'League phase',
      qualification: 'Qualification',
      final: 'Final',
      final_round: 'Final round',
      final_series: 'Final series',
      next_round: 'Next round',
      relegation_round: 'Relegation round',
      tone_direct: 'Direct qualification',
      provider_text: 'keep',
      tone_qualifying: 'Qualifying round',
      tone_second: 'Second continental cup',
      tone_third: 'Third continental cup',
    },
    media: {
      free_tv: 'Free-to-air TV',
      pay_tv: 'Pay TV',
      streaming_svod: 'Streaming',
      streaming_free: 'Free streaming',
      youtube: 'YouTube',
      official_app: 'Official app',
      radio: 'Radio',
    },
    access: { free: 'Free', subscription: 'Subscription', ppv: 'Pay-per-view', unknown: '' },
    watchGroups: {
      freeTv: 'Free-to-air TV',
      payTv: 'Pay TV channels',
      alsoOn: 'Also available on',
      included: 'Included',
      addon: 'Add-on',
      includedServices: 'Streaming included',
      addonsAvailable: 'Available as an add-on',
      priceFrom: 'from {price}',
      free: 'free',
      yourOperator: 'Your operator',
      notInYourOperator: 'This match is not in the lineup of your operator.',
      toConfirmTitle: 'Channel for this match to be confirmed',
      toConfirmHint:
        'Rights holders in this country and where those channels are. The match channel is announced closer to kick-off.',
      toConfirmLiveHint: 'Rights holders in this country and where those channels are.',
      notConfirmedTitle: "We couldn't confirm the channel for this match",
      confirmedPre: 'On {channels}',
      confirmedLive: 'Live on {channels}',
      confirmedPost: 'Broadcast on {channels}',
      confirmedSource: 'Source: {publisher}',
      kind: {
        pay_tv_operator: 'Pay TV operator',
        vmvpd: 'Live TV streaming',
        telco_bundle: 'Telecom bundle with TV',
        streaming: 'Streaming',
      },
    },
    context: {
      title: 'Match context',
      scenario: 'Before the match',
      recap: 'After the match',
      empty: 'The context for this match is published closer to kick-off.',
      aiNote: 'Text generated with AI from the match data.',
      race: {
        title: 'Race context',
        scenario: 'Before the race',
        recap: 'After the race',
        empty: 'The context for this race is published closer to the start.',
        aiNote: 'Text generated with AI from the race data.',
      },
      fight: {
        title: 'Fight context',
        scenario: 'Before the fight',
        recap: 'After the fight',
        empty: 'The context for this fight is published closer to the event.',
        aiNote: 'Text generated with AI from the fight data.',
      },
    },
    stakes: {
      title: "What's at stake",
      empty: 'Nothing decisive at stake in this match.',
      cheer: 'Fan chant',
      derby: 'Derby',
    },
    matchStats: {
      title: 'Match stats',
      empty: 'No stats for this match.',
      notStarted: 'Stats appear once the match kicks off.',
    },
    videos: {
      title: 'Match videos',
      empty: 'Videos of this match show up here as soon as they are out.',
      play: 'Watch: {title}',
      close: 'Close video',
    },
    h2h: {
      title: 'Head to head',
      wins: 'Wins',
      draws: 'Draws',
      since: '{n} matches since {year}',
      played: '{n} matches',
      allTime: 'All-time: {n} matches',
      recent: 'Recent meetings',
      empty: 'These teams have not met yet.',
    },
    countdown: {
      startsIn: 'Starts in',
      starting: 'Starting soon',
      units: { d: 'days', h: 'hrs', m: 'min', s: 'sec' },
    },
    schedule: {
      title: 'Schedule',
      next: 'Upcoming matches',
      recent: 'Recent results',
      empty: 'No matches in the coming weeks.',
      home: 'Home',
      away: 'Away',
      result: { W: 'W', D: 'D', L: 'L' },
    },
    screen: {
      back: 'Back',
      tabs: {
        round: 'Fixtures',
        table: 'Table',
        leaders: 'Top scorers',
        bracket: 'Knockout',
        live: 'Live',
        stats: 'Stats',
        lineups: 'Lineups',
        preview: 'Preview',
        schedule: 'Schedule',
        squad: 'Squad',
      },
    },
    fixtures: {
      title: 'Competition matches',
      previous: 'Previous round',
      next: 'Next round',
      current: 'Now',
      empty: 'No matches this season.',
      emptyRound: 'No matches in this period.',
      previousDay: 'Previous day',
      nextDay: 'Next day',
    },
    teamCard: {
      title: 'Team card',
      form: 'Recent form',
      next: 'Next match',
      live: 'Live',
      competitions: 'Competitions',
      noNext: 'No match scheduled.',
    },
    teamStats: {
      title: 'Team statistics',
      summary: 'Season summary',
      played: 'Played',
      won: 'Won',
      drawn: 'Drawn',
      lost: 'Lost',
      goalsFor: 'Goals for',
      goalsAgainst: 'Goals against',
      perGame: '{x} per game',
      form: 'Form',
      homeAway: 'Home and away',
      home: 'Home',
      away: 'Away',
      cleanSheets: 'Clean sheets',
      failedToScore: 'Failed to score',
      goalsByMinute: 'Goals by minute',
      scored: 'Scored',
      conceded: 'Conceded',
      minuteRange: "{from}–{to}'",
      unknownMinute: 'No minute',
      highlights: 'Streaks and biggest results',
      winStreak: 'Wins in a row',
      drawStreak: 'Draws in a row',
      lossStreak: 'Defeats in a row',
      biggestWin: 'Biggest win',
      biggestLoss: 'Biggest defeat',
      penalties: 'Penalties',
      penaltiesScored: '{scored} of {total}',
      formations: 'Most used formations',
      games: '{n} games',
      cards: 'Cards by minute',
      yellow: 'Yellow',
      red: 'Red',
      updated: 'Updated {date}',
      empty: 'No statistics for this team this season.',
    },
    extra: {
      referee: 'Referee',
      halftime: 'HT {home}–{away}',
      aggregate: 'Agg. {home}–{away}',
      venueTime: 'Local time: {time}',
      addToCalendar: 'Add to calendar',
      calendarShort: '+ Calendar',
      ownGoal: 'og',
      penalty: 'pen.',
      possession: 'Possession',
      shots: 'Shots',
      onTarget: 'On target',
      formation: 'Formation',
      goalsFor: 'GF',
      goalsAgainst: 'GA',
      form: 'Form',
      percentage: '%',
      leader: 'Leader',
      decisive: 'Decisive games',
      position: '#{rank} · {competition}',
      writtenAt: 'Written at {time}',
      intensity: 'Intensity',
    },
    sport: {
      period: { q: 'Q{n}', s: 'S{n}', h: 'H{n}', p: 'P{n}', i: '{n}', ot: 'OT', so: 'SO', extra: 'Extra' },
      total: 'T',
      units: {
        points: { for: 'PF', against: 'PA', diff: 'DIFF' },
        runs: { for: 'RS', against: 'RA', diff: 'DIFF' },
        sets: { for: 'SW', against: 'SL', diff: 'DIFF' },
      },
      otLosses: 'OTL',
      bonusPoints: 'BP',
      winPct: 'PCT',
      ratio: '%',
      rhe: { r: 'R', h: 'H', e: 'E' },
      gamesBehind: 'GB',
    },
    racing: {
      result: 'Result',
      weekend: 'Grand Prix weekend',
      calendar: 'Calendar',
      position: 'Pos',
      driver: 'Driver',
      team: 'Team',
      time: 'Time',
      grid: 'Grid',
      laps: 'Laps',
      pits: 'Stops',
      fastestLap: 'Fastest lap',
      points: 'Pts',
      wins: 'Wins',
      podiums: 'Podiums',
      poles: 'Poles',
      races: 'Races',
      titles: 'Titles',
      drivers: 'Drivers',
      constructors: 'Constructors',
      empty: 'Results appear when the session ends.',
      emptyCalendar: 'No races this season.',
      winner: 'Won by {name}',
      championship: 'P{n} in the championship',
      season: '{year} season',
      career: 'Career',
      bestFinish: 'Best finish',
      next: 'Next',
    },
    fights: {
      card: 'Fight card',
      mainEvent: 'Main event',
      segments: { main_card: 'Main card', prelims: 'Prelims', early_prelims: 'Early prelims' },
      roundTime: 'R{round} · {time}',
      scorecards: 'Judges: {cards}',
      record: 'Record',
      lastFights: 'Recent fights',
      upcoming: 'Upcoming events',
      empty: 'The card has not been announced yet.',
      emptyCalendar: 'No events scheduled.',
      recordValue: '{w}-{l}-{d}',
      win: 'W',
      loss: 'L',
      draw: 'D',
      versus: 'vs. {name}',
    },
    timeline: {
      title: 'Play by play',
      kinds: {
        goal: 'Goal',
        own_goal: 'Own goal',
        penalty_goal: 'Penalty goal',
        penalty_missed: 'Missed penalty',
        yellow_card: 'Yellow card',
        second_yellow: 'Second yellow',
        red_card: 'Red card',
        substitution: 'Substitution',
        var: 'VAR',
        shootout_scored: 'Penalty scored',
        shootout_missed: 'Penalty missed',
        touchdown: 'Touchdown',
        field_goal: 'Field goal',
        safety: 'Safety',
        behind: 'Behind',
        penalty: 'Penalty',
        other: 'Incident',
      },
      markers: {
        kickoff: 'Kick-off',
        halftime: 'Half-time',
        second_half: 'Second half',
        end_of_regulation: 'End of regulation',
        extra_time: 'Extra time',
        penalty_shootout: 'Penalty shootout',
        full_time: 'Full time',
      },
      var: {
        'goal cancelled': 'Goal disallowed',
        'goal confirmed': 'Goal confirmed',
        'goal disallowed': 'Goal disallowed',
        'goal disallowed - offside': 'Goal disallowed for offside',
        'goal disallowed - foul': 'Goal disallowed for a foul',
        'penalty confirmed': 'Penalty confirmed',
        'penalty cancelled': 'Penalty overturned',
        'penalty awarded': 'Penalty awarded',
        'card upgrade': 'Card upgraded to red',
        'card reviewed': 'Card reviewed',
        'red card cancelled': 'Red card overturned',
        'goal disallowed - handball': 'Goal disallowed for handball',
        'goal disallowed - video review': 'Goal disallowed after video review',
        'goal under review - offside': 'Goal under review for offside',
        'card upgrade confirmed': 'Red card confirmed after review',
        'card upgrade cancelled': 'Card stands after review',
        'red card confirmed': 'Red card confirmed',
        'original decision changed': 'Original decision changed',
      },
      varReview: 'Review',
      disallowed: 'Disallowed',
      assist: 'Assist: {name}',
      playerIn: 'On',
      playerOut: 'Off',
      empty: 'No incidents recorded for this match.',
      notStarted: 'Incidents show up here as soon as the match starts.',
    },
    equestrian: {
      results: 'Results',
      ranking: 'Ranking',
      calendar: 'Competition calendar',
      rider: 'Rider',
      horse: 'Horse',
      combination: 'Combination',
      faults: 'Faults',
      time: 'Time',
      prize: 'Prize',
      points: 'Pts',
      starts: 'Starts',
      wins: 'Wins',
      podiums: 'Podiums',
      horses: 'Horses',
      riders: 'Riders',
      recent: 'Latest results',
      pedigree: 'Pedigree',
      sire: 'Sire',
      dam: 'Dam',
      damSire: 'Dam sire',
      age: '{age} years old',
      gender: { mare: 'Mare', stallion: 'Stallion', gelding: 'Gelding', male: 'Male' },
      grandPrix: 'GP',
      empty: 'No results for this competition.',
      emptyCalendar: 'No competitions in this period.',
      emptyRanking: 'Ranking unavailable.',
    },
    prediction: {
      title: 'Match prediction',
      home: 'Home win',
      draw: 'Draw',
      away: 'Away win',
      wins: '{team} to win',
      winsOrDraws: '{team} to win or draw',
      open: 'No clear favourite',
      over: 'Over {line} goals',
      under: 'Under {line} goals',
      teamOver: '{team}: over {line} goals',
      teamUnder: '{team}: under {line} goals',
      goals: 'Goals',
      comparisonTitle: 'Comparison',
      comparison: {
        form: 'Form',
        attack: 'Attack',
        defense: 'Defence',
        poisson: 'Probability (Poisson)',
        h2h: 'Head to head',
        goals: 'Goals',
        total: 'Overall',
      },
      probabilities: 'Chance of each result',
      note: 'Statistical prediction based on both teams’ record.',
      empty: 'Prediction not available for this match yet.',
      updatedAt: 'Updated',
    },
    odds: {
      title: 'Match odds',
      markets: {
        match_winner: 'Full time result',
        double_chance: 'Double chance',
        goals_over_under: 'Total goals',
        both_teams_score: 'Both teams to score',
      },
      home: 'Home',
      draw: 'Draw',
      away: 'Away',
      homeDraw: 'Home or draw',
      homeAway: 'Home or away',
      drawAway: 'Draw or away',
      over: 'Over {line}',
      under: 'Under {line}',
      yes: 'Yes',
      no: 'No',
      best: 'Best {odd}',
      bookmakers: { one: 'Average of {n} bookmaker', other: 'Average of {n} bookmakers' },
      bookmakersShort: { one: '{n} bookmaker', other: '{n} bookmakers' },
      notice: '18+ · Please gamble responsibly.',
      empty: 'Odds not available for this match yet.',
      updatedAt: 'Updated',
    },
    leaders: {
      goals: 'Top scorers',
      assists: 'Assists',
      cards: 'Cards',
      goalsCol: 'Goals',
      assistsCol: 'Assists',
      player: 'Player',
      team: 'Team',
      appearances: 'GP',
      appearancesLong: 'Games',
      yellow: 'Yellow cards',
      red: 'Red cards',
      empty: 'Player stats for this competition are not available yet.',
      updatedAt: 'Updated',
    },
    olympics: {
      medals: 'Medal table',
      today: '{country} today',
      schedule: 'Schedule',
      athletes: 'Athletes · {country}',
      history: 'Medal history',
      edition: 'Games',
      country: 'Country',
      gold: 'Gold',
      silver: 'Silver',
      bronze: 'Bronze',
      total: 'Total',
      medalEvent: 'Medal event',
      medalsToday: 'Medals today',
      noUnits: 'No {country} events on this day.',
      emptySchedule: 'No events on this day.',
      noAthletes: 'No athletes found.',
      withheld: 'Medal table under review: this edition is not complete yet.',
      totals: 'Total of {n} Games',
    },
    sidelined: {
      title: 'Absences',
      out: 'Out',
      doubtful: 'Doubtful',
      category: { injury: 'Injury', suspension: 'Suspension', illness: 'Illness', other: 'Other reason' },
      until: 'Expected back: {date}',
      noReturn: 'No return date',
      since: 'Since {date}',
      empty: 'No absences reported.',
      unknown: 'The absence list is not out yet.',
      pick: 'Choose a match or a team.',
    },
    squad: {
      title: 'Squad',
      positions: {
        Goalkeeper: 'Goalkeepers',
        Defender: 'Defenders',
        Midfielder: 'Midfielders',
        Attacker: 'Forwards',
      },
      others: 'Others',
      coaches: 'Coaches',
      age: 'Age {age}',
      players: '{n} players',
      season: '{year} season',
      number: 'Shirt {number}',
      empty: 'Squad not available.',
    },
    player: {
      season: '{year} season',
      appearances: 'Apps',
      goals: 'Goals',
      assists: 'Assists',
      minutes: 'Minutes',
      yellow: 'Yellow cards',
      red: 'Red cards',
      rating: 'Rating',
      clubs: 'Clubs',
      seasons: 'By season',
      trophies: 'Trophies',
      transfers: 'Transfers',
      current: 'Current',
      coach: 'Head coach',
      age: '{age} years old',
      apps: { one: '{n} app', other: '{n} apps' },
      goalsCount: { one: '{n} goal', other: '{n} goals' },
      more: 'and {count} more',
      empty: 'No matches this season.',
      positions: {
        Goalkeeper: 'Goalkeeper',
        Defender: 'Defender',
        Midfielder: 'Midfielder',
        Attacker: 'Forward',
      },
      places: {
        Winner: 'Winner',
        '2nd Place': 'Runner-up',
        '3rd Place': 'Third place',
        '4th Place': 'Fourth place',
      },
      transferTypes: {
        Loan: 'Loan',
        Free: 'Free transfer',
        'Back from Loan': 'Loan return',
        Transfer: 'Transfer',
      },
    },
    transfers: {
      title: 'Transfer market',
      titleOf: 'Transfers · {name}',
      arrivals: 'Arrivals',
      departures: 'Departures',
      in: 'In',
      out: 'Out',
      from: 'from {club}',
      to: 'to {club}',
      kind: {
        loan: 'Loan',
        loan_return: 'Loan return',
        free: 'Free',
        fee: 'Fee',
        transfer: 'Permanent',
      },
      empty: 'No transfers in this period.',
      pick: 'Choose a team or a competition.',
    },
    bracket: {
      title: 'Bracket',
      empty: 'No knockout rounds this season (yet).',
      rounds: 'Rounds',
      aggregate: 'Aggregate',
      firstLeg: '1st leg',
      secondLeg: '2nd leg',
      game: 'Game {n}',
      series: 'Series',
      penaltiesShort: 'pens',
      tbd: 'TBD',
      advanced: 'advanced',
    },
    channelGuide: {
      today: 'Today on your channels',
      tomorrow: 'Tomorrow on your channels',
      day: '{date} on your channels',
      empty: 'No games on your channels on this day.',
      noList: 'The guide shows up once the channel list is confirmed.',
      channels: 'Channels',
    },
    shop: {
      title: 'Official merchandise',
      productsOf: '{name} merchandise',
      buy: 'Buy',
      priceAt: 'price as of {when}',
      disclosure:
        'Partner links: we may earn a commission on purchases. Price and stock are set by the store.',
      empty: 'No official products available right now.',
      inStore: 'At {store}',
    },
    derbies: {
      title: 'Derbies of the week',
      titleDays: 'Derbies in the next {n} days',
      empty: 'No derbies in the next {n} days.',
      intensity: 'Rivalry {n} of 5',
      draws: '{n} draws',
      scopes: {
        city: 'City',
        state: 'Regional',
        national: 'National',
        continental: 'Continental',
        international: 'International',
      },
    },
    campaigns: {
      title: 'Campaigns and prizes',
      tabCampaigns: 'Campaigns',
      tabPrizes: 'My prizes',
      empty: 'No open campaigns right now.',
      status: { published: 'Open', closed: 'Closed' },
      window: 'From {from} to {to}',
      from: 'From {from}',
      year: '{year} leaderboard',
      month: '{month} leaderboard',
      rank: '{n}{ord} place',
      rankRange: '{from}{ordFrom} to {to}{ordTo} place',
      level: 'On reaching Level {n}',
      step: '{step} in {name}',
      kinds: {
        physical: 'Product',
        coupon: 'Coupon',
        ticket: 'Ticket',
        experience: 'Experience',
        badge: 'Badge',
      },
      quantity: { one: '{n} unit', other: '{n} units' },
      value: 'Reference value {value}',
      regulation: 'Official rules',
      hideRegulation: 'Close rules',
      prizesEmpty: "You haven't won any prizes yet. Make predictions and climb the leaderboard.",
      prizeStatus: { awarded: 'Won', pending_client: 'With the organizer', delivered: 'Delivered' },
      position: '{n}{ord} place',
      code: 'Code',
      pendingNote: 'The organizer will contact the account holder to deliver it.',
      adultsOnly: 'Prizes are for adults (18+) only. You still earn achievements and cards.',
      note: 'Taking part is free: no purchase and no draw. The organizer delivers the prize.',
    },
    album: {
      title: 'Card album',
      count: '{n} of {total} cards',
      familyCount: '{n} of {total}',
      empty: 'No cards to show here yet.',
      filterLabel: 'Show',
      filters: { all: 'All', owned: 'Owned', missing: 'Missing' },
      missing: 'Missing',
      copies: 'x{n}',
      earnedOn: 'Earned on {date}',
      howTo: '{step} of {name}: {threshold}',
      close: 'Close',
      reward: 'Complete it to unlock: {kind} {name}',
      rewardDone: 'Completed on {date}. Unlocked: {kind} {name}',
      paused:
        'An achievement in this collection is off in the program: it only completes once the achievement is back.',
      unavailable: 'Not available right now',
      otherCards: 'Other cards',
      cosmeticKinds: { frame: 'Frame', background: 'Background', title: 'Title' },
      cardLabel: '{name}, {step}',
      rarities: {
        common: 'Common',
        special: 'Special',
        rare: 'Rare',
        historic: 'Historic',
        legendary: 'Legendary',
      },
      note: 'Each card comes from an achievement tier: no draws, no purchases and no trading.',
    },
    achievements: {
      title: 'My achievements',
      tabShelf: 'Achievements',
      tabRanking: 'Leaderboard',
      tabProfile: 'Profile',
      profile: {
        cosmeticsTitle: 'Profile look',
        none: 'None',
        unlockLevel: 'Unlocks at Level {level}',
        unlockCollection: 'Unlocks when you complete the {name} collection',
        unlockAchievement: 'Unlocks with {step} in {name}',
        animated: 'Animated',
        showcaseTitle: 'Showcase',
        showcaseSlots: '{n} of {slots} slots (Level {level})',
        showcaseAuto: 'The showcase shows your most recent pieces until you arrange it.',
        showcaseEmpty: 'Earn an achievement or complete a collection to put it in the showcase.',
        add: 'Add',
        addLabel: 'Piece for the showcase',
        remove: 'Remove',
        up: 'Move up',
        down: 'Move down',
        save: 'Save showcase',
        reset: 'Back to most recent',
        saved: 'Profile updated.',
        error: "Couldn't save. Try again.",
        note: 'Nothing here is for sale: frames, backgrounds and titles come from levels, achievements or collections.',
      },
      empty: 'No achievements yet. Follow the games and make predictions to earn your first one.',
      lifetime: 'All seasons',
      season: 'Season {season}',
      seasonLabel: 'Period',
      locked: 'Locked',
      complete: 'Complete',
      endsAt: 'Leaves the program on {date}. What you already earned stays.',
      progress: '{count} of {next}',
      rarity: '{pct} of fans have it',
      earned: '{n} of {total} earned',
      steps: {
        bronze: 'Bronze',
        silver: 'Silver',
        gold: 'Gold',
        platinum: 'Platinum',
        legendary: 'Legendary',
      },
      families: {
        loyalty: 'Loyalty',
        predictions: 'Predictions',
        results: 'Results',
        moments: 'Moments',
        explorer: 'Explorer',
        rhythm: 'Rhythm',
        knowledge: 'Knowledge',
        community: 'Community',
        collector: 'Collector',
        consumption: 'Content',
      },
      otherFamily: 'Other',
      close: 'Close',
      stepLine: '{step}: {threshold}',
      unique: 'One-time achievement',
      earners: 'Who has it',
      earnersTotal: '{n} fans have it',
      earnersNone: 'Nobody has it yet. Be the first!',
      share: 'Share',
      shareCaption: 'Achievement in the fan program',
      reached: 'You reached {step} in {name}!',
      rankingMonth: 'Month',
      rankingYear: 'Year',
      points: '{n} pts',
      you: 'You',
      yourPosition: 'You are #{position}',
      noPosition: 'You have no points in this period yet.',
      rankingEmpty: 'Nobody has scored in this period yet.',
      anonymous: 'Fan',
    },
    communityFeed: {
      title: 'Community',
      notFound: 'This page has no Community yet.',
      members: '{n} members',
      joinHint: 'Join the Community to see the feed and take part.',
      join: 'Join',
      request: 'Ask to join',
      requested: 'Request sent. The Community team will reply.',
      inviteOnly: 'This Community is invite-only.',
      removed: 'You were removed from this Community. You can only come back with an invite.',
      termsTitle: 'Community terms',
      acceptAndJoin: 'I have read and accept. Join',
      accept: 'I have read and accept',
      readTerms: 'Read the terms',
      termsRequired: 'The terms changed. Accept the new version to write.',
      sanctioned: 'You cannot write right now. See your sanctions in your profile.',
      slowDown: 'Wait a moment before sending again.',
      placeholder: 'Write to the Community',
      publish: 'Post',
      feed: 'Community feed',
      empty: 'Nothing in the feed yet. Start the conversation!',
      more: 'Show more',
      pinned: 'Pinned',
      onlyYou: 'Only you can see this',
      team: 'Team',
      unknownAuthor: 'Fan',
      likeLabel: 'Like, {n} likes',
      comments: '{n} comments',
      commentPlaceholder: 'Write a comment',
      comment: 'Comment',
      report: 'Report',
      reportLabel: 'Report {name}',
      reportReason: 'Reason',
      reportSend: 'Send report',
      reportSent: 'Report sent. Moderation will take a look.',
      reportError: 'Could not send the report. Try again.',
      hide: 'Hide',
      hidden: 'Hidden. Moderation can see what was done.',
      mute: 'Mute',
      muteFor: 'Mute for',
      minutes: '{n} min',
      muted: 'Muted for {n} min in this Community.',
      error: 'That did not work. Try again.',
    },
    communityPlay: {
      title: 'Play',
      titleOf: 'Play · {name}',
      notFound: 'This page has no Community yet.',
      joinHint: 'Join the Community (in the feed) to vote in polls and play trivia.',
      inviteOnly: 'This Community is invite only.',
      polls: 'Polls',
      trivia: 'Trivia',
      poll: 'Poll',
      emptyPolls: 'No polls here yet.',
      emptyTrivia: 'No trivia questions here yet.',
      more: 'See more',
      closed: 'closed',
      closedNow: 'Voting has closed.',
      manOfMatch: 'Player of the match',
      voteFor: 'Vote for {option}',
      result: '{option}: {share}',
      yourVote: 'your vote',
      oneVote: '1 vote',
      votes: '{n} votes',
      voted: 'Vote counted.',
      alreadyVoted: 'You already voted in this poll.',
      answerWith: 'Answer {option}',
      answers: '{n} answers · {c} correct',
      right: 'You got it!',
      wrong: 'Not this time.',
      correct: 'correct answer',
      yourAnswer: 'your answer',
      alreadyAnswered: 'You already answered this question.',
      notAllowed: 'You cannot take part in this Community right now.',
      slowDown: 'Slow down: try again in a few seconds.',
      error: 'That did not work. Try again.',
    },
    liveChat: {
      title: 'Match chat',
      log: 'Chat messages',
      empty: 'Nobody has written yet. Start the conversation!',
      placeholder: 'Write a message',
      send: 'Send',
      hide: 'Hide the chat',
      show: 'Show the chat',
      hidden: 'Chat hidden.',
      pinned: 'Pinned',
      sponsoredBy: 'Sponsored by',
      sponsorMessage: 'Sponsor message',
      host: 'Host',
      onlyYou: 'Only you can see this message',
      report: 'Report',
      reportLabel: 'Report the message from {name}',
      reportReason: 'Reason',
      reportSend: 'Send report',
      reportCancel: 'Cancel',
      reportSent: 'Report sent. Moderators will review it.',
      reportError: "Couldn't send the report. Try again.",
      reportReasons: {
        hate: 'Hate or discrimination',
        harassment: 'Harassment',
        threat: 'Threat',
        sexual: 'Sexual content',
        spam: 'Spam',
        betting: 'Betting',
        personal_data: 'Personal data',
        other: 'Other reason',
      },
      unknownAuthor: 'Fan',
      reconnecting: 'Reconnecting…',
      crowd: 'Lots of people talking: showing a selection of messages.',
      tvJoin: 'Join on your phone',
      cancelled: 'Disallowed',
      states: {
        scheduled: 'The room opens close to kickoff.',
        open: '',
        frozen: 'Moderators froze the room. You can keep reading.',
        read_only_peak: 'The room is full and became read-only.',
        closed: 'The room is closed. Messages stay available to read.',
      },
      sendError: "Couldn't send right now. Please try again.",
      slowMode: 'Wait {s} s before sending another message.',
      reactionsLabel: 'React to the match',
      reactions: {
        fire: 'Fire',
        clap: 'Applause',
        shock: 'Shock',
        laugh: 'Laugh',
        angry: 'Anger',
        ball: 'Ball',
      },
      reactionCount: '{reaction}, {n}',
      unavailable: 'The chat is not available right now. Messages stop updating.',
      siteKey: "To join the chat, the site needs the site's publishable key (not a widget key).",
      poll: {
        label: 'Poll',
        manOfMatch: 'Who was the player of the match?',
        closed: 'Voting closed',
        votes: '{n} votes',
        oneVote: '1 vote',
        yourVote: 'your vote',
        voteFor: 'Vote for {option}',
        result: '{option}: {share}',
        error: "Couldn't vote right now. Try again.",
        alreadyVoted: 'You already voted in this poll.',
        closedNow: 'Voting on this poll has already closed.',
        notAllowed: "You can't vote in this poll right now.",
        voted: 'Vote counted.',
      },
    },
    champions: {
      title: 'Roll of honour',
      champion: 'Champion',
      runnerUpLabel: 'Runner-up',
      runnerUp: 'Runner-up: {name}',
      ranking: 'Most titles',
      titles: { one: '{n} title', other: '{n} titles' },
      empty: 'We don’t have the list of champions for this competition yet.',
      shown: { one: 'Latest edition of {total}', other: 'Latest {n} of {total} editions' },
    },
    lineups: {
      title: 'Lineups',
      starters: 'Starting XI',
      substitutes: 'Substitutes',
      coach: 'Head coach',
      notAnnounced: 'Lineups not announced yet.',
      notAnnouncedHint: 'Teams usually announce them about an hour before kick-off.',
      pitchLabel: 'Lineup on the pitch: {teams}',
      positions: { G: 'GK', D: 'DF', M: 'MF', F: 'FW' },
    },
  },
  fr: {
    status: {
      scheduled: 'À venir',
      starting: 'Début imminent',
      live: 'En direct',
      break: 'Mi-temps',
      finished: 'Terminé',
      postponed: 'Reporté',
      cancelled: 'Annulé',
      suspended: 'Suspendu',
      abandoned: 'Abandonné',
    },
    loading: 'Chargement…',
    error: 'Impossible de charger les données pour le moment.',
    notFound: 'Ce contenu est introuvable.',
    missingKey: 'Configurez votre clé publique Galaxie Sports.',
    invalidKey: 'Clé publique invalide ou révoquée.',
    fan: {
      signIn: 'Connectez-vous pour participer.',
      signInAction: 'Se connecter',
      readOnly: 'Les profils de 13 à 17 ans peuvent lire et faire des prédictions, mais pas publier ici.',
      restricted: 'Cette fonction n’est pas offerte aux enfants de moins de 13 ans.',
      needsGuardian:
        'Pour utiliser cette fonction, il te faut d’abord l’autorisation de ton parent ou tuteur.',
      expired: 'Votre session a pris fin. Reconnectez-vous pour participer.',
      ageCheck: {
        title: 'Confirmez que vous avez 18 ans ou plus pour participer.',
        notice:
          'Pour confirmer que vous avez 18 ans ou plus, {client} utilise Galaxie Sports, qui fait la vérification par Didit, un partenaire spécialisé établi dans l’Union européenne.',
        noticeFace:
          'Didit demande un égoportrait avec preuve de vie et estime votre âge. En cas de doute, Didit demande la photo d’une pièce d’identité et la compare à l’égoportrait.',
        noticeKeep:
          'Nous gardons seulement le résultat (si vous avez 18 ans ou plus). Votre date de naissance, votre photo, votre pièce d’identité et les données de votre visage ne sont pas conservées : Didit les supprime tout de suite après la décision.',
        noticeOptional: 'Vous n’avez pas à utiliser votre visage.',
        noticeDocument: 'Si vous préférez, vérifiez avec une pièce d’identité seulement, sans égoportrait.',
        noticeWithout:
          'Sans vérification, vous pouvez continuer à lire et à réagir, mais pas écrire ni recevoir de prix.',
        noticeRights: 'Vos droits et la politique de confidentialité :',
        noticePrivacyLink: 'politique de confidentialité de {client}',
        clientFallback: 'ce site',
        consent:
          'J’accepte que {client}, par l’intermédiaire de Galaxie Sports et de Didit (qui fait la vérification), traite mes données biométriques (égoportrait, détection du vivant et, au besoin, la comparaison avec ma pièce d’identité) seulement pour confirmer si j’ai 18 ans ou plus. Je sais que ces données peuvent être traitées hors de ma province ou de mon pays, que je peux arrêter en tout temps avant la fin et, ensuite, demander à {client} de retirer mon consentement.',
        start: 'Vérifier mon âge',
        starting: 'Ouverture de la vérification…',
        pending: 'Vérification en cours. Cela prend quelques secondes.',
        waiting:
          'Nous n’avons pas encore reçu le résultat. Si vous n’avez pas terminé la vérification, réessayez.',
        check: 'Actualiser',
        review: 'Votre vérification est en cours d’examen. Revenez plus tard.',
        failed: 'Nous n’avons pas pu confirmer votre âge.',
        retry: 'Réessayer',
        limit: 'Vous avez atteint la limite de tentatives. Réessayez plus tard.',
        error: 'La vérification n’est pas offerte pour le moment. Réessayez dans un instant.',
        documentTitle: 'Vous préférez ne pas utiliser votre visage?',
        documentNotice:
          'Vous pouvez confirmer votre âge avec une pièce d’identité avec photo seulement, sans égoportrait ni preuve de vie. Didit lit la date de naissance et vérifie que la pièce est valide. Nous gardons seulement le résultat, et Didit supprime la pièce ensuite.',
        documentStart: 'Vérifier avec une pièce d’identité',
        notInCountry:
          'La vérification de l’âge n’est pas offerte dans votre pays. Pour confirmer votre âge, utilisez la démarche du site.',
      },
      guardianRequest: {
        title: 'Demande l’autorisation de ton parent ou tuteur',
        notice: 'Pour que tu participes, la loi demande l’autorisation de ton parent ou tuteur.',
        noticeEmail:
          'Nous allons lui envoyer un courriel qui explique ce que tu veux faire ici, sans ton nom.',
        noticeKeep:
          'Nous gardons ta tranche d’âge, les réponses et un code créé à partir du courriel. Jamais l’adresse elle-même ni ta date de naissance.',
        noticeLimits:
          'Avant tes 18 ans, tu ne pourras pas écrire de texte libre, clavarder en privé ni faire d’achats.',
        noticeCancel:
          'Si tu changes d’idée, ton parent ou tuteur peut l’annuler avec le même lien, et tu peux aussi l’annuler ici sur le site quand l’option s’affiche.',
        emailLabel: 'Adresse courriel de ton parent ou tuteur',
        voiceQuestion: 'Veux-tu participer?',
        voiceYes: 'Oui, je veux',
        voiceUnsure: 'Je ne sais pas encore',
        voiceHint: 'Ta réponse accompagne la demande.',
        send: 'Envoyer la demande',
        sending: 'Envoi en cours…',
        pending: 'Demande envoyée. Dis-lui de vérifier ses courriels : le lien est valide jusqu’au {date}.',
        otherEmail: 'Envoyer à une autre adresse courriel',
        denied: 'La demande n’a pas été autorisée. Tu pourras refaire une demande à partir du {date}.',
        invalidEmail: 'Vérifie l’adresse courriel.',
        voiceRequired: 'Dis-nous si tu veux participer.',
        limit: 'Trop de demandes en ce moment. Réessaie plus tard.',
        error: 'Impossible d’envoyer pour le moment. Réessaie dans un instant.',
        alreadyGranted:
          'Ton parent ou tuteur a déjà donné son autorisation. Ce qui a été permis s’applique déjà ici.',
        revoke: 'Annuler l’autorisation de ton parent ou tuteur',
        revokeConfirm:
          'Annuler maintenant? Ce qui a été permis ne s’applique plus, et pour le retrouver, il faut faire une nouvelle demande.',
        revokeYes: 'Oui, annuler',
        revokeNo: 'Retour',
        revoked: 'Autorisation annulée.',
      },
    },
    forbidden:
      'Cette clé ne donne pas accès à ce contenu. Vérifiez le widget et le forfait dans le portail Galaxie.',
    retry: 'Réessayer',
    previousPage: 'Page précédente',
    nextPage: 'Page suivante',
    pagination: 'Pages',
    pageOf: 'Page {page} sur {pages}',
    versus: 'c.',
    penalties: 't.a.b.',
    emptyLive: 'Aucun match en direct pour le moment.',
    emptyDay: 'Aucun match à cette date.',
    emptyStandings: 'Le classement n’est pas encore disponible.',
    emptyWatch: 'Diffusion pas encore confirmée.',
    liveNow: 'En direct',
    todayGames: 'Matchs d’aujourd’hui',
    games: 'Matchs',
    results: 'Résultats',
    tomorrowGames: 'Matchs de demain',
    yesterdayGames: 'Matchs d’hier',
    upcomingGames: 'Prochains matchs',
    todayResults: 'Résultats d’aujourd’hui',
    yesterdayResults: 'Résultats d’hier',
    referee: 'Arbitre',
    derby: 'Derby',
    standings: 'Classement',
    whereToWatch: 'Où regarder',
    toConfirm: 'Chaîne à confirmer',
    watch: 'Regarder',
    updated: 'Mis à jour',
    columns: {
      team: 'Équipe',
      points: 'Pts',
      played: 'PJ',
      won: 'V',
      drawn: 'N',
      lost: 'D',
      goalDiff: 'Diff.',
    },
    columnTitles: {
      rank: 'Position',
      points: 'Points',
      played: 'Matchs joués',
      won: 'Victoires',
      drawn: 'Matchs nuls',
      lost: 'Défaites',
      otLosses: 'Défaites en prolongation ou aux tirs au but',
      bonusPoints: 'Points de bonus',
      percentage: 'Pourcentage de points',
      winPct: 'Pourcentage de victoires',
      ratio: 'Pourcentage (points pour ÷ contre)',
      gamesBehind: 'Matchs de retard sur le leader',
      units: {
        goals: { for: 'Buts pour', against: 'Buts contre', diff: 'Différence de buts' },
        points: { for: 'Points pour', against: 'Points contre', diff: 'Différence de points' },
        runs: { for: 'Points marqués', against: 'Points accordés', diff: 'Différence de points' },
        sets: { for: 'Sets gagnés', against: 'Sets perdus', diff: 'Différence de sets' },
      },
    },
    standingsGap: 'Positions masquées',
    zones: {
      libertadores: 'Libertadores',
      libertadores_group_stage: 'Libertadores (phase de groupes)',
      libertadores_qualifying: 'Libertadores (qualifications)',
      sudamericana: 'Sudamericana',
      sudamericana_knockout_playoff: 'Sudamericana (barrages)',
      champions_league: 'Ligue des champions',
      champions_league_qualifying: 'Ligue des champions (qualifications)',
      europa_league: 'Ligue Europa',
      europa_league_knockout_playoff: 'Ligue Europa (barrages)',
      conference_league: 'Ligue Conférence',
      round_of_16: 'Huitièmes de finale',
      round_of_32: 'Seizièmes de finale',
      semi_finals: 'Demi-finales',
      quarter_finals: 'Quarts de finale',
      knockout_playoff: 'Barrages à élimination',
      playoff: 'Barrages',
      promotion: 'Promotion',
      relegation_playoff: 'Barrage de relégation',
      relegation: 'Relégation',
      elimination: 'Élimination',
      playoffs: 'Séries éliminatoires',
      liguilla: 'Liguilla',
      quadrangulars: 'Quadrangulaires',
      championship_group: 'Groupe du championnat',
      play_in: 'Tournoi de qualification',
      group_stage: 'Phase de groupes',
      league_phase: 'Phase de ligue',
      qualification: 'Tours préliminaires',
      final: 'Finale',
      final_round: 'Phase finale',
      final_series: 'Série finale',
      next_round: 'Tour suivant',
      relegation_round: 'Poule de relégation',
      tone_direct: 'Qualification',
      tone_qualifying: 'Tours préliminaires',
      tone_second: 'Deuxième coupe continentale',
      tone_third: 'Troisième coupe continentale',
      provider_text: 'translate',
    },
    media: {
      free_tv: 'Télé gratuite',
      pay_tv: 'Télé payante',
      streaming_svod: 'Diffusion en continu par abonnement',
      streaming_free: 'Diffusion en continu gratuite',
      youtube: 'YouTube',
      official_app: 'Application officielle',
      radio: 'Radio',
    },
    access: { free: 'Gratuit', subscription: 'Abonnement', ppv: 'Télé à la carte', unknown: '' },
    watchGroups: {
      freeTv: 'Télé gratuite',
      payTv: 'Chaînes payantes',
      alsoOn: 'Aussi offert sur',
      included: 'Inclus',
      addon: 'En option',
      includedServices: 'Diffusion en continu incluse',
      addonsAvailable: 'Offert en option',
      priceFrom: 'à partir de {price}',
      free: 'gratuit',
      yourOperator: 'Votre fournisseur',
      notInYourOperator: 'Ce match n’est pas dans la programmation de votre fournisseur.',
      toConfirmTitle: 'Chaîne de ce match à confirmer',
      toConfirmHint:
        'Détenteurs des droits dans ce pays et où trouver ces chaînes. La chaîne du match est annoncée à l’approche du coup d’envoi.',
      toConfirmLiveHint: 'Détenteurs des droits dans ce pays et où trouver ces chaînes.',
      notConfirmedTitle: 'Nous n’avons pas pu confirmer la chaîne de ce match',
      confirmedPre: 'Sur {channels}',
      confirmedLive: 'En direct sur {channels}',
      confirmedPost: 'Diffusé sur {channels}',
      confirmedSource: 'Source : {publisher}',
      kind: {
        pay_tv_operator: 'Câblodistributeur',
        vmvpd: 'Télé en direct en continu',
        telco_bundle: 'Forfait télécom avec télé',
        streaming: 'Diffusion en continu',
      },
    },
    context: {
      title: 'Contexte du match',
      scenario: 'Avant le match',
      recap: 'Après le match',
      empty: 'Le contexte de ce match est publié à l’approche du coup d’envoi.',
      aiNote: 'Texte généré par IA à partir des données du match.',
      race: {
        title: 'Contexte de la course',
        scenario: 'Avant la course',
        recap: 'Après la course',
        empty: 'Le contexte de cette course est publié à l’approche du départ.',
        aiNote: 'Texte généré par IA à partir des données de la course.',
      },
      fight: {
        title: 'Contexte du combat',
        scenario: 'Avant le combat',
        recap: 'Après le combat',
        empty: 'Le contexte de ce combat est publié à l’approche de l’événement.',
        aiNote: 'Texte généré par IA à partir des données du combat.',
      },
    },
    stakes: {
      title: 'Les enjeux',
      empty: 'Aucun enjeu décisif dans ce match.',
      cheer: 'Chant des partisans',
      derby: 'Derby',
    },
    matchStats: {
      title: 'Statistiques du match',
      empty: 'Aucune statistique pour ce match.',
      notStarted: 'Les statistiques apparaissent dès le coup d’envoi.',
    },
    videos: {
      title: 'Vidéos du match',
      empty: 'Les vidéos de ce match apparaissent ici dès leur sortie.',
      play: 'Regarder : {title}',
      close: 'Fermer la vidéo',
    },
    h2h: {
      title: 'Face-à-face',
      wins: 'Victoires',
      draws: 'Nuls',
      since: '{n} matchs depuis {year}',
      played: '{n} matchs',
      allTime: 'Au total : {n} matchs',
      recent: 'Derniers affrontements',
      empty: 'Ces équipes ne se sont pas encore affrontées.',
    },
    countdown: {
      startsIn: 'Début dans',
      starting: 'Début imminent',
      units: { d: 'jours', h: 'h', m: 'min', s: 's' },
    },
    schedule: {
      title: 'Calendrier',
      next: 'Prochains matchs',
      recent: 'Derniers résultats',
      empty: 'Aucun match dans les prochaines semaines.',
      home: 'Domicile',
      away: 'Extérieur',
      result: { W: 'V', D: 'N', L: 'D' },
    },
    screen: {
      back: 'Retour',
      tabs: {
        round: 'Journée',
        table: 'Classement',
        leaders: 'Buteurs',
        bracket: 'Phase finale',
        live: 'En direct',
        stats: 'Statistiques',
        lineups: 'Compositions',
        preview: 'Avant-match',
        schedule: 'Calendrier',
        squad: 'Effectif',
      },
    },
    fixtures: {
      title: 'Matchs de la compétition',
      previous: 'Journée précédente',
      next: 'Journée suivante',
      current: 'Maintenant',
      empty: 'Aucun match cette saison.',
      emptyRound: 'Aucun match pendant cette période.',
      previousDay: 'Jour précédent',
      nextDay: 'Jour suivant',
    },
    teamCard: {
      title: 'Fiche de l’équipe',
      form: 'Forme récente',
      next: 'Prochain match',
      live: 'En direct',
      competitions: 'Compétitions',
      noNext: 'Aucun match prévu.',
    },
    teamStats: {
      title: 'Statistiques de l’équipe',
      summary: 'Bilan de la saison',
      played: 'Joués',
      won: 'Victoires',
      drawn: 'Nuls',
      lost: 'Défaites',
      goalsFor: 'Buts pour',
      goalsAgainst: 'Buts contre',
      perGame: '{x} par match',
      form: 'Forme',
      homeAway: 'Domicile et extérieur',
      home: 'Domicile',
      away: 'Extérieur',
      cleanSheets: 'Blanchissages',
      failedToScore: 'Sans marquer',
      goalsByMinute: 'Buts par minute',
      scored: 'Marqués',
      conceded: 'Encaissés',
      minuteRange: "{from}–{to}'",
      unknownMinute: 'Sans minute',
      highlights: 'Séries et plus gros écarts',
      winStreak: 'Victoires de suite',
      drawStreak: 'Nuls de suite',
      lossStreak: 'Défaites de suite',
      biggestWin: 'Plus large victoire',
      biggestLoss: 'Plus lourde défaite',
      penalties: 'Tirs de pénalité',
      penaltiesScored: '{scored} sur {total}',
      formations: 'Formations les plus utilisées',
      games: '{n} matchs',
      cards: 'Cartons par minute',
      yellow: 'Jaune',
      red: 'Rouge',
      updated: 'Mis à jour le {date}',
      empty: 'Aucune statistique pour cette équipe cette saison.',
    },
    extra: {
      referee: 'Arbitre',
      halftime: 'Mi-temps {home}–{away}',
      aggregate: 'Cumul {home}–{away}',
      venueTime: 'Heure locale : {time}',
      addToCalendar: 'Ajouter au calendrier',
      calendarShort: '+ Calendrier',
      ownGoal: 'csc',
      penalty: 'pén.',
      possession: 'Possession',
      shots: 'Tirs',
      onTarget: 'Cadrés',
      formation: 'Formation',
      goalsFor: 'BP',
      goalsAgainst: 'BC',
      form: 'Forme',
      percentage: '%',
      leader: 'Meneur',
      decisive: 'Matchs décisifs',
      position: 'Position {rank} · {competition}',
      writtenAt: 'Écrit à {time}',
      intensity: 'Intensité',
    },
    sport: {
      period: {
        q: 'Q{n}',
        s: 'M{n}',
        h: 'MT{n}',
        p: 'P{n}',
        i: '{n}',
        ot: 'Prol.',
        so: 'TB',
        extra: 'Prol.',
      },
      total: 'T',
      units: {
        points: { for: 'PP', against: 'PC', diff: 'DIFF' },
        runs: { for: 'PM', against: 'PA', diff: 'DIFF' },
        sets: { for: 'MG', against: 'MP', diff: 'DIFF' },
      },
      otLosses: 'DP',
      bonusPoints: 'PB',
      winPct: 'PCT',
      ratio: '%',
      rhe: { r: 'P', h: 'C', e: 'E' },
      gamesBehind: 'PD',
    },
    racing: {
      result: 'Résultat',
      weekend: 'Fin de semaine du Grand Prix',
      calendar: 'Calendrier',
      position: 'Pos.',
      driver: 'Pilote',
      team: 'Écurie',
      time: 'Temps',
      grid: 'Grille',
      laps: 'Tours',
      pits: 'Arrêts',
      fastestLap: 'Meilleur tour',
      points: 'Pts',
      wins: 'Victoires',
      podiums: 'Podiums',
      poles: 'Positions de tête',
      races: 'Courses',
      titles: 'Titres',
      drivers: 'Pilotes',
      constructors: 'Constructeurs',
      empty: 'Les résultats apparaissent à la fin de la séance.',
      emptyCalendar: 'Aucune course cette saison.',
      winner: 'Gagné par {name}',
      championship: 'Position {n} au championnat',
      season: 'Saison {year}',
      career: 'Carrière',
      bestFinish: 'Meilleur résultat',
      next: 'Prochaine',
    },
    fights: {
      card: 'Carte des combats',
      mainEvent: 'Combat principal',
      segments: {
        main_card: 'Carte principale',
        prelims: 'Préliminaires',
        early_prelims: 'Premiers préliminaires',
      },
      roundTime: 'R{round} · {time}',
      scorecards: 'Juges : {cards}',
      record: 'Fiche',
      lastFights: 'Derniers combats',
      upcoming: 'Événements à venir',
      empty: 'La carte n’a pas encore été annoncée.',
      emptyCalendar: 'Aucun événement prévu.',
      recordValue: '{w}-{l}-{d}',
      win: 'V',
      loss: 'D',
      draw: 'N',
      versus: 'c. {name}',
    },
    timeline: {
      title: 'Jeu par jeu',
      kinds: {
        goal: 'But',
        own_goal: 'But contre son camp',
        penalty_goal: 'But sur tir de pénalité',
        penalty_missed: 'Tir de pénalité raté',
        yellow_card: 'Carton jaune',
        second_yellow: 'Deuxième jaune',
        red_card: 'Carton rouge',
        substitution: 'Remplacement',
        var: 'VAR',
        shootout_scored: 'Tir au but réussi',
        shootout_missed: 'Tir au but raté',
        touchdown: 'Touchdown',
        field_goal: 'Field goal',
        safety: 'Safety',
        behind: 'Behind',
        penalty: 'Pénalité',
        other: 'Incident',
      },
      markers: {
        kickoff: 'Coup d’envoi',
        halftime: 'Mi-temps',
        second_half: 'Deuxième demie',
        end_of_regulation: 'Fin du temps réglementaire',
        extra_time: 'Prolongation',
        penalty_shootout: 'Tirs au but',
        full_time: 'Fin du match',
      },
      var: {
        'goal cancelled': 'But refusé',
        'goal confirmed': 'But confirmé',
        'goal disallowed': 'But refusé',
        'goal disallowed - offside': 'But refusé pour hors-jeu',
        'goal disallowed - foul': 'But refusé pour une faute',
        'penalty confirmed': 'Tir de pénalité confirmé',
        'penalty cancelled': 'Tir de pénalité annulé',
        'penalty awarded': 'Tir de pénalité accordé',
        'card upgrade': 'Carton changé en rouge',
        'card reviewed': 'Carton révisé',
        'red card cancelled': 'Carton rouge annulé',
        'goal disallowed - handball': 'But refusé pour une main',
        'goal disallowed - video review': 'But refusé après visionnement',
        'goal under review - offside': 'But en révision pour hors-jeu',
        'card upgrade confirmed': 'Carton rouge confirmé après révision',
        'card upgrade cancelled': 'Carton maintenu après révision',
        'red card confirmed': 'Carton rouge confirmé',
        'original decision changed': 'Décision initiale changée',
      },
      varReview: 'Révision',
      disallowed: 'Refusé',
      assist: 'Passe : {name}',
      playerIn: 'Entre',
      playerOut: 'Sort',
      empty: 'Aucun incident enregistré pour ce match.',
      notStarted: 'Les incidents apparaissent ici dès le début du match.',
    },
    equestrian: {
      results: 'Résultats',
      ranking: 'Classement',
      calendar: 'Calendrier des compétitions',
      rider: 'Cavalier',
      horse: 'Cheval',
      combination: 'Couple',
      faults: 'Fautes',
      time: 'Temps',
      prize: 'Bourse',
      points: 'Pts',
      starts: 'Départs',
      wins: 'Victoires',
      podiums: 'Podiums',
      horses: 'Chevaux',
      riders: 'Cavaliers',
      recent: 'Derniers résultats',
      pedigree: 'Origines',
      sire: 'Père',
      dam: 'Mère',
      damSire: 'Père de mère',
      age: '{age} ans',
      gender: { mare: 'Jument', stallion: 'Étalon', gelding: 'Hongre', male: 'Mâle' },
      grandPrix: 'GP',
      empty: 'Aucun résultat pour cette compétition.',
      emptyCalendar: 'Aucune compétition pendant cette période.',
      emptyRanking: 'Classement non disponible.',
    },
    prediction: {
      title: 'Pronostic du match',
      home: 'Victoire à domicile',
      draw: 'Match nul',
      away: 'Victoire à l’extérieur',
      wins: 'Victoire de {team}',
      winsOrDraws: '{team} gagne ou fait match nul',
      open: 'Pas de favori clair',
      over: 'Plus de {line} buts',
      under: 'Moins de {line} buts',
      teamOver: '{team} : plus de {line} buts',
      teamUnder: '{team} : moins de {line} buts',
      goals: 'Buts',
      comparisonTitle: 'Comparaison',
      comparison: {
        form: 'Forme',
        attack: 'Attaque',
        defense: 'Défense',
        poisson: 'Probabilité (Poisson)',
        h2h: 'Face-à-face',
        goals: 'Buts',
        total: 'Global',
      },
      probabilities: 'Chances de chaque résultat',
      note: 'Pronostic statistique basé sur le bilan des deux équipes.',
      empty: 'Pronostic pas encore disponible pour ce match.',
      updatedAt: 'Mis à jour',
    },
    odds: {
      title: 'Cotes du match',
      markets: {
        match_winner: 'Résultat final',
        double_chance: 'Double chance',
        goals_over_under: 'Total de buts',
        both_teams_score: 'Les deux équipes marquent',
      },
      home: 'Domicile',
      draw: 'Nul',
      away: 'Extérieur',
      homeDraw: 'Domicile ou nul',
      homeAway: 'Domicile ou extérieur',
      drawAway: 'Nul ou extérieur',
      over: 'Plus de {line}',
      under: 'Moins de {line}',
      yes: 'Oui',
      no: 'Non',
      best: 'Meilleure {odd}',
      bookmakers: { one: 'Moyenne de {n} preneur de paris', other: 'Moyenne de {n} preneurs de paris' },
      bookmakersShort: { one: '{n} preneur de paris', other: '{n} preneurs de paris' },
      notice: '18+ · Jouez de façon responsable.',
      empty: 'Cotes pas encore disponibles pour ce match.',
      updatedAt: 'Mis à jour',
    },
    leaders: {
      goals: 'Meilleurs buteurs',
      assists: 'Passes décisives',
      cards: 'Cartons',
      goalsCol: 'Buts',
      assistsCol: 'Passes',
      player: 'Joueur',
      team: 'Équipe',
      appearances: 'PJ',
      appearancesLong: 'Matchs',
      yellow: 'Cartons jaunes',
      red: 'Cartons rouges',
      empty: 'Les statistiques des joueurs de cette compétition ne sont pas encore disponibles.',
      updatedAt: 'Mis à jour',
    },
    olympics: {
      medals: 'Tableau des médailles',
      today: '{country} aujourd’hui',
      schedule: 'Horaire',
      athletes: 'Athlètes · {country}',
      history: 'Historique des médailles',
      edition: 'Jeux',
      country: 'Pays',
      gold: 'Or',
      silver: 'Argent',
      bronze: 'Bronze',
      total: 'Total',
      medalEvent: 'Épreuve à médaille',
      medalsToday: 'Médailles aujourd’hui',
      noUnits: 'Aucune épreuve pour {country} ce jour-là.',
      emptySchedule: 'Aucune épreuve ce jour-là.',
      noAthletes: 'Aucun athlète trouvé.',
      withheld: 'Tableau des médailles en révision : cette édition n’est pas encore complète.',
      totals: 'Total de {n} Jeux',
    },
    sidelined: {
      title: 'Absences',
      out: 'Absent',
      doubtful: 'Incertain',
      category: { injury: 'Blessure', suspension: 'Suspension', illness: 'Maladie', other: 'Autre raison' },
      until: 'Retour prévu : {date}',
      noReturn: 'Sans date de retour',
      since: 'Depuis le {date}',
      empty: 'Aucune absence signalée.',
      unknown: 'La liste des absences n’est pas encore publiée.',
      pick: 'Choisissez un match ou une équipe.',
    },
    squad: {
      title: 'Effectif',
      positions: {
        Goalkeeper: 'Gardiens',
        Defender: 'Défenseurs',
        Midfielder: 'Milieux',
        Attacker: 'Attaquants',
      },
      others: 'Autres',
      coaches: 'Entraîneurs',
      age: '{age} ans',
      players: '{n} joueurs',
      season: 'Saison {year}',
      number: 'Numéro {number}',
      empty: 'Effectif non disponible.',
    },
    player: {
      season: 'Saison {year}',
      appearances: 'PJ',
      goals: 'Buts',
      assists: 'Passes',
      minutes: 'Minutes',
      yellow: 'Cartons jaunes',
      red: 'Cartons rouges',
      rating: 'Note',
      clubs: 'Clubs',
      seasons: 'Par saison',
      trophies: 'Trophées',
      transfers: 'Transferts',
      current: 'Actuel',
      coach: 'Entraîneur-chef',
      age: '{age} ans',
      apps: { one: '{n} match', other: '{n} matchs' },
      goalsCount: { one: '{n} but', other: '{n} buts' },
      more: 'et {count} de plus',
      empty: 'Aucun match cette saison.',
      positions: {
        Goalkeeper: 'Gardien',
        Defender: 'Défenseur',
        Midfielder: 'Milieu',
        Attacker: 'Attaquant',
      },
      places: {
        Winner: 'Vainqueur',
        '2nd Place': 'Finaliste',
        '3rd Place': 'Troisième place',
        '4th Place': 'Quatrième place',
      },
      transferTypes: {
        Loan: 'Prêt',
        Free: 'Transfert libre',
        'Back from Loan': 'Retour de prêt',
        Transfer: 'Transfert',
      },
    },
    transfers: {
      title: 'Marché des transferts',
      titleOf: 'Transferts · {name}',
      arrivals: 'Arrivées',
      departures: 'Départs',
      in: 'Arrivée',
      out: 'Départ',
      from: 'de {club}',
      to: 'vers {club}',
      kind: {
        loan: 'Prêt',
        loan_return: 'Retour de prêt',
        free: 'Libre',
        fee: 'Avec indemnité',
        transfer: 'Définitif',
      },
      empty: 'Aucun transfert pendant cette période.',
      pick: 'Choisissez une équipe ou une compétition.',
    },
    bracket: {
      title: 'Tableau',
      empty: 'Aucune phase à élimination cette saison (pour l’instant).',
      rounds: 'Tours',
      aggregate: 'Cumul',
      firstLeg: 'Aller',
      secondLeg: 'Retour',
      game: 'Match {n}',
      series: 'Série',
      penaltiesShort: 't.a.b.',
      tbd: 'À déterminer',
      advanced: 'qualifié',
    },
    channelGuide: {
      today: 'Aujourd’hui sur vos chaînes',
      tomorrow: 'Demain sur vos chaînes',
      day: '{date} sur vos chaînes',
      empty: 'Aucun match sur vos chaînes ce jour-là.',
      noList: 'Le guide apparaît dès que la liste des chaînes est confirmée.',
      channels: 'Chaînes',
    },
    shop: {
      title: 'Produits officiels',
      productsOf: 'Produits {name}',
      buy: 'Acheter',
      priceAt: 'prix en date du {when}',
      disclosure:
        'Liens partenaires : nous pouvons recevoir une commission sur les achats. Le prix et les stocks sont fixés par le magasin.',
      empty: 'Aucun produit officiel offert pour le moment.',
      inStore: 'Chez {store}',
    },
    derbies: {
      title: 'Derbys de la semaine',
      titleDays: 'Derbys des {n} prochains jours',
      empty: 'Aucun derby dans les {n} prochains jours.',
      intensity: 'Rivalité {n} sur 5',
      draws: '{n} nuls',
      scopes: {
        city: 'Ville',
        state: 'Régional',
        national: 'National',
        continental: 'Continental',
        international: 'International',
      },
    },
    campaigns: {
      title: 'Campagnes et prix',
      tabCampaigns: 'Campagnes',
      tabPrizes: 'Mes prix',
      empty: 'Aucune campagne ouverte pour le moment.',
      status: { published: 'Ouverte', closed: 'Fermée' },
      window: 'Du {from} au {to}',
      from: 'À partir du {from}',
      year: 'Classement {year}',
      month: 'Classement de {month}',
      rank: 'Position {n}',
      rankRange: 'Positions {from} à {to}',
      level: 'En atteignant le niveau {n}',
      step: '{step} dans {name}',
      kinds: {
        physical: 'Produit',
        coupon: 'Coupon',
        ticket: 'Billet',
        experience: 'Expérience',
        badge: 'Insigne',
      },
      quantity: { one: '{n} unité', other: '{n} unités' },
      value: 'Valeur de référence {value}',
      regulation: 'Règlement officiel',
      hideRegulation: 'Fermer le règlement',
      prizesEmpty: 'Vous n’avez pas encore gagné de prix. Faites des prédictions et montez au classement.',
      prizeStatus: { awarded: 'Gagné', pending_client: 'Chez l’organisateur', delivered: 'Remis' },
      position: 'Position {n}',
      code: 'Code',
      pendingNote: 'L’organisateur communiquera avec le titulaire du compte pour la remise.',
      adultsOnly:
        'Les prix sont réservés aux adultes (18 ans et plus). Vous gagnez quand même des réussites et des cartes.',
      note: 'La participation est gratuite : aucun achat ni tirage. L’organisateur remet le prix.',
    },
    album: {
      title: 'Album de cartes',
      count: '{n} cartes sur {total}',
      familyCount: '{n} sur {total}',
      empty: 'Aucune carte à afficher ici pour l’instant.',
      filterLabel: 'Afficher',
      filters: { all: 'Toutes', owned: 'Obtenues', missing: 'Manquantes' },
      missing: 'Manquante',
      copies: 'x{n}',
      earnedOn: 'Obtenue le {date}',
      howTo: '{step} de {name} : {threshold}',
      close: 'Fermer',
      reward: 'À la clé : {kind} {name}',
      rewardDone: 'Terminée le {date}. Débloqué : {kind} {name}',
      paused:
        'Un succès de cette collection est désactivé dans le programme : elle ne se termine qu’à son retour.',
      unavailable: 'Indisponible pour le moment',
      otherCards: 'Autres cartes',
      cosmeticKinds: { frame: 'Cadre', background: 'Fond', title: 'Titre' },
      cardLabel: '{name}, {step}',
      rarities: {
        common: 'Commune',
        special: 'Spéciale',
        rare: 'Rare',
        historic: 'Historique',
        legendary: 'Légendaire',
      },
      note: 'Chaque carte vient d’un palier de réussite : pas de tirage, pas d’achat et pas d’échange.',
    },
    achievements: {
      title: 'Mes réussites',
      tabShelf: 'Réussites',
      tabRanking: 'Classement',
      tabProfile: 'Profil',
      profile: {
        cosmeticsTitle: 'Apparence du profil',
        none: 'Aucun',
        unlockLevel: 'Se débloque au niveau {level}',
        unlockCollection: 'Se débloque en terminant la collection {name}',
        unlockAchievement: 'Se débloque avec {step} de {name}',
        animated: 'Animé',
        showcaseTitle: 'Vitrine',
        showcaseSlots: '{n} emplacements sur {slots} (niveau {level})',
        showcaseAuto: 'La vitrine montre vos pièces les plus récentes tant que vous ne la rangez pas.',
        showcaseEmpty: 'Obtenez un succès ou terminez une collection pour l’exposer.',
        add: 'Ajouter',
        addLabel: 'Pièce pour la vitrine',
        remove: 'Retirer',
        up: 'Monter',
        down: 'Descendre',
        save: 'Enregistrer la vitrine',
        reset: 'Revenir aux plus récentes',
        saved: 'Profil mis à jour.',
        error: 'Impossible d’enregistrer. Réessayez.',
        note: 'Rien n’est à vendre : cadres, fonds et titres viennent des niveaux, succès ou collections.',
      },
      empty:
        'Aucune réussite pour l’instant. Suivez les matchs et faites des prédictions pour obtenir la première.',
      lifetime: 'Toutes les saisons',
      season: 'Saison {season}',
      seasonLabel: 'Période',
      locked: 'Verrouillée',
      complete: 'Complétée',
      endsAt: 'Quitte le programme le {date}. Ce que vous avez déjà gagné reste.',
      progress: '{count} sur {next}',
      rarity: '{pct} des partisans l’ont',
      earned: '{n} sur {total} obtenues',
      steps: {
        bronze: 'Bronze',
        silver: 'Argent',
        gold: 'Or',
        platinum: 'Platine',
        legendary: 'Légendaire',
      },
      families: {
        loyalty: 'Fidélité',
        predictions: 'Prédictions',
        results: 'Résultats',
        moments: 'Moments',
        explorer: 'Explorateur',
        rhythm: 'Rythme',
        knowledge: 'Connaissances',
        community: 'Communauté',
        collector: 'Collectionneur',
        consumption: 'Contenu',
      },
      otherFamily: 'Autre',
      close: 'Fermer',
      stepLine: '{step} : {threshold}',
      unique: 'Réussite unique',
      earners: 'Qui l’a',
      earnersTotal: '{n} partisans l’ont',
      earnersNone: 'Personne ne l’a encore. Soyez le premier!',
      share: 'Partager',
      shareCaption: 'Réussite du programme des partisans',
      reached: 'Vous avez atteint {step} dans {name}!',
      rankingMonth: 'Mois',
      rankingYear: 'Année',
      points: '{n} pts',
      you: 'Vous',
      yourPosition: 'Vous êtes en position {position}',
      noPosition: 'Vous n’avez pas encore de points pendant cette période.',
      rankingEmpty: 'Personne n’a encore marqué de points pendant cette période.',
      anonymous: 'Partisan',
    },
    communityFeed: {
      title: 'Communauté',
      notFound: 'Cette page n’a pas encore de Communauté.',
      members: '{n} membres',
      joinHint: 'Joignez-vous à la Communauté pour voir le fil et participer.',
      join: 'Se joindre',
      request: 'Demander à se joindre',
      requested: 'Demande envoyée. L’équipe de la Communauté vous répondra.',
      inviteOnly: 'Cette Communauté est sur invitation seulement.',
      removed: 'Vous avez été retiré de cette Communauté. Vous ne pouvez revenir qu’avec une invitation.',
      termsTitle: 'Conditions de la Communauté',
      acceptAndJoin: 'J’ai lu et j’accepte. Se joindre',
      accept: 'J’ai lu et j’accepte',
      readTerms: 'Lire les conditions',
      termsRequired: 'Les conditions ont changé. Acceptez la nouvelle version pour écrire.',
      sanctioned: 'Vous ne pouvez pas écrire pour le moment. Consultez vos sanctions dans votre profil.',
      slowDown: 'Attendez un instant avant de publier de nouveau.',
      placeholder: 'Écrire à la Communauté',
      publish: 'Publier',
      feed: 'Fil de la Communauté',
      empty: 'Rien dans le fil pour l’instant. Lancez la conversation!',
      more: 'Afficher plus',
      pinned: 'Épinglé',
      onlyYou: 'Vous seul pouvez voir ceci',
      team: 'Équipe',
      unknownAuthor: 'Partisan',
      likeLabel: 'J’aime, {n} mentions J’aime',
      comments: '{n} commentaires',
      commentPlaceholder: 'Écrire un commentaire',
      comment: 'Commenter',
      report: 'Signaler',
      reportLabel: 'Signaler {name}',
      reportReason: 'Raison',
      reportSend: 'Envoyer le signalement',
      reportSent: 'Signalement envoyé. La modération va l’examiner.',
      reportError: 'Impossible d’envoyer le signalement. Réessayez.',
      hide: 'Masquer',
      hidden: 'Masqué. La modération peut voir ce qui a été fait.',
      mute: 'Mettre en sourdine',
      muteFor: 'Sourdine pendant',
      minutes: '{n} min',
      muted: 'En sourdine pendant {n} min dans cette Communauté.',
      error: 'Ça n’a pas fonctionné. Réessayez.',
    },
    communityPlay: {
      title: 'Jouer',
      titleOf: 'Jouer · {name}',
      notFound: 'Cette page n’a pas encore de Communauté.',
      joinHint: 'Rejoignez la Communauté (dans le fil) pour voter aux sondages et jouer au quiz.',
      inviteOnly: 'Cette Communauté est sur invitation.',
      polls: 'Sondages',
      trivia: 'Quiz',
      poll: 'Sondage',
      emptyPolls: 'Pas encore de sondage ici.',
      emptyTrivia: 'Pas encore de question de quiz ici.',
      more: 'Voir plus',
      closed: 'fermé',
      closedNow: 'Le vote est clos.',
      manOfMatch: 'Homme du match',
      voteFor: 'Voter pour {option}',
      result: '{option} : {share}',
      yourVote: 'votre vote',
      oneVote: '1 vote',
      votes: '{n} votes',
      voted: 'Vote enregistré.',
      alreadyVoted: 'Vous avez déjà voté à ce sondage.',
      answerWith: 'Répondre {option}',
      answers: '{n} réponses · {c} bonnes',
      right: 'Bonne réponse !',
      wrong: 'Pas cette fois.',
      correct: 'bonne réponse',
      yourAnswer: 'votre réponse',
      alreadyAnswered: 'Vous avez déjà répondu à cette question.',
      notAllowed: 'Vous ne pouvez pas participer à cette Communauté pour le moment.',
      slowDown: 'Doucement : réessayez dans quelques secondes.',
      error: 'Ça n’a pas marché. Réessayez.',
    },
    liveChat: {
      title: 'Clavardage du match',
      log: 'Messages du clavardage',
      empty: 'Personne n’a encore écrit. Lancez la conversation!',
      placeholder: 'Écrire un message',
      send: 'Envoyer',
      hide: 'Masquer le clavardage',
      show: 'Afficher le clavardage',
      hidden: 'Clavardage masqué.',
      pinned: 'Épinglé',
      sponsoredBy: 'Présenté par',
      sponsorMessage: 'Message du commanditaire',
      host: 'Animateur',
      onlyYou: 'Vous seul pouvez voir ce message',
      report: 'Signaler',
      reportLabel: 'Signaler le message de {name}',
      reportReason: 'Raison',
      reportSend: 'Envoyer le signalement',
      reportCancel: 'Annuler',
      reportSent: 'Signalement envoyé. Les modérateurs vont l’examiner.',
      reportError: 'Impossible d’envoyer le signalement. Réessayez.',
      reportReasons: {
        hate: 'Haine ou discrimination',
        harassment: 'Harcèlement',
        threat: 'Menace',
        sexual: 'Contenu sexuel',
        spam: 'Pourriel',
        betting: 'Paris',
        personal_data: 'Données personnelles',
        other: 'Autre raison',
      },
      unknownAuthor: 'Partisan',
      reconnecting: 'Reconnexion…',
      crowd: 'Beaucoup de monde parle : sélection de messages affichée.',
      tvJoin: 'Participez sur votre téléphone',
      cancelled: 'Refusé',
      states: {
        scheduled: 'Le salon ouvre à l’approche du coup d’envoi.',
        open: '',
        frozen: 'Les modérateurs ont gelé le salon. Vous pouvez continuer à lire.',
        read_only_peak: 'Le salon est plein et est passé en lecture seule.',
        closed: 'Le salon est fermé. Les messages restent consultables.',
      },
      sendError: 'Impossible d’envoyer pour le moment. Réessayez.',
      slowMode: 'Attendez {s} s avant d’envoyer un autre message.',
      reactionsLabel: 'Réagir au match',
      reactions: {
        fire: 'Feu',
        clap: 'Applaudissements',
        shock: 'Stupeur',
        laugh: 'Rire',
        angry: 'Colère',
        ball: 'Ballon',
      },
      reactionCount: '{reaction}, {n}',
      unavailable:
        'Le clavardage n’est pas disponible pour le moment. Les messages ne se mettent plus à jour.',
      siteKey:
        'Pour participer au clavardage, le site doit utiliser la clé publique du site (pas une clé de widget).',
      poll: {
        label: 'Sondage',
        manOfMatch: 'Qui a été le joueur du match?',
        closed: 'Vote fermé',
        votes: '{n} votes',
        oneVote: '1 vote',
        yourVote: 'votre vote',
        voteFor: 'Voter pour {option}',
        result: '{option} : {share}',
        error: 'Impossible de voter pour le moment. Réessayez.',
        alreadyVoted: 'Vous avez déjà voté dans ce sondage.',
        closedNow: 'Le vote de ce sondage est déjà fermé.',
        notAllowed: 'Vous ne pouvez pas voter dans ce sondage pour le moment.',
        voted: 'Vote compté.',
      },
    },
    champions: {
      title: 'Galerie des champions',
      champion: 'Champion',
      runnerUpLabel: 'Finaliste',
      runnerUp: 'Finaliste : {name}',
      ranking: 'Le plus de titres',
      titles: { one: '{n} titre', other: '{n} titres' },
      empty: 'Nous n’avons pas encore la liste des champions de cette compétition.',
      shown: { one: 'Dernière édition sur {total}', other: '{n} dernières éditions sur {total}' },
    },
    lineups: {
      title: 'Alignements',
      starters: 'Titulaires',
      substitutes: 'Remplaçants',
      coach: 'Entraîneur',
      notAnnounced: 'Alignements pas encore annoncés.',
      notAnnouncedHint: 'Les équipes les annoncent habituellement environ une heure avant le match.',
      pitchLabel: 'Alignement sur le terrain : {teams}',
      positions: { G: 'G', D: 'DÉF', M: 'MIL', F: 'ATT' },
    },
  },
};

export function textsFor(locale: WidgetLocale): WidgetTexts {
  // locale fora da lista (config antiga, atributo cru): o idioma base, senão o inglês, nunca o português (#2205, #2466)
  return TEXTS[normalizeLocale(locale)];
}

// ─── locale, fuso e datas ────────────────────────────────────────────────────────────────────────

/**
 * Mercados com voz própria em espanhol: os `es-XX` de `SUPPORTED_LOCALES` (@galaxie/contracts), os mesmos de
 * `SPANISH_VOICE_COUNTRIES` (@galaxie/geo). Cópia porque este arquivo vai sozinho para o app da operadora;
 * o `locale.test.ts` reprova se divergir.
 */
const SPANISH_MARKETS = ['AR', 'MX', 'CO', 'CL', 'PE', 'UY', 'EC'];

/**
 * Locale pedido à API (`?locale`): o espanhol segue o mercado; o inglês vai como `en` (sem `locale` a
 * API responde no padrão, pt-BR, e o widget em inglês mostrava nomes, fases e posições em português).
 */
export function apiLocale(raw: WidgetLocale, market?: string | undefined): string {
  const locale = normalizeLocale(raw);
  if (locale === 'es') {
    const m = market?.toUpperCase() ?? '';
    return SPANISH_MARKETS.includes(m) ? `es-${m}` : 'es-AR';
  }
  // a API ainda não tem o francês: os dados vêm em inglês (#1113)
  // locale fora da lista cai no inglês, como os textos (#2205)
  return locale === 'pt-BR' ? 'pt-BR' : 'en';
}

/** Locale do `Intl` (datas e horas). */
export function intlLocale(raw: WidgetLocale, market?: string | undefined): string {
  // locale desconhecido não vai cru ao Intl: as datas seguem o idioma dos textos (#2466)
  const locale = normalizeLocale(raw);
  if (locale === 'fr') return 'fr-CA';
  return locale === 'es' ? apiLocale(locale, market) : locale;
}

/**
 * Rotas da API que não leem o `tz` (#2177): nelas o fuso não muda a resposta, só fragmenta a chave da borda e a
 * do Valkey (um fuso por cópia). Lista conferida contra os handlers de apps/api/src/routes/v1; rota fora dela
 * continua recebendo o `tz` (o seguro é mandar a mais). Ao fazer uma rota dessas ler o `tz`, tire-a daqui.
 */
const TZ_FREE_PATHS: readonly RegExp[] = [
  /^\/v1\/teams\/[^/]+$/,
  /^\/v1\/teams\/[^/]+\/(?:statistics|squad|career|sidelined|transfers|photos|traits|semantic|rivals|editorial)$/,
  /^\/v1\/events\/[^/]+\/sidelined$/,
  /^\/v1\/people\/[^/]+$/,
  /^\/v1\/competitions\/[^/]+\/(?:champions|transfers)$/,
  /^\/v1\/equestrian(?:\/|$)/,
  /^\/v1\/multisport\/games(?:\/[^/]+(?:\/medals|\/nocs\/[^/]+\/athletes)?)?$/,
  /^\/v1\/multisport\/history\/medals$/,
  /^\/v1\/widgets\/[^/]+\/shop$/,
];

/** O `tz` a mandar para `path`: o fuso do widget, ou nada se a rota não o lê (#2177). */
export function queryTimeZone(path: string, timeZone: string | undefined): string | undefined {
  const pathname = path.split('?')[0] ?? path;
  return TZ_FREE_PATHS.some((re) => re.test(pathname)) ? undefined : timeZone;
}

/** Fuso do navegador (IANA); undefined fora do navegador. */
export function localTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** Formatadores de data, hora e número no idioma do widget (o web e o React Native usam os mesmos). */
export function createFormatters(
  locale: WidgetLocale,
  market?: string | undefined,
  timeZone?: string | undefined,
) {
  const intl = intlLocale(locale, market);
  const tz = timeZone ?? localTimeZone();
  const time = new Intl.DateTimeFormat(intl, { hour: '2-digit', minute: '2-digit', timeZone: tz });
  const dateTime = new Intl.DateTimeFormat(intl, {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  });
  const date = new Intl.DateTimeFormat(intl, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    timeZone: tz,
  });
  const dayMonth = new Intl.DateTimeFormat(intl, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: tz,
  });
  const safe = (f: Intl.DateTimeFormat) => (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : f.format(d);
  };
  const integer = new Intl.NumberFormat(intl, { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat(intl, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return {
    intl,
    time: safe(time),
    dateTime: safe(dateTime),
    date: safe(date),
    dayMonth: safe(dayMonth),
    /** Inteiro com o separador de milhar do idioma (1.872 / 1,872). */
    integer: (n: number) => integer.format(n),
    /** Uma casa decimal com a vírgula ou o ponto do idioma (7,2 / 7.2). */
    decimal: (n: number) => decimal.format(n),
  };
}

export type WidgetFormatters = ReturnType<typeof createFormatters>;

/** Dia civil (AAAA-MM-DD) num fuso. */
export function isoDate(date: Date, timeZone?: string | undefined): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

// ─── eventos ─────────────────────────────────────────────────────────────────────────────────────

export const LIVE_STATUSES: ReadonlySet<GsEventStatus> = new Set(['live', 'break']);
export const STARTED_STATUSES: ReadonlySet<GsEventStatus> = new Set([
  'live',
  'break',
  'finished',
  'suspended',
  'abandoned',
]);
export const PROBLEM_STATUSES: ReadonlySet<GsEventStatus> = new Set([
  'postponed',
  'cancelled',
  'suspended',
  'abandoned',
]);

export function sidesOf(event: Pick<GsEvent, 'participants'>): {
  home: GsParticipant | undefined;
  away: GsParticipant | undefined;
} {
  const home = event.participants.find((p) => p.side === 'home') ?? event.participants[0];
  const away = event.participants.find((p) => p.side === 'away') ?? event.participants[1];
  return { home, away };
}

/** Lances que o placar mostra como gol (o gol anulado pelo VAR fica de fora pelo `disallowed`). */
export const MATCH_GOAL_KINDS: ReadonlySet<string> = new Set(['goal', 'own_goal', 'penalty_goal']);
/** Lances que o placar mostra como cartão vermelho. */
export const MATCH_RED_KINDS: ReadonlySet<string> = new Set(['red_card', 'second_yellow']);
const MATCH_STAT_CODES = ['possession_pct', 'shots_total', 'shots_on_goal'] as const;

/** Lado do lance: no gol, o time que somou (gol contra conta para o adversário). */
export function incidentSide(i: GsTimelineIncident, homeId: string | undefined): 'home' | 'away' {
  const team = MATCH_GOAL_KINDS.has(i.kind) ? (i.scoring_team ?? i.team) : i.team;
  if (team?.side === 'home' || team?.side === 'away') return team.side;
  return team?.id && team.id === homeId ? 'home' : 'away';
}

/** Posse, finalizações e no alvo do placar, já com o rótulo e o "%" da posse. */
export function matchStatLines(
  data: GsEventStats | null,
  homeId: string | undefined,
  awayId: string | undefined,
  texts: { possession: string; shots: string; onTarget: string },
): { label: string; home: string; away: string }[] {
  if (!data?.available || data.teams.length < 2) return [];
  const teamOf = (id: string | undefined, side: string) =>
    data.teams.find((t) => (id && t.team.id === id) || t.team.side === side);
  const h = teamOf(homeId, 'home');
  const a = teamOf(awayId, 'away');
  if (!h || !a) return [];
  const value = (t: (typeof data.teams)[number], code: string) => {
    const v = t.statistics.find((s) => s.code === code)?.value;
    return v === null || v === undefined ? null : String(v);
  };
  const labels: Record<(typeof MATCH_STAT_CODES)[number], string> = {
    possession_pct: texts.possession,
    shots_total: texts.shots,
    shots_on_goal: texts.onTarget,
  };
  return MATCH_STAT_CODES.flatMap((code) => {
    const home = value(h, code);
    const away = value(a, code);
    if (home === null && away === null) return [];
    const pct = (v: string | null) =>
      v === null ? '–' : code === 'possession_pct' && !v.endsWith('%') ? `${v}%` : v;
    return [{ label: labels[code], home: pct(home), away: pct(away) }];
  });
}

// ─── lista de jogos (o mesmo recorte no web e no React Native) ──────────────────────────────────

/** Dia civil AAAA-MM-DD somado de `n` dias pelo calendário (sem passar por instantes: horário de verão). */
export function addIsoDays(isoDay: string, n: number): string {
  const [y, m, d] = isoDay.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Recorte da lista de jogos: as opções salvas e os filtros da página. */
export interface LiveListQueryInput {
  competitionId?: string | undefined;
  teamId?: string | undefined;
  sport?: string | undefined;
  /** Dia AAAA-MM-DD; `live` = só os jogos ao vivo agora. Tem precedência sobre `day`. */
  date?: string | undefined;
  liveOnly?: boolean | undefined;
  mode?: LiveListMode | undefined;
  day?: LiveListDay | undefined;
  order?: LiveListOrder | undefined;
  minRelevance?: number | undefined;
  country?: string | undefined;
  market?: string | undefined;
  limit?: number | undefined;
  autoRefresh?: boolean | undefined;
  /** `broadcasts`: onde assistir em cada jogo (#676). */
  include?: string | undefined;
}

const LIVE_LIST_LIVE_MS = 30_000;
const LIVE_LIST_DAY_MS = 120_000;
const LIVE_LIST_IN_PLAY = 'starting,live,break';
const LIVE_LIST_STATUS_BY_MODE: Partial<Record<LiveListMode, string>> = {
  upcoming: 'scheduled,starting',
  finished: 'finished',
};

const relevanceOf = (e: GsEvent) => e.relevance?.score ?? e.importance ?? 0;

/**
 * Rota, parâmetros, título e regra de atualização da lista de jogos, a partir das opções e do dia de hoje no fuso
 * do widget. Ao vivo com time: a rota /live corta antes de filtrar por time, então o recorte vai para /v1/events
 * (jogos em andamento de ontem para hoje, para pegar quem virou a meia-noite).
 */
export function liveListRequest(input: LiveListQueryInput, today: string, texts: WidgetTexts) {
  const mode: LiveListMode =
    input.date === 'live' || input.liveOnly === true ? 'live' : (input.mode ?? 'all');
  const liveOnly = mode === 'live';
  const dayOpt = input.day ?? 'today';
  const shift = dayOpt === 'tomorrow' ? 1 : dayOpt === 'yesterday' ? -1 : 0;
  const day = liveOnly
    ? undefined
    : input.date && input.date !== 'live'
      ? input.date
      : addIsoDays(today, shift);
  const liveByTeam = liveOnly && Boolean(input.teamId);
  const max = Math.min(
    Math.max(
      Math.trunc(input.limit ?? LIVE_LIST_LIMIT.default) || LIVE_LIST_LIMIT.default,
      LIVE_LIST_LIMIT.min,
    ),
    LIVE_LIST_LIMIT.max,
  );
  const byRelevance = input.order === 'relevance';
  const { competitionId: competition, teamId: team, sport, country, market, include } = input;
  const path = liveOnly && !liveByTeam ? '/v1/events/live' : '/v1/events';
  const params: Record<string, string | number | undefined> = liveByTeam
    ? {
        competition,
        team,
        sport,
        country,
        market,
        from: addIsoDays(today, -1),
        to: today,
        status: LIVE_LIST_IN_PLAY,
        limit: LIVE_LIST_LIMIT.max,
        include,
      }
    : liveOnly
      ? { competition, sport, country, market, include }
      : {
          competition,
          team,
          sport,
          country,
          market,
          date: day,
          status: LIVE_LIST_STATUS_BY_MODE[mode],
          order: byRelevance ? 'relevance' : undefined,
          relevance_min: input.minRelevance || undefined,
          limit: max,
          include,
        };
  const autoRefresh = input.autoRefresh ?? true;
  const refreshMs = (list: GsEventList): number | null =>
    !autoRefresh
      ? null
      : list.data.some((e) => LIVE_STATUSES.has(e.status) || e.status === 'starting')
        ? LIVE_LIST_LIVE_MS
        : liveOnly || day === today
          ? LIVE_LIST_DAY_MS
          : null;
  // rótulo de dia vizinho só quando é exatamente ontem ou amanhã; outra data tem título neutro
  const title = liveListTitle(
    texts,
    mode,
    day === undefined || day === today
      ? 'today'
      : day === addIsoDays(today, 1)
        ? 'tomorrow'
        : day === addIsoDays(today, -1)
          ? 'yesterday'
          : 'other',
  );
  return { mode, liveOnly, day, max, byRelevance, path, params, refreshMs, title };
}

export function liveListTitle(texts: WidgetTexts, mode: LiveListMode, day: LiveListDay | 'other'): string {
  if (mode === 'live') return texts.liveNow;
  if (day === 'other') return mode === 'finished' ? texts.results : texts.games;
  if (mode === 'finished') return day === 'yesterday' ? texts.yesterdayResults : texts.todayResults;
  if (day === 'tomorrow') return texts.tomorrowGames;
  if (day === 'yesterday') return texts.yesterdayGames;
  return mode === 'upcoming' ? texts.upcomingGames : texts.todayGames;
}

/** Um grupo da lista: um campeonato (ou a lista toda), com a rodada comum a todos os jogos. */
export interface LiveListGroup {
  key: string;
  name: string;
  logo: string | null;
  events: GsEvent[];
  /** A rodada igual para o grupo todo, que sobe para o cabeçalho em vez de repetir em cada linha. */
  sharedRound: string | null;
}

/**
 * Os jogos que entram, já cortados e agrupados. A rota ao vivo não filtra por relevância: o recorte é feito aqui.
 * Com um campeonato só, o nome e o logo ficam no cabeçalho, mesmo sem agrupar.
 */
export function liveListGroups(
  list: GsEvent[],
  opts: {
    liveOnly: boolean;
    byRelevance: boolean;
    minRelevance?: number | undefined;
    max: number;
    single: boolean;
    groupByCompetition: boolean;
  },
): { events: GsEvent[]; groups: LiveListGroup[] } {
  let events = list;
  if (opts.liveOnly) {
    const min = opts.minRelevance;
    if (min) events = events.filter((e) => relevanceOf(e) >= min);
    if (opts.byRelevance) events = [...events].sort((a, b) => relevanceOf(b) - relevanceOf(a));
  }
  events = events.slice(0, opts.max);
  const groups: Omit<LiveListGroup, 'sharedRound'>[] = [];
  if (opts.groupByCompetition) {
    const byKey = new Map<string, Omit<LiveListGroup, 'sharedRound'>>();
    for (const event of events) {
      const key = opts.single ? 'all' : (event.competition?.id ?? 'other');
      let group = byKey.get(key);
      if (!group) {
        group = {
          key,
          name: event.competition?.name ?? '',
          logo: event.competition?.logo ?? null,
          events: [],
        };
        byKey.set(key, group);
        groups.push(group);
      }
      group.events.push(event);
    }
  } else {
    const competition = opts.single ? events[0]?.competition : null;
    groups.push({ key: 'all', name: competition?.name ?? '', logo: competition?.logo ?? null, events });
  }
  return {
    events,
    groups: groups.map((g) => {
      const rounds = new Set(g.events.map((e) => e.stage?.name ?? ''));
      return { ...g, sharedRound: rounds.size === 1 ? [...rounds][0] || null : null };
    }),
  };
}

/** O que está em jogo para cada lado: a tag mais forte do torcedor ou, sem ela, o stake saliente. */
export function stakeTags(event: GsEvent, lang: string | undefined): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  const stakes = event.stakes ?? [];
  for (const p of event.participants) {
    const tag = [...(p.fan_tags ?? [])].sort((a, b) => a.priority - b.priority)[0];
    const stake = stakes.find((s) => s.salient && s.phase === 'pre_match' && s.team_id === p.id);
    const text = tag ? localized(tag.text, lang) : stake ? localized(stake.text, lang) : '';
    if (text) out.push({ key: p.id, text: `${p.short_name || p.name}: ${text}` });
  }
  return out;
}

/** Palavras do contexto de IA: título, as duas abas, o vazio e a nota de IA. */
export interface ContextWords {
  title: string;
  scenario: string;
  recap: string;
  empty: string;
  aiNote: string;
}

/** As palavras do contexto de IA no esporte do evento: corrida na F1, luta no MMA, jogo nos demais. */
export function contextTexts(
  context: WidgetTexts['context'],
  sport: string | null | undefined,
): ContextWords {
  if (sport === 'formula-1') return context.race;
  if (sport === 'mma') return context.fight;
  return context;
}

/** Minuto do jogo como o torcedor lê: 45+2'. */
export function clockText(clock: GsEvent['clock']): string | null {
  if (!clock?.minute) return null;
  return clock.extra ? `${clock.minute}+${clock.extra}'` : `${clock.minute}'`;
}

// ─── esportes (épico #731) ───────────────────────────────────────────────────────────────────────

/** Unidade do placar: muda os rótulos de pró, contra e saldo na tabela. */
export type SportScoreUnit = 'goals' | 'points' | 'runs' | 'sets';

/**
 * Como cada esporte conta: se há empate, se a tabela tem coluna de pontos (no basquete, beisebol e
 * futebol americano a classificação é por vitórias), quanto vale a vitória (para o aproveitamento), se há
 * derrota na prorrogação à parte (hóquei) e se o placar mostra as parciais por padrão.
 */
export interface SportProfile {
  sport: string;
  draws: boolean;
  /** Coluna de pontos na tabela. */
  points: boolean;
  /** Aproveitamento: % dos pontos (`points`, com `pointsPerWin`), % de vitórias (`wins`) ou pró ÷ contra (`ratio`, AFL). */
  percentage: 'points' | 'wins' | 'ratio';
  pointsPerWin: number;
  overtimeLosses: boolean;
  unit: SportScoreUnit;
  /** Parciais (sets, quartos, entradas) no placar por padrão. */
  periods: boolean;
}

const FOOTBALL_PROFILE: SportProfile = {
  sport: 'football',
  draws: true,
  points: true,
  percentage: 'points',
  pointsPerWin: 3,
  overtimeLosses: false,
  unit: 'goals',
  periods: false,
};

const SPORT_PROFILES: Record<string, Omit<SportProfile, 'sport'>> = {
  football: FOOTBALL_PROFILE,
  basketball: {
    ...FOOTBALL_PROFILE,
    draws: false,
    points: false,
    percentage: 'wins',
    unit: 'points',
    periods: true,
  },
  nba: {
    ...FOOTBALL_PROFILE,
    draws: false,
    points: false,
    percentage: 'wins',
    unit: 'points',
    periods: true,
  },
  baseball: {
    ...FOOTBALL_PROFILE,
    draws: false,
    points: false,
    percentage: 'wins',
    unit: 'runs',
    periods: true,
  },
  'american-football': {
    ...FOOTBALL_PROFILE,
    points: false,
    percentage: 'wins',
    unit: 'points',
    periods: true,
  },
  volleyball: { ...FOOTBALL_PROFILE, draws: false, percentage: 'wins', unit: 'sets', periods: true },
  hockey: { ...FOOTBALL_PROFILE, draws: false, pointsPerWin: 2, overtimeLosses: true, periods: true },
  handball: { ...FOOTBALL_PROFILE, pointsPerWin: 2, periods: true },
  rugby: { ...FOOTBALL_PROFILE, percentage: 'wins', unit: 'points', periods: true },
  afl: { ...FOOTBALL_PROFILE, percentage: 'ratio', pointsPerWin: 4, unit: 'points', periods: true },
};

/** Esportes coletivos de placar (casa × fora) que os widgets de jogo e tabela atendem. */
export const TEAM_SPORTS = Object.keys(SPORT_PROFILES);

/** Perfil do esporte; desconhecido ou ausente = futebol (o comportamento de antes). */
export function sportProfile(sport: string | null | undefined): SportProfile {
  const known = sport ? SPORT_PROFILES[sport] : undefined;
  return known ? { ...known, sport: sport! } : FOOTBALL_PROFILE;
}

/** Rótulos de pró, contra e saldo da tabela na unidade do esporte. */
export function unitLabels(
  unit: SportScoreUnit,
  texts: WidgetTexts,
): { for: string; against: string; diff: string } {
  if (unit === 'goals')
    return { for: texts.extra.goalsFor, against: texts.extra.goalsAgainst, diff: texts.columns.goalDiff };
  return texts.sport.units[unit];
}

/**
 * Aproveitamento da linha da tabela, já formatado: % dos pontos disputados, % de vitórias (empate vale
 * meia, como na NFL) ou, na AFL, pontos pró ÷ contra × 100 com uma casa. null sem jogos.
 */
export function standingPercentage(
  row: Pick<GsStandingRow, 'points' | 'played' | 'won' | 'drawn' | 'goals_for' | 'goals_against'>,
  profile: SportProfile,
): string | null {
  if (profile.percentage === 'ratio') {
    const against = row.goals_against ?? 0;
    return against > 0 ? (((row.goals_for ?? 0) / against) * 100).toFixed(1) : null;
  }
  if (row.played <= 0) return null;
  const share =
    profile.percentage === 'wins'
      ? (row.won + row.drawn / 2) / row.played
      : row.points / (row.played * profile.pointsPerWin);
  return String(Math.round(share * 100));
}

/**
 * Jogos atrás do líder do grupo (beisebol, "GB"): ((V do líder − V) + (D − D do líder)) ÷ 2. O líder e
 * quem está empatado com ele: "–".
 */
export function gamesBehind(
  row: Pick<GsStandingRow, 'won' | 'lost'>,
  leader: Pick<GsStandingRow, 'won' | 'lost'> | undefined,
): string {
  if (!leader) return '–';
  const gb = (leader.won - row.won + (row.lost - leader.lost)) / 2;
  return gb <= 0 ? '–' : gb % 1 ? gb.toFixed(1) : String(gb);
}

// ─── tabela de classificação (o mesmo recorte no web e no React Native) ─────────────────────────

/** A tabela muda pouco: atualiza a cada 10 minutos. */
export const STANDINGS_REFRESH_MS = 10 * 60_000;

/** Colunas ligadas da tabela (as opcionais e as que dependem do esporte). */
export interface StandingsColumns {
  points: boolean;
  /** Beisebol: jogos atrás do líder. */
  gamesBehind: boolean;
  drawn: boolean;
  otLosses: boolean;
  goalsFor: boolean;
  goalsAgainst: boolean;
  goalDiff: boolean;
  /** Rúgbi: pontos bônus. */
  bonus: boolean;
  form: boolean;
  percentage: boolean;
}

/** Opções da tabela que decidem grupos, colunas e legenda (os mesmos nomes das props do `StandingsTable`). */
export interface StandingsViewOptions {
  limit?: number | undefined;
  showLegend?: boolean | undefined;
  zoneColors?: StandingsZoneColors | undefined;
  table?: 'all' | 'phase' | 'annual' | 'relegation_average' | undefined;
  showGoalsFor?: boolean | undefined;
  showGoalsAgainst?: boolean | undefined;
  showGoalDiff?: boolean | undefined;
  showForm?: boolean | undefined;
  showPercentage?: boolean | undefined;
  /** Time destacado: fora do corte do `limit`, a linha dele vem depois das reticências (#2202). */
  highlightTeamId?: string | undefined;
}

/**
 * As `limit` primeiras linhas; se o time destacado ficou abaixo do corte, a linha dele vem no fim (a tabela
 * desenha as reticências antes dela). O torcedor sempre acha o próprio time (#2202).
 */
export function standingsCut<T extends { participant: { id: string } }>(
  rows: T[],
  limit: number | null | undefined,
  highlightTeamId?: string | null,
): { rows: T[]; gapBefore: number | null } {
  if (!limit || rows.length <= limit) return { rows, gapBefore: null };
  const top = rows.slice(0, limit);
  const own = highlightTeamId ? rows.findIndex((r) => r.participant.id === highlightTeamId) : -1;
  return own >= limit ? { rows: [...top, rows[own]!], gapBefore: limit } : { rows: top, gapBefore: null };
}

/**
 * Grupos, colunas, rótulos e legenda da tabela. A tabela escolhida; sem nenhuma desse papel (campeonato sem
 * regulamento de tabelas), todas. Pró e contra zerados em todas as linhas (a NBA não manda): sem saldo nem
 * percentual pró ÷ contra. A legenda tem uma entrada por zona (pelo nome exibido), na ordem da tabela.
 */
export function standingsView(data: GsStandings, opts: StandingsViewOptions, texts: WidgetTexts) {
  const table = opts.table ?? 'all';
  const all = data.groups.filter((g) => g.rows.length > 0);
  const picked = table === 'all' ? all : all.filter((g) => g.table === table);
  const groups = picked.length ? picked : all;
  const profile = sportProfile(data.sport);
  const rowsAll = groups.flatMap((g) => g.rows);
  const hasScores = rowsAll.some((r) => (r.goals_for ?? 0) > 0 || (r.goals_against ?? 0) > 0);
  const cols: StandingsColumns = {
    points: profile.points,
    gamesBehind: profile.sport === 'baseball',
    // empate só aparece onde existe (no futebol americano, só se houve)
    drawn: profile.draws && (profile.sport === 'football' || rowsAll.some((r) => r.drawn > 0)),
    otLosses: profile.overtimeLosses && rowsAll.some((r) => r.ot_lost != null),
    goalsFor: (opts.showGoalsFor ?? false) && hasScores,
    goalsAgainst: (opts.showGoalsAgainst ?? false) && hasScores,
    goalDiff: (opts.showGoalDiff ?? true) && (hasScores || profile.sport === 'football'),
    bonus: rowsAll.some((r) => r.bonus_points != null),
    form: opts.showForm ?? false,
    // tabela por vitórias e AFL: o % é a coluna que ordena, sempre visível; nos outros, opcional
    percentage:
      profile.percentage === 'ratio' ? hasScores : !profile.points || (opts.showPercentage ?? false),
  };
  const units = unitLabels(profile.unit, texts);
  const pctLabel =
    profile.percentage === 'wins'
      ? texts.sport.winPct
      : profile.percentage === 'ratio'
        ? texts.sport.ratio
        : texts.extra.percentage;
  const limit = opts.limit;
  const cut = (rows: GsStandingRow[]) => standingsCut(rows, limit, opts.highlightTeamId);
  const shown = (rows: GsStandingRow[]) => cut(rows).rows;
  const legend = new Map<string, string>();
  if (opts.showLegend ?? true) {
    for (const group of groups) {
      for (const row of shown(group.rows)) {
        if (!row.description?.trim()) continue;
        const label = standingsZoneLabel(row.description, texts.zones);
        if (!label || legend.has(label)) continue;
        legend.set(label, standingsZoneColor(standingsZoneTone(row.description), opts.zoneColors));
      }
    }
  }
  return { groups, cols, profile, units, pctLabel, shown, cut, legend: [...legend] };
}

/**
 * Título do bloco: o nome exibido da API ("Apertura · Zona A", "Tabela anual", "Grupo A"); sem ele, o nome do
 * fornecedor só quando há mais de um grupo (numa tabela única, o nome da liga repetiria o cabeçalho).
 */
export function standingsGroupTitle(group: GsStandings['groups'][number], count: number): string | null {
  return group.display_name ?? (count > 1 ? group.name : null);
}

/** Forma recente da linha: as letras V/E/D (W/D/L) dos últimos 5 jogos. */
export function standingsForm(row: Pick<GsStandingRow, 'form'>): ('W' | 'D' | 'L')[] {
  return [
    ...(row.form ?? '')
      .toUpperCase()
      .replace(/[^WDL]/g, '')
      .slice(-5),
  ] as ('W' | 'D' | 'L')[];
}

/** Uma coluna numérica da tabela, depois do # e do time: rótulo do cabeçalho e o valor da linha. */
export interface StandingsCell {
  key: string;
  label: string;
  /** Coluna que ordena (pontos ou, sem pontos, vitórias): em negrito. */
  strong: boolean;
  value: (row: GsStandingRow, leader: GsStandingRow | undefined) => string;
}

/** As colunas numéricas ligadas, na ordem do web (a forma fica de fora: são selos, não número). */
export function standingsCells(
  view: Pick<ReturnType<typeof standingsView>, 'cols' | 'profile' | 'units' | 'pctLabel'>,
  texts: WidgetTexts,
): StandingsCell[] {
  const { cols, profile, units: u, pctLabel } = view;
  const c = texts.columns;
  const dash = (v: number | null | undefined) => (v === null || v === undefined ? '–' : String(v));
  const out: (StandingsCell | false)[] = [
    cols.points && { key: 'points', label: c.points, strong: true, value: (r) => String(r.points) },
    { key: 'played', label: c.played, strong: false, value: (r) => String(r.played) },
    { key: 'won', label: c.won, strong: !cols.points, value: (r) => String(r.won) },
    cols.drawn && { key: 'drawn', label: c.drawn, strong: false, value: (r) => String(r.drawn) },
    { key: 'lost', label: c.lost, strong: false, value: (r) => String(r.lost) },
    cols.otLosses && {
      key: 'otLosses',
      label: texts.sport.otLosses,
      strong: false,
      value: (r) => dash(r.ot_lost),
    },
    cols.goalsFor && { key: 'goalsFor', label: u.for, strong: false, value: (r) => dash(r.goals_for) },
    cols.goalsAgainst && {
      key: 'goalsAgainst',
      label: u.against,
      strong: false,
      value: (r) => dash(r.goals_against),
    },
    cols.goalDiff && {
      key: 'goalDiff',
      label: u.diff,
      strong: false,
      value: (r) => (r.goal_diff > 0 ? `+${r.goal_diff}` : String(r.goal_diff)),
    },
    cols.bonus && {
      key: 'bonus',
      label: texts.sport.bonusPoints,
      strong: false,
      value: (r) => dash(r.bonus_points),
    },
    cols.percentage && {
      key: 'percentage',
      label: pctLabel,
      strong: false,
      value: (r) => standingPercentage(r, profile) ?? '–',
    },
    cols.gamesBehind && {
      key: 'gamesBehind',
      label: texts.sport.gamesBehind,
      strong: false,
      value: (r, leader) => gamesBehind(r, leader),
    },
  ];
  return out.filter((x): x is StandingsCell => Boolean(x));
}

/** F1: os blocos de pilotos e de construtores pedidos, com o título de cada um. */
export function raceStandingsGroups(
  data: GsStandings,
  table: 'drivers' | 'constructors' | 'all',
  texts: WidgetTexts,
) {
  const t = texts.racing;
  return data.groups
    .filter((g) => g.rows.length && (table === 'all' || g.name === table))
    .map((g) => ({
      group: g,
      title:
        g.name === 'drivers'
          ? t.drivers
          : g.name === 'constructors'
            ? t.constructors
            : (g.name ?? texts.standings),
      podiums: g.rows.some((r) => r.podiums != null),
    }));
}

/**
 * Código de parcial da API (`q1`, `s2`, `h1`, `p3`, `i7`, `ot`, `ot2`, `so`, `extra`) a partir do período
 * do relógio do fornecedor (`Q3`, `S2`, `1H`, `P1`, `IN5`, `OT`); null quando não é um período de jogo
 * (intervalo, encerrado) ou é o do futebol (`first_half`…), que tem minuto.
 */
export function periodCodeOf(raw: string | null | undefined): string | null {
  const p = (raw ?? '').trim().toUpperCase();
  let m = /^(Q|S|P)(\d)$/.exec(p);
  if (m) return `${m[1]!.toLowerCase()}${m[2]}`;
  m = /^IN(\d{1,2})$/.exec(p);
  if (m) return `i${Number(m[1])}`;
  m = /^([12])H$/.exec(p);
  if (m) return `h${m[1]}`;
  m = /^OT(\d)?$/.exec(p);
  if (m) return m[1] && m[1] !== '1' ? `ot${m[1]}` : 'ot';
  if (p === 'PT' || p === 'SO' || p === 'AP') return 'so';
  return null;
}

/** Rótulo curto de uma parcial ("2Q", "S3", "1T", "P1", "7", "Prorr."); código desconhecido sai como veio. */
export function periodLabel(code: string, texts: WidgetTexts): string {
  const t = texts.sport.period;
  const m = /^([qshpi])(\d{1,2})$/.exec(code);
  if (m) return fillText(t[m[1] as 'q' | 's' | 'h' | 'p' | 'i'], { n: Number(m[2]) });
  const ot = /^ot(\d)?$/.exec(code);
  if (ot) return ot[1] && ot[1] !== '1' ? `${t.ot} ${ot[1]}` : t.ot;
  if (code === 'so') return t.so;
  if (code === 'extra') return t.extra;
  return code.toUpperCase();
}

/**
 * Relógio ao vivo no selo: o minuto no futebol (`67'`); nos outros esportes, a parcial em andamento e o
 * minuto quando o fornecedor manda ("3Q", "P2 12'", "S4"). null sem relógio.
 */
export function liveClockText(
  event: Pick<GsEvent, 'clock'> & { sport?: string | undefined },
  texts: WidgetTexts,
): string | null {
  if (!event.sport || event.sport === 'football') return clockText(event.clock);
  const code = periodCodeOf(event.clock?.period);
  const minute = event.clock?.minute ? `${event.clock.minute}'` : null;
  return [code ? periodLabel(code, texts) : null, minute].filter(Boolean).join(' ') || null;
}

/** Placar da AFL "12.14 (86)": gols.behinds (pontos); null sem gols e behinds. */
export function aflScoreText(
  gb: GsGoalsBehinds | undefined,
  side: 'home' | 'away',
  points: number | null,
): string | null {
  const g = gb?.[side];
  if (!g || g.goals === null || g.behinds === null) return null;
  return `${g.goals}.${g.behinds}${points !== null ? ` (${points})` : ''}`;
}

export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

const MINUTE = 60_000;
/** Teto do despertar de um jogo distante: o horário pode mudar (e a página fica aberta por dias). */
const SCHEDULED_WAKE_MAX_MS = 6 * 60 * MINUTE;
/** Antecipação máxima do despertar, para os widgets da mesma rodada não chamarem todos no mesmo segundo. */
const SCHEDULED_WAKE_JITTER_MS = 2 * MINUTE;

/** Antecipação estável por evento (hash FNV-1a do id): o mesmo jogo acorda sempre no mesmo instante. */
function wakeJitterMs(id: string | undefined): number {
  if (!id) return 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return (h >>> 0) % SCHEDULED_WAKE_JITTER_MS;
}

/** Jogo interrompido (chuva, briga): volta a qualquer momento, sem o custo dos 30 s de bola rolando. */
const SUSPENDED_REFRESH_MS = 3 * MINUTE;
/** Suspenso há muito (retomada noutro dia, fornecedor que não fecha o status): confere devagar. */
const SUSPENDED_STALE_AFTER_MS = 6 * 60 * MINUTE;
/** Jogo adiado: a data nova costuma sair em horas; depois dela segue o despertar do agendado. */
const POSTPONED_REFRESH_MS = 30 * MINUTE;

/**
 * Polling do placar: 30 s com bola rolando, 1 min perto do início, nada depois do fim. Jogo agendado
 * mais longe acorda quando entra na janela de 30 min (até 2 min antes, conforme o id; no máximo a cada
 * 6 h), para não ficar parado. Suspenso confere de 3 em 3 min (de 30 em 30 depois de 6 h do início) e adiado de
 * 30 em 30 min (#2180): os dois ainda mudam (retomada, data nova). Encerrado, cancelado e abandonado param.
 */
export function eventRefreshMs(
  event: Pick<GsEvent, 'status' | 'starts_at'> & { id?: string | undefined },
  now = Date.now(),
): number | null {
  if (LIVE_STATUSES.has(event.status) || event.status === 'starting') return 30_000;
  if (event.status === 'scheduled') {
    const until = Date.parse(event.starts_at) - now;
    if (!Number.isFinite(until)) return null;
    if (until < 30 * MINUTE) return MINUTE;
    const wake = until - 30 * MINUTE - wakeJitterMs(event.id);
    return Math.min(Math.max(wake, MINUTE), SCHEDULED_WAKE_MAX_MS);
  }
  if (event.status === 'suspended') {
    const since = now - Date.parse(event.starts_at);
    return Number.isFinite(since) && since > SUSPENDED_STALE_AFTER_MS
      ? POSTPONED_REFRESH_MS - wakeJitterMs(event.id)
      : SUSPENDED_REFRESH_MS;
  }
  // a mesma antecipação do agendado espalha os widgets de uma rodada inteira adiada
  if (event.status === 'postponed') return POSTPONED_REFRESH_MS - wakeJitterMs(event.id);
  return null;
}

/** Onde assistir nas últimas 24 h: o canal costuma sair (ou mudar) perto do jogo. */
const WATCH_NEAR_MS = 5 * MINUTE;
/** A partir de quando o onde assistir passa a ser reconsultado de 5 em 5 minutos. */
const WATCH_NEAR_WINDOW_MS = 24 * 60 * MINUTE;
/** Teto do intervalo com o canal "a confirmar" e o jogo a mais de 24 h. */
const WATCH_TO_CONFIRM_MAX_MS = 60 * MINUTE;

/**
 * Próxima consulta do onde assistir da contagem (`countdown`), pela distância até o jogo: 5 min nas
 * últimas 24 h; antes disso, acorda quando entra nessa janela (até 2 min antes, conforme o id; no
 * máximo a cada 6 h, ou a cada hora com o canal "a confirmar"). "Vai começar": 5 min; jogo que começou: para.
 */
export function watchRefreshMs(
  event: Pick<GsEvent, 'status' | 'starts_at'> & { id?: string | undefined },
  toConfirm: boolean,
  now = Date.now(),
): number | null {
  if (event.status === 'starting') return WATCH_NEAR_MS;
  if (event.status !== 'scheduled') return null;
  const until = Date.parse(event.starts_at) - now;
  if (!Number.isFinite(until)) return null;
  if (until <= WATCH_NEAR_WINDOW_MS) return WATCH_NEAR_MS;
  const wake = until - WATCH_NEAR_WINDOW_MS - wakeJitterMs(event.id);
  const cap = toConfirm ? WATCH_TO_CONFIRM_MAX_MS : SCHEDULED_WAKE_MAX_MS;
  return Math.min(Math.max(wake, MINUTE), cap);
}

/** Escalação: a janela antes do jogo em que ela costuma sair e o intervalo de consulta (#2188). */
const LINEUPS_WINDOW_MS = 90 * MINUTE;
const LINEUPS_REFRESH_MS = 5 * MINUTE;

/**
 * Próxima consulta da escalação (formação no `match_card`). Com a escalação dos dois times: para (substituição
 * não muda a formação divulgada). Sem ela: de 5 em 5 min nos 90 min antes do jogo e durante ele; antes dessa
 * janela, acorda quando ela abre (conforme o id; no máximo a cada 6 h). Encerrado, adiado ou cancelado: para.
 */
export function lineupsRefreshMs(
  event: Pick<GsEvent, 'status' | 'starts_at'> & { id?: string | undefined },
  announced: boolean,
  now = Date.now(),
): number | null {
  if (announced) return null;
  if (event.status === 'starting' || LIVE_STATUSES.has(event.status)) return LINEUPS_REFRESH_MS;
  if (event.status !== 'scheduled') return null;
  const until = Date.parse(event.starts_at) - now;
  if (!Number.isFinite(until)) return null;
  if (until <= LINEUPS_WINDOW_MS) return LINEUPS_REFRESH_MS;
  const wake = until - LINEUPS_WINDOW_MS - wakeJitterMs(event.id);
  return Math.min(Math.max(wake, MINUTE), SCHEDULED_WAKE_MAX_MS);
}

/**
 * Partes da contagem regressiva (widget `countdown`) para `ms` até o início. Arredonda para cima, para
 * zerar só na hora do jogo: com segundos, 1,5 s vira 2 s; sem eles, 30 s ainda é 1 min.
 */
export function countdownParts(
  ms: number,
  withSeconds = true,
): { days: number; hours: number; minutes: number; seconds: number } {
  const total = Math.max(0, withSeconds ? Math.ceil(ms / 1000) : Math.ceil(ms / MINUTE) * 60);
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

// ─── textos da API e modelos ─────────────────────────────────────────────────────────────────────

/** Rótulo de `{ "pt-BR": "…" }`: o locale pedido, senão o primeiro que vier (a API manda um só). */
export function localized(text: GsLocalizedText | null | undefined, locale?: string | undefined): string {
  if (!text) return '';
  return (locale && text[locale]) || Object.values(text)[0] || '';
}

/** Troca `{chave}` no modelo de texto. */
/** Escapa texto para uma linha de iCalendar (RFC 5545 §3.3.11). */
const icsText = (v: string) => v.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
const icsDate = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** Dobra linha do iCalendar com mais de 75 octetos (UTF-8) sem partir caractere (RFC 5545 §3.1). */
function icsFold(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      out.push(current);
      current = ' ';
      bytes = 1;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n');
}

/**
 * Arquivo de calendário de um jogo (VCALENDAR com um VEVENT, horários em UTC), montado no navegador: o
 * `.ics` da API pede a chave no header, e um link de download não manda header. Duração estimada: 2 horas.
 * O separador dos times vem do idioma do widget (`texts.versus`: "x", "vs", "c."); o PRODID é neutro.
 * O segundo argumento aceita o `Date` antigo (só o agora) ou as opções.
 */
export function eventIcs(
  event: GsEvent,
  opts: Date | { versus?: string | undefined; now?: Date | undefined } = {},
): string {
  const { versus = 'vs', now = new Date() } = opts instanceof Date ? { now: opts } : opts;
  const start = new Date(event.starts_at);
  const end = new Date(start.getTime() + 2 * 3_600_000);
  const names = event.participants.map((p) => p.name).join(` ${versus.trim() || 'vs'} `);
  const summary = event.competition ? `${names} (${event.competition.name})` : names;
  const location = event.venue ? [event.venue.name, event.venue.city].filter(Boolean).join(', ') : '';
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Galaxie Sports//Widgets//EN',
    'BEGIN:VEVENT',
    `UID:${event.id}@galaxiesports.com`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(summary)}`,
    ...(location ? [`LOCATION:${icsText(location)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .map(icsFold)
    .join('\r\n')
    .concat('\r\n');
}

/** Bandeira em emoji a partir do código ISO de 2 letras (sem código: vazio). */
export function flagEmoji(iso2: string | null | undefined): string {
  if (!iso2 || !/^[a-z]{2}$/i.test(iso2)) return '';
  return String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

/**
 * Edição dos Jogos que o widget mostra quando não há uma escolhida: a que está em andamento; senão a
 * última encerrada; senão a próxima.
 */
export function pickCurrentGames<T extends Pick<GsGames, 'status' | 'start_date'>>(
  list: readonly T[],
): T | null {
  const byStart = [...list].sort((a, b) => a.start_date.localeCompare(b.start_date));
  return (
    byStart.find((g) => g.status === 'in_progress') ??
    byStart.filter((g) => g.status === 'completed').pop() ??
    byStart.find((g) => g.status === 'upcoming') ??
    null
  );
}

/** Faltas e tempo de um conjunto no hipismo ("4 · 72.31s"); sem decomposição, o placar bruto. */
export function eqScoreText(score: GsEqResult['score']): string {
  const parts = [
    score.penalties != null ? String(score.penalties) : null,
    score.time_seconds != null ? `${score.time_seconds.toFixed(2)}s` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : (score.raw ?? '–');
}

/** Hora do jogo no fuso do estádio, quando o fuso é conhecido e difere do de quem vê; senão null. */
export function venueTimeText(
  event: Pick<GsEvent, 'starts_at' | 'venue'>,
  locale: string,
  viewerZone: string | undefined,
): string | null {
  const zone = event.venue?.timezone;
  if (!zone) return null;
  const d = new Date(event.starts_at);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const f = (timeZone: string | undefined) =>
      new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(d);
    const there = f(zone);
    return there === f(viewerZone) ? null : there;
  } catch {
    return null;
  }
}

/** O par com os dois lados (#2182): intervalo, agregado e pênaltis só aparecem inteiros; com um lado faltando, null. */
export function fullPair(pair: GsSidePair | null | undefined): { home: number; away: number } | null {
  return pair && pair.home !== null && pair.away !== null ? { home: pair.home, away: pair.away } : null;
}

/** Lado do placar sem número (#2182). */
export const SCORE_MISSING = '-';

/** Placar principal (#2182): com um lado faltando, traço nos dois, nunca um "1 – 0" inventado. */
export function scoreText(pair: GsSidePair): string {
  const full = fullPair(pair);
  return full ? `${full.home} – ${full.away}` : `${SCORE_MISSING} – ${SCORE_MISSING}`;
}

export function fillText(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Texto com singular e plural ("1 jogo", "2 jogos"); `{n}` recebe o número. */
export interface PluralText {
  one: string;
  other: string;
}

/**
 * Escolhe a forma pelo `Intl.PluralRules` do idioma e preenche `{n}` (já formatado, quando `format` vem).
 * Formas que o texto não tem (`few`, `many`…) caem no `other`. O zero vai sempre no plural: o CLDR do
 * português põe o 0 em `one`, mas o uso é "0 gols", não "0 gol".
 */
export function pluralText(
  text: PluralText,
  n: number,
  intl: string,
  format: (n: number) => string = String,
): string {
  const rule = n === 0 ? 'other' : new Intl.PluralRules(intl).select(n);
  return fillText(rule === 'one' ? text.one : text.other, { n: format(n) });
}

/** Duração do vídeo: 1:05:09, 4:32, 0:45. */
export function durationText(seconds: number | null | undefined): string | null {
  if (!seconds || seconds < 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Resultado do time num jogo encerrado: V, E ou D (null antes do fim ou sem o time). */
export function teamResult(event: GsEvent, teamId: string): 'W' | 'D' | 'L' | null {
  if (event.status !== 'finished') return null;
  const me = event.participants.find((p) => p.id === teamId);
  if (!me) return null;
  if (me.winner === true) return 'W';
  if (me.winner === false) return 'L';
  return 'D';
}

/**
 * Player incorporável só de endereço https do YouTube (o único provedor do conteúdo relacionado), para
 * o iframe nunca apontar para outra origem vinda da rede.
 */
export function safeEmbedUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    if (!/^(www\.)?youtube(-nocookie)?\.com$/.test(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Imagem da rede: http(s) ou `data:image/` (as miniaturas e os escudos dos dados de exemplo). */
export function safeImage(url: string | null | undefined): string | null {
  return url?.startsWith('data:image/') ? url : safeLink(url);
}

/** Link externo só http(s) (nada de `javascript:` vindo da rede). */
export function safeLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

// ─── torcedor (token `gft_`, #1020) ──────────────────────────────────────────────────────────────

/**
 * O que o torcedor pode fazer no widget: `none` (sem token: "entre para participar"), `checking`, `expired`
 * (token recusado ou vencido), `unavailable` (API fora ou chave que não leva o torcedor) e, com o Perfil lido, `ready` (as capacidades da faixa
 * etária vêm de `GET /v1/fans/me`).
 */
export type FanStatus = 'none' | 'checking' | 'expired' | 'unavailable' | 'ready';
export const FAN_CAPABILITIES = ['read', 'predict', 'write'] as const;
export type FanCapability = (typeof FAN_CAPABILITIES)[number];

/** `GET /v1/fans/me` (o que o widget usa). */
export interface GsFanMe {
  profile_id: string;
  nickname: string;
  avatar_url: string | null;
  age_band: 'under13' | '13_17' | '18plus';
  country: string;
  locale: string;
  capabilities: FanCapability[];
  /** O que falta para o Perfil usar os recursos sociais no país dele (#1105); ausente em API mais antiga. */
  age_status?: FanAgeStatus;
}

/**
 * Estado de idade do torcedor (#1105): `blocked`, `needs_guardian` (falta a autorização do responsável),
 * `needs_verification` (falta comprovar a idade), `read_only` ou `can_write`.
 */
export const FAN_AGE_STATUSES = [
  'blocked',
  'needs_guardian',
  'needs_verification',
  'read_only',
  'can_write',
] as const;
export type FanAgeStatus = (typeof FAN_AGE_STATUSES)[number];

/** Evento que o `<galaxie-widget>` dispara (sobe até o documento) quando o estado do torcedor muda. */
export const FAN_STATUS_EVENT = 'galaxie:fan-status';

/** Versão do texto de consentimento biométrico (`texts.fan.ageCheck`); sobe quando o texto muda (#1109). */
export const AGE_CHECK_CONSENT_VERSION = 'v3';

/** `GET /v1/fans/me/age-verification` e `POST` (o que o widget usa, #1109). */
export interface GsAgeVerification {
  verification_id: string;
  status: 'pending' | 'approved' | 'declined' | 'review' | 'abandoned' | 'expired';
  method: 'estimated' | 'verified' | null;
  decided_at: string | null;
  created_at: string;
  url?: string;
  expires_at?: string;
}

// ─── chat ao vivo (#976) ─────────────────────────────────────────────────────────────────────────

export const GS_CHAT_ROOM_STATES = ['scheduled', 'open', 'frozen', 'read_only_peak', 'closed'] as const;
export type GsChatRoomState = (typeof GS_CHAT_ROOM_STATES)[number];
export const GS_CHAT_REACTIONS = ['fire', 'clap', 'shock', 'laugh', 'angry', 'ball'] as const;
export type GsChatReaction = (typeof GS_CHAT_REACTIONS)[number];
export const GS_CHAT_REACTION_EMOJI: Record<GsChatReaction, string> = {
  fire: '🔥',
  clap: '👏',
  shock: '😱',
  laugh: '😂',
  angry: '😡',
  ball: '⚽',
};

export interface GsChatMessage {
  id: string;
  body: string;
  author: { profile_id: string; nickname: string | null; avatar_url: string | null };
  created_at: string;
  /** Só no stream: a equipe devolveu ao ar depois (#1705); `created_at` segue a hora do envio. */
  released?: true;
}

/** Diretrizes do chat (#957): o torcedor aceita antes da primeira mensagem. */
export interface GsChatGuidelines {
  version: number;
  accepted_version: number | null;
  title: string;
  intro: string;
  not_allowed_title: string;
  not_allowed: string[];
  who_writes: string;
  consequences: string;
  report: string;
  accept: string;
}

export interface GsChatGameMessage {
  id: string;
  kind: 'kickoff' | 'goal' | 'red_card' | 'var' | 'half_time' | 'full_time';
  minute: number | null;
  extra: number | null;
  team: { id: string; name: string; crest_url: string | null } | null;
  player: string | null;
  score: { home: number; away: number } | null;
  cancelled: boolean;
  text: { 'pt-BR': string; es: string; en: string };
  created_at: string;
  updated_at: string;
}

/** Patrocínio da sala (#985): `GET /v1/chat/rooms/{jogo}/sponsor` (ou `/sponsor/me`). */
export interface GsChatSponsor {
  scope: 'room' | 'competition' | 'tenant';
  sponsor: {
    id: string;
    name: string;
    link_url: string | null;
    logo_light_url: string | null;
    logo_dark_url: string | null;
  };
  pinned_text: string | null;
  brand_color: string | null;
}

/** Cor da marca só no formato `#rrggbb` (nada de CSS vindo da rede). */
export function chatSponsorColor(color: string | null | undefined): string | null {
  return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
}

/** `GET /v1/chat/rooms/{jogo}`. */
export interface GsChatRoom {
  room_id: string | null;
  fixture_id: string;
  state: GsChatRoomState;
  opens_at: string;
  closes_at: string;
  settings: { slow_mode_seconds: number; strictness: 'standard' | 'strict'; max_chars: number };
  messages: GsChatMessage[];
  pinned?: GsChatMessage | null;
  reactions: Partial<Record<GsChatReaction, number>>;
  game_messages: GsChatGameMessage[];
  /** Destaques do anfitrião (#968), do mais novo ao mais antigo. */
  highlights?: GsChatHighlight[];
  /** Feed cacheável da sala (#978): leitor sem login e TV releem por ele em vez do stream. */
  feed_url?: string;
}

/** Um lote do feed cacheável (#978): `id` = `<época>-<lote>`, o mesmo do evento `chat.batch`. */
export interface GsChatFeedBatch {
  id: string;
  crowd?: boolean;
  omitted?: number;
  messages: GsChatMessage[];
}

export interface GsChatFeed {
  fixture_id: string;
  state: GsChatRoomState;
  batches: GsChatFeedBatch[];
  /** Tiradas do ar entre as mais novas da sala: saem da tela (o `chat.removed` do stream). */
  removed?: string[];
  /** Enquetes da sala, sem o voto de ninguém: a lista troca (o `chat.polls` do stream). */
  polls?: GsChatPoll[];
  /** Destaques do anfitrião (#968): a lista troca (o `chat.highlights` do stream). */
  highlights?: GsChatHighlight[];
  reactions: Partial<Record<GsChatReaction, number>>;
  game_messages: GsChatGameMessage[];
}

/** Destaque do anfitrião da sala (#968): recado da equipe do cliente, com o selo e o nome da marca. */
export interface GsChatHighlight {
  id: string;
  body: string;
  host_label: string;
  minute: number | null;
  created_at: string;
}

/** Onde o leitor do feed está: época e último lote aplicado. */
export interface ChatFeedCursor {
  epoch: string;
  id: number;
}

/** Cursor `época-id` (o mesmo do `Last-Event-ID` do stream), ou null. */
export function feedCursor(id: string): ChatFeedCursor | null {
  const m = /^(\d{1,16})-(\d{1,12})$/.exec(id);
  return m ? { epoch: m[1]!, id: Number(m[2]) } : null;
}

/**
 * Os lotes do feed que o leitor ainda não viu, em ordem. `reread` quando não dá para emendar: a época mudou (a
 * numeração recomeçou) ou falta lote entre o último visto e o primeiro do feed (o leitor ficou para trás mais que a
 * janela do feed); aí o widget relê a sala e aplica tudo o que veio (a junção descarta repetidas).
 */
export function chatFeedStep(
  last: ChatFeedCursor | null,
  batches: readonly GsChatFeedBatch[],
): { apply: GsChatFeedBatch[]; reread: boolean; last: ChatFeedCursor | null } {
  const parsed = batches
    .map((b) => ({ b, c: feedCursor(b.id) }))
    .filter((x): x is { b: GsChatFeedBatch; c: ChatFeedCursor } => x.c !== null)
    .sort((x, y) => x.c.id - y.c.id);
  const newest = parsed.at(-1)?.c ?? null;
  if (!newest) return { apply: [], reread: false, last };
  if (!last) return { apply: parsed.map((x) => x.b), reread: false, last: newest };
  const sameEpoch = parsed.filter((x) => x.c.epoch === last.epoch);
  if (newest.epoch !== last.epoch || sameEpoch.length !== parsed.length)
    return { apply: parsed.map((x) => x.b), reread: true, last: newest };
  const fresh = parsed.filter((x) => x.c.id > last.id);
  if (!fresh.length) return { apply: [], reread: false, last: newest.id >= last.id ? newest : last };
  const reread = fresh[0]!.c.id > last.id + 1;
  return { apply: fresh.map((x) => x.b), reread, last: newest };
}

/** Um evento do SSE (`event:`, `data:` e `id:`). */
export interface SseEvent {
  event: string;
  data: string;
  id: string | null;
}

/**
 * Lê os eventos completos de um pedaço do stream SSE (separados por linha em branco) e devolve o que sobrou
 * incompleto para juntar com o próximo pedaço. Comentários (`:`) e campos desconhecidos ficam de fora.
 */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  // um \r no fim pode ser a metade de um \r\n que vem no próximo pedaço: fica no resto, sem normalizar
  const tailCr = buffer.endsWith('\r');
  const normalized = (tailCr ? buffer.slice(0, -1) : buffer).replace(/\r\n?/g, '\n');
  const blocks = normalized.split('\n\n');
  const rest = (blocks.pop() ?? '') + (tailCr ? '\r' : '');
  const events: SseEvent[] = [];
  for (const block of blocks) {
    let event = 'message';
    let id: string | null = null;
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      // `id:` vazio zera o cursor (especificação do SSE): vira string vazia, não "sem id"
      else if (field === 'id') id = value;
    }
    if (data.length || event !== 'message') events.push({ event, data: data.join('\n'), id });
  }
  return { events, rest };
}

/**
 * Junta mensagens novas às da tela, sem repetir (pelo id), em ordem de horário (quando há `created_at`), e mantém
 * as últimas `max`: o corte nunca abre buraco no meio da conversa.
 */
export function mergeChatMessages<T extends { id: string; created_at?: string }>(
  current: readonly T[],
  incoming: readonly T[],
  max = 200,
): T[] {
  const seen = new Set(current.map((m) => m.id));
  const next = [...current];
  for (const m of incoming)
    if (!seen.has(m.id)) {
      seen.add(m.id);
      next.push(m);
    }
  if (next.every((m) => typeof m.created_at === 'string'))
    next.sort((a, b) => a.created_at!.localeCompare(b.created_at!));
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * Espera antes de reconectar o stream: o `Retry-After` do servidor quando vem (segundos), senão de 1 s dobrando
 * até 30 s, sempre com um acréscimo aleatório para milhares de telas não voltarem juntas (deploy, pico).
 */
export function chatRetryMs(
  failures: number,
  retryAfter: string | null,
  random: () => number = Math.random,
): number {
  const server = retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : null;
  const base = server ?? Math.min(1_000 * 2 ** Math.max(0, failures - 1), 30_000);
  return Math.round(base + base * random());
}

/** Teto da antecipação: o despertar longo do agendado já tem a sua (`wakeJitterMs`). */
const POLL_JITTER_MAX_MS = 30_000;

/**
 * Próximo polling com jitter (#2178): até 15% (no máximo 30 s) ANTES do intervalo pedido, para os widgets abertos no mesmo
 * segundo (apito inicial) se espalharem sem nunca atrasar o placar. Respeita o `max-age` da resposta como
 * mínimo: antes dele a borda devolveria a mesma resposta.
 */
export function pollDelayMs(
  ms: number | null,
  maxAgeMs: number | null = null,
  random: () => number = Math.random,
): number | null {
  if (ms === null) return null;
  const early = Math.round(ms - Math.min(ms * 0.15, POLL_JITTER_MAX_MS) * random());
  // antes do max-age a leitura sairia do cache com o mesmo dado e a novidade só viria no ciclo seguinte
  return Math.max(early, maxAgeMs ?? 0);
}

/** Primeira espera depois de um erro e o teto do recuo (#2187). */
const QUERY_RETRY_FIRST_MS = 5_000;
const QUERY_RETRY_MAX_MS = 5 * 60_000;
/** Teto do `Retry-After` aceito (um valor absurdo não deixa o widget parado para sempre). */
const RETRY_AFTER_MAX_MS = 24 * 60 * 60_000;

/**
 * Espera depois de uma falha da API, com ou sem dados na tela (#2187): 5 s dobrando até 5 min, sorteada
 * entre a metade e o valor cheio, para os clientes não voltarem todos juntos depois de uma queda da origem.
 * O `Retry-After` do servidor (segundos) é o mínimo, mesmo acima do nosso teto (cota diária esgotada).
 */
export function queryRetryMs(
  failures: number,
  retryAfter: string | null,
  random: () => number = Math.random,
): number {
  const base = Math.min(QUERY_RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1), QUERY_RETRY_MAX_MS);
  const wait = Math.round(base / 2 + (base / 2) * random());
  const server = retryAfter !== null && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : 0;
  // o servidor manda mais que o nosso teto (cota diária até a meia-noite): vale o dele, até 1 dia
  return Math.max(wait, Math.min(server, RETRY_AFTER_MAX_MS));
}

/** `max-age` do `Cache-Control` em ms (null sem ele, com `no-store`/`no-cache` ou valor inválido). */
export function maxAgeMs(cacheControl: string | null): number | null {
  if (!cacheControl || /no-store|no-cache/i.test(cacheControl)) return null;
  const m = /(?:^|[,\s])max-age=(\d+)/i.exec(cacheControl);
  return m ? Number(m[1]) * 1000 : null;
}

/** Imagem de terceiros só por https (avatar do torcedor); qualquer outra coisa some. */
export function safeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}
/** Mensagens do jogo: a versão nova de uma mensagem (gol anulado pelo VAR) troca a antiga pelo id. */
export function mergeGameMessages(
  current: readonly GsChatGameMessage[],
  incoming: readonly GsChatGameMessage[],
): GsChatGameMessage[] {
  const byId = new Map(current.map((m) => [m.id, m] as const));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Total das reações: o maior visto por reação (eventos de instâncias diferentes chegam fora de ordem). */
export function maxReactionTotals(
  current: Partial<Record<GsChatReaction, number>>,
  incoming: Partial<Record<GsChatReaction, number>>,
): Partial<Record<GsChatReaction, number>> {
  const out = { ...current };
  for (const k of GS_CHAT_REACTIONS) {
    const v = incoming[k];
    if (typeof v === 'number' && v > (out[k] ?? 0)) out[k] = v;
  }
  return out;
}

/** Enquete da Sala do Jogo (#984), como vem no stream (`chat.polls`, `chat.poll`) e no voto. */
export interface GsChatPollOption {
  id: string;
  label: string | null;
  person: { id: string; name: string | null } | null;
  team: { id: string; name: string | null } | null;
  votes: number;
  share: number;
}
export interface GsChatPoll {
  id: string;
  kind: string;
  question: string | null;
  open: boolean;
  closes_at: string | null;
  total_votes: number;
  /** No stream vem sempre null (o stream é igual para todos); o voto do torcedor vem na resposta do voto. */
  my_option_id: string | null;
  options: GsChatPollOption[];
  created_at: string;
}

/** Enquetes guardadas na tela (as mais novas). */
export const GS_CHAT_POLLS_MAX = 5;

/** Leitura mais velha (outra instância, fora de ordem): fechada não reabre e aberta não perde voto. */
export function isStaleChatPoll(prev: GsChatPoll | undefined, next: GsChatPoll): boolean {
  if (!prev) return false;
  if (!prev.open && next.open) return true;
  return prev.open === next.open && next.total_votes < prev.total_votes;
}

/** Junta as enquetes que chegaram, pelo id, da mais nova para a mais velha. A abertura (`snapshot`) troca a lista. */
export function mergeChatPolls(
  current: GsChatPoll[],
  incoming: GsChatPoll[],
  snapshot = false,
): GsChatPoll[] {
  const byId = new Map((snapshot ? [] : current).map((p) => [p.id, p]));
  for (const p of incoming) {
    if (!p || typeof p.id !== 'string' || !Array.isArray(p.options)) continue;
    if (isStaleChatPoll(byId.get(p.id), p)) continue;
    byId.set(p.id, p);
  }
  return [...byId.values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, GS_CHAT_POLLS_MAX);
}

/**
 * Lista de enquetes do feed (#978): troca a lista (a que saiu da sala some), mas a cópia mais nova de cada enquete
 * fica (a cópia do feed guardada na borda pode ser mais velha que a que o voto já mostrou).
 */
export function replaceChatPolls(current: GsChatPoll[], incoming: GsChatPoll[]): GsChatPoll[] {
  const ids = new Set(incoming.flatMap((p) => (p && typeof p.id === 'string' ? [p.id] : [])));
  return mergeChatPolls(
    current.filter((p) => ids.has(p.id)),
    incoming,
  );
}

/** A enquete que a sala mostra: a aberta mais nova, senão a mais nova (com o resultado). */
export function currentChatPoll(polls: GsChatPoll[]): GsChatPoll | null {
  return polls.find((p) => p.open) ?? polls[0] ?? null;
}

/** Nome da opção: o texto, ou o jogador (craque do jogo), ou o time. */
export function chatPollOptionLabel(o: GsChatPollOption): string {
  return o.label ?? o.person?.name ?? o.team?.name ?? '?';
}

export const FAN_TOKEN_PREFIX = 'gft_';
/** Pede outro token este tanto antes de o atual vencer. */
export const FAN_TOKEN_RENEW_BEFORE_MS = 60_000;
/**
 * Prazo para o `getFanToken` do site responder (#1909). Sem resposta, a sessão fica `unavailable` (o widget mostra o
 * aviso de erro em vez de "Carregando" para sempre) e cada pedido do torcedor responde 503.
 */
export const FAN_TOKEN_TIMEOUT_MS = 15_000;

/**
 * Evento que o site dispara no `document` quando o torcedor entra ou sai sem recarregar a página: os widgets
 * pedem o token de novo a `getFanToken`.
 */
export const FAN_TOKEN_CHANGED_EVENT = 'galaxie:fan-token-changed';

/** O token tem cara de `gft_`? (o resto quem confere é a API) */
export const isFanToken = (token: unknown): token is string =>
  typeof token === 'string' && token.startsWith(FAN_TOKEN_PREFIX) && token.length < 4096;

/**
 * Quando o token vence (ms), lido do corpo (`gft_<base64url>.<assinatura>`), só para agendar a renovação: a
 * assinatura quem confere é a API. Corpo ilegível → null (não agenda).
 */
export function fanTokenExpiresAt(token: string): number | null {
  if (!isFanToken(token)) return null;
  const body = token.slice(FAN_TOKEN_PREFIX.length).split('.')[0] ?? '';
  try {
    const b64 = body.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { exp?: unknown };
    return typeof json.exp === 'number' && Number.isFinite(json.exp) ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Cliente e Perfil do token (`t:p` do corpo), para saber se o torcedor mudou; null se não der para ler. */
export function fanTokenSubject(token: string): string | null {
  if (!isFanToken(token)) return null;
  const body = token.slice(FAN_TOKEN_PREFIX.length).split('.')[0] ?? '';
  try {
    const b64 = body.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as {
      t?: unknown;
      p?: unknown;
    };
    return typeof json.t === 'string' && typeof json.p === 'string' ? `${json.t}:${json.p}` : null;
  } catch {
    return null;
  }
}

/** Mensagem do portão do torcedor: null = pode usar. */
export function fanGateMessage(
  status: FanStatus,
  capabilities: readonly FanCapability[],
  need: FanCapability,
): 'signIn' | 'expired' | 'readOnly' | 'restricted' | 'unavailable' | 'checking' | null {
  if (status === 'none') return 'signIn';
  if (status === 'expired') return 'expired';
  if (status === 'unavailable') return 'unavailable';
  if (status === 'checking') return 'checking';
  if (capabilities.includes(need)) return null;
  return capabilities.includes('read') ? 'readOnly' : 'restricted';
}

// ─── Gamificação: estante de Conquistas e Ranking (#919) ───────────────────────────────────────
/** Texto por idioma do Catálogo (`pt`, `es`, `en`). */
export type GsGameI18n = Partial<Record<'pt' | 'es' | 'en', string>>;

/** Os cinco Degraus em metal (a raridade da Carta é outra escala, a do álbum). */
export const GS_STEP_NAMES = ['bronze', 'silver', 'gold', 'platinum', 'legendary'] as const;
export type GsStepName = (typeof GS_STEP_NAMES)[number];

/** Famílias da estante, na ordem em que aparecem (as desconhecidas vão no fim, pelo nome). */
export const GS_ACHIEVEMENT_FAMILIES = [
  'loyalty',
  'predictions',
  'results',
  'moments',
  'explorer',
  'rhythm',
  'knowledge',
  'community',
  'collector',
  'consumption',
] as const;
export type GsAchievementFamily = (typeof GS_ACHIEVEMENT_FAMILIES)[number];

/** `GET /v1/achievements` (o Catálogo ativo do programa). */
export interface GsAchievementCatalogEntry {
  id: string;
  sport: string | null;
  category: 'participation' | 'hit' | 'moment' | 'consumption';
  family: string;
  stepped: boolean;
  seasonal: boolean;
  name: GsGameI18n;
  description: GsGameI18n;
  steps: { step: number; threshold: number; card_key: string | null }[];
  /** O programa tira a Conquista do ar nesta data (aviso de 30 dias, #1726). Ausente na API antiga. */
  ends_at?: string | null;
}

/** Uma linha de `GET /v1/fans/me/achievements`. */
export interface GsFanAchievement {
  achievement_id: string;
  season: string;
  count: number;
  steps: number;
  next_threshold: number | null;
  rarity: number | null;
}

/** `GET /v1/rankings/{period}`. */
export interface GsRanking {
  period: string;
  program_country: string;
  entries: {
    position: number;
    profile_id: string;
    nickname: string | null;
    points: number;
    full_hits: number;
    /** A linha é do torcedor do token (API nova; na antiga, compara o profile_id). */
    is_me?: boolean;
  }[];
}

/** `GET /v1/rankings/{period}/me`. */
export interface GsMyRanking {
  period: string;
  program_country: string;
  position: number | null;
  points: number;
  full_hits: number;
}

/** `GET /v1/achievements/{id}/earners`. */
export interface GsAchievementEarners {
  achievement_id: string;
  season: string;
  total: number;
  earners: {
    profile_id: string;
    nickname: string | null;
    avatar_url: string | null;
    step: number;
    is_me?: boolean;
  }[];
}

/** Texto do Catálogo no idioma do widget, com o português e depois qualquer um como reserva. */
export function gameText(text: GsGameI18n | null | undefined, raw: WidgetLocale): string {
  if (!text) return '';
  const locale = normalizeLocale(raw);
  // o Catálogo ainda não tem o francês: o widget em francês usa o inglês (#1113)
  const lang = locale === 'pt-BR' ? 'pt' : locale === 'fr' ? 'en' : locale;
  return text[lang] ?? text.pt ?? text.es ?? text.en ?? '';
}

/** Nome do metal do Degrau `step` (1 a 5); 0 ou fora da faixa = null. */
export function stepName(step: number): GsStepName | null {
  return GS_STEP_NAMES[step - 1] ?? null;
}

/** Item da estante: a Conquista do Catálogo com o progresso do torcedor na temporada escolhida. */
export interface GsShelfItem {
  achievement: GsAchievementCatalogEntry;
  count: number;
  /** Degraus alcançados (0 = bloqueada). */
  steps: number;
  /** Limite do próximo Degrau (null = completa). */
  next: number | null;
  /** Limite do Degrau atual (0 sem Degrau): a barra vai daqui até `next`. */
  from: number;
  rarity: number | null;
}

export interface GsShelfGroup {
  family: string;
  items: GsShelfItem[];
}

/**
 * Monta a estante: o Catálogo agrupado por família, cada Conquista com o progresso de `season` (`all` = vitalícia).
 * Na temporada, só as sazonais. Sem `showLocked`, só as que já têm Degrau. Dentro da família, as ganhas primeiro
 * (Degrau mais alto antes), depois as mais perto do próximo Degrau, depois pelo nome.
 */
export function buildShelf(
  catalog: readonly GsAchievementCatalogEntry[],
  mine: readonly GsFanAchievement[],
  season: string,
  options: { showLocked?: boolean; locale?: WidgetLocale } = {},
): GsShelfGroup[] {
  const { showLocked = true, locale = 'pt-BR' } = options;
  const progress = new Map(mine.filter((m) => m.season === season).map((m) => [m.achievement_id, m]));
  const groups = new Map<string, GsShelfItem[]>();
  for (const a of catalog) {
    if (season !== 'all' && !a.seasonal) continue;
    const p = progress.get(a.id);
    const steps = Math.min(p?.steps ?? 0, a.steps.length);
    if (!showLocked && steps === 0) continue;
    const thresholds = a.steps.map((s) => s.threshold);
    const item: GsShelfItem = {
      achievement: a,
      count: p?.count ?? 0,
      steps,
      next: thresholds[steps] ?? null,
      from: steps > 0 ? (thresholds[steps - 1] ?? 0) : 0,
      rarity: p?.rarity ?? null,
    };
    const list = groups.get(a.family) ?? [];
    list.push(item);
    groups.set(a.family, list);
  }
  const order = (f: string) => {
    const i = (GS_ACHIEVEMENT_FAMILIES as readonly string[]).indexOf(f);
    return i < 0 ? GS_ACHIEVEMENT_FAMILIES.length : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([family, items]) => ({
      family,
      items: items.sort(
        (a, b) =>
          b.steps - a.steps ||
          shelfProgress(b) - shelfProgress(a) ||
          gameText(a.achievement.name, locale).localeCompare(gameText(b.achievement.name, locale), locale),
      ),
    }));
}

/** Fração da barra até o próximo Degrau (0 a 1); completa = 1. */
export function shelfProgress(item: Pick<GsShelfItem, 'count' | 'from' | 'next'>): number {
  if (item.next === null) return 1;
  const span = item.next - item.from;
  if (span <= 0) return 0;
  return Math.min(1, Math.max(0, (item.count - item.from) / span));
}

/** Quantas Conquistas da estante já têm Degrau. */
export function shelfEarned(groups: readonly GsShelfGroup[]): number {
  return groups.reduce((n, g) => n + g.items.filter((i) => i.steps > 0).length, 0);
}

/**
 * Degraus novos entre duas leituras da estante (o aviso ao vivo): um por Conquista, o mais alto. Vitalícia e
 * temporada sobem juntas, e o aviso usa a vitalícia.
 */
export function newlyReached(
  before: readonly GsFanAchievement[],
  after: readonly GsFanAchievement[],
): { achievementId: string; season: string; step: number }[] {
  const old = new Map(before.map((b) => [`${b.achievement_id}|${b.season}`, b.steps]));
  const best = new Map<string, { achievementId: string; season: string; step: number }>();
  for (const a of after) {
    const prev = old.get(`${a.achievement_id}|${a.season}`) ?? 0;
    if (a.steps <= prev) continue;
    const cur = best.get(a.achievement_id);
    if (!cur || (a.season === 'all' && cur.season !== 'all'))
      best.set(a.achievement_id, { achievementId: a.achievement_id, season: a.season, step: a.steps });
  }
  return [...best.values()];
}

/** Temporadas da estante: a vitalícia e as que o torcedor tem, da mais recente para a mais antiga. */
export function shelfSeasons(mine: readonly GsFanAchievement[]): string[] {
  const seasons = [...new Set(mine.map((m) => m.season).filter((s) => s !== 'all'))].sort((a, b) =>
    b.localeCompare(a),
  );
  return ['all', ...seasons];
}

/** Período do Ranking (`2026-11` ou `2026`) no fuso dado (o do programa; sem ele, o do navegador). */
export function rankingPeriodKey(kind: 'month' | 'year', now: Date, timeZone?: string): string {
  const format = (tz: string | undefined) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(now);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timeZone);
  } catch {
    parts = format(undefined);
  }
  const year = parts.find((p) => p.type === 'year')?.value ?? String(now.getUTCFullYear());
  const month =
    parts.find((p) => p.type === 'month')?.value ?? String(now.getUTCMonth() + 1).padStart(2, '0');
  return kind === 'year' ? year : `${year}-${month}`;
}

/** Porcentagem da raridade para mostrar ("3%", "<1%"); null sem dado. */
export function rarityPercent(rarity: number | null | undefined): string | null {
  if (rarity === null || rarity === undefined || !Number.isFinite(rarity)) return null;
  const pct = rarity * 100;
  if (pct > 0 && pct < 1) return '<1%';
  return `${Math.round(pct)}%`;
}

/** Cor do metal do Degrau (estante e card compartilhável; genérica, sem marca). */
export const GS_STEP_COLORS: Record<GsStepName, string> = {
  bronze: '#b0703a',
  silver: '#9aa3ad',
  gold: '#d4a62a',
  platinum: '#5fa8bd',
  legendary: '#8b5cf6',
};

function svgEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Card compartilhável da Conquista (#919): imagem genérica em SVG, sem marca real nem foto, com o nome, o Degrau
 * e o apelido. O torcedor baixa ou manda pelo compartilhar do aparelho.
 */
export function achievementShareSvg(input: {
  name: string;
  stepLabel: string;
  step: number;
  nickname: string | null;
  caption: string;
}): string {
  const color = GS_STEP_COLORS[stepName(input.step) ?? 'bronze'];
  const text = (y: number, size: number, fill: string, value: string, weight = 400) =>
    `<text x="300" y="${y}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${size}" ` +
    `font-weight="${weight}" fill="${fill}">${svgEscape(value)}</text>`;
  const dots = Array.from(
    { length: 5 },
    (_, i) =>
      `<circle cx="${210 + i * 45}" cy="430" r="14" fill="${i < input.step ? color : 'none'}" ` +
      `stroke="${color}" stroke-width="3"/>`,
  ).join('');
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">' +
    '<rect width="600" height="600" rx="32" fill="#0b1020"/>' +
    `<circle cx="300" cy="230" r="120" fill="none" stroke="${color}" stroke-width="10"/>` +
    `<circle cx="300" cy="230" r="92" fill="${color}" opacity="0.18"/>` +
    '<path d="M300 160 L318 212 L373 212 L329 244 L346 296 L300 264 L254 296 L271 244 L227 212 L282 212 Z" ' +
    `fill="${color}"/>` +
    text(390, 30, '#ffffff', input.name.slice(0, 60), 700) +
    dots +
    text(490, 22, color, input.stepLabel) +
    (input.nickname ? text(530, 20, '#c7cbe0', input.nickname.slice(0, 40)) : '') +
    text(570, 16, '#8088a8', input.caption.slice(0, 60)) +
    '</svg>'
  );
}

// ─── Gamificação: moldura das Cartas (#1822) ───────────────────────────────────────────────────────

/** Raridades do Catálogo (`game.catalog_collection_card.rarity`). */
export const GS_CARD_RARITIES = ['common', 'special', 'rare', 'historic', 'legendary'] as const;
export type GsCardRarity = (typeof GS_CARD_RARITIES)[number];

export const isCardRarity = (r: unknown): r is GsCardRarity =>
  typeof r === 'string' && (GS_CARD_RARITIES as readonly string[]).includes(r);

/**
 * Cor base de cada moldura (guia de arte, seção 3). O cliente troca pelo tema com as variables
 * `--gs-card-<raridade>` (e `--gs-card-legendary-1` a `-4` no prisma); estas são a reserva da Galaxie.
 */
export const GS_CARD_FRAME_COLORS: Record<Exclude<GsCardRarity, 'legendary'>, string> = {
  common: '#6B7280',
  special: '#4F7CAC',
  rare: '#5B2A86',
  historic: '#D08A1B',
};
export const GS_CARD_PRISM = ['#7CF5FF', '#B98CFF', '#FFD36E', '#FF8FB1'] as const;

// ─── Gamificação: álbum de Cartas (#926) ─────────────────────────────────────────────────────────

/** Uma linha de `GET /v1/fans/me/cards`. */
export interface GsFanCard {
  card_key: string;
  achievement_id: string;
  season: string;
  step: number;
  granted_at: string;
  /** Raridade no Catálogo (common, special, rare, historic, legendary); null fora das Coleções. */
  rarity?: string | null;
  /** Arte da Carta (#1838); null ou ausente sem arte. */
  art?: GsCardArt | null;
}

/** Arte de uma Carta (`CardArt` da API): PNG mestre e WebP 3:4 em 600, 300 e 120 px de largura. */
export interface GsCardArt {
  png: string;
  webp_600: string | null;
  webp_300: string | null;
  webp_120: string | null;
}

/** Uma Carta do álbum: o Degrau de Conquista que a dá, e se o torcedor já tem. */
export interface GsAlbumCard {
  cardKey: string;
  achievement: GsAchievementCatalogEntry;
  step: number;
  /** Quanto contar para ganhar (o limite do Degrau no programa). */
  threshold: number;
  /** Quantas vezes o torcedor ganhou (a vitalícia e cada temporada contam); 0 = falta. */
  copies: number;
  /** Primeira vez que ganhou. */
  firstAt: string | null;
  /** Arte da Carta (#1838), só nas que o torcedor tem; sem arte, o placeholder. */
  art: GsCardArt | null;
  /** Raridade no Catálogo, que escolhe a moldura (#1822); null sem raridade conhecida. */
  rarity: string | null;
}

export interface GsAlbumGroup {
  family: string;
  cards: GsAlbumCard[];
  owned: number;
}

/**
 * Monta o álbum (#926): as Cartas do Catálogo ativo agrupadas pela família da Conquista (as Coleções de verdade
 * chegam com o importador), com as que o torcedor tem e as que faltam. Dentro da família, pela Conquista e pelo
 * Degrau. Nada aqui consome Carta: o álbum só mostra (sem fabricação nem troca, decisão de 19/11).
 */
export function buildAlbum(
  catalog: readonly GsAchievementCatalogEntry[],
  cards: readonly GsFanCard[],
  options: { show?: 'all' | 'owned' | 'missing'; locale?: WidgetLocale } = {},
): GsAlbumGroup[] {
  const { show = 'all', locale = 'pt-BR' } = options;
  const mine = new Map<
    string,
    { copies: number; firstAt: string; art: GsCardArt | null; rarity: string | null }
  >();
  for (const c of cards) {
    const cur = mine.get(c.card_key);
    if (!cur)
      mine.set(c.card_key, {
        copies: 1,
        firstAt: c.granted_at,
        art: c.art ?? null,
        rarity: c.rarity ?? null,
      });
    else {
      cur.copies += 1;
      if (c.granted_at < cur.firstAt) cur.firstAt = c.granted_at;
      cur.art ??= c.art ?? null;
      cur.rarity ??= c.rarity ?? null;
    }
  }
  const groups = new Map<string, GsAlbumCard[]>();
  for (const a of catalog) {
    for (const s of a.steps) {
      if (!s.card_key) continue;
      const got = mine.get(s.card_key);
      const card: GsAlbumCard = {
        cardKey: s.card_key,
        achievement: a,
        step: s.step,
        threshold: s.threshold,
        copies: got?.copies ?? 0,
        firstAt: got?.firstAt ?? null,
        art: got?.art ?? null,
        rarity: got?.rarity ?? null,
      };
      const list = groups.get(a.family) ?? [];
      list.push(card);
      groups.set(a.family, list);
    }
  }
  const order = (f: string) => {
    const i = (GS_ACHIEVEMENT_FAMILIES as readonly string[]).indexOf(f);
    return i < 0 ? GS_ACHIEVEMENT_FAMILIES.length : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([family, list]) => {
      const sorted = list.sort(
        (x, y) =>
          gameText(x.achievement.name, locale).localeCompare(gameText(y.achievement.name, locale), locale) ||
          x.step - y.step,
      );
      return {
        family,
        owned: sorted.filter((c) => c.copies > 0).length,
        cards: sorted.filter((c) =>
          show === 'owned' ? c.copies > 0 : show === 'missing' ? c.copies === 0 : true,
        ),
      };
    })
    .filter((g) => g.cards.length > 0);
}

/** Cartas do álbum inteiro: quantas o torcedor tem e quantas existem (sem o filtro de exibição). */
export function albumTotals(
  catalog: readonly GsAchievementCatalogEntry[],
  cards: readonly GsFanCard[],
): { owned: number; total: number } {
  const keys = new Set(
    catalog.flatMap((a) => a.steps.map((s) => s.card_key).filter((k): k is string => !!k)),
  );
  const owned = new Set(cards.map((c) => c.card_key).filter((k) => keys.has(k)));
  return { owned: owned.size, total: keys.size };
}

// ─── Gamificação: Coleções e cosméticos do Perfil (#922) ─────────────────────────────────────────

export type GsCosmeticKind = 'frame' | 'background' | 'title';

/** Uma Coleção de `GET /v1/fans/me/collections`: as Cartas que a formam e o cosmético que completar destrava. */
export interface GsFanCollection {
  collection_id: string;
  sport: string | null;
  name: GsGameI18n;
  description: GsGameI18n;
  unlock: { kind: GsCosmeticKind; id: string };
  cards_total: number;
  cards_owned: number;
  /** Todas as Conquistas das Cartas estão ligadas no programa; com uma desligada, não completa. */
  completable: boolean;
  completed_at: string | null;
  cards: {
    card_key: string;
    rarity: string;
    owned: boolean;
    /** false = a Conquista está desligada no programa: a Carta aparece como silhueta. */
    available: boolean;
    art?: GsCardArt | null;
  }[];
}

/** Um cosmético de `GET /v1/fans/me/cosmetics`: moldura, fundo ou título do Perfil, nunca à venda. */
export interface GsFanCosmetic {
  id: string;
  kind: GsCosmeticKind;
  name: GsGameI18n;
  animated: boolean;
  unlock: { kind: 'level' | 'collection' | 'achievement'; ref: string; step: number | null };
  owned: boolean;
  equipped: boolean;
}

/** Uma peça da Vitrine do Perfil (`GET /v1/fans/me/showcase`): Conquista (o Degrau mais alto) ou Coleção completa. */
export interface GsShowcaseItem {
  kind: 'achievement' | 'collection';
  id: string;
  /** O que mandar no `PUT` para arrumar (`achievement:<id>`, `collection:<id>`). */
  ref: string;
  name: GsGameI18n;
  step: number | null;
  at: string;
}

/** A Vitrine do Perfil: os espaços do Nível e as peças, arrumadas pelo torcedor (`custom`) ou as mais recentes. */
export interface GsShowcase {
  level: number;
  slots: number;
  custom: boolean;
  items: GsShowcaseItem[];
}

/** Uma peça que pode ir para a Vitrine. */
export interface GsShowcaseChoice {
  ref: string;
  name: GsGameI18n;
  step: number | null;
}

/**
 * O que o torcedor pode pôr na Vitrine (#922): as Conquistas com Degrau na vitalícia (o mais alto vale) e as
 * Coleções completas, menos as que já estão nela, por nome.
 */
export function showcaseChoices(
  catalog: readonly GsAchievementCatalogEntry[],
  mine: readonly GsFanAchievement[],
  collections: readonly GsFanCollection[],
  taken: readonly string[],
  locale: WidgetLocale = 'pt-BR',
): GsShowcaseChoice[] {
  const used = new Set(taken);
  const names = new Map(catalog.map((a) => [a.id, a.name]));
  const out: GsShowcaseChoice[] = [];
  for (const a of mine) {
    if (a.season !== 'all' || a.steps < 1) continue;
    const name = names.get(a.achievement_id);
    const ref = `achievement:${a.achievement_id}`;
    if (name && !used.has(ref)) out.push({ ref, name, step: a.steps });
  }
  for (const c of collections) {
    const ref = `collection:${c.collection_id}`;
    if (c.completed_at && !used.has(ref)) out.push({ ref, name: c.name, step: null });
  }
  return out.sort((x, y) => gameText(x.name, locale).localeCompare(gameText(y.name, locale), locale));
}

/** Troca a peça de lugar com a vizinha (`-1` sobe, `1` desce); fora da lista, nada muda. */
export function moveShowcase<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** Uma Coleção no álbum: as Cartas do Catálogo que estão nela e as que aparecem só como silhueta. */
export interface GsCollectionGroup {
  collection: GsFanCollection;
  cards: GsAlbumCard[];
  /** Cartas da Coleção cuja Conquista está desligada no programa (ou fora do recorte): só a silhueta. */
  unavailable: number;
}

/**
 * Álbum por Coleção (#922): cada Coleção com as suas Cartas na ordem da API, e as Cartas do Catálogo que não estão
 * em Coleção nenhuma agrupadas pela família, como antes. O filtro (tenho, faltam) vale dentro de cada grupo; a
 * silhueta só aparece em "todas" e "faltam", porque ninguém tem Carta de Conquista desligada para mostrar.
 */
export function buildCollectionAlbum(
  collections: readonly GsFanCollection[],
  catalog: readonly GsAchievementCatalogEntry[],
  cards: readonly GsFanCard[],
  options: { show?: 'all' | 'owned' | 'missing'; locale?: WidgetLocale } = {},
): { collections: GsCollectionGroup[]; loose: GsAlbumGroup[] } {
  const { show = 'all' } = options;
  const all = buildAlbum(catalog, cards, { ...options, show: 'all' });
  const byKey = new Map(all.flatMap((g) => g.cards).map((c) => [c.cardKey, c]));
  const keep = (c: GsAlbumCard) =>
    show === 'owned' ? c.copies > 0 : show === 'missing' ? c.copies === 0 : true;
  const inCollection = new Set<string>();
  const groups: GsCollectionGroup[] = [];
  for (const col of collections) {
    const list: GsAlbumCard[] = [];
    let unavailable = 0;
    for (const k of col.cards) {
      inCollection.add(k.card_key);
      const card = k.available ? byKey.get(k.card_key) : undefined;
      if (!card) {
        if (!k.owned) unavailable += 1;
        continue;
      }
      if (keep(card)) list.push(card);
    }
    const silhouettes = show === 'owned' ? 0 : unavailable;
    if (list.length + silhouettes > 0)
      groups.push({ collection: col, cards: list, unavailable: silhouettes });
  }
  const loose = buildAlbum(catalog, cards, options)
    .map((g) => {
      const rest = g.cards.filter((c) => !inCollection.has(c.cardKey));
      const total = all.find((a) => a.family === g.family)?.cards.filter((c) => !inCollection.has(c.cardKey));
      return { family: g.family, cards: rest, owned: (total ?? rest).filter((c) => c.copies > 0).length };
    })
    .filter((g) => g.cards.length > 0);
  return { collections: groups, loose };
}

// ─── Gamificação: Campanhas e Prêmios (#941, #945) ───────────────────────────────────────────────

export type GsPrizeKind = 'physical' | 'coupon' | 'ticket' | 'experience' | 'badge';

/** Um Prêmio de `GET /v1/campaigns`. */
export interface GsCampaignPrize {
  id: string;
  kind: GsPrizeKind;
  name: GsGameI18n;
  description: GsGameI18n;
  unit_value: number | null;
  trigger: 'rank' | 'level' | 'achievement_step';
  rank_from: number | null;
  rank_to: number | null;
  level: number | null;
  achievement_id: string | null;
  step: number | null;
  /** Unidades por ordem de chegada; `null` = sem fim. */
  quantity: number | null;
}

/** Uma Campanha publicada ou encerrada (`GET /v1/campaigns`). */
export interface GsCampaign {
  id: string;
  status: 'published' | 'closed';
  basis: 'ranking_month' | 'ranking_year' | 'achievements';
  /** Mês (`AAAA-MM`) ou ano do Ranking. */
  period: string | null;
  starts_at: string | null;
  ends_at: string | null;
  title: GsGameI18n;
  description: GsGameI18n;
  currency: string;
  sponsor_id: string | null;
  /** Liga da Campanha de Ranking (#1962): o Ranking conta só os Palpites dos jogos dela. Nula = programa inteiro. */
  competition_id?: string | null;
  prizes: GsCampaignPrize[];
}

export interface GsCampaigns {
  program_country: string;
  /** Fuso do país do programa (IANA): as datas da Campanha valem nele. */
  time_zone: string;
  campaigns: GsCampaign[];
}

/** Um Prêmio do torcedor (`GET /v1/fans/me/prizes`). */
export interface GsFanPrize {
  award_id: string;
  campaign_id: string;
  campaign_title: GsGameI18n;
  prize_id: string;
  kind: GsPrizeKind;
  name: GsGameI18n;
  status: 'awarded' | 'pending_client' | 'delivered';
  position: number | null;
  awarded_at: string;
  /** Código do lote; só para Perfil 18+, com o Prêmio atribuído ou entregue. */
  code: string | null;
}

/**
 * Ordem das Campanhas no widget: as abertas primeiro, a que termina antes no topo; depois as encerradas, a mais
 * recente no topo. `showClosed: false` deixa só as abertas.
 */
export function sortCampaigns(
  campaigns: readonly GsCampaign[],
  options: { showClosed?: boolean } = {},
): GsCampaign[] {
  const { showClosed = true } = options;
  // sem fim gravado (Ranking do ano ou do mês), o fim do período; sem nada, por último entre as abertas
  const end = (c: GsCampaign) =>
    c.ends_at ??
    (c.period && /^\d{4}$/.test(c.period)
      ? `${Number(c.period) + 1}-01-01`
      : c.period && /^\d{4}-\d{2}$/.test(c.period)
        ? `${c.period}-32`
        : '9999');
  const open = campaigns.filter((c) => c.status === 'published').sort((a, b) => end(a).localeCompare(end(b)));
  const closed = showClosed
    ? campaigns.filter((c) => c.status === 'closed').sort((a, b) => end(b).localeCompare(end(a)))
    : [];
  return [...open, ...closed];
}

/**
 * Posição ordinal no idioma do widget (#2195): 3º em português, 3.º em espanhol, 3rd em inglês, 3e em
 * francês (1er).
 */
export function ordinal(n: number, raw: WidgetLocale): string {
  const locale = normalizeLocale(raw);
  if (locale === 'en') return `${n}${englishOrdinal(n)}`;
  if (locale === 'fr') return n === 1 ? '1er' : `${n}e`;
  if (locale === 'es') return `${n}.º`;
  return `${n}º`;
}

/** Sufixo ordinal em inglês (1st, 2nd, 3rd, 4th, 11th...). */
export function englishOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  return n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
}

/** Quando o Prêmio sai, no idioma do widget ("1º lugar", "2º ao 5º lugar", "Ouro de Palpiteiro"). */
export function prizeWhen(
  prize: GsCampaignPrize,
  texts: Pick<WidgetTexts, 'campaigns' | 'achievements'>,
  achievementName: string,
): string {
  const T = texts.campaigns;
  if (prize.trigger === 'rank') {
    const from = prize.rank_from ?? 1;
    const to = prize.rank_to ?? from;
    return from === to
      ? fillText(T.rank, { n: from, ord: englishOrdinal(from) })
      : fillText(T.rankRange, { from, to, ordFrom: englishOrdinal(from), ordTo: englishOrdinal(to) });
  }
  if (prize.trigger === 'level') return fillText(T.level, { n: prize.level ?? 1 });
  const metal = stepName(prize.step ?? 1);
  return fillText(T.step, {
    step: metal ? texts.achievements.steps[metal] : String(prize.step ?? 1),
    name: achievementName || (prize.achievement_id ?? ''),
  });
}

// ─── QR code (#983) ──────────────────────────────────────────────────────────────────────────────

/**
 * QR code sem dependência (#983): só o que o widget usa, o endereço da sala em bytes UTF-8, correção nível M
 * (15%), versões 1 a 10 (até 213 bytes). O algoritmo segue a norma ISO/IEC 18004: Reed-Solomon em GF(256), blocos
 * intercalados, as oito máscaras com a pontuação de penalidade e a informação de formato e de versão em BCH.
 */

/** Matriz quadrada: `true` = módulo escuro. */
export type QrMatrix = boolean[][];

// nível M, versões 1 a 10: códigos de correção por bloco e número de blocos (tabela 9 da norma)
const QR_ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const QR_BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const QR_MAX_VERSION = 10;
// bits do nível M no formato
const QR_ECL_BITS = 0;

function qrRawModules(version: number): number {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}

const qrDataCodewords = (version: number) =>
  Math.floor(qrRawModules(version) / 8) - QR_ECC_PER_BLOCK[version - 1]! * QR_BLOCKS[version - 1]!;

function qrGfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function qrRsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = qrGfMul(result[j]!, root);
      if (j + 1 < degree) result[j] = result[j]! ^ result[j + 1]!;
    }
    root = qrGfMul(root, 0x02);
  }
  return result;
}

function qrRsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    divisor.forEach((coef, i) => (result[i] = result[i]! ^ qrGfMul(coef, factor)));
  }
  return result;
}

function qrAlignment(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < count; pos -= step) result.splice(1, 0, pos);
  return result;
}

/** Bytes → palavras de dados com o cabeçalho, o terminador e o enchimento; null se não cabe até a versão 10. */
function qrEncodeData(bytes: Uint8Array): { version: number; codewords: number[] } | null {
  for (let version = 1; version <= QR_MAX_VERSION; version++) {
    const countBits = version <= 9 ? 8 : 16;
    const capacity = qrDataCodewords(version) * 8;
    const used = 4 + countBits + bytes.length * 8;
    if (used > capacity) continue;
    const bits: number[] = [];
    const push = (value: number, len: number) => {
      for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, countBits);
    for (const b of bytes) push(b, 8);
    push(0, Math.min(4, capacity - bits.length));
    push(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
    const codewords: number[] = [];
    for (let i = 0; i < bits.length; i += 8)
      codewords.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    return { version, codewords };
  }
  return null;
}

/** Divide em blocos, calcula a correção de cada um e intercala (dados, depois correção). */
function qrInterleave(version: number, data: readonly number[]): number[] {
  const numBlocks = QR_BLOCKS[version - 1]!;
  const eccLen = QR_ECC_PER_BLOCK[version - 1]!;
  const raw = Math.floor(qrRawModules(version) / 8);
  const shortBlocks = numBlocks - (raw % numBlocks);
  const shortLen = Math.floor(raw / numBlocks);
  const divisor = qrRsDivisor(eccLen);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const len = shortLen - eccLen + (i < shortBlocks ? 0 : 1);
    const dat = data.slice(k, k + len);
    k += len;
    const ecc = qrRsRemainder(dat, divisor);
    // bloco curto ganha um buraco para alinhar a intercalação
    if (i < shortBlocks) dat.push(-1);
    blocks.push([...dat, ...ecc]);
  }
  const result: number[] = [];
  for (let i = 0; i < blocks[0]!.length; i++)
    blocks.forEach((block, j) => {
      if (i !== shortLen - eccLen || j >= shortBlocks) result.push(block[i]!);
    });
  return result;
}

class QrGrid {
  readonly size: number;
  readonly dark: boolean[][];
  readonly fixed: boolean[][];
  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.dark = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fixed = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }
  set(x: number, y: number, dark: boolean) {
    this.dark[y]![x] = dark;
    this.fixed[y]![x] = true;
  }
  drawFunctionPatterns() {
    const { size } = this;
    for (let i = 0; i < size; i++) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }
    this.finder(3, 3);
    this.finder(size - 4, 3);
    this.finder(3, size - 4);
    const align = qrAlignment(this.version);
    const n = align.length;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            this.set(align[i]! + dx, align[j]! + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    this.drawFormat(0);
    this.drawVersion();
  }
  finder(cx: number, cy: number) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= this.size || y >= this.size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        this.set(x, y, d !== 2 && d !== 4);
      }
  }
  drawFormat(mask: number) {
    const data = (QR_ECL_BITS << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) !== 0;
    const { size } = this;
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
    this.set(8, 7, bit(6));
    this.set(8, 8, bit(7));
    this.set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.set(8, size - 15 + i, bit(i));
    this.set(8, size - 8, true);
  }
  drawVersion() {
    if (this.version < 7) return;
    let rem = this.version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (this.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.set(a, b, dark);
      this.set(b, a, dark);
    }
  }
  drawCodewords(codewords: readonly number[]) {
    const { size } = this;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++)
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!this.fixed[y]![x] && i < codewords.length * 8) {
            this.dark[y]![x] = ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
    }
  }
  applyMask(mask: number) {
    for (let y = 0; y < this.size; y++)
      for (let x = 0; x < this.size; x++) {
        if (this.fixed[y]![x]) continue;
        let invert: boolean;
        switch (mask) {
          case 0:
            invert = (x + y) % 2 === 0;
            break;
          case 1:
            invert = y % 2 === 0;
            break;
          case 2:
            invert = x % 3 === 0;
            break;
          case 3:
            invert = (x + y) % 3 === 0;
            break;
          case 4:
            invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
            break;
          case 5:
            invert = ((x * y) % 2) + ((x * y) % 3) === 0;
            break;
          case 6:
            invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
            break;
          default:
            invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
        }
        if (invert) this.dark[y]![x] = !this.dark[y]![x];
      }
  }
  penalty(): number {
    const { size, dark } = this;
    let score = 0;
    const line = (get: (i: number) => boolean) => {
      // regra 1 (sequência de 5+ da mesma cor) e regra 3 (padrão parecido com o localizador)
      let run = 0;
      let color = false;
      for (let i = 0; i < size; i++) {
        const c = get(i);
        if (i > 0 && c === color) run++;
        else {
          if (run >= 5) score += run - 2;
          color = c;
          run = 1;
        }
      }
      if (run >= 5) score += run - 2;
      const pattern = [true, false, true, true, true, false, true];
      for (let i = 0; i + 7 <= size; i++) {
        if (!pattern.every((p, k) => get(i + k) === p)) continue;
        const before = [1, 2, 3, 4].every((k) => i - k < 0 || !get(i - k));
        const after = [1, 2, 3, 4].every((k) => i + 6 + k >= size || !get(i + 6 + k));
        if (before || after) score += 40;
      }
    };
    for (let y = 0; y < size; y++) line((x) => dark[y]![x]!);
    for (let x = 0; x < size; x++) line((y) => dark[y]![x]!);
    // regra 2: blocos 2x2 da mesma cor
    for (let y = 0; y < size - 1; y++)
      for (let x = 0; x < size - 1; x++) {
        const c = dark[y]![x];
        if (c === dark[y]![x + 1] && c === dark[y + 1]![x] && c === dark[y + 1]![x + 1]) score += 3;
      }
    // regra 4: equilíbrio entre escuros e claros
    const total = size * size;
    const darkCount = dark.reduce((a, row) => a + row.filter(Boolean).length, 0);
    score += Math.floor(Math.abs(darkCount * 20 - total * 10) / total) * 10;
    return score;
  }
}

// ─── Confronto direto, agenda do time e o que está em jogo (web e React Native) ─────────────────────

/** O retrospecto muda só quando um confronto termina: 30 minutos. */
export const H2H_REFRESH_MS = 30 * 60_000;

/** Quantos confrontos listar: 1 a 20, padrão 5. */
export function headToHeadLimit(limit: number | undefined): number {
  return Math.min(Math.max(Math.round(limit ?? 5) || 5, 1), 20);
}

/**
 * Números do confronto direto: o histórico geral curado quando há (clássico), senão o recorte da base. Esporte sem
 * empate (basquete, vôlei, beisebol, hóquei) fica sem a coluna e a faixa de empates.
 */
export function headToHeadView(h2h: GsHeadToHead, max: number, texts: WidgetTexts) {
  const t = texts.h2h;
  const [a, b] = h2h.participants;
  const all = h2h.all_time;
  const total = all ? all.matches : h2h.summary.played;
  const draws = all ? all.draws : h2h.summary.draws;
  const winsOf = (id: string | undefined) =>
    (all ? all.teams : h2h.summary.teams).find((x) => x.id === id)?.wins ?? 0;
  const caption = all
    ? fillText(t.allTime, { n: all.matches })
    : h2h.summary.since
      ? fillText(t.since, { n: h2h.summary.played, year: h2h.summary.since })
      : fillText(t.played, { n: h2h.summary.played });
  return {
    a,
    b,
    total,
    draws,
    winsA: winsOf(a?.id),
    winsB: winsOf(b?.id),
    /** Fração (0 a 1) de cada parte da barra. */
    share: (n: number) => (total ? n / total : 0),
    caption,
    derby: all?.derby?.name ?? null,
    showDraws: draws > 0 || sportProfile(h2h.events[0]?.sport).draws,
    events: h2h.events.slice(0, max),
    empty: !a || !b || total === 0,
  };
}

/** Janela da agenda do time: 45 dias para trás (resultados) e 60 para a frente (próximos jogos). */
export const TEAM_SCHEDULE_PAST_DAYS = 45;
export const TEAM_SCHEDULE_AHEAD_DAYS = 60;
export const TEAM_SCHEDULE_REFRESH_MS = 15 * 60_000;
const TEAM_SCHEDULE_LIVE_MS = 30_000;

/** O pedido da agenda do time (`/v1/teams/{id}/events`) e o ritmo de atualização (30 s com jogo ao vivo). */
export function teamScheduleRequest(
  teamId: string,
  competitionId: string | undefined,
  now: number,
  timeZone: string | undefined,
) {
  const day = 24 * 60 * 60_000;
  return {
    path: teamId ? `/v1/teams/${encodeURIComponent(teamId)}/events` : null,
    params: {
      from: isoDate(new Date(now - TEAM_SCHEDULE_PAST_DAYS * day), timeZone),
      to: isoDate(new Date(now + TEAM_SCHEDULE_AHEAD_DAYS * day), timeZone),
      limit: 100,
      competition: competitionId,
    },
    refreshMs: (list: GsEventList) =>
      list.data.some((e) => LIVE_STATUSES.has(e.status) || e.status === 'starting')
        ? TEAM_SCHEDULE_LIVE_MS
        : TEAM_SCHEDULE_REFRESH_MS,
  };
}

// ─── Jogos do campeonato (#2552) ────────────────────────────────────────────────────────────────

export const FIXTURES_REFRESH_MS = 15 * 60_000;
const FIXTURES_LIVE_MS = 30_000;
/** Dias de cada lado da data de referência pedidos de uma vez: ~3 rodadas semanais para cada lado. */
export const FIXTURES_WINDOW_DAYS = 21;

/** Pedido dos jogos do campeonato em volta de `anchor` (data corrente, ou a que a pessoa navegou). */
export function competitionFixturesRequest(
  competitionId: string | undefined,
  anchor: number,
  timeZone: string | undefined,
) {
  const day = 24 * 60 * 60_000;
  return {
    path: competitionId ? '/v1/events' : null,
    params: {
      competition: competitionId,
      from: isoDate(new Date(anchor - FIXTURES_WINDOW_DAYS * day), timeZone),
      to: isoDate(new Date(anchor + FIXTURES_WINDOW_DAYS * day), timeZone),
      limit: 200,
    },
    refreshMs: (list: GsEventList) =>
      list.data.some((e) => LIVE_STATUSES.has(e.status) || e.status === 'starting')
        ? FIXTURES_LIVE_MS
        : FIXTURES_REFRESH_MS,
  };
}

export interface FixtureRound {
  /** Rodada/fase (`stage.name`) ou o dia, no fuso do torcedor, quando o campeonato não tem rodada. */
  key: string;
  /** Nome da rodada; `null` = agrupado por dia (o widget escreve a data). */
  label: string | null;
  /** Dia do primeiro jogo (YYYY-MM-DD no fuso), para o rótulo por data e a ordem. */
  day: string;
  events: GsEvent[];
}

/** Rodada que passa disso não é rodada de verdade (a fase regular inteira com o mesmo nome): agrupa por dia. */
const FIXTURES_ROUND_MAX_DAYS = 10;

/**
 * Agrupa os jogos por rodada (ou por dia, `byDay` ou jogo sem rodada) em ordem de início. Cancelados saem; a
 * rodada fica na posição do seu primeiro jogo. A chave leva a temporada (a "Final" de duas temporadas não se
 * junta); se uma "rodada" tem boa parte dos jogos espalhados por mais de {@link FIXTURES_ROUND_MAX_DAYS} dias, o
 * fornecedor não manda a rodada de verdade e o agrupamento cai para dia.
 */
export function fixtureRounds(
  events: GsEvent[],
  timeZone: string | undefined,
  byDay = false,
): FixtureRound[] {
  const sorted = events
    .filter((e) => e.status !== 'cancelled')
    .slice()
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id));
  const rounds = new Map<string, FixtureRound>();
  for (const e of sorted) {
    const day = isoDate(new Date(e.starts_at), timeZone);
    const name = byDay ? null : e.stage?.name?.trim() || null;
    const key = name ? `r:${e.season?.year ?? ''}:${name}` : `d:${day}`;
    const round = rounds.get(key);
    if (round) round.events.push(e);
    else rounds.set(key, { key, label: name, day, events: [e] });
  }
  const out = [...rounds.values()];
  // rodada de verdade tem quase todos os jogos em poucos dias (um jogo remarcado é exceção); a "Fase regular"
  // inteira com um nome só tem os jogos espalhados pela janela
  const fake = (r: FixtureRound) => {
    const times = r.events.map((e) => Date.parse(e.starts_at));
    const mid = times[Math.floor(times.length / 2)]!;
    const far = times.filter((t) => Math.abs(t - mid) > (FIXTURES_ROUND_MAX_DAYS / 2) * 86_400_000).length;
    return far * 3 > times.length;
  };
  if (!byDay && out.some((r) => r.label && r.events.length > 2 && fake(r)))
    return fixtureRounds(events, timeZone, true);
  return out;
}

/** Jogo marcado que começou há mais disso e não saiu de "marcado" está parado no fornecedor: não conta. */
const FIXTURES_STALE_MS = 3 * 60 * 60_000;

/**
 * A rodada da data corrente: a que tem jogo ao vivo; senão a do próximo jogo marcado (jogo remarcado de uma rodada
 * antiga não a prende, porque conta o jogo mais perto de agora); com tudo encerrado, a última.
 */
export function currentRoundIndex(rounds: FixtureRound[], now = Date.now()): number {
  if (rounds.length === 0) return -1;
  const live = rounds.findIndex((r) => r.events.some((e) => LIVE_STATUSES.has(e.status)));
  if (live >= 0) return live;
  let best = -1;
  let bestAt = Infinity;
  rounds.forEach((r, i) => {
    for (const e of r.events) {
      if (e.status !== 'scheduled' && e.status !== 'starting') continue;
      const at = Date.parse(e.starts_at);
      if (at >= now - FIXTURES_STALE_MS && at < bestAt) {
        best = i;
        bestAt = at;
      }
    }
  });
  return best >= 0 ? best : rounds.length - 1;
}

/** Próximos jogos (o ao vivo no topo, sem cancelados), últimos resultados (do mais recente) e o próprio time. */
export function teamScheduleView(events: GsEvent[], teamId: string, next: number, recent: number) {
  const sorted = [...events].sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at));
  return {
    upcoming: sorted
      .filter((e) => !STARTED_STATUSES.has(e.status) || LIVE_STATUSES.has(e.status))
      .filter((e) => e.status !== 'cancelled')
      .slice(0, Math.max(0, next)),
    results: sorted
      .filter((e) => e.status === 'finished')
      .reverse()
      .slice(0, Math.max(0, recent)),
    team: sorted.flatMap((e) => e.participants).find((p) => p.id === teamId),
  };
}

/** Um jogo da agenda do ponto de vista do time: adversário, mando, placar dele primeiro e V/E/D. */
export function teamFixture(event: GsEvent, teamId: string) {
  const me = event.participants.find((p) => p.id === teamId);
  const rival = event.participants.find((p) => p.id !== teamId);
  const home = me ? me.side === 'home' : true;
  return {
    rival,
    home,
    result: teamResult(event, teamId),
    started: STARTED_STATUSES.has(event.status),
    mine: home ? event.score.home : event.score.away,
    theirs: home ? event.score.away : event.score.home,
  };
}

/** Posição na tabela (do campeonato filtrado, ou o primeiro) e a forma dos últimos 5, do mais antigo. */
export function teamStanding(overview: GsTeamOverview, competitionId: string | undefined) {
  return {
    standing:
      overview.standings.find((s) => competitionId && s.competition.id === competitionId) ??
      overview.standings[0],
    form: [...overview.form].reverse().slice(-5),
  };
}

/** A situação do campeonato muda com a rodada: 10 minutos. */
export const STAKES_CONTEXT_REFRESH_MS = 10 * 60_000;

/** As linhas do que está em jogo de um lado: da fase pedida, só as principais (ou todas), do time ou dos dois. */
export function stakesOf(
  stakes: GsStake[],
  side: 'home' | 'away',
  phase: GsStake['phase'],
  all: boolean,
): GsStake[] {
  return stakes.filter(
    (s) => s.phase === phase && (all || s.salient) && (s.team === side || s.team === 'both'),
  );
}

/**
 * O que está em jogo para cada lado. Encerrado, o que o placar mudou (quando a API traz e a opção pede); senão, o
 * que estava em jogo.
 */
export function matchStakesView(
  event: GsEvent,
  opts: { all: boolean; showResultStakes: boolean; showFanTags: boolean; showCheer: boolean },
) {
  const { home, away } = sidesOf(event);
  const stakes = event.stakes ?? [];
  const phase: GsStake['phase'] =
    opts.showResultStakes && stakes.some((s) => s.phase === 'result') ? 'result' : 'pre_match';
  const sides = [
    { side: 'home' as const, p: home },
    { side: 'away' as const, p: away },
  ]
    .filter((s): s is { side: 'home' | 'away'; p: GsParticipant } => Boolean(s.p))
    .map((s) => ({ ...s, lines: stakesOf(stakes, s.side, phase, opts.all) }));
  const hasContent = sides.some(
    ({ p, lines }) =>
      (opts.showFanTags && (p.fan_tags?.length ?? 0) > 0) || (opts.showCheer && p.cheer) || lines.length > 0,
  );
  return { sides, hasContent };
}

/** Intensidade do clássico de 1 a 5 em bolinhas: "●●●○○". */
export function derbyIntensityDots(intensity: number): string {
  return `${'●'.repeat(intensity)}${'○'.repeat(Math.max(0, 5 - intensity))}`;
}

/** O contexto de IA muda poucas vezes por jogo (cenário de véspera, resumo depois do apito): 5 minutos. */
export const AI_CONTEXT_REFRESH_MS = 5 * 60_000;

/**
 * Qual texto do contexto de IA mostrar. `auto`: o resumo quando o jogo já começou e ele saiu, senão o cenário; com os
 * dois prontos, o torcedor alterna (`picked`). Na F1, o nome do GP e a sessão no lugar de "casa x fora".
 */
export function aiContextView(
  context: GsEventContext,
  event: GsEvent | null | undefined,
  show: 'auto' | 'scenario' | 'recap',
  picked: 'scenario' | 'recap' | null,
) {
  const scenario = context.data.find((c) => c.kind === 'scenario') ?? null;
  const recap = context.data.find((c) => c.kind === 'recap') ?? null;
  const started = event ? STARTED_STATUSES.has(event.status) : Boolean(recap);
  const preferred = show === 'auto' ? (started && recap ? 'recap' : 'scenario') : show;
  const kind = show === 'auto' && picked ? picked : preferred;
  const race = event?.sport === 'formula-1';
  const { home, away } = event && !race ? sidesOf(event) : { home: undefined, away: undefined };
  return {
    kind,
    current: kind === 'recap' ? recap : scenario,
    both: Boolean(show === 'auto' && scenario && recap),
    home,
    away,
    raceName: race
      ? [event?.stage?.name ?? event?.competition?.name, event?.session?.name].filter(Boolean).join(' · ') ||
        null
      : null,
  };
}

/** A linha embaixo do texto de IA: o aviso de texto gerado por IA e, se pedido, a hora em que foi escrito. */
export function aiContextNote(
  current: GsEventContextText,
  showGeneratedAt: boolean,
  aiNote: string,
  writtenAt: (iso: string) => string,
): string | null {
  const parts = [
    current.origin === 'llm' ? aiNote : null,
    showGeneratedAt && current.generated_at ? writtenAt(current.generated_at) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** Vídeos novos chegam nas horas depois do jogo: 10 minutos. */
export const VIDEOS_REFRESH_MS = 10 * 60_000;

/** Quantos vídeos pedir: de 1 a 24, padrão 6. */
export function relatedVideosLimit(limit: number | undefined): number {
  return Math.min(Math.max(Math.round(limit ?? 6) || 6, 1), 24);
}

/** A linha embaixo do título do vídeo: o canal e a data de publicação, conforme as opções. */
export function relatedVideoMeta(
  item: GsRelatedItem,
  showChannel: boolean,
  showDate: boolean,
  date: (iso: string) => string,
): string {
  return [showChannel ? item.channel.title : null, showDate ? date(item.published_at) : null]
    .filter(Boolean)
    .join(' · ');
}

// ─── Onde assistir (web e nativo) ────────────────────────────────────────────────────────────────

/** Só links http(s) viram "assistir". */
export function httpWatchUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** Logo da emissora no tema: a versão escura no tema escuro, quando há. */
export function watchLogo(
  o: { logo: string | null; logo_dark: string | null },
  dark: boolean,
): string | null {
  return dark ? (o.logo_dark ?? o.logo) : o.logo;
}

/** Aplica as opções: sem link "assistir" (`watch_url` nulo) e sem preço dos complementos (`price_from` nulo). */
export function whereToWatchData(
  data: GsWhereToWatch,
  opts: { showWatchLinks: boolean; showAddonPrices: boolean },
): GsWhereToWatch {
  let out = data;
  if (!opts.showWatchLinks) out = { ...out, options: out.options.map((o) => ({ ...o, watch_url: null })) };
  const a = out.availability;
  if (!opts.showAddonPrices && a) {
    const strip = (p: GsPlatformAvailability): GsPlatformAvailability => ({
      ...p,
      addons: p.addons?.map((x) => ({ ...x, price_from: null })),
    });
    out = {
      ...out,
      availability: {
        ...a,
        platforms: a.platforms.map(strip),
        your_operator: a.your_operator ? strip(a.your_operator) : null,
      },
    };
  }
  return out;
}

/**
 * Canal da emissora por `provider_id`, a partir do `operator_channel` de cada opção (o canal da lista no mesmo feed,
 * escolhido pela API). Emissora com opções em canais diferentes ("ESPN 2" e "ESPN 3") fica de fora: o logo solto da
 * emissora não diz qual feed; a linha da opção usa o próprio `operator_channel`. Vazio sem a lista confirmada.
 */
export function operatorChannels(data: GsWhereToWatch): Map<string, GsOperatorChannel> {
  const out = new Map<string, GsOperatorChannel | null>();
  const same = (a: GsOperatorChannel | null, b: GsOperatorChannel | null) =>
    a?.id === b?.id && a?.number === b?.number;
  for (const o of [...data.options, ...data.to_confirm]) {
    if (!o.provider_id || o.operator_channel === undefined) continue;
    const ch = o.operator_channel ?? null;
    if (!out.has(o.provider_id)) out.set(o.provider_id, ch);
    else if (!same(out.get(o.provider_id)!, ch)) out.set(o.provider_id, null);
  }
  const res = new Map<string, GsOperatorChannel>();
  for (const [k, v] of out) if (v) res.set(k, v);
  return res;
}

/** Logo solto (TV aberta, canal pago ou outro meio), com o link e a praça da opção quando há. */
export interface WatchTile {
  key: string;
  /** Id da emissora ou do canal na biblioteca (o que o mapa de canais da operadora usa); null sem id. */
  id: string | null;
  name: string;
  logo: string | null;
  logo_dark: string | null;
  href: string | null;
  region: string | null;
  medium: GsBroadcastMedium | null;
}

export interface WatchGroups {
  toConfirm: boolean;
  /** Canal deste jogo por momento (ausente nas respostas antigas). */
  matchChannel: GsMatchChannel | null;
  freeTv: WatchTile[];
  payTv: WatchTile[];
  /** Cartões "disponível também em", a operadora do tenant primeiro (mesmo sem o jogo na grade). */
  cards: GsPlatformAvailability[];
  mineId: string | null;
  /** Link de assistir da opção publicada do próprio streaming (por `broadcaster_id`). */
  watchUrl: Map<string, string>;
  /** Streaming, YouTube ou app que não virou cartão de plataforma. */
  others: WatchTile[];
  count: number;
}

/** Os grupos do bloco `availability`: TV aberta, canais pagos, cartões das plataformas e os demais meios. */
export function whereToWatchGroups(data: GsWhereToWatch, availability: GsAvailability): WatchGroups {
  const toConfirm = availability.channel_status === 'to_confirm';
  const tile = (c: GsAvailabilityLogo): WatchTile => {
    const matches = data.options.filter((o) => (o.provider_id ?? o.id) === c.id);
    return {
      ...c,
      key: `${c.id}|${c.name}`,
      href: httpWatchUrl(matches.find((o) => httpWatchUrl(o.watch_url))?.watch_url),
      region: [...new Set(matches.flatMap((o) => (o.region ? [o.region] : [])))].join(', ') || null,
      medium: null,
    };
  };
  const inCards = new Set(
    availability.platforms.flatMap((p) => (p.platform.broadcaster_id ? [p.platform.broadcaster_id] : [])),
  );
  const loose: (GsWatchOption | GsWatchToConfirm)[] = toConfirm ? data.to_confirm : data.options;
  const seen = new Set<string>();
  const others = loose.flatMap((o): WatchTile[] => {
    const id = o.provider_id ?? null;
    if (o.medium === 'free_tv' || o.medium === 'pay_tv' || (id && inCards.has(id))) return [];
    const name = 'channel' in o && o.channel && o.channel !== o.provider ? o.channel : o.provider;
    const key = `${id ?? o.provider}|${name}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [
      {
        key,
        id,
        name,
        logo: o.logo,
        logo_dark: o.logo_dark,
        href: 'watch_url' in o ? httpWatchUrl(o.watch_url) : null,
        region: null,
        medium: o.medium,
      },
    ];
  });
  const mine = availability.your_operator;
  const cards =
    mine && !availability.platforms.some((p) => p.platform.id === mine.platform.id)
      ? [mine, ...availability.platforms]
      : availability.platforms;
  const watchUrl = new Map(
    data.options.flatMap((o) => {
      const href = httpWatchUrl(o.watch_url);
      return o.provider_id && href ? [[o.provider_id, href] as const] : [];
    }),
  );
  const freeTv = availability.free_tv.map(tile);
  const payTv = availability.pay_tv_channels.map(tile);
  return {
    toConfirm,
    matchChannel: availability.match_channel ?? null,
    freeTv,
    payTv,
    cards,
    mineId: mine?.platform.id ?? null,
    watchUrl,
    others,
    // a operadora do tenant sozinha, sem o jogo na grade, não basta para trocar o modo
    count: freeTv.length + payTv.length + availability.platforms.length + others.length,
  };
}

/** Resposta sem `availability`: as opções por mídia, na ordem de `BROADCAST_MEDIA`. */
export function whereToWatchByMedium(options: GsWatchOption[]) {
  return BROADCAST_MEDIA.map(
    (medium) => [medium, options.filter((o) => o.medium === medium)] as const,
  ).filter(([, list]) => list.length > 0);
}

/** "Globo, SporTV e Premiere" no idioma do widget. */
export function joinNames(names: string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

const CONFIRMED_TITLE = { pre: 'confirmedPre', live: 'confirmedLive', post: 'confirmedPost' } as const;

/**
 * Aviso do canal do jogo: "Passa em X" / "Ao vivo em X" / "Transmitido por X" com a fonte; sem canal, "a confirmar"
 * (a frase "sai mais perto da partida" só antes do jogo) ou, encerrado, "Não confirmamos". Null sem aviso.
 */
export function matchChannelNotice(
  groups: Pick<WatchGroups, 'matchChannel' | 'toConfirm'>,
  t: WidgetTexts['watchGroups'],
  locale: string,
): {
  state: 'confirmed' | 'not_confirmed' | 'to_confirm';
  phase: GsMatchChannel['phase'] | null;
  title: string;
  hint: string | null;
  source: { text: string; href: string | null } | null;
} | null {
  const mc = groups.matchChannel;
  if (mc?.state === 'confirmed' && mc.channels.length) {
    const source = mc.channels.find((c) => c.source)?.source ?? null;
    return {
      state: 'confirmed',
      phase: mc.phase,
      title: t[CONFIRMED_TITLE[mc.phase]].replace(
        '{channels}',
        joinNames(
          mc.channels.map((c) => c.name),
          locale,
        ),
      ),
      hint: null,
      source: source
        ? { text: t.confirmedSource.replace('{publisher}', source.publisher), href: httpWatchUrl(source.url) }
        : null,
    };
  }
  if (mc?.state === 'not_confirmed')
    return { state: 'not_confirmed', phase: mc.phase, title: t.notConfirmedTitle, hint: null, source: null };
  if (!groups.toConfirm) return null;
  return {
    state: 'to_confirm',
    phase: mc?.phase ?? null,
    title: t.toConfirmTitle,
    hint: !mc || mc.phase === 'pre' ? t.toConfirmHint : t.toConfirmLiveHint,
    source: null,
  };
}

/** O complemento com o preço: "Premiere · a partir de R$ 29,90", "· grátis", ou só o nome sem preço. */
export function addonText(addon: GsPlatformAddon, t: WidgetTexts['watchGroups'], locale: string): string {
  const money = (amount: number, currency: string | null) => {
    try {
      return currency
        ? new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount)
        : amount.toLocaleString(locale);
    } catch {
      return String(amount);
    }
  };
  const name = addon.channel ?? addon.name;
  if (addon.price_from === 0) return `${name} · ${t.free}`;
  if (addon.price_from !== null)
    return `${name} · ${t.priceFrom.replace('{price}', money(addon.price_from, addon.currency))}`;
  return name;
}

/** O texto cabe num QR code nível M até a versão 10 (o que o `qrMatrix` desenha). */
export function qrFits(text: string): boolean {
  return qrEncodeData(new TextEncoder().encode(text)) !== null;
}

/** Texto → matriz do QR code (nível M), ou null quando não cabe até a versão 10. */
export function qrMatrix(text: string): QrMatrix | null {
  const encoded = qrEncodeData(new TextEncoder().encode(text));
  if (!encoded) return null;
  const { version } = encoded;
  const all = qrInterleave(version, encoded.codewords);
  let best: QrGrid | null = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = new QrGrid(version);
    grid.drawFunctionPatterns();
    grid.drawCodewords(all);
    grid.applyMask(mask);
    grid.drawFormat(mask);
    const score = grid.penalty();
    if (score < bestScore) {
      best = grid;
      bestScore = score;
    }
  }
  return best!.dark;
}

/** Caminho SVG dos módulos escuros (um retângulo por sequência na linha), com a margem de 4 módulos. */
export function qrPath(matrix: QrMatrix, quiet = 4): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      parts.push(`M${start + quiet} ${y + quiet}h${x - start}v1h${start - x}z`);
    }
  });
  return parts.join('');
}

// ─── exibição fora do site (#697, #699) ─────────────────────────────────────────────────────────────

/**
 * Exibição dos widgets fora do site (#697, #699): o mesmo widget numa smart TV, num app de celular ou num site,
 * com os mesmos nomes de parâmetro em três lugares: na URL da página hospedada (`/w/<id>?display=tv`), nos atributos
 * do `<galaxie-widget>` e na prop `display` do `<GalaxieWidgetProvider>` (e depois no pacote React Native).
 *
 * | Parâmetro       | Valores                         | O que faz                                                  |
 * | --------------- | ------------------------------- | ---------------------------------------------------------- |
 * | `display`       | `web` (padrão), `mobile`, `tv`  | Preset de tela. `tv` aumenta tudo para leitura a 3 metros. |
 * | `scale`         | 0.5 a 4                         | Ajuste fino do tamanho (vale mais que o do preset).        |
 * | `transparent`   | `true` / `false`                | Cartão sem fundo nem borda, sobre o fundo ou vídeo do app. |
 * | `refresh`       | `auto`, `off` ou segundos (≥ 10) | Atualização automática: a do widget, desligada ou um piso. |
 * | `primary-color` | `#rrggbb`                       | Só a cor principal, por cima do tema salvo no Builder.     |
 * | `page-size`     | 1 a 50                          | Itens por página em jogos do dia, agenda e classificação.  |
 *
 * O modo de tela se chama `display` (e não `screen`, que é o id da Screen em `<galaxie-screen screen>`, docs/17).
 * Parâmetro inválido é ignorado: vale o salvo no Builder (ou o padrão). Puro, sem React: serve ao embed, à página
 * hospedada e aos testes.
 */

export const WIDGET_SCREENS = ['web', 'mobile', 'tv'] as const;
export type WidgetScreen = (typeof WIDGET_SCREENS)[number];

/** Escala de cada preset. Na TV Full HD, o corpo de 14 px vira cerca de 24 px (#697). */
export const SCREEN_SCALE: Record<WidgetScreen, number> = { web: 1, mobile: 1, tv: 1.7 };

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 4;
/** Piso do intervalo de atualização pedido por parâmetro (segundos): menos que isso só gasta a cota do cliente. */
export const MIN_REFRESH_SECONDS = 10;
/** Teto: um intervalo maior que um dia é, na prática, "desligado". */
export const MAX_REFRESH_SECONDS = 86_400;

/** Teto dos itens por página pedidos por parâmetro. */
export const MAX_PAGE_SIZE = 50;

/** `auto` = o intervalo de cada widget; `off` = sem atualização; número = segundos entre as atualizações. */
export type WidgetRefresh = 'auto' | 'off' | number;

export interface WidgetDisplay {
  screen?: WidgetScreen | undefined;
  /** Multiplica o tamanho do widget inteiro (letra, espaço, escudos). Padrão: o do preset de tela. */
  scale?: number | undefined;
  transparent?: boolean | undefined;
  refresh?: WidgetRefresh | undefined;
  /** Cor principal por cima do tema (`#rrggbb`). */
  primaryColor?: string | undefined;
  /** Itens por página em jogos do dia, agenda do time e classificação, em qualquer tela. Sem ele, só a TV tem páginas (`TV_PAGE_SIZE`). */
  pageSize?: number | undefined;
}

/** Nomes dos parâmetros, iguais na URL e nos atributos do elemento. */
export const DISPLAY_PARAMS = [
  'display',
  'scale',
  'transparent',
  'refresh',
  'primary-color',
  'page-size',
] as const;
export type DisplayParam = (typeof DISPLAY_PARAMS)[number];

const isScreen = (v: string): v is WidgetScreen => (WIDGET_SCREENS as readonly string[]).includes(v);

function parseScale(raw: string): number | undefined {
  if (!/^\d+(\.\d+)?$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= MIN_SCALE && n <= MAX_SCALE ? n : undefined;
}

function parseBool(raw: string): boolean | undefined {
  if (raw === '' || raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return undefined;
}

function parseRefresh(raw: string): WidgetRefresh | undefined {
  if (raw === 'auto' || raw === 'off') return raw;
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= MIN_REFRESH_SECONDS && n <= MAX_REFRESH_SECONDS ? n : undefined;
}

function parsePageSize(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= 1 && n <= MAX_PAGE_SIZE ? n : undefined;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Lê os parâmetros de exibição de uma fonte de texto (URL ou atributos). `get` devolve null quando o parâmetro não
 * veio; o que vier inválido fica de fora. `transparent` presente sem valor (`<galaxie-widget transparent>`) liga.
 */
export function parseWidgetDisplay(get: (name: DisplayParam) => string | null | undefined): WidgetDisplay {
  const read = (name: DisplayParam) => {
    const v = get(name);
    return typeof v === 'string' ? v.trim().toLowerCase() : null;
  };
  const display: WidgetDisplay = {};
  const screen = read('display');
  if (screen && isScreen(screen)) display.screen = screen;
  const scale = read('scale');
  if (scale) {
    const n = parseScale(scale);
    if (n !== undefined) display.scale = n;
  }
  const transparent = read('transparent');
  if (transparent !== null) {
    const b = parseBool(transparent);
    if (b !== undefined) display.transparent = b;
  }
  const refresh = read('refresh');
  if (refresh) {
    const r = parseRefresh(refresh);
    if (r !== undefined) display.refresh = r;
  }
  const primary = read('primary-color');
  if (primary && HEX_COLOR.test(primary)) display.primaryColor = primary;
  const pageSize = read('page-size');
  if (pageSize) {
    const n = parsePageSize(pageSize);
    if (n !== undefined) display.pageSize = n;
  }
  return display;
}

/** Parâmetros da URL (`?display=tv&scale=2`). */
export function displayFromSearchParams(params: URLSearchParams): WidgetDisplay {
  return parseWidgetDisplay((name) => params.get(name));
}

/** Confere uma `display` vinda de código (prop do provider): o que estiver fora da faixa fica de fora. */
export function normalizeWidgetDisplay(display: WidgetDisplay | undefined): WidgetDisplay {
  if (!display) return {};
  return parseWidgetDisplay((name) => {
    switch (name) {
      case 'display':
        return display.screen;
      case 'scale':
        return display.scale === undefined ? null : String(display.scale);
      case 'transparent':
        return display.transparent === undefined ? null : String(display.transparent);
      case 'refresh':
        // segundos fracionários vindos de código (30.5) arredondam em vez de sumir
        return display.refresh === undefined
          ? null
          : String(typeof display.refresh === 'number' ? Math.round(display.refresh) : display.refresh);
      case 'primary-color':
        return display.primaryColor;
      case 'page-size':
        return display.pageSize === undefined ? null : String(display.pageSize);
    }
  });
}

/** Escala final: a pedida, senão a do preset de tela. */
export function displayScale(display: WidgetDisplay): number {
  return display.scale ?? SCREEN_SCALE[display.screen ?? 'web'];
}

/**
 * Próximo intervalo de atualização com o parâmetro `refresh`: `off` para tudo; um número vira piso (o widget nunca
 * atualiza mais rápido que isso, mas um widget parado continua parado). `auto` deixa o do widget.
 */
export function applyRefresh(widgetMs: number | null, refresh: WidgetRefresh | undefined): number | null {
  if (refresh === 'off') return null;
  if (typeof refresh === 'number' && widgetMs !== null) return Math.max(widgetMs, refresh * 1000);
  return widgetMs;
}

// ─── páginas na TV (#697) ─────────────────────────────────────────────────────────────────────────

/** Itens por página das listas na TV (jogos do dia, agenda); a tabela usa `TV_TABLE_PAGE_SIZE`. */
export const TV_PAGE_SIZE = 6;
export const TV_TABLE_PAGE_SIZE = 10;

/** Quantas páginas cabem `total` itens (sempre ao menos uma). */
export function tvPageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, size)));
}

/**
 * Corta grupos (campeonatos, "próximos"/"últimos") na janela `[start, end)` contada sobre todos os itens, na ordem: na
 * TV a lista vira páginas em vez de rolar (#697). Grupo sem item na janela sai; `offset` é a posição do primeiro item
 * do grupo dentro dele.
 */
export function sliceGroups<G, T>(
  groups: readonly G[],
  itemsOf: (group: G) => readonly T[],
  start: number,
  end: number,
): { group: G; items: T[]; offset: number }[] {
  const out: { group: G; items: T[]; offset: number }[] = [];
  let at = 0;
  for (const group of groups) {
    const items = itemsOf(group);
    const from = Math.max(start - at, 0);
    const to = Math.min(end - at, items.length);
    if (to > from) out.push({ group, items: items.slice(from, to), offset: from });
    at += items.length;
  }
  return out;
}

// ─── ações para o app (#700) ─────────────────────────────────────────────────────────────────────

/**
 * Ações: o widget avisa o app (ou o site) quando a pessoa escolhe algo, para o app decidir o que fazer (ir ao canal do
 * jogo no guia da operadora, abrir o player dele...). Nomes fixos e em inglês, como o resto da superfície pública.
 *
 * Entrega (`deliverWidgetAction`): `postMessage` para a janela pai (iframe e WebView com ponte), a ponte do Android
 * (`window.GalaxieBridge.postMessage(json)`, `@JavascriptInterface`), a do iOS
 * (`window.webkit.messageHandlers.galaxie.postMessage(obj)`, `WKScriptMessageHandler`) e a do `react-native-webview`
 * (`window.ReactNativeWebView.postMessage(json)`, `onMessage`). No embed, sai também como evento DOM
 * `galaxie:action` no elemento (`detail` = a ação), subindo até o documento.
 */
export const WIDGET_ACTIONS = [
  'game_selected',
  'channel_selected',
  'video_selected',
  'loaded',
  'error',
  'back',
  'resized',
] as const;
export type WidgetActionType = (typeof WIDGET_ACTIONS)[number];

/** Marca das mensagens (`source`), para o app separar as nossas de outras no `message`. */
export const WIDGET_ACTION_SOURCE = 'galaxie-sports';
/** Versão do formato da mensagem; muda só com quebra de formato. */
export const WIDGET_ACTION_VERSION = 1;
/** Evento DOM do embed com a ação no `detail`. */
export const WIDGET_ACTION_EVENT = 'galaxie:action';

/**
 * Quem navega quando a pessoa escolhe algo: `widget` (padrão, abre o link como hoje e avisa) ou `app` (o widget só
 * avisa e não abre nada; o app decide tudo, sem navegador dentro da TV).
 */
export const WIDGET_NAVIGATIONS = ['widget', 'app'] as const;
export type WidgetNavigation = (typeof WIDGET_NAVIGATIONS)[number];

export function parseWidgetNavigation(raw: string | null | undefined): WidgetNavigation | undefined {
  const v = raw?.trim().toLowerCase();
  return v === 'widget' || v === 'app' ? v : undefined;
}

export interface WidgetActionTeam {
  id: string;
  name: string;
}

export interface GameSelectedData {
  event_id: string;
  sport: string;
  starts_at: string;
  status: GsEventStatus;
  competition: { id: string; name: string } | null;
  home: WidgetActionTeam | null;
  away: WidgetActionTeam | null;
}

export interface ChannelSelectedData {
  event_id: string | null;
  /** Id do nosso canal (ou emissora) na biblioteca; null sem id. */
  channel_id: string | null;
  channel_name: string;
  /** O canal na grade da operadora do cliente (id e número), da lista de canais confirmada (#702). */
  operator_channel: GsOperatorChannel | null;
  /** Link de assistir, quando há (o app pode ignorar). */
  url: string | null;
}

export interface VideoSelectedData {
  video_id: string;
  title: string;
  url: string | null;
  event_id: string | null;
}

export interface ErrorActionData {
  /** Status HTTP (0 = rede ou resposta inválida). */
  status: number;
  code: string;
}

export interface WidgetActionDataMap {
  game_selected: GameSelectedData;
  channel_selected: ChannelSelectedData;
  video_selected: VideoSelectedData;
  loaded: Record<string, never>;
  error: ErrorActionData;
  /** Tecla voltar do controle (#698): o app retoma o controle (fecha a tela, volta ao player). */
  back: Record<string, never>;
  /**
   * Altura do conteúdo em pixels CSS, só na página hospedada (`/w/<id>`, fora de `display=tv`): o app ajusta a WebView
   * ou o iframe dentro de uma tela com rolagem (#716, #717).
   */
  resized: { height: number };
}

export interface WidgetAction<T extends WidgetActionType = WidgetActionType> {
  source: typeof WIDGET_ACTION_SOURCE;
  version: typeof WIDGET_ACTION_VERSION;
  type: T;
  /** O widget salvo no Builder (id) e o tipo dele. */
  widget: { id: string | null; kind: WidgetKind | null };
  data: WidgetActionDataMap[T];
}

export function widgetAction<T extends WidgetActionType>(
  type: T,
  data: WidgetActionDataMap[T],
  widget: { id?: string | null | undefined; kind?: WidgetKind | null | undefined } = {},
): WidgetAction<T> {
  return {
    source: WIDGET_ACTION_SOURCE,
    version: WIDGET_ACTION_VERSION,
    type,
    widget: { id: widget.id ?? null, kind: widget.kind ?? null },
    data,
  };
}

/** Os dados de `game_selected` a partir do jogo da API. */
export function gameSelectedData(event: GsEvent): GameSelectedData {
  const { home, away } = sidesOf(event);
  const team = (p: GsParticipant | undefined) => (p ? { id: p.id, name: p.name } : null);
  return {
    event_id: event.id,
    sport: event.sport,
    starts_at: event.starts_at,
    status: event.status,
    competition: event.competition ? { id: event.competition.id, name: event.competition.name } : null,
    home: team(home),
    away: team(away),
  };
}

interface ActionBridges {
  parent?: { postMessage(message: unknown, targetOrigin: string): void } | null;
  GalaxieBridge?: { postMessage?: (json: string) => void } | null;
  webkit?: { messageHandlers?: { galaxie?: { postMessage(message: unknown): void } } } | null;
  ReactNativeWebView?: { postMessage?: (json: string) => void } | null;
}

/**
 * Entrega a ação a todas as pontes presentes e devolve por quais foi. A mensagem não leva segredo (só ids e nomes
 * públicos), então o `postMessage` vai com `'*'`: a página hospedada abre em iframes de parceiros de qualquer origem.
 * Ponte que lança não impede as outras.
 */
export function deliverWidgetAction(
  action: WidgetAction,
  win: ActionBridges & object = globalThis as ActionBridges & object,
): string[] {
  const json = JSON.stringify(action);
  const sent: string[] = [];
  const attempt = (name: string, send: () => void) => {
    try {
      send();
      sent.push(name);
    } catch {
      /* ponte quebrada do app não derruba o widget */
    }
  };
  const parent = win.parent;
  if (parent && parent !== win) attempt('postMessage', () => parent.postMessage(action, '*'));
  const android = win.GalaxieBridge;
  if (android && typeof android.postMessage === 'function')
    attempt('android', () => android.postMessage!(json));
  const ios = win.webkit?.messageHandlers?.galaxie;
  if (ios && typeof ios.postMessage === 'function') attempt('ios', () => ios.postMessage(action));
  const rn = win.ReactNativeWebView;
  if (rn && typeof rn.postMessage === 'function') attempt('react-native', () => rn.postMessage!(json));
  return sent;
}

// ─── controle remoto (#698) ──────────────────────────────────────────────────────────────────────

export type FocusDirection = 'up' | 'down' | 'left' | 'right';

/** Teclas do direcional: setas do teclado (computador, Android TV, Fire TV, webOS e Tizen mandam as mesmas). */
export const FOCUS_KEYS: Record<string, FocusDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/**
 * Tecla voltar do controle: `Escape` e `GoBack` (Android TV, Fire TV e navegador), `BrowserBack`, e os códigos do
 * Tizen (10009) e do webOS (461), que chegam sem `key`.
 */
export function isBackKey(event: { key?: string; keyCode?: number }): boolean {
  return (
    event.key === 'Escape' ||
    event.key === 'GoBack' ||
    event.key === 'BrowserBack' ||
    event.keyCode === 10009 ||
    event.keyCode === 461
  );
}

export interface FocusRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Próximo item no sentido do direcional (navegação espacial): só os que ficam do lado pedido, e entre eles o mais
 * perto, pesando três vezes o desvio no outro eixo (na lista, "para baixo" vai à linha de baixo, não à coluna ao
 * lado). Devolve o índice em `candidates`, ou -1 quando não há nada naquele sentido.
 */
export function nextFocusIndex(
  from: FocusRect,
  candidates: readonly FocusRect[],
  dir: FocusDirection,
): number {
  const cx = (r: FocusRect) => (r.left + r.right) / 2;
  const cy = (r: FocusRect) => (r.top + r.bottom) / 2;
  let best = -1;
  let bestScore = Infinity;
  candidates.forEach((r, i) => {
    let main: number;
    let cross: number;
    switch (dir) {
      case 'down':
        main = r.top - from.bottom;
        cross = Math.abs(cx(r) - cx(from));
        if (cy(r) <= cy(from)) return;
        break;
      case 'up':
        main = from.top - r.bottom;
        cross = Math.abs(cx(r) - cx(from));
        if (cy(r) >= cy(from)) return;
        break;
      case 'right':
        main = r.left - from.right;
        cross = Math.abs(cy(r) - cy(from));
        if (cx(r) <= cx(from)) return;
        break;
      case 'left':
        main = from.left - r.right;
        cross = Math.abs(cy(r) - cy(from));
        if (cx(r) >= cx(from)) return;
        break;
    }
    const score = Math.max(main, 0) + cross * 3;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** O que recebe foco nos widgets: links, botões, campos e o que tiver `tabindex` (fora os desligados e escondidos). */
export const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
