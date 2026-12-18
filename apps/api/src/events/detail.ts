import { loadNarrationOverrides } from './narration-overrides.js';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type {
  EventLineups,
  EventStats,
  EventTimeline,
  TeamStatistic,
  TeamStatisticCode,
  TimelinePerson,
} from '@galaxie/contracts';
import { sportHas } from '@galaxie/contracts';
import {
  boxScoreTeamTotals,
  coachPersonId,
  readBoxScore,
  startersKnown,
  type BoxScore,
  type BoxScorePlayer,
} from '@galaxie/providers';
import {
  asset,
  competition,
  decodeEntities,
  event,
  eventIncident,
  eventParticipant,
  eventStateLog,
  footballFixture,
  participant,
  person,
  providerMap,
  sportEventDetail,
  venue,
  type Database,
} from '@galaxie/db';
import { teamLogoId } from '../assets/custom-logos.js';
import { loadTeamNames, type TeamNameOptions } from '../teams/display-name.js';
import { pickText } from '../i18n.js';
import { assetUrl } from '../util.js';
import { TEAM_STATISTIC_LABELS, teamStatistics } from './statistics.js';
import { buildTimelineDto, uuidv7Time } from './timeline.js';
import { venueTimezone } from './timezone.js';

const PROVIDER = 'api-sports';

type TeamRef = { id: string | null; name: string | null; side: string | null; logo: string | null };
type PersonRef = { id: string | null; name: string; photo?: string | null };

/** Participantes do evento com lado e logo, indexados pelo nosso ID. */
async function eventTeams(
  db: Database,
  eventId: string,
  assetsBaseUrl: string | undefined,
  customLogos: boolean,
  nameOptions: TeamNameOptions | undefined,
) {
  const rows = await db
    .select({
      id: participant.id,
      name: participant.name,
      side: eventParticipant.side,
      logoKey: asset.storageKey,
      logoUrl: asset.sourceUrl,
    })
    .from(eventParticipant)
    .innerJoin(participant, eq(participant.id, eventParticipant.participantId))
    .leftJoin(asset, eq(asset.id, teamLogoId(customLogos)))
    .where(eq(eventParticipant.eventId, eventId));
  // nome de exibição do time (base semântica ou corretor de acentos), como no evento; sem opções, o do fornecedor
  const names = nameOptions
    ? await loadTeamNames(
        db,
        rows.map((r) => r.id),
        nameOptions,
      )
    : null;
  return new Map(
    rows.map((r): [string, TeamRef] => [
      r.id,
      {
        id: r.id,
        name: names ? names.name(r.id, r.name) : r.name,
        side: r.side,
        logo: assetUrl(assetsBaseUrl, r.logoKey, r.logoUrl),
      },
    ]),
  );
}

/** Camisa, posição, foto e titular/reserva de uma pessoa na escalação. */
interface LineupInfo {
  number: number | null;
  position: string | null;
  photo: string | null;
  role: 'starter' | 'sub';
}

type IncidentData = {
  comments?: string | null;
  team?: { name?: string | null } | null;
  player?: { name?: string | null } | null;
  assist?: { name?: string | null } | null;
};

/**
 * Minuto a minuto (`GET /v1/events/{id}/timeline`, docs/05 §3.2.1): lances de `core.event_incident`
 * (ordem do fornecedor), estado do evento, log de estados e escalação; a montagem é pura (timeline.ts).
 */
export async function buildTimeline(
  db: Database,
  ev: { id: string; sport: string },
  assetsBaseUrl: string | undefined,
  now: Date,
  customLogos = false,
  nameOptions?: TeamNameOptions,
  locale?: string,
): Promise<EventTimeline> {
  const eventId = ev.id;
  const homeTeam = alias(participant, 'home_team');
  const homeLink = alias(eventParticipant, 'home_link');
  const [head] = await db
    .select({
      status: event.status,
      statusDetail: event.statusDetail,
      clock: event.clock,
      score: event.score,
      lastValidAt: event.lastValidAt,
      isStale: event.isStale,
      startsAt: event.startsAt,
      venueCity: venue.city,
      venueCountry: venue.countryCode,
      competitionCountry: competition.countryCode,
      homeCountry: homeTeam.countryCode,
      summary: footballFixture.summary,
    })
    .from(event)
    .leftJoin(venue, eq(venue.id, event.venueId))
    .leftJoin(competition, eq(competition.id, event.competitionId))
    .leftJoin(homeLink, and(eq(homeLink.eventId, event.id), eq(homeLink.side, 'home')))
    .leftJoin(homeTeam, eq(homeTeam.id, homeLink.participantId))
    .leftJoin(footballFixture, eq(footballFixture.eventId, event.id))
    .where(eq(event.id, eventId))
    .limit(1);
  if (!head) throw new Error(`evento ${eventId} sumiu durante a montagem da timeline`);

  const teams = await eventTeams(db, eventId, assetsBaseUrl, customLogos, nameOptions);
  const player = alias(person, 'player');
  const assist = alias(person, 'assist');
  const playerPhoto = alias(asset, 'player_photo');
  const assistPhoto = alias(asset, 'assist_photo');
  const rows = await db
    .select({
      i: eventIncident,
      player: { id: player.id, name: player.name },
      playerPhoto: { key: playerPhoto.storageKey, url: playerPhoto.sourceUrl },
      assist: { id: assist.id, name: assist.name },
      assistPhoto: { key: assistPhoto.storageKey, url: assistPhoto.sourceUrl },
    })
    .from(eventIncident)
    .leftJoin(player, eq(player.id, eventIncident.personId))
    .leftJoin(playerPhoto, eq(playerPhoto.id, player.photoAssetId))
    .leftJoin(assist, eq(assist.id, eventIncident.assistPersonId))
    .leftJoin(assistPhoto, eq(assistPhoto.id, assist.photoAssetId))
    .where(eq(eventIncident.eventId, eventId))
    .orderBy(asc(eventIncident.sequence));

  const log = await db
    .select({
      from: eventStateLog.fromStatus,
      to: eventStateLog.toStatus,
      reason: eventStateLog.reason,
      payload: eventStateLog.payload,
      at: eventStateLog.occurredAt,
    })
    .from(eventStateLog)
    .where(eq(eventStateLog.eventId, eventId))
    .orderBy(asc(eventStateLog.occurredAt), asc(eventStateLog.id));

  // escalação: camisa, posição, foto e titular/reserva (só quando há lances para enriquecer)
  const lineup = new Map<string, LineupInfo>();
  if (rows.length) {
    const l = await buildLineups(db, ev, assetsBaseUrl);
    for (const t of l.lineups) {
      const lists = [
        { list: t.start_xi, role: 'starter' as const },
        { list: t.substitutes, role: 'sub' as const },
      ];
      for (const { list, role } of lists)
        for (const p of list)
          if (p.person.id)
            lineup.set(p.person.id, {
              number: p.number,
              position: p.position,
              photo: p.person.photo ?? null,
              role,
            });
    }
  }

  const summary = (head.summary ?? null) as {
    fixture?: { periods?: { first?: number | null; second?: number | null } };
  } | null;
  const unix = (v: number | null | undefined) => (typeof v === 'number' && v > 0 ? new Date(v * 1000) : null);
  const personRef = (
    p: { id: string | null; name: string | null } | null,
    photo: { key: string | null; url: string | null } | null,
    fallback: string | null | undefined,
  ): TimelinePerson | null => {
    if (p?.id && p.name) {
      const info = lineup.get(p.id);
      return {
        id: p.id,
        name: decodeEntities(p.name),
        photo: info?.photo ?? assetUrl(assetsBaseUrl, photo?.key ?? null, photo?.url ?? null),
        number: info?.number ?? null,
        position: info?.position ?? null,
      };
    }
    return fallback
      ? { id: null, name: decodeEntities(fallback), photo: null, number: null, position: null }
      : null;
  };
  const detailOf = (payload: unknown) => {
    const d = (payload as { statusDetail?: unknown } | null)?.statusDetail;
    return typeof d === 'string' ? d : null;
  };

  const narration = await loadNarrationOverrides(db);
  return buildTimelineDto({
    eventId,
    locale,
    narrationOverrides: narration.overrides,
    sport: ev.sport,
    status: head.status,
    statusDetail: head.statusDetail,
    clock: head.clock ? { minute: head.clock.minute ?? null, extra: head.clock.extra ?? null } : null,
    score: {
      home: head.score?.home ?? null,
      away: head.score?.away ?? null,
      extratime: head.score?.extratime ?? null,
      penalty: head.score?.penalty ?? null,
    },
    incidents: rows.map((r) => {
      const data = (r.i.data ?? {}) as IncidentData;
      const team = r.i.participantId ? teams.get(r.i.participantId) : undefined;
      const providerTeam = data.team?.name ? decodeEntities(data.team.name) : null;
      return {
        sequence: r.i.sequence,
        minute: r.i.minute,
        extra: r.i.extra,
        type: r.i.type,
        detail: r.i.detail,
        comments: typeof data.comments === 'string' ? data.comments : null,
        team: team ?? (providerTeam ? { id: null, name: providerTeam, side: null, logo: null } : null),
        player: personRef(r.player, r.playerPhoto, data.player?.name),
        assist: personRef(r.assist, r.assistPhoto, data.assist?.name),
        observedAt: uuidv7Time(r.i.id),
      };
    }),
    startsAt: head.startsAt,
    periods: {
      first: unix(summary?.fixture?.periods?.first),
      second: unix(summary?.fixture?.periods?.second),
    },
    stateLog: log.map((l) => ({
      from: l.from,
      to: l.to,
      reason: l.reason,
      statusDetail: detailOf(l.payload),
      at: l.at,
    })),
    teams: [...teams.values()],
    lineupRole: (id) => (id ? (lineup.get(id)?.role ?? null) : null),
    venueTimezone: venueTimezone(
      [head.venueCountry, head.homeCountry, head.competitionCountry],
      head.venueCity,
    ),
    lastValidAt: head.lastValidAt,
    isStale: head.isStale,
    now,
  });
}

interface ApiRef {
  id?: number | null;
  name?: string | null;
  photo?: string | null;
}
interface LineupItem {
  team?: ApiRef;
  formation?: string | null;
  coach?: ApiRef | null;
  startXI?: { player?: ApiRef & { number?: number | null; pos?: string | null; grid?: string | null } }[];
  substitutes?: { player?: ApiRef & { number?: number | null; pos?: string | null; grid?: string | null } }[];
}
interface StatisticsItem {
  team?: ApiRef;
  statistics?: { type?: string; value?: number | string | null }[];
}
interface PlayersItem {
  team?: ApiRef;
  players?: { player?: ApiRef; statistics?: Record<string, unknown>[] }[];
}

/**
 * Resolve IDs do fornecedor (times, jogadores e técnicos) para os nossos, com nome e foto das pessoas.
 * Técnicos têm espaço de ids próprio na api-sports: no core levam o prefixo `coach:` (`coachPersonId`).
 */
async function resolveProviderRefs(
  db: Database,
  sport: string,
  teamIds: number[],
  playerIds: number[],
  assetsBaseUrl: string | undefined,
  coachIds: number[] = [],
) {
  const lookup = async (entityType: string, ids: (number | string)[]) => {
    if (!ids.length) return new Map<string, string>();
    const rows = await db
      .select({ providerId: providerMap.providerId, entityId: providerMap.entityId })
      .from(providerMap)
      .where(
        and(
          eq(providerMap.provider, PROVIDER),
          eq(providerMap.sport, sport),
          eq(providerMap.entityType, entityType),
          inArray(providerMap.providerId, [...new Set(ids)].map(String)),
        ),
      );
    return new Map(rows.map((r) => [r.providerId, r.entityId]));
  };
  const teams = await lookup('participant', teamIds);
  const persons = await lookup('person', [...playerIds, ...coachIds.map(coachPersonId)]);
  const personIdsOurs = [...new Set(persons.values())];
  const personRows = personIdsOurs.length
    ? await db
        .select({ id: person.id, name: person.name, key: asset.storageKey, url: asset.sourceUrl })
        .from(person)
        .leftJoin(asset, eq(asset.id, person.photoAssetId))
        .where(inArray(person.id, personIdsOurs))
    : [];
  const personInfo = new Map(
    personRows.map((p) => [p.id, { name: p.name, photo: assetUrl(assetsBaseUrl, p.key, p.url) }]),
  );
  const personRef = (
    ref: ApiRef | null | undefined,
    providerId: (id: number) => string,
  ): PersonRef | null => {
    if (!ref?.name && ref?.id == null) return null;
    const ours = ref?.id != null ? persons.get(providerId(ref.id)) : undefined;
    const info = ours ? personInfo.get(ours) : undefined;
    return {
      id: ours ?? null,
      // nome do fornecedor às vezes vem com entidade HTML ("N&amp;apos;Guessan", #2444)
      name: decodeEntities(info?.name ?? ref?.name ?? ''),
      photo: info?.photo ?? ref?.photo ?? null,
    };
  };
  return {
    team: (ref: ApiRef | undefined) => (ref?.id != null ? (teams.get(String(ref.id)) ?? null) : null),
    person: (ref: ApiRef | null | undefined) => personRef(ref, String),
    coach: (ref: ApiRef | null | undefined) => personRef(ref, coachPersonId),
  };
}

async function fixtureDetail(db: Database, eventId: string) {
  const [row] = await db
    .select({ detail: footballFixture.detail })
    .from(footballFixture)
    .where(eq(footballFixture.eventId, eventId))
    .limit(1);
  return (row?.detail ?? null) as {
    lineups?: LineupItem[];
    statistics?: StatisticsItem[];
    players?: PlayersItem[];
  } | null;
}

function teamRefFrom(ourId: string | null, ref: ApiRef | undefined, teams: Map<string, TeamRef>): TeamRef {
  const known = ourId ? teams.get(ourId) : undefined;
  return known ?? { id: ourId, name: ref?.name ? decodeEntities(ref.name) : null, side: null, logo: null };
}

/** Escalações a partir do detalhe da partida (`core.football_fixture.detail.lineups`). */
export async function buildLineups(
  db: Database,
  ev: { id: string; sport: string },
  assetsBaseUrl: string | undefined,
  customLogos = false,
  nameOptions?: TeamNameOptions,
): Promise<EventLineups> {
  const box = await eventBoxScore(db, ev);
  if (box) return boxScoreLineups(db, ev, box, assetsBaseUrl, customLogos, nameOptions);
  const detail = sportHas(ev.sport, 'fixture_detail') ? await fixtureDetail(db, ev.id) : null;
  const lineups = Array.isArray(detail?.lineups) ? detail.lineups : [];
  if (!lineups.length) return { event_id: ev.id, available: false, lineups: [] };
  const teams = await eventTeams(db, ev.id, assetsBaseUrl, customLogos, nameOptions);
  const players = lineups.flatMap((l) => [...(l.startXI ?? []), ...(l.substitutes ?? [])]);
  const refs = await resolveProviderRefs(
    db,
    ev.sport,
    lineups.map((l) => l.team?.id).filter((x): x is number => typeof x === 'number'),
    players.map((p) => p.player?.id).filter((x): x is number => typeof x === 'number'),
    assetsBaseUrl,
    lineups.map((l) => l.coach?.id).filter((x): x is number => typeof x === 'number'),
  );
  const player = (p: NonNullable<LineupItem['startXI']>[number]) => ({
    person: refs.person(p.player) ?? { id: null, name: '' },
    number: p.player?.number ?? null,
    position: p.player?.pos ?? null,
    grid: p.player?.grid ?? null,
  });
  return {
    event_id: ev.id,
    available: true,
    lineups: lineups
      .map((l) => ({
        team: teamRefFrom(refs.team(l.team), l.team, teams),
        formation: l.formation ?? null,
        coach: refs.coach(l.coach),
        start_xi: (l.startXI ?? []).map(player),
        substitutes: (l.substitutes ?? []).map(player),
      }))
      .sort((a, b) => sideRank(a.team.side) - sideRank(b.team.side)),
  };
}

const sideRank = (s: string | null) => (s === 'home' ? 0 : s === 'away' ? 1 : 2);

/**
 * Estatísticas por time e por jogador (`detail.statistics` e `detail.players`). As de time ganham código
 * estável, rótulo no locale e valor numérico (`teamStatistics`), mantendo `type` e `value` crus.
 */
export async function buildStats(
  db: Database,
  ev: { id: string; sport: string },
  assetsBaseUrl: string | undefined,
  locale: string,
  customLogos = false,
  nameOptions?: TeamNameOptions,
): Promise<EventStats> {
  const box = await eventBoxScore(db, ev);
  if (box) return boxScoreStats(db, ev, box, assetsBaseUrl, locale, customLogos, nameOptions);
  const detail = sportHas(ev.sport, 'fixture_detail') ? await fixtureDetail(db, ev.id) : null;
  const statistics = Array.isArray(detail?.statistics) ? detail.statistics : [];
  const players = Array.isArray(detail?.players) ? detail.players : [];
  if (!statistics.length && !players.length)
    return { event_id: ev.id, available: false, teams: [], players: [] };
  const teams = await eventTeams(db, ev.id, assetsBaseUrl, customLogos, nameOptions);
  const refs = await resolveProviderRefs(
    db,
    ev.sport,
    [...statistics, ...players].map((t) => t.team?.id).filter((x): x is number => typeof x === 'number'),
    players
      .flatMap((t) => (t.players ?? []).map((p) => p.player?.id))
      .filter((x): x is number => typeof x === 'number'),
    assetsBaseUrl,
  );
  return {
    event_id: ev.id,
    available: true,
    teams: statistics
      .map((t) => ({
        team: teamRefFrom(refs.team(t.team), t.team, teams),
        statistics: teamStatistics(t.statistics, locale),
      }))
      .sort((a, b) => sideRank(a.team.side) - sideRank(b.team.side)),
    players: players
      .map((t) => ({
        team: teamRefFrom(refs.team(t.team), t.team, teams),
        players: (t.players ?? []).map((p) => ({
          person: refs.person(p.player) ?? { id: null, name: '' },
          statistics: (p.statistics?.[0] ?? {}) as Record<string, unknown>,
        })),
      }))
      .sort((a, b) => sideRank(a.team.side) - sideRank(b.team.side)),
  };
}

// ─── box score (basquete; NBA primeiro, #2705) ───────────────────────────────────────────────────

/** Esportes cujo box score mora em `core.sport_event_detail.detail.box_score`. */
export const BOX_SCORE_SPORTS: ReadonlySet<string> = new Set(['nba']);

async function eventBoxScore(db: Database, ev: { id: string; sport: string }): Promise<BoxScore | null> {
  if (!BOX_SCORE_SPORTS.has(ev.sport)) return null;
  const [row] = await db
    .select({ detail: sportEventDetail.detail })
    .from(sportEventDetail)
    .where(eq(sportEventDetail.eventId, ev.id))
    .limit(1);
  return readBoxScore(row?.detail);
}

const toRef = (r: { id: number | null; name: string | null }): ApiRef => ({ id: r.id, name: r.name });

async function boxScoreRefs(
  db: Database,
  ev: { id: string; sport: string },
  box: BoxScore,
  assetsBaseUrl: string | undefined,
) {
  return resolveProviderRefs(
    db,
    ev.sport,
    box.teams.map((t) => t.team.id).filter((x): x is number => typeof x === 'number'),
    box.teams
      .flatMap((t) => t.players.map((p) => p.player.id))
      .filter((x): x is number => typeof x === 'number'),
    assetsBaseUrl,
  );
}

const pct = (made: number | undefined, attempted: number | undefined) =>
  made != null && attempted ? Math.round((made / attempted) * 1000) / 10 : null;

/** Totais do time somados dos jogadores (`source: derived`), com os aproveitamentos calculados. */
export function boxScoreTeamStatistics(players: readonly BoxScorePlayer[], locale: string): TeamStatistic[] {
  const totals = boxScoreTeamTotals(players);
  const derived: [TeamStatisticCode, number | null][] = [
    ['points', totals.points ?? null],
    ['field_goals_made', totals.field_goals_made ?? null],
    ['field_goals_attempted', totals.field_goals_attempted ?? null],
    ['field_goal_pct', pct(totals.field_goals_made, totals.field_goals_attempted)],
    ['three_pointers_made', totals.three_pointers_made ?? null],
    ['three_pointers_attempted', totals.three_pointers_attempted ?? null],
    ['three_point_pct', pct(totals.three_pointers_made, totals.three_pointers_attempted)],
    ['free_throws_made', totals.free_throws_made ?? null],
    ['free_throws_attempted', totals.free_throws_attempted ?? null],
    ['free_throw_pct', pct(totals.free_throws_made, totals.free_throws_attempted)],
    ['rebounds_offensive', totals.rebounds_offensive ?? null],
    ['rebounds_defensive', totals.rebounds_defensive ?? null],
    ['rebounds_total', totals.rebounds_total ?? null],
    ['assists', totals.assists ?? null],
    ['steals', totals.steals ?? null],
    ['blocks', totals.blocks ?? null],
    ['turnovers', totals.turnovers ?? null],
    ['fouls', totals.fouls ?? null],
  ];
  return derived
    .filter((d): d is [TeamStatisticCode, number] => d[1] != null)
    .map(([code, value]) => ({
      type: code,
      value,
      code,
      label: pickText(TEAM_STATISTIC_LABELS[code], locale, code)!,
      numeric: value,
      source: 'derived' as const,
    }));
}

async function boxScoreStats(
  db: Database,
  ev: { id: string; sport: string },
  box: BoxScore,
  assetsBaseUrl: string | undefined,
  locale: string,
  customLogos: boolean,
  nameOptions: TeamNameOptions | undefined,
): Promise<EventStats> {
  const teams = await eventTeams(db, ev.id, assetsBaseUrl, customLogos, nameOptions);
  const refs = await boxScoreRefs(db, ev, box, assetsBaseUrl);
  const teamOf = (t: BoxScore['teams'][number]) =>
    teamRefFrom(refs.team(toRef(t.team)), toRef(t.team), teams);
  return {
    event_id: ev.id,
    available: true,
    teams: box.teams
      .map((t) => ({ team: teamOf(t), statistics: boxScoreTeamStatistics(t.players, locale) }))
      .sort((a, b) => sideRank(a.team.side) - sideRank(b.team.side)),
    players: box.teams
      .map((t) => ({
        team: teamOf(t),
        players: t.players.map((p) => ({
          person: refs.person(toRef(p.player)) ?? { id: null, name: '' },
          statistics: {
            ...p.stats,
            // time sem titular identificado: o campo não vem (não se sabe quem foi banco)
            ...(startersKnown(t) ? { starter: p.starter } : {}),
            ...(p.position ? { position: p.position } : {}),
            ...(p.comment ? { comment: p.comment } : {}),
          } as Record<string, unknown>,
        })),
      }))
      .sort((a, b) => sideRank(a.team.side) - sideRank(b.team.side)),
  };
}

/** Escalação só com os titulares dos dois times: com um só, os do outro sairiam como banco. */
export const boxScoreLineupsAvailable = (box: Pick<BoxScore, 'teams'>): boolean =>
  box.teams.length > 0 && box.teams.every(startersKnown);

/** Titulares e banco do box score; sem os titulares de todos os times, a escalação não está disponível. */
async function boxScoreLineups(
  db: Database,
  ev: { id: string; sport: string },
  box: BoxScore,
  assetsBaseUrl: string | undefined,
  customLogos: boolean,
  nameOptions: TeamNameOptions | undefined,
): Promise<EventLineups> {
  if (!boxScoreLineupsAvailable(box)) return { event_id: ev.id, available: false, lineups: [] };
  const teams = await eventTeams(db, ev.id, assetsBaseUrl, customLogos, nameOptions);
  const refs = await boxScoreRefs(db, ev, box, assetsBaseUrl);
  const player = (p: BoxScorePlayer) => ({
    person: refs.person(toRef(p.player)) ?? { id: null, name: '' },
    number: null,
    position: p.position,
    grid: null,
  });
  return {
    event_id: ev.id,
    available: true,
    lineups: box.teams
      .map((t) => ({
        team: teamRefFrom(refs.team(toRef(t.team)), toRef(t.team), teams),
        formation: null,
        coach: null,
        start_xi: t.players.filter((p) => p.starter).map(player),
        // banco: só quem entrou em quadra (sem minutos = não jogou, "DNP")
        substitutes: t.players.filter((p) => !p.starter && (p.stats.minutes ?? 0) > 0).map(player),
      }))
      .sort((a, b) => sideRank(a.team.side) - sideRank(b.team.side)),
  };
}
