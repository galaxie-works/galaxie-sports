import { and, eq, inArray } from 'drizzle-orm';
import { teamColors } from '../teams/colors.js';
import type { Event, EventParticipant, EventStake, ScorePeriod, SupportedLocale } from '@galaxie/contracts';
import {
  asset,
  competition,
  competitionProfile,
  country,
  derby,
  event,
  eventParticipant,
  footballFixture,
  participant,
  season,
  stage,
  standing,
  teamProfile,
  venue,
  venueDisplay,
  loadTitleRecords,
  type Database,
  type EventScore,
  type TitleRecord,
} from '@galaxie/db';
import { isInPlay, momentum } from '@galaxie/providers';
import {
  fanTags,
  fanTagStanding,
  finishedLeagueMatchStakes,
  knockoutSeed,
  knockoutStageRules,
  knockoutStakes,
  leagueInputOf,
  leagueMatchStakes,
  localizeStake,
  pickGroupTable,
  phaseResults,
  crossTableStakes,
  finishedTableBlocker,
  pickLeagueTable,
  prepareFinishedLeagueMatch,
  roundWithin,
  salienceFight,
  salienceStanding,
  salientStakes,
  stakePhase,
  titleChaseSides,
  titleChaseStakes,
  TITLE_VARIANT_OF,
  type CompetitionRules,
  type FanTagLocale,
  type FanTagStanding,
  type LeagueTeamInput,
  type SalienceStanding,
  type Stake,
  type StakeLocale,
} from '@galaxie/rules';
import { loadLeagueResults } from '@galaxie/rules/db';
import { competitionName, formatInstant, pickList, pickText } from '../i18n.js';
import { competitionLogoId, teamLogoId } from '../assets/custom-logos.js';
import { assetUrl } from '../util.js';
import { aflGoalsBehinds, baseballHitsErrors, loadAflQuarters } from './afl.js';
import { pickCheer } from './cheer.js';
import { loadFights } from './fight.js';
import { loadRaceSessions, loadRaceTeams, raceResult } from './race.js';
import { loadPhotos } from '../teams/photos.js';
import { loadTeamNames } from '../teams/display-name.js';
import type { ReviewStatus } from '../context.js';
import { importanceBreakdownDto } from './relevance.js';
import { venueTimezone } from './timezone.js';
import { competitionProfileServed } from '../competitions/profile.js';
import type { RulesRegistry } from './rules-registry.js';

/** Fases de mata-mata (core.stage.kind). */
export const KNOCKOUT_KINDS = new Set([
  'knockout_round',
  'round_of_128',
  'round_of_64',
  'round_of_32',
  'round_of_16',
  'quarter_final',
  'semi_final',
  'third_place',
  'final',
  'playoff',
]);
/** Fases de pontos corridos (liga, grupo, fase de liga). */
export const LEAGUE_KINDS = new Set(['regular', 'group', 'league_phase']);

const ORDINAL_KEYS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

/**
 * Chave da fase no regulamento: igual ao `kind`, exceto as fases numeradas de copa
 * ("1st Round" → `first_round`), que o YAML nomeia por extenso (ex.: copa-do-brasil).
 */
export function rulesStageKey(kind: string, providerLabel: string | null): string {
  if (kind === 'knockout_round' && providerLabel) {
    const n = /^(\d+)(st|nd|rd|th)\s+round/i.exec(providerLabel.trim())?.[1];
    const key = n ? ORDINAL_KEYS[Number(n) - 1] : undefined;
    if (key) return `${key}_round`;
  }
  return kind;
}

export interface BuildContext {
  db: Database;
  locale: SupportedLocale;
  tz: string;
  now: Date;
  assetsBaseUrl: string | undefined;
  /** Flag ASSETS_CUSTOM_LOGOS lida no começo da requisição: logo do acervo onde houver. */
  customLogos: boolean;
  rules: RulesRegistry;
  /** Piso editorial da base semântica (SEMANTIC_MIN_REVIEW_STATUS) para o nome curado dos times; padrão approved. */
  minReview?: ReviewStatus;
  /**
   * `salient` (padrão): até 3 stakes por time e fase (`salientStakes`, docs/rules §3.5); `all`: a lista
   * completa do motor, com `salient` marcando os escolhidos.
   */
  stakes?: 'salient' | 'all';
}

type Pair = { home: number | null; away: number | null };

/** Partida mínima usada para chaveamento (ida/volta) e rodada. */
export interface StageMatch {
  id: string;
  stageId: string;
  startsAt: Date;
  status: Event['status'];
  score: EventScore | null;
  homeId: string | null;
  awayId: string | null;
}

/** Confronto de mata-mata: as partidas do mesmo par na mesma fase, em ordem cronológica. */
export function pairKey(a: string | null, b: string | null): string | null {
  if (!a || !b) return null;
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// ordem de jogo dos parciais: o jsonb não guarda a ordem das chaves (ordena por tamanho e texto)
const PERIOD_ORDER = [
  ...['s1', 's2', 's3', 's4', 's5'],
  ...['q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'p1', 'p2', 'p3'],
  ...Array.from({ length: 9 }, (_, i) => `i${i + 1}`),
  ...['extra', 'ot', 'ot2', 'so'],
];

/** `score.periods` do core (objeto) → lista na ordem do jogo, sem os períodos não disputados. */
export function scorePeriods(
  periods: Record<string, { home: number | null; away: number | null }> | null | undefined,
): ScorePeriod[] | null {
  if (!periods) return null;
  const rank = (code: string) => {
    const i = PERIOD_ORDER.indexOf(code);
    return i < 0 ? PERIOD_ORDER.length : i;
  };
  const list = Object.entries(periods)
    .filter(([, p]) => p && (p.home != null || p.away != null))
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([code, p]) => ({ code, home: p.home ?? null, away: p.away ?? null }));
  return list.length ? list : null;
}

/** Gols de cada participante numa partida (null se não houver placar). */
export function goalsOf(m: StageMatch): Map<string, number> | null {
  if (!m.homeId || !m.awayId || m.score?.home == null || m.score.away == null) return null;
  return new Map([
    [m.homeId, m.score.home],
    [m.awayId, m.score.away],
  ]);
}

/** Agrupa partidas de uma fase por confronto. */
export function groupTies(matches: StageMatch[]): Map<string, StageMatch[]> {
  const ties = new Map<string, StageMatch[]>();
  for (const m of [...matches].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const key = pairKey(m.homeId, m.awayId);
    if (!key) continue;
    const list = ties.get(`${m.stageId}|${key}`) ?? [];
    list.push(m);
    ties.set(`${m.stageId}|${key}`, list);
  }
  return ties;
}

export async function loadStageMatches(db: Database, stageIds: string[]): Promise<StageMatch[]> {
  if (!stageIds.length) return [];
  const rows = await db
    .select({
      id: event.id,
      stageId: event.stageId,
      startsAt: event.startsAt,
      status: event.status,
      score: event.score,
      participantId: eventParticipant.participantId,
      side: eventParticipant.side,
    })
    .from(event)
    .innerJoin(eventParticipant, eq(eventParticipant.eventId, event.id))
    .where(inArray(event.stageId, stageIds));
  const byId = new Map<string, StageMatch>();
  for (const r of rows) {
    const m = byId.get(r.id) ?? {
      id: r.id,
      stageId: r.stageId!,
      startsAt: r.startsAt,
      status: r.status,
      score: r.score ?? null,
      homeId: null,
      awayId: null,
    };
    if (r.side === 'home') m.homeId = r.participantId;
    if (r.side === 'away') m.awayId = r.participantId;
    byId.set(r.id, m);
  }
  return [...byId.values()];
}

/** Esportes em que o placar conta sets: o mata-mata é série, sem ida/volta nem agregado. */
const SERIES_SPORTS = new Set(['volleyball']);

/**
 * Pernas do confronto: as do regulamento ou, sem ele, 2 quando o par tem dois jogos na fase. No vôlei, dois
 * jogos do mesmo par são uma série (melhor de 3), não ida e volta: sets não se somam num agregado.
 */
export function tieLegs(sport: string, ruleLegs: number | undefined, tieSize: number): number {
  if (SERIES_SPORTS.has(sport)) return 1;
  return ruleLegs ?? (tieSize === 2 ? 2 : 1);
}

const LEG_NAMES: Record<'pt' | 'es' | 'en', [string, string]> = {
  pt: ['Ida', 'Volta'],
  es: ['Ida', 'Vuelta'],
  en: ['1st leg', '2nd leg'],
};

const TITLE_FAMILIES = new Set([
  'mathematically_champion',
  'clinches_title_with_draw',
  'clinches_title_with_win',
  'can_clinch_title',
  'in_title_race',
  'decides_title',
  'seeks_title_n',
  // final: variantes de título dos códigos de mata-mata (TITLE_VARIANT_OF em @galaxie/rules)
  ...Object.values(TITLE_VARIANT_OF),
]);
const RELEGATION_FAMILIES = new Set([
  'mathematically_relegated',
  'relegated_unless_wins',
  'relegated_if_loses',
  'can_be_relegated',
  'at_risk_of_relegation',
  'secures_safety_with_draw',
  'secures_safety_with_win',
  'can_secure_safety',
]);

/** Stakes que tornam um jogo "decisivo" no contexto da competição. */
export const DECISIVE_FAMILIES = new Set([
  'advances_with_draw',
  'advances_with_loss_by_n',
  'needs_win',
  'needs_win_by_n',
  'win_by_n_goes_to_penalties',
  'win_by_n_goes_to_extra_time',
  'draw_goes_to_penalties',
  'draw_goes_to_extra_time',
  'advances_with_draw_up_to_n',
  'advances_with_draw_from_n',
  'specific_draw_goes_to_penalties',
  'specific_draw_goes_to_extra_time',
  'outcome_depends_on_away_goals',
  ...Object.values(TITLE_VARIANT_OF),
  'decides_title',
  'clinches_title_with_draw',
  'clinches_title_with_win',
  'can_clinch_title',
  'clinches_zone_with_draw',
  'clinches_zone_with_win',
  'can_clinch_zone',
  'relegated_unless_wins',
  'relegated_if_loses',
  'can_be_relegated',
  'secures_safety_with_draw',
  'secures_safety_with_win',
  'can_secure_safety',
  'eliminated_unless_wins',
  'eliminated_if_loses',
  'can_be_eliminated',
]);

/**
 * Árbitro no formato do fornecedor ("Nome, País" ou só "Nome") → `{ name, country }`. O país é o último
 * trecho depois da vírgula; vazio ou só espaços → null.
 */
export function parseReferee(raw: string | null | undefined): Event['referee'] {
  const text = raw?.trim().replace(/\s+/g, ' ');
  if (!text) return null;
  const i = text.lastIndexOf(',');
  if (i <= 0) return { name: text, country: null };
  const name = text.slice(0, i).trim();
  const country = text.slice(i + 1).trim();
  if (!name) return { name: country, country: null };
  return { name, country: country || null };
}

export interface BuiltEvent {
  dto: Event;
  /** Famílias dos stakes (para filtrar jogos decisivos). */
  stakeFamilies: string[];
}

/**
 * Monta eventos canônicos (docs/05 §3.2) em lote, preservando a ordem dos IDs:
 * participantes, competição (com apelido), fase e perna, placar com agregado, clássico,
 * momentum no fuso do cliente, contexto competitivo e stakes do motor de regras.
 */
export async function buildEvents(ctx: BuildContext, ids: string[]): Promise<BuiltEvent[]> {
  if (!ids.length) return [];
  const { db, locale } = ctx;
  const rows = await db
    .select({
      e: event,
      c: {
        id: competition.id,
        slug: competition.slug,
        name: competition.name,
        labels: competition.labels,
        country: competition.countryCode,
      },
      cLogoKey: asset.storageKey,
      cLogoUrl: asset.sourceUrl,
      st: { id: stage.id, kind: stage.kind, name: stage.name, providerLabel: stage.providerLabel },
      seasonYear: season.year,
      seasonLabel: season.label,
      seasonCurrent: season.current,
      v: {
        id: venue.id,
        name: venue.name,
        city: venue.city,
        curated: venue.curated,
        country: venue.countryCode,
      },
      d: { slug: derby.slug, name: derby.name, labels: derby.labels, intensity: derby.intensity },
      // árbitro: só no espelho do futebol (`core.football_fixture`, 1:1 com o evento)
      referee: footballFixture.referee,
    })
    .from(event)
    .leftJoin(competition, eq(competition.id, event.competitionId))
    .leftJoin(asset, eq(asset.id, competitionLogoId(ctx.customLogos)))
    .leftJoin(stage, eq(stage.id, event.stageId))
    .leftJoin(season, eq(season.id, event.seasonId))
    .leftJoin(venue, eq(venue.id, event.venueId))
    .leftJoin(derby, eq(derby.id, event.derbyId))
    .leftJoin(footballFixture, eq(footballFixture.eventId, event.id))
    .where(inArray(event.id, ids));

  const competitionIds = [...new Set(rows.map((r) => r.c?.id).filter((x): x is string => !!x))];
  const profiles = competitionIds.length
    ? await db
        .select({
          competitionId: competitionProfile.competitionId,
          labels: competitionProfile.labels,
          nicknames: competitionProfile.nicknames,
        })
        .from(competitionProfile)
        .where(
          and(
            inArray(competitionProfile.competitionId, competitionIds),
            competitionProfileServed(ctx.minReview ?? 'approved'),
          ),
        )
    : [];
  const profileBy = new Map(profiles.map((p) => [p.competitionId!, p]));

  // país de cada competição, com a bandeira: "Liga Leumit" e "First NL" sozinhas não dizem de onde são
  const countryCodes = [...new Set(rows.map((r) => r.c?.country).filter((x): x is string => !!x))];
  const countryRows = countryCodes.length
    ? await db
        .select({
          code: country.code,
          name: country.name,
          flagKey: asset.storageKey,
          flagUrl: asset.sourceUrl,
        })
        .from(country)
        .leftJoin(asset, eq(asset.id, country.flagAssetId))
        .where(inArray(country.code, countryCodes))
    : [];
  const countryBy = new Map(countryRows.map((c) => [c.code, c]));
  const competitionCountry = (code: string | null) => {
    const c = code ? countryBy.get(code) : undefined;
    return c
      ? {
          code: c.code,
          name: pickText(c.name as Record<string, string>, locale, c.code)!,
          // WORLD não tem bandeira (a origem é uma URL quebrada, `flags/ .svg`)
          flag: c.code === 'WORLD' ? null : assetUrl(ctx.assetsBaseUrl, c.flagKey, c.flagUrl),
        }
      : null;
  };

  // participantes
  const partRows = await db
    .select({
      eventId: eventParticipant.eventId,
      side: eventParticipant.side,
      position: eventParticipant.position,
      result: eventParticipant.result,
      p: { id: participant.id, name: participant.name, shortName: participant.shortName },
      country: participant.countryCode,
      logoKey: asset.storageKey,
      logoUrl: asset.sourceUrl,
      logoPalette: asset.palette,
      nicknames: teamProfile.nicknames,
      rallyingCries: teamProfile.rallyingCries,
      copyHints: teamProfile.copyHints,
      textLocale: teamProfile.textLocale,
      profileSources: teamProfile.sources,
    })
    .from(eventParticipant)
    .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
    .leftJoin(asset, eq(asset.id, teamLogoId(ctx.customLogos)))
    .leftJoin(teamProfile, eq(teamProfile.participantId, participant.id))
    .where(inArray(eventParticipant.eventId, ids));
  // MMA: canto vermelho antes do azul, como o mandante antes do visitante
  const sideOrder = (s: string) =>
    s === 'home' || s === 'corner_red' ? 0 : s === 'away' || s === 'corner_blue' ? 1 : 2;
  // nome de exibição no idioma (base semântica ou corretor de acentos); o do fornecedor em provider_name
  const names = await loadTeamNames(
    db,
    partRows.map((r) => r.p.id),
    { locale, minReview: ctx.minReview ?? 'approved' },
  );
  const partsBy = new Map<string, (EventParticipant & { _pos: number | null; _result: unknown })[]>();
  // país do mandante: fallback do fuso do local quando o local não tem país
  const homeCountryBy = new Map<string, string | null>();
  for (const r of partRows) {
    if (r.side === 'home') homeCountryBy.set(r.eventId, r.country);
    const list = partsBy.get(r.eventId) ?? [];
    if (list.some((x) => x.id === r.p.id)) continue;
    const winner = (r.result as { winner?: unknown } | null)?.winner;
    list.push({
      side: r.side,
      id: r.p.id,
      ...names.of(r.p.id, r.p.name),
      short_name: r.p.shortName,
      logo: assetUrl(ctx.assetsBaseUrl, r.logoKey, r.logoUrl),
      nickname: r.nicknames?.[0] ?? null,
      colors: teamColors(r.logoPalette),
      winner: typeof winner === 'boolean' ? winner : null,
      // preenchidas depois dos stakes
      fan_tags: [],
      // grito da torcida pelo mesmo caminho do apelido (perfil semântico ligado ao participante)
      cheer: pickCheer(
        {
          rallyingCries: r.rallyingCries,
          copyHints: r.copyHints,
          sources: r.profileSources,
          textLocale: r.textLocale,
        },
        locale,
      ),
      _pos: r.position,
      _result: r.result,
    });
    partsBy.set(r.eventId, list);
  }
  // corridas (F1): sessão do fim de semana e equipe de cada piloto no resultado
  const sessions = await loadRaceSessions(db, ids, locale);
  // AFL: placar por quarto (games/quarters) no lugar dos parciais, que o /games não traz
  const aflIds = rows.filter((r) => r.e.sport === 'afl').map((r) => r.e.id);
  const aflQuarters = await loadAflQuarters(db, aflIds);
  const gridResults = partRows.filter((r) => r.side === 'grid').map((r) => r.result);
  const raceTeams = gridResults.length
    ? await loadRaceTeams(db, 'formula-1', gridResults, ctx.assetsBaseUrl, ctx.customLogos)
    : new Map();
  // retrato de cada piloto do grid no acervo da Commons (com o crédito), como na página do piloto
  const gridPhotos = gridResults.length
    ? await loadPhotos(
        db,
        [...new Set(partRows.filter((r) => r.side === 'grid').map((r) => r.p.id))],
        ctx.assetsBaseUrl,
        { role: 'portrait' },
      )
    : new Map();
  const sideId = (eventId: string, side: 'home' | 'away') =>
    partsBy.get(eventId)?.find((p) => p.side === side)?.id ?? null;

  // regulamentos
  const rulesBy = new Map<string, CompetitionRules | null>();
  await Promise.all(
    rows
      .filter((r) => r.c?.slug)
      .map(async (r) => {
        const key = `${r.c!.slug}|${r.seasonYear ?? ''}`;
        if (!rulesBy.has(key)) rulesBy.set(key, await ctx.rules.get(r.c!.slug, r.seasonYear));
      }),
  );
  const rulesOf = (r: (typeof rows)[number]) =>
    r.c?.slug ? (rulesBy.get(`${r.c.slug}|${r.seasonYear ?? ''}`) ?? null) : null;

  // partidas das fases relevantes: chaveamento (mata-mata) e rodada atual (pontos corridos)
  const open = (s: Event['status']) => s !== 'finished' && s !== 'cancelled' && s !== 'abandoned';
  const stageIds = new Set<string>();
  const leagueSeasons = new Set<string>();
  // jogos encerrados de pontos corridos: tabela de antes do jogo, a partir dos resultados da temporada
  const finishedLeagueSeasons = new Set<string>();
  for (const r of rows) {
    if (!r.st?.id) continue;
    if (KNOCKOUT_KINDS.has(r.st.kind)) {
      stageIds.add(r.st.id);
      // mata-mata decidido pela campanha (Liguilla): a posição dos dois vem da tabela da temporada
      const rl = rulesOf(r);
      if (
        r.e.seasonId &&
        rl?.knockout &&
        knockoutStageRules(rl, rulesStageKey(r.st.kind, r.st.providerLabel)).levelAdvantage === 'better_seed'
      )
        leagueSeasons.add(r.e.seasonId);
    } else if (LEAGUE_KINDS.has(r.st.kind) && (open(r.e.status) || r.e.status === 'finished')) {
      stageIds.add(r.st.id);
      if (r.e.seasonId) leagueSeasons.add(r.e.seasonId);
      if (r.e.seasonId && r.e.status === 'finished') finishedLeagueSeasons.add(r.e.seasonId);
    }
  }
  const stageMatches = await loadStageMatches(db, [...stageIds]);
  const ties = groupTies(stageMatches.filter((m) => m.status !== 'cancelled'));
  const matchesByStage = new Map<string, StageMatch[]>();
  for (const m of stageMatches) {
    const list = matchesByStage.get(m.stageId) ?? [];
    list.push(m);
    matchesByStage.set(m.stageId, list);
  }

  const standingsRows = leagueSeasons.size
    ? await db
        .select({
          seasonId: standing.seasonId,
          group: standing.group,
          participantId: standing.participantId,
          rank: standing.rank,
          points: standing.points,
          played: standing.played,
          won: standing.won,
          drawn: standing.drawn,
          lost: standing.lost,
          goalsFor: standing.goalsFor,
          goalsAgainst: standing.goalsAgainst,
          updatedAt: standing.updatedAt,
        })
        .from(standing)
        .where(inArray(standing.seasonId, [...leagueSeasons]))
    : [];
  const leagueResults = await loadLeagueResults(db, [...finishedLeagueSeasons]);
  const tablesBySeason = new Map<string, Map<string, typeof standingsRows>>();
  for (const s of standingsRows) {
    const groups = tablesBySeason.get(s.seasonId) ?? new Map<string, typeof standingsRows>();
    const g = groups.get(s.group) ?? [];
    g.push(s);
    groups.set(s.group, g);
    tablesBySeason.set(s.seasonId, groups);
  }
  for (const groups of tablesBySeason.values())
    for (const g of groups.values()) g.sort((a, b) => a.rank - b.rank || b.points - a.points);

  // MMA: card, segmento, categoria de peso e desfecho da luta
  const mmaRows = rows.filter((r) => r.e.sport === 'mma');
  const fights = mmaRows.length
    ? await loadFights(
        db,
        mmaRows.map((r) => ({
          id: r.e.id,
          stageId: r.st?.id ?? null,
          stageName: (r.st?.name as Record<string, string> | null) ?? null,
        })),
        locale,
      )
    : null;

  // títulos anteriores ("busca o tetra"): uma leitura por competição × temporada × dia da partida
  const titleMemo = new Map<string, Promise<Map<string, TitleRecord>>>();
  const titlesOf = (competitionId: string, seasonYear: number | null, before: Date, ids: string[]) => {
    const key = `${competitionId}|${seasonYear ?? ''}|${before.toISOString().slice(0, 10)}|${[...ids].sort().join(',')}`;
    let hit = titleMemo.get(key);
    if (!hit) {
      hit = loadTitleRecords(db, { competitionId, seasonYear, before, participantIds: ids });
      titleMemo.set(key, hit);
    }
    return hit;
  };

  const lang = locale.split('-')[0]!;
  const out: BuiltEvent[] = [];
  const rowBy = new Map(rows.map((r) => [r.e.id, r]));
  for (const id of ids) {
    const r = rowBy.get(id);
    if (!r) continue;
    const e = r.e;
    const goalsBehinds = e.sport === 'afl' ? aflGoalsBehinds(e.score) : null;
    const hitsErrors = e.sport === 'baseball' ? baseballHitsErrors(e.score) : null;
    const homeId = sideId(id, 'home');
    const awayId = sideId(id, 'away');
    const rules = rulesOf(r);
    const stageKind = r.st?.kind ?? null;
    const stakes: Stake[] = [];
    // jogo encerrado de pontos corridos: o que o resultado mudou (tabela de depois)
    const resultStakes: Stake[] = [];
    // situação na tabela por lado: filtra as tags do torcedor de mera possibilidade (pontos corridos)
    const standings: Partial<Record<'home' | 'away', FanTagStanding | null>> = {};
    // saliência: situação antes do jogo (pré-jogo) e depois (resultado)
    const salienceBefore: Partial<Record<'home' | 'away', SalienceStanding | null>> = {};
    const salienceAfter: Partial<Record<'home' | 'away', SalienceStanding | null>> = {};
    const contexts = new Set<Event['competition_context'][number]>();
    // a fase decide o título (final), ida inclusive
    let decidesTitle = false;
    const titleRecords = new Map<string, TitleRecord>();

    // ── perna e agregado (mata-mata) ──
    let leg: number | null = null;
    let aggregate: Pair | null = null;
    let firstLeg: StageMatch | undefined;
    if (r.st?.id && stageKind && KNOCKOUT_KINDS.has(stageKind)) {
      const key = pairKey(homeId, awayId);
      const tie = key ? (ties.get(`${r.st.id}|${key}`) ?? []) : [];
      const stageRules = rules
        ? knockoutStageRules(rules, rulesStageKey(stageKind, r.st.providerLabel))
        : null;
      const legs = tieLegs(e.sport, stageRules?.legs, tie.length);
      decidesTitle = !!stageRules?.decidesTitle;
      if (legs === 2 && tie.length === 2) {
        leg = tie[0]!.id === id ? 1 : tie[1]!.id === id ? 2 : null;
        firstLeg = tie[0];
      }
      if (leg === 2 && firstLeg && firstLeg.status === 'finished' && homeId && awayId) {
        const g = goalsOf(firstLeg);
        if (g) {
          aggregate = {
            home: (g.get(homeId) ?? 0) + (e.score?.home ?? 0),
            away: (g.get(awayId) ?? 0) + (e.score?.away ?? 0),
          };
        }
      }
      // stakes do mata-mata: só antes/durante o jogo e com regulamento próprio
      if (stageRules && rules?.knockout && open(e.status) && homeId && awayId) {
        // empate decidido pela campanha: a posição dos dois na tabela de referência; sem ela o motor recusa
        // (sem stakes), em vez de anunciar pênaltis que a fase não tem
        const seedRows = e.seasonId ? [...(tablesBySeason.get(e.seasonId)?.values() ?? [])].flat() : [];
        const seed =
          stageRules.levelAdvantage === 'better_seed'
            ? knockoutSeed(rules, r.st.providerLabel ?? null, seedRows, homeId, awayId)
            : undefined;
        const seeded = seed ? { seed } : {};
        try {
          if (legs === 1) stakes.push(...knockoutStakes({ rules: stageRules, ...seeded }));
          else if (leg === 1) stakes.push(...knockoutStakes({ rules: stageRules, leg: 1 }));
          else if (leg === 2 && firstLeg?.status === 'finished') {
            const g = goalsOf(firstLeg);
            if (g)
              stakes.push(
                ...knockoutStakes({
                  rules: stageRules,
                  leg: 2,
                  // placar da ida com os mandos da ida: o mandante da volta foi o visitante da ida
                  firstLeg: { homeGoals: g.get(awayId) ?? 0, awayGoals: g.get(homeId) ?? 0 },
                  ...seeded,
                }),
              );
          }
        } catch {
          // dado incompatível com o regulamento: sem stakes
        }
      }
      if (stageKind === 'final') contexts.add('final');
      else if (stageKind === 'semi_final') contexts.add('semifinal');
      if (stageKind === 'playoff') contexts.add('playoff');
      else contexts.add('knockout');
    }

    // ── pontos corridos: líder e stakes ──
    if (stageKind && LEAGUE_KINDS.has(stageKind)) {
      contexts.add('regular');
      const groups = e.seasonId ? tablesBySeason.get(e.seasonId) : undefined;
      // com regulamento, a tabela e a matemática da fase do jogo (a mesma escolha dos stakes do motor): a zona do
      // Clausura, não a anual nem os promedios da mesma temporada. Sem regulamento, o grupo com os dois e mais
      // jogos (a mesma liga pode estar gravada sob dois rótulos de grupo, um desatualizado)
      const choice =
        groups && homeId && awayId && rules
          ? pickLeagueTable(
              rules,
              r.st ? { kind: r.st.kind, label: r.st.providerLabel ?? null } : null,
              [...groups.values()].flat(),
              homeId,
              awayId,
            )
          : null;
      const table =
        choice?.table ??
        (groups && homeId && awayId && !rules ? pickGroupTable(groups.values(), homeId, awayId) : undefined);
      const phase = choice?.phase ?? null;
      const leagueRules = choice?.rules ?? rules;
      const crossGroup = phase?.crossGroupMatches === true;
      // líder: quem está em 1º; na tabela somada sem desempate (NFL), os empatados no topo dividem o 1º (#1776)
      // antes de qualquer jogo todos empatam no topo: aí só o primeiro da lista, como antes
      const leads = (t: readonly { participantId: string; rank: number; played: number }[], ids: unknown[]) =>
        t.some(
          (r, i) => (i === 0 || (r.rank === t[0]!.rank && r.played > 0)) && ids.includes(r.participantId),
        );
      if (table?.length && leads(table, [homeId, awayId])) contexts.add('lead');
      // partida entre conferências (tabelas paralelas que contam o jogo): cada lado na sua tabela
      // líder da própria conferência num jogo entre conferências
      if (
        !table &&
        choice?.sides &&
        (leads(choice.sides.home.table, [homeId]) || leads(choice.sides.away.table, [awayId]))
      )
        contexts.add('lead');
      if (!table && choice?.sides && open(e.status) && homeId && awayId) {
        for (const [side, teamId] of [
          ['home', homeId],
          ['away', awayId],
        ] as const) {
          const own = choice.sides[side];
          if (!own.rules.league) continue;
          const ownTable = own.table.map((s) => ({
            teamId: s.participantId,
            points: s.points,
            played: s.played,
          }));
          standings[side] = fanTagStanding(ownTable, own.rules.league, teamId);
          // a mesma régua de distância dos jogos dentro da conferência, cada lado na sua tabela
          salienceBefore[side] = salienceStanding(
            ownTable,
            own.rules.league,
            teamId,
            own.rules.standings.points,
          );
        }
        stakes.push(...crossTableStakes(choice.sides, homeId, awayId));
      }
      if (table && leagueRules?.league && open(e.status) && homeId && awayId && r.st?.id) {
        const inTable = new Set(table.map((s) => s.participantId));
        const nextRound = roundWithin(
          (matchesByStage.get(r.st.id) ?? [])
            .filter((m) => m.id !== id && open(m.status) && m.homeId && m.awayId)
            .map((m) => ({ homeId: m.homeId!, awayId: m.awayId! })),
          inTable,
          crossGroup,
        );
        const leagueTable = table.map((s) => ({
          teamId: s.participantId,
          points: s.points,
          played: s.played,
        }));
        standings.home = fanTagStanding(leagueTable, leagueRules.league, homeId);
        standings.away = fanTagStanding(leagueTable, leagueRules.league, awayId);
        setSalience(salienceBefore, leagueTable, leagueRules, homeId, awayId);
        try {
          stakes.push(
            ...leagueMatchStakes({
              table: leagueTable,
              league: leagueRules.league,
              points: leagueRules.standings.points,
              homeId,
              awayId,
              ...(nextRound ? { nextRound } : {}),
              ...(choice?.divisions ? { divisions: choice.divisions } : {}),
              ...(choice?.tiesUnresolved ? { tiesUnresolved: true } : {}),
            }),
          );
        } catch {
          // tabela incompatível com o regulamento (ex.: mais jogos que o previsto): sem stakes
        }
      } else if (
        table &&
        leagueRules?.league &&
        e.status === 'finished' &&
        typeof e.score?.home === 'number' &&
        typeof e.score.away === 'number' &&
        homeId &&
        awayId &&
        r.st?.id &&
        e.seasonId &&
        !finishedTableBlocker(leagueRules)
      ) {
        // encerrado: o que estava em jogo (tabela de antes) e o que o resultado mudou (tabela de depois)
        const inTable = new Set(table.map((s) => s.participantId));
        const nextRound = roundWithin(
          (matchesByStage.get(r.st.id) ?? [])
            .filter(
              (m) =>
                m.id !== id &&
                m.status !== 'cancelled' &&
                m.status !== 'abandoned' &&
                m.startsAt >= e.startsAt &&
                m.homeId &&
                m.awayId,
            )
            .map((m) => ({ homeId: m.homeId!, awayId: m.awayId! })),
          inTable,
          crossGroup,
        );
        // os resultados que o recálculo soma na fase (a zona do Clausura não soma o Apertura; a rodada
        // desconhecida adotada na fase entra)
        const results = phaseResults(
          leagueRules,
          phase,
          leagueResults.get(e.seasonId) ?? [],
          groups ? [...groups.values()].flat() : [],
        );
        try {
          const finished = finishedLeagueMatchStakes(
            prepareFinishedLeagueMatch({
              rules: leagueRules,
              current: table.map((s) => ({ ...s, teamId: s.participantId })),
              results,
              matchId: id,
              ...(nextRound ? { nextRound } : {}),
              ...(crossGroup ? { crossGroup } : {}),
            }),
          );
          stakes.push(...finished.pre);
          resultStakes.push(...finished.result);
          setSalience(salienceBefore, leagueInputOf(finished.before), leagueRules, homeId, awayId);
          setSalience(salienceAfter, leagueInputOf(finished.after), leagueRules, homeId, awayId);
        } catch {
          // tabela atual não bate com os resultados (ex.: desatualizada): sem stakes, como antes
        }
      }
    }
    // ── "busca o tetra": títulos anteriores na competição, em final ou jogo que pode dar o título ──
    if (r.c?.id && open(e.status) && homeId && awayId && (stakes.length || decidesTitle)) {
      const sides = titleChaseSides(stakes, { decidesTitle });
      if (sides.length) {
        const records = await titlesOf(r.c.id, r.seasonYear ?? null, e.startsAt, [homeId, awayId]);
        const counts = {
          ...(records.has(homeId) ? { home: records.get(homeId)! } : {}),
          ...(records.has(awayId) ? { away: records.get(awayId)! } : {}),
        };
        for (const [id, rec] of records) titleRecords.set(id, rec);
        stakes.push(...titleChaseStakes(sides, counts));
      }
    }
    if (r.d?.slug) contexts.add('derby');
    // saliência: até 3 por time e fase; mata-mata e `both` passam direto
    const salient = [...salientStakes(stakes, salienceBefore), ...salientStakes(resultStakes, salienceAfter)];
    const salientSet = new Set(salient);
    const listed = ctx.stakes === 'all' ? [...stakes, ...resultStakes] : salient;
    // título/rebaixamento pelo que é relevante (o Flamengo líder não "briga contra o rebaixamento")
    for (const s of salient) {
      const fight = salienceFight(s);
      if (TITLE_FAMILIES.has(s.family) || fight === 'title') contexts.add('title');
      if (RELEGATION_FAMILIES.has(s.family) || fight === 'relegation') contexts.add('relegation');
    }

    const profile = r.c ? profileBy.get(r.c.id) : undefined;
    const labels = { ...(r.c?.labels ?? {}), ...(profile?.labels ?? {}) } as Record<string, string>;
    const stageName = r.st
      ? pickText(r.st.name as Record<string, string>, locale, r.st.providerLabel ?? '')
      : null;
    const legName = leg ? (LEG_NAMES[lang as keyof typeof LEG_NAMES] ?? LEG_NAMES.es)[leg - 1] : null;
    const pair = (p: Pair | null | undefined): Pair | null =>
      p && (p.home != null || p.away != null) ? { home: p.home ?? null, away: p.away ?? null } : null;
    const participants = (partsBy.get(id) ?? [])
      // sem posição (abandono, sem resultado) vai para o fim
      .sort((a, b) => sideOrder(a.side) - sideOrder(b.side) || (a._pos ?? 999) - (b._pos ?? 999))
      .map(({ _pos, _result, ...p }): EventParticipant => ({
        ...p,
        // vários participantes (F1): posição e resultado; mandante × visitante segue sem os campos
        ...(p.side === 'grid'
          ? {
              position: _pos,
              result: raceResult(_result, raceTeams),
              photo: gridPhotos.get(p.id)?.[0] ?? null,
            }
          : {}),
        // tags do torcedor por lado (stakes `both` valem para os dois), no locale da resposta; só antes
        // e durante o jogo (o card de chamada fala do que está em jogo)
        fan_tags:
          (p.side === 'home' || p.side === 'away') && open(e.status)
            ? fanTags(stakes, p.side, [locale as FanTagLocale], undefined, standings[p.side]).map((t) => ({
                code: t.code,
                priority: t.priority,
                text: t.text as Record<string, string>,
              }))
            : [],
      }));
    const teamIdOf = (team: Stake['team']) => (team === 'home' ? homeId : team === 'away' ? awayId : null);

    const dto: Event = {
      id,
      sport: e.sport,
      competition: r.c?.id
        ? {
            id: r.c.id,
            slug: r.c.slug,
            name: competitionName(labels, r.c.country, r.c.name, locale),
            nickname: pickList(profile?.nicknames, locale)[0] ?? null,
            logo: assetUrl(ctx.assetsBaseUrl, r.cLogoKey, r.cLogoUrl),
            country: competitionCountry(r.c.country),
          }
        : null,
      season:
        r.seasonYear != null && r.seasonLabel != null
          ? { year: r.seasonYear, label: r.seasonLabel, current: r.seasonCurrent ?? false }
          : null,
      stage: r.st?.id
        ? {
            kind: r.st.kind,
            leg,
            name: stageName ? (legName ? `${stageName} · ${legName}` : stageName) : null,
          }
        : null,
      starts_at: formatInstant(e.startsAt, ctx.tz),
      status: e.status,
      status_detail: e.statusDetail,
      clock: e.clock
        ? { minute: e.clock.minute ?? null, extra: e.clock.extra ?? null, period: e.clock.period ?? null }
        : null,
      momentum: momentum({ status: e.status, startsAt: e.startsAt }, ctx.now, ctx.tz),
      importance: e.importance,
      importance_breakdown: importanceBreakdownDto(e.importanceBreakdown),
      // relevância por mercado: preenchida pela rota (applyRelevance*), que conhece o `market`
      relevance: null,
      relevance_by_market: null,
      participants,
      ...(sessions.has(id) ? { session: sessions.get(id)! } : {}),
      score: {
        home: e.score?.home ?? null,
        away: e.score?.away ?? null,
        halftime: pair(e.score?.halftime),
        extratime: pair(e.score?.extratime),
        penalty: pair(e.score?.penalty),
        aggregate: aggregate ?? pair(e.score?.aggregate),
        periods: aflQuarters.get(id) ?? scorePeriods(e.score?.periods),
        ...(goalsBehinds ? { goals_behinds: goalsBehinds } : {}),
        ...(hitsErrors ? { hits_errors: hitsErrors } : {}),
      },
      // nome curado da base semântica vence o do fornecedor (naming rights); o fuso usa a cidade do core
      venue: r.v?.id
        ? {
            id: r.v.id,
            ...venueDisplay(r.v),
            timezone: venueTimezone([r.v.country, homeCountryBy.get(id), r.c?.country], r.v.city),
          }
        : null,
      referee: parseReferee(r.referee),
      derby: r.d?.slug
        ? {
            slug: r.d.slug,
            name: pickText(r.d.labels as Record<string, string>, locale, r.d.name)!,
            intensity: r.d.intensity,
          }
        : null,
      competition_context: [...contexts],
      stakes: listed.map((s): EventStake => {
        const l = localizeStake(s, [locale as StakeLocale]);
        const teamId = teamIdOf(l.team);
        const rec = s.family === 'seeks_title_n' && teamId ? titleRecords.get(teamId) : undefined;
        return {
          team: l.team,
          team_id: teamId,
          code: l.code,
          text: l.text as Record<string, string>,
          phase: stakePhase(s),
          salient: salientSet.has(s),
          ...(rec ? { titles: { won: rec.won, seasons: rec.seasons, source: 'wikidata' as const } } : {}),
        };
      }),
      data_freshness: {
        last_valid_at: e.lastValidAt ? formatInstant(e.lastValidAt, ctx.tz) : null,
        is_stale: e.isStale,
      },
      provisional:
        e.isProvisional && e.provisional
          ? {
              announced_by: e.provisional.announcedBy,
              time_confirmed: e.provisional.timeConfirmed,
              sources: e.provisional.sources.map((s) => ({
                name: s.name,
                url: s.url,
                checked_at: s.checkedAt,
              })),
              note: pickText(e.provisional.note, locale),
            }
          : null,
      ...(fights ? { fight: fights.get(id) ?? null } : {}),
    };
    out.push({ dto, stakeFamilies: stakes.map((s) => s.family) });
  }
  return out;
}

/** Situação dos dois times na tabela para a saliência dos stakes. */
function setSalience(
  target: Partial<Record<'home' | 'away', SalienceStanding | null>>,
  table: readonly LeagueTeamInput[],
  rules: CompetitionRules,
  homeId: string,
  awayId: string,
) {
  target.home = salienceStanding(table, rules.league!, homeId, rules.standings.points);
  target.away = salienceStanding(table, rules.league!, awayId, rules.standings.points);
}

/**
 * TTL (s) de uma resposta com eventos: ao vivo (ou começando em até 2 h) 10 s; agenda 5 min;
 * apenas encerrados 1 h. Respeita `base` como teto.
 */
export function eventsTtl(events: Pick<Event, 'status' | 'starts_at'>[], now: Date, base = 3600): number {
  let ttl = base;
  for (const e of events) {
    const startsIn = Date.parse(e.starts_at) - now.getTime();
    if (
      isInPlay(e.status) ||
      e.status === 'starting' ||
      (e.status === 'scheduled' && startsIn < 2 * 3600_000)
    )
      return 10;
    if (e.status === 'scheduled' || e.status === 'postponed') ttl = Math.min(ttl, 300);
  }
  return ttl;
}
