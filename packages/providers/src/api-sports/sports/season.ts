/**
 * Temporada dos esportes além do futebol (#2704): campanha do time, elenco e números do jogador. O que o fornecedor
 * não manda fica nulo ou fora do objeto, nunca zero.
 */
import type {
  HomeAwayTotal,
  NormalizedPersonSeasonStat,
  NormalizedTeamSeasonStat,
  SeasonRef,
  TeamSeasonStatsDetail,
  TeamSeasonTotal,
} from '../../model.js';
import { nbaBoxScorePlayer, num, obj, str, type Obj } from './box-score.js';

const int = (v: unknown): number | null => {
  const n = num(v);
  return n == null ? null : Math.round(n);
};
/** "2,903" → 2903; "-1" → -1. */
const count = (v: unknown): number | null => num(typeof v === 'string' ? v.replace(/,/g, '') : v);
const round1 = (n: number) => Math.round(n * 10) / 10;

const NONE: HomeAwayTotal = { home: null, away: null, total: null };

/** Agregado sem os blocos que só o futebol tem. */
function emptyDetail(): TeamSeasonStatsDetail {
  return {
    record: { played: NONE, won: NONE, drawn: NONE, lost: NONE },
    goals: {
      scored: NONE,
      conceded: NONE,
      scored_average: NONE,
      conceded_average: NONE,
      scored_by_minute: [],
      conceded_by_minute: [],
      scored_lines: [],
      conceded_lines: [],
    },
    clean_sheets: NONE,
    failed_to_score: NONE,
    streaks: { wins: null, draws: null, losses: null },
    biggest: {
      win: { home: null, away: null },
      loss: { home: null, away: null },
      scored: { home: null, away: null },
      conceded: { home: null, away: null },
    },
    penalties: { scored: null, missed: null, total: null },
    formations: [],
    cards: { yellow_by_minute: [], red_by_minute: [] },
  };
}

function stat(
  participantId: string,
  season: SeasonRef,
  stats: TeamSeasonStatsDetail,
): NormalizedTeamSeasonStat {
  return {
    participantId,
    season,
    played: stats.record.played.total,
    won: stats.record.won.total,
    drawn: stats.record.drawn.total,
    lost: stats.record.lost.total,
    goalsFor: stats.goals.scored.total,
    goalsAgainst: stats.goals.conceded.total,
    cleanSheets: null,
    failedToScore: null,
    form: null,
    stats,
  };
}

/** Basquete, beisebol, handebol, hóquei, rúgbi e vôlei: `{games, points|goals}`; no vôlei os `goals` são sets. */
export function classicTeamSeason(
  raw: Obj,
  participantId: string,
  season: SeasonRef,
): NormalizedTeamSeasonStat | null {
  const games = obj(raw.games);
  const score = Object.keys(obj(raw.points)).length ? obj(raw.points) : obj(raw.goals);
  const ha = (v: unknown, parse: (x: unknown) => number | null = int): HomeAwayTotal => {
    const o = obj(v);
    return { home: parse(o.home), away: parse(o.away), total: parse(o.all) };
  };
  const outcome = (v: unknown): HomeAwayTotal => {
    const o = obj(v);
    return { home: int(obj(o.home).total), away: int(obj(o.away).total), total: int(obj(o.all).total) };
  };
  const played = ha(games.played);
  // time sem jogo na temporada vem todo zerado: não há campanha para mostrar
  if (!played.total) return null;
  const detail = emptyDetail();
  detail.record = {
    played,
    won: outcome(games.wins),
    drawn: outcome(games.draws),
    lost: outcome(games.loses),
  };
  detail.goals.scored = ha(obj(score.for).total);
  detail.goals.conceded = ha(obj(score.against).total);
  detail.goals.scored_average = ha(obj(score.for).average, num);
  detail.goals.conceded_average = ha(obj(score.against).average, num);
  return stat(participantId, season, detail);
}

function totalsSeason(
  participantId: string,
  season: SeasonRef,
  played: number | null,
  totals: Record<string, TeamSeasonTotal | null>,
): NormalizedTeamSeasonStat | null {
  if (!played) return null;
  const detail = emptyDetail();
  detail.record.played = { home: null, away: null, total: played };
  detail.totals = Object.fromEntries(
    Object.entries(totals).filter((e): e is [string, TeamSeasonTotal] => e[1] != null),
  );
  return stat(participantId, season, detail);
}

const NBA_TOTALS = {
  points: 'points',
  field_goals_made: 'fgm',
  field_goals_attempted: 'fga',
  three_pointers_made: 'tpm',
  three_pointers_attempted: 'tpa',
  free_throws_made: 'ftm',
  free_throws_attempted: 'fta',
  rebounds_offensive: 'offReb',
  rebounds_defensive: 'defReb',
  rebounds_total: 'totReb',
  assists: 'assists',
  steals: 'steals',
  blocks: 'blocks',
  turnovers: 'turnovers',
  fouls: 'pFouls',
} as const;

/** NBA: totais da temporada, sem vitórias nem casa/fora. Os percentuais do fornecedor não fecham e ficam de fora. */
export function nbaTeamSeason(
  raw: Obj,
  participantId: string,
  season: SeasonRef,
): NormalizedTeamSeasonStat | null {
  const games = int(raw.games);
  return totalsSeason(
    participantId,
    season,
    games,
    Object.fromEntries(
      Object.entries(NBA_TOTALS).map(([code, field]) => {
        const total = num(raw[field]);
        return [code, total == null || !games ? null : { total, average: round1(total / games) }];
      }),
    ),
  );
}

export function aflTeamSeason(
  raw: Obj,
  participantId: string,
  season: SeasonRef,
): NormalizedTeamSeasonStat | null {
  const s = obj(raw.statistics);
  const at = (v: unknown): TeamSeasonTotal | null => {
    const total = num(obj(v).total);
    return total == null ? null : { total, average: num(obj(v).average) };
  };
  return totalsSeason(participantId, season, int(obj(s.games).played), {
    goals: at(obj(s.scoring).goals),
    behinds: at(obj(s.scoring).behinds),
    assists: at(obj(s.scoring).assists),
    disposals: at(obj(s.disposals).disposals),
    kicks: at(obj(s.disposals).kicks),
    handballs: at(obj(s.disposals).handballs),
    free_kicks: at(obj(s.disposals).free_kicks),
    marks: at(s.marks),
    tackles: at(obj(s.defence).tackles),
    hitouts: at(obj(s.stoppages).hitouts),
    clearances: at(obj(s.stoppages).clearances),
  });
}

// ─── jogador na temporada ────────────────────────────────────────────────────────────────────────

/** Estatística da temporada por grupo do futebol americano → os mesmos códigos do jogo. */
const NFL_SEASON_STATS: Readonly<Record<string, string>> = {
  'passing|passing attempts': 'pass_attempts',
  'passing|completions': 'pass_completions',
  'passing|yards': 'passing_yards',
  'passing|longest pass': 'longest_pass',
  'passing|passing touchdowns': 'passing_touchdowns',
  'passing|interceptions': 'interceptions_thrown',
  'passing|sacks': 'times_sacked',
  'passing|sacked yards lost': 'sack_yards_lost',
  'passing|quaterback rating': 'passer_rating',
  'rushing|rushing attempts': 'rushing_attempts',
  'rushing|yards': 'rushing_yards',
  'rushing|longest rush': 'longest_rush',
  'rushing|rushing touchdowns': 'rushing_touchdowns',
  'rushing|rushing first downs': 'rushing_first_downs',
  'receiving|receptions': 'receptions',
  'receiving|receiving targets': 'targets',
  'receiving|receiving yards': 'receiving_yards',
  'receiving|receiving touchdowns': 'receiving_touchdowns',
  'receiving|longest reception': 'longest_reception',
  'receiving|yards after catch': 'yards_after_catch',
  'receiving|receiving first downs': 'receiving_first_downs',
  'defense|total tackles': 'tackles',
  'defense|unassisted tackles': 'solo_tackles',
  'defense|sacks': 'sacks',
  'defense|tackles for loss': 'tackles_for_loss',
  'defense|passes defended': 'passes_defended',
  'defense|interceptions': 'interceptions',
  'defense|intercepted returned yards': 'interception_yards',
  'defense|interceptions returned for touchdowns': 'interception_touchdowns',
  'defense|forced fumbles': 'forced_fumbles',
  'defense|fumbles recovered': 'fumbles_recovered',
  'defense|blocked kicks': 'blocked_kicks',
  'returning|kickoff returned attempts': 'kick_returns',
  'returning|kickoff return yards': 'kick_return_yards',
  'returning|kickoff return touchdows': 'kick_return_touchdowns',
  'returning|punts returned': 'punt_returns',
  'returning|yards returned on punts': 'punt_return_yards',
  'returning|punt return touchdowns': 'punt_return_touchdowns',
  'kicking|field goals made': 'field_goals_made',
  'kicking|field goals attempts': 'field_goals_attempted',
  'kicking|longest goal made': 'longest_field_goal',
  'kicking|extra points made': 'extra_points_made',
  'kicking|extra points attempts': 'extra_points_attempted',
  'punting|punts': 'punts',
  'punting|gross punt yards': 'punt_yards',
  'punting|longest punt': 'longest_punt',
  'punting|inside 20 yards punt': 'punts_inside_20',
  'scoring|total touchdowns': 'touchdowns',
  'scoring|two point conversions': 'two_point_conversions',
  'scoring|total points': 'points',
};

function personStat(
  personId: string,
  participantId: string,
  season: SeasonRef,
  values: Pick<NormalizedPersonSeasonStat, 'appearances' | 'minutes'>,
  statistics: Record<string, number>,
): NormalizedPersonSeasonStat {
  return {
    personId,
    participantId,
    season,
    position: null,
    number: null,
    captain: null,
    ...values,
    lineups: null,
    rating: null,
    goals: null,
    assists: null,
    conceded: null,
    saves: null,
    yellowCards: null,
    redCards: null,
    stats: { statistics },
  };
}

/** `groups[]` de um jogador num time → códigos; null quando nada foi reconhecido. */
export function nflPlayerSeason(
  groups: unknown,
  personId: string,
  participantId: string,
  season: SeasonRef,
): NormalizedPersonSeasonStat | null {
  const statistics: Record<string, number> = {};
  for (const g of (Array.isArray(groups) ? groups : []).map(obj))
    for (const s of (Array.isArray(g.statistics) ? g.statistics : []).map(obj)) {
      const code = NFL_SEASON_STATS[`${str(g.name)}|${str(s.name)}`.toLowerCase()];
      const value = count(s.value);
      if (code && value != null) statistics[code] = value;
    }
  if (!Object.keys(statistics).length) return null;
  return personStat(personId, participantId, season, { appearances: null, minutes: null }, statistics);
}

export interface NbaPlayerSeason {
  personId: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  stat: NormalizedPersonSeasonStat;
}

/**
 * NBA `players/statistics?team&season`: uma linha por jogo. Somamos os jogos em que o jogador entrou; a lista do
 * fornecedor inclui pré-temporada e playoffs.
 */
export function nbaPlayerSeasons(
  items: readonly unknown[],
  participantId: string,
  season: SeasonRef,
): NbaPlayerSeason[] {
  const byPlayer = new Map<string, { raw: Obj; games: Set<string>; sums: Record<string, number> }>();
  for (const item of items) {
    const raw = obj(item);
    const line = nbaBoxScorePlayer(raw);
    const game = str(obj(raw.game).id);
    const team = str(obj(raw.team).id);
    if (line?.player.id == null || !game || (team && team !== participantId)) continue;
    if (!((line.stats.minutes ?? 0) > 0)) continue;
    const key = String(line.player.id);
    const entry = byPlayer.get(key) ?? { raw: obj(raw.player), games: new Set<string>(), sums: {} };
    byPlayer.set(key, entry);
    if (entry.games.has(game)) continue;
    entry.games.add(game);
    for (const [code, value] of Object.entries(line.stats))
      if (value != null) entry.sums[code] = (entry.sums[code] ?? 0) + value;
  }
  return [...byPlayer].map(([personId, { raw, games, sums }]) => {
    const { minutes = 0, ...statistics } = sums;
    const firstName = str(raw.firstname);
    const lastName = str(raw.lastname);
    return {
      personId,
      name: [firstName, lastName].filter(Boolean).join(' ') || null,
      firstName,
      lastName,
      stat: personStat(
        personId,
        participantId,
        season,
        { appearances: games.size, minutes: Math.round(minutes) },
        statistics,
      ),
    };
  });
}

// ─── elenco ──────────────────────────────────────────────────────────────────────────────────────

/** `6' 2"` (e o `5' 7'` do MMA) → centímetros. */
export function feetToCm(v: unknown): number | null {
  const m = /^(\d+)'\s*(?:(\d+(?:\.\d+)?)\s*["']*)?$/.exec(str(v) ?? '');
  return m ? Math.round((Number(m[1]) * 12 + Number(m[2] ?? 0)) * 2.54) : null;
}

/** `233 lbs` → quilos. */
export function poundsToKg(v: unknown): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*lbs?$/i.exec(str(v) ?? '');
  return m ? Math.round(Number(m[1]) * 0.45359237) : null;
}
