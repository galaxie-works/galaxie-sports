/**
 * Estatística por jogo dos esportes além da NBA e do futebol, e a linha de time da NBA (#2706, #2707, #2708, #2710,
 * #2716), em códigos estáveis. Mora em `core.sport_event_detail.detail`, somada ao espelho do jogo como os quartos da
 * AFL: `box_score` (jogadores, ver box-score.ts) e `team_stats` (times; no MMA, os dois lutadores).
 *
 * Formatos conferidos em respostas reais de 18/12/2026 (test/fixtures/api-sports/<esporte>). O que o fornecedor manda
 * trocado ou sem sentido fica de fora: no futebol americano, `yards_per_play` e `total_drives` vêm um no lugar do outro.
 */
import type { TeamStatisticCode } from '../football/statistics.js';
import {
  num,
  obj,
  providerId,
  str,
  type BoxScore,
  type BoxScorePlayer,
  type BoxScoreTeam,
} from './box-score.js';

type Stats = Partial<Record<TeamStatisticCode, number>>;
type Supplement = (gameId: string) => { detail: Record<string, unknown> | null };
type Params = Record<string, string>;

export interface GameTeamStats {
  teams: {
    team: { id: number | null; name: string | null };
    /** Tempos (`possession_time`, `control_time`) em segundos. */
    stats: Stats;
  }[];
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** "36:58" → 2218 segundos. */
const seconds = (v: unknown): number | null => {
  const m = /^(\d+):(\d{2})$/.exec(str(v) ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** "17/23", "3-12" → [17, 23]. */
const split = (v: unknown): [number | null, number | null] => {
  const m = /^(\d+)\s*[/-]\s*(\d+)$/.exec(str(v) ?? '');
  return m ? [Number(m[1]), Number(m[2])] : [null, null];
};
/** "2,903" → 2903. */
const count = (v: unknown): number | null => num(typeof v === 'string' ? v.replace(/,(?=\d{3}\b)/g, '') : v);

/** Só os códigos com número: ausente não vira zero. */
function known<K extends string>(values: Partial<Record<K, number | null>>): Partial<Record<K, number>> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v != null)) as Partial<
    Record<K, number>
  >;
}

const refOf = (t: unknown) => ({ id: providerId(obj(t).id), name: str(obj(t).name) });
const refKey = (r: { id: number | null; name: string | null }) =>
  r.id == null ? `?${r.name ?? ''}` : String(r.id);

function addDetail(supplement: Supplement, game: string, part: Record<string, unknown>): void {
  const s = supplement(game);
  s.detail = { ...(s.detail ?? {}), ...part };
}

/** Linhas de time → um `team_stats` por jogo. */
function putTeams(
  supplement: Supplement,
  rows: { game: string | null; team: unknown; stats: Stats }[],
): void {
  const byGame = new Map<string, GameTeamStats['teams']>();
  for (const r of rows) {
    if (!r.game || !Object.keys(r.stats).length) continue;
    byGame.set(r.game, [...(byGame.get(r.game) ?? []), { team: refOf(r.team), stats: r.stats }]);
  }
  for (const [game, teams] of byGame) addDetail(supplement, game, { team_stats: { teams } });
}

interface PlayerRow {
  game: string | null;
  team: unknown;
  player: BoxScorePlayer;
}

/** Linhas de jogador → um `box_score` por jogo. */
function putPlayers(supplement: Supplement, rows: PlayerRow[]): void {
  const byGame = new Map<string, Map<string, BoxScoreTeam>>();
  for (const r of rows) {
    if (!r.game) continue;
    const teams = byGame.get(r.game) ?? new Map<string, BoxScoreTeam>();
    byGame.set(r.game, teams);
    const ref = refOf(r.team);
    const team = teams.get(refKey(ref)) ?? { team: ref, players: [] };
    team.players.push(r.player);
    teams.set(refKey(ref), team);
  }
  for (const [game, teams] of byGame) {
    const box: BoxScore = { source: 'players', teams: [...teams.values()] };
    addDetail(supplement, game, { box_score: box });
  }
}

// ─── basquete ────────────────────────────────────────────────────────────────────────────────────

const shots = (v: unknown) => ({ made: num(obj(v).total), attempted: num(obj(v).attempts) });
const pct = (made: number | null, attempted: number | null) =>
  made != null && attempted ? Math.round((made / attempted) * 1000) / 10 : null;

/**
 * `games/statistics/teams`: uma linha por time. O aproveitamento vem arredondado; aqui é recalculado com uma casa.
 * Não traz pontos, e derivá-los dos arremessos erra: no jogo da fixture, a linha do Pacers tem uma cesta a menos que a
 * da NBA (28 × 29) e daria 89 em vez de 91. Os pontos saem da soma dos jogadores, que fecha com o placar.
 */
function basketballTeams(items: unknown[], supplement: Supplement, params: Params): void {
  putTeams(
    supplement,
    items.map((raw) => {
      const r = obj(raw);
      const fg = shots(r.field_goals);
      const tp = shots(r.threepoint_goals);
      const ft = shots(r.freethrows_goals);
      const reb = obj(r.rebounds);
      return {
        game: str(obj(r.game).id) ?? str(params.id),
        team: r.team,
        stats: known<TeamStatisticCode>({
          field_goals_made: fg.made,
          field_goals_attempted: fg.attempted,
          field_goal_pct: pct(fg.made, fg.attempted),
          three_pointers_made: tp.made,
          three_pointers_attempted: tp.attempted,
          three_point_pct: pct(tp.made, tp.attempted),
          free_throws_made: ft.made,
          free_throws_attempted: ft.attempted,
          free_throw_pct: pct(ft.made, ft.attempted),
          rebounds_offensive: num(reb.offence),
          rebounds_defensive: num(reb.defense),
          rebounds_total: num(reb.total),
          assists: num(r.assists),
          steals: num(r.steals),
          blocks: num(r.blocks),
          turnovers: num(r.turnovers),
          fouls: num(r.personal_fouls),
        }),
      };
    }),
  );
}

/** `games/statistics/players`: o titular vem marcado (`type: starters`); não há roubos, tocos nem erros. */
function basketballPlayers(items: unknown[], supplement: Supplement, params: Params): void {
  const rows: PlayerRow[] = [];
  for (const r of items.map(obj)) {
    const player = refOf(r.player);
    if (player.id == null && !player.name) continue;
    const fg = shots(r.field_goals);
    const tp = shots(r.threepoint_goals);
    const ft = shots(r.freethrows_goals);
    rows.push({
      game: str(obj(r.game).id) ?? str(params.id),
      team: r.team,
      player: {
        player,
        starter: str(r.type) === 'starters',
        position: null,
        comment: null,
        stats: known({
          minutes: num(r.minutes),
          points: num(r.points),
          field_goals_made: fg.made,
          field_goals_attempted: fg.attempted,
          three_pointers_made: tp.made,
          three_pointers_attempted: tp.attempted,
          free_throws_made: ft.made,
          free_throws_attempted: ft.attempted,
          rebounds_total: num(obj(r.rebounds).total),
          assists: num(r.assists),
        }),
      },
    });
  }
  putPlayers(supplement, rows);
}

// ─── NBA ─────────────────────────────────────────────────────────────────────────────────────────

/** `games/statistics?id=`: a resposta não repete o jogo, ele vem do parâmetro. */
function nbaTeams(items: unknown[], supplement: Supplement, params: Params): void {
  putTeams(
    supplement,
    items.map((raw) => {
      const s = obj(arr(obj(raw).statistics)[0]);
      return {
        game: str(params.id),
        team: obj(raw).team,
        stats: known<TeamStatisticCode>({
          points: num(s.points),
          field_goals_made: num(s.fgm),
          field_goals_attempted: num(s.fga),
          field_goal_pct: num(s.fgp),
          three_pointers_made: num(s.tpm),
          three_pointers_attempted: num(s.tpa),
          three_point_pct: num(s.tpp),
          free_throws_made: num(s.ftm),
          free_throws_attempted: num(s.fta),
          free_throw_pct: num(s.ftp),
          rebounds_offensive: num(s.offReb),
          rebounds_defensive: num(s.defReb),
          rebounds_total: num(s.totReb),
          assists: num(s.assists),
          steals: num(s.steals),
          blocks: num(s.blocks),
          turnovers: num(s.turnovers),
          fouls: num(s.pFouls),
          fast_break_points: num(s.fastBreakPoints),
          points_in_paint: num(s.pointsInPaint),
          second_chance_points: num(s.secondChancePoints),
          points_off_turnovers: num(s.pointsOffTurnovers),
          biggest_lead: num(s.biggestLead),
          longest_run: num(s.longestRun),
        }),
      };
    }),
  );
}

// ─── futebol americano ───────────────────────────────────────────────────────────────────────────

/** `games/statistics/teams?id=`: o jogo vem do parâmetro. */
function nflTeams(items: unknown[], supplement: Supplement, params: Params): void {
  putTeams(
    supplement,
    items.map((raw) => {
      const s = obj(obj(raw).statistics);
      const g = (k: string) => obj(s[k]);
      const [thirdMade, thirdAttempted] = split(g('first_downs').third_down_efficiency);
      const [fourthMade, fourthAttempted] = split(g('first_downs').fourth_down_efficiency);
      const [completions, attempts] = split(g('passing').comp_att);
      const [penalties, penaltyYards] = split(g('penalties').total);
      const [redZoneMade, redZoneAttempted] = split(g('red_zone').made_att);
      return {
        game: str(params.id),
        team: obj(raw).team,
        stats: known<TeamStatisticCode>({
          first_downs: num(g('first_downs').total),
          third_downs_made: thirdMade,
          third_downs_attempted: thirdAttempted,
          fourth_downs_made: fourthMade,
          fourth_downs_attempted: fourthAttempted,
          plays_total: num(g('plays').total),
          yards_total: num(g('yards').total),
          passing_yards: num(g('passing').total),
          pass_completions: completions,
          pass_attempts: attempts,
          rushing_yards: num(g('rushings').total),
          rushing_attempts: num(g('rushings').attempts),
          red_zone_made: redZoneMade,
          red_zone_attempted: redZoneAttempted,
          penalties,
          penalty_yards: penaltyYards,
          turnovers: num(g('turnovers').total),
          interceptions: num(g('interceptions').total),
          fumbles_recovered: num(g('fumbles_recovered').total),
          sacks: num(g('sacks').total),
          // o fornecedor escreve "posession"
          possession_time: seconds(g('posession').total ?? g('possession').total),
        }),
      };
    }),
  );
}

/** Grupo e nome do fornecedor → código do jogador; valor composto ("17/22") vira dois códigos. */
const NFL_PLAYER_STATS: Readonly<Record<string, string | readonly [string, string]>> = {
  'passing|comp att': ['pass_completions', 'pass_attempts'],
  'passing|yards': 'passing_yards',
  'passing|passing touch downs': 'passing_touchdowns',
  'passing|interceptions': 'interceptions_thrown',
  'passing|sacks': ['times_sacked', 'sack_yards_lost'],
  'passing|rating': 'passer_rating',
  'rushing|total rushes': 'rushing_attempts',
  'rushing|yards': 'rushing_yards',
  'rushing|rushing touch downs': 'rushing_touchdowns',
  'rushing|longest rush': 'longest_rush',
  'receiving|targets': 'targets',
  'receiving|total receptions': 'receptions',
  'receiving|yards': 'receiving_yards',
  'receiving|receiving touch downs': 'receiving_touchdowns',
  'receiving|longest reception': 'longest_reception',
  'fumbles|total': 'fumbles',
  'fumbles|lost': 'fumbles_lost',
  'fumbles|rec': 'fumbles_recovered',
  'interceptions|total interceptions': 'interceptions',
  'interceptions|yards': 'interception_yards',
  'interceptions|intercepted touch downs': 'interception_touchdowns',
  'defensive|tackles': 'tackles',
  'defensive|unassisted tackles': 'solo_tackles',
  'defensive|sacks': 'sacks',
  'defensive|tfl': 'tackles_for_loss',
  'defensive|passes defended': 'passes_defended',
  'defensive|qb hts': 'qb_hits',
  'defensive|blocked kicks': 'blocked_kicks',
  'defensive|ff': 'forced_fumbles',
  'kick_returns|total': 'kick_returns',
  'kick_returns|yards': 'kick_return_yards',
  'punt_returns|total': 'punt_returns',
  'punt_returns|yards': 'punt_return_yards',
  'kicking|field goals': ['field_goals_made', 'field_goals_attempted'],
  'kicking|long': 'longest_field_goal',
  'kicking|extra point': ['extra_points_made', 'extra_points_attempted'],
  'kicking|points': 'kicking_points',
  'punting|total': 'punts',
  'punting|yards': 'punt_yards',
  'punting|in20': 'punts_inside_20',
  'punting|lg': 'longest_punt',
};

/** `games/statistics/players?id=`: os grupos (passe, corrida, defesa…) de um jogador viram uma linha só. */
function nflPlayers(items: unknown[], supplement: Supplement, params: Params): void {
  const rows: PlayerRow[] = [];
  for (const t of items.map(obj)) {
    const byPlayer = new Map<string, BoxScorePlayer>();
    for (const g of arr(t.groups).map(obj))
      for (const p of arr(g.players).map(obj)) {
        const ref = refOf(p.player);
        if (ref.id == null && !ref.name) continue;
        const player = byPlayer.get(refKey(ref)) ?? {
          player: ref,
          starter: false,
          position: null,
          comment: null,
          stats: {},
        };
        byPlayer.set(refKey(ref), player);
        for (const s of arr(p.statistics).map(obj)) {
          const code = NFL_PLAYER_STATS[`${str(g.name)}|${str(s.name)}`.toLowerCase()];
          if (!code) continue;
          if (typeof code === 'string') Object.assign(player.stats, known({ [code]: count(s.value) }));
          else {
            const [a, b] = split(s.value);
            Object.assign(player.stats, known({ [code[0]]: a, [code[1]]: b }));
          }
        }
      }
    for (const player of byPlayer.values()) rows.push({ game: str(params.id), team: t.team, player });
  }
  putPlayers(supplement, rows);
}

// ─── AFL ─────────────────────────────────────────────────────────────────────────────────────────

function aflTeams(items: unknown[], supplement: Supplement, params: Params): void {
  putTeams(
    supplement,
    items.map(obj).flatMap((r) =>
      arr(r.teams).map((raw) => {
        const s = obj(obj(raw).statistics);
        const g = (k: string) => obj(s[k]);
        return {
          game: str(obj(r.game).id) ?? str(params.id),
          team: obj(raw).team,
          stats: known<TeamStatisticCode>({
            goals: num(g('scoring').goals),
            behinds: num(g('scoring').behinds),
            assists: num(g('scoring').assists),
            disposals: num(g('disposals').disposals),
            kicks: num(g('disposals').kicks),
            handballs: num(g('disposals').handballs),
            marks: num(s.marks),
            tackles: num(g('defence').tackles),
            hitouts: num(g('stoppages').hitouts),
            clearances: num(g('stoppages').clearances),
            free_kicks: num(g('disposals').free_kicks),
          }),
        };
      }),
    ),
  );
}

/** A AFL manda só o ID e a camisa do jogador: o nome vem do elenco (`players`), na leitura da API. */
function aflPlayers(items: unknown[], supplement: Supplement, params: Params): void {
  const rows: PlayerRow[] = [];
  for (const r of items.map(obj))
    for (const t of arr(r.teams).map(obj))
      for (const p of arr(t.players).map(obj)) {
        const player = refOf(p.player);
        if (player.id == null) continue;
        rows.push({
          game: str(obj(r.game).id) ?? str(params.id),
          team: t.team,
          player: {
            player,
            number: num(obj(p.player).number),
            starter: false,
            position: null,
            comment: null,
            stats: known({
              goals: num(obj(p.goals).total),
              behinds: num(p.behinds),
              assists: num(obj(p.goals).assists),
              disposals: num(p.disposals),
              kicks: num(p.kicks),
              handballs: num(p.handballs),
              marks: num(p.marks),
              tackles: num(p.tackles),
              hitouts: num(p.hitouts),
              clearances: num(p.clearances),
              free_kicks_for: num(obj(p.free_kicks).for),
              free_kicks_against: num(obj(p.free_kicks).against),
            }),
          },
        });
      }
  putPlayers(supplement, rows);
}

// ─── MMA ─────────────────────────────────────────────────────────────────────────────────────────

const strikeSum = (v: unknown): number | null => {
  const parts = ['head', 'body', 'legs'].map((k) => num(obj(v)[k])).filter((n): n is number => n != null);
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
};

/** `fights/statistics/fighters`: o lutador é participante do evento, então vai no bloco de times. */
function mmaFighters(items: unknown[], supplement: Supplement, params: Params): void {
  putTeams(
    supplement,
    items.map(obj).map((r) => {
      const s = obj(r.strikes);
      return {
        game: str(obj(r.fight).id) ?? str(params.id),
        team: r.fighter,
        stats: known<TeamStatisticCode>({
          strikes_total: strikeSum(s.total),
          strikes_head: num(obj(s.total).head),
          strikes_body: num(obj(s.total).body),
          strikes_legs: num(obj(s.total).legs),
          strikes_power: strikeSum(s.power),
          takedowns_landed: num(obj(s.takedowns).landed),
          takedowns_attempted: num(obj(s.takedowns).attempt),
          submission_attempts: num(s.submissions),
          knockdowns: num(s.knockdowns),
          control_time: seconds(s.control_time),
        }),
      };
    }),
  );
}

type Normalizer = (items: unknown[], supplement: Supplement, params: Params) => void;

/** Esporte e endpoint → normalizador da estatística por jogo. */
export const GAME_STATS_NORMALIZERS: Readonly<Record<string, Readonly<Record<string, Normalizer>>>> = {
  nba: { '/games/statistics': nbaTeams },
  basketball: {
    '/games/statistics/teams': basketballTeams,
    '/games/statistics/players': basketballPlayers,
  },
  'american-football': {
    '/games/statistics/teams': nflTeams,
    '/games/statistics/players': nflPlayers,
  },
  afl: { '/games/statistics/teams': aflTeams, '/games/statistics/players': aflPlayers },
  mma: { '/fights/statistics/fighters': mmaFighters },
};

/** Lê o `detail.team_stats` gravado (tolerante: o jsonb pode vir de uma versão anterior). */
export function readGameTeamStats(detail: unknown): GameTeamStats | null {
  const t = obj(obj(detail).team_stats);
  return Array.isArray(t.teams) && t.teams.length ? (t as unknown as GameTeamStats) : null;
}
