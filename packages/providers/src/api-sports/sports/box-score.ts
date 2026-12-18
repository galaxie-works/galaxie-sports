/**
 * Box score de basquete (#2705): estatística de cada jogador num jogo encerrado, em códigos estáveis, guardada em
 * `core.sport_event_detail.detail.box_score` (o mesmo caminho dos quartos da AFL e do resultado do MMA). A API lê
 * daqui o `/v1/events/{id}/stats` (jogadores e o total de cada time) e o `/lineups` (titulares e banco).
 *
 * Fonte desta versão: NBA v2 `players/statistics?game=` (uma chamada por jogo, os dois times). A temporada do time
 * (`players/statistics?team&season`) traz as mesmas linhas, mas de um time só: não serve para o box score do jogo e
 * fica para a estatística de temporada (#2712).
 *
 * Titulares: a NBA v2 não os marca. `pos` vem nulo em quase todo jogo (106 de 109 de um time em 2024/25) e, quando
 * vem, é para quase o elenco inteiro. O que identifica os titulares é a ordem: os cinco primeiros de cada time. Conferido
 * em 18/12/2026 contra o `type: starters` da API de basquete, que cobre os mesmos jogos: 23 de 23 iguais.
 */
export type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export const obj = (v: unknown): Obj => (isObj(v) ? v : {});
export const str = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim() ? v.trim() : null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
};
/** Número de "34", 34, "+5", "-3" ou "34:12" (minutos:segundos → minutos com fração); o resto → null. */
export const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = str(v);
  if (!s) return null;
  const clock = /^(\d+):(\d{1,2})$/.exec(s);
  if (clock) return Number(clock[1]) + Math.round((Number(clock[2]) / 60) * 100) / 100;
  const n = Number(s.replace(/^\+/, ''));
  return Number.isFinite(n) ? n : null;
};

/** Estatísticas de jogador no box score, na ordem em que a API devolve. */
export const BASKETBALL_PLAYER_STAT_CODES = [
  'minutes',
  'points',
  'field_goals_made',
  'field_goals_attempted',
  'three_pointers_made',
  'three_pointers_attempted',
  'free_throws_made',
  'free_throws_attempted',
  'rebounds_offensive',
  'rebounds_defensive',
  'rebounds_total',
  'assists',
  'steals',
  'blocks',
  'turnovers',
  'fouls',
  'plus_minus',
] as const;
export type BasketballPlayerStatCode = (typeof BASKETBALL_PLAYER_STAT_CODES)[number];

/** Somáveis para o total do time (minutos e +/- não somam). */
export const BASKETBALL_TEAM_SUM_CODES = BASKETBALL_PLAYER_STAT_CODES.filter(
  (c): c is Exclude<BasketballPlayerStatCode, 'minutes' | 'plus_minus'> =>
    c !== 'minutes' && c !== 'plus_minus',
);

/** Campo da NBA v2 → código. */
const NBA_FIELDS: Readonly<Record<BasketballPlayerStatCode, string>> = {
  minutes: 'min',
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
  plus_minus: 'plusMinus',
};

export interface BoxScorePlayer {
  /** IDs do fornecedor; a API resolve para os nossos pelo `provider_map`. */
  player: { id: number | null; name: string | null };
  starter: boolean;
  position: string | null;
  /** Camisa no jogo, quando o fornecedor manda (AFL). */
  number?: number | null;
  /** Observação do fornecedor ("DNP - Coach's Decision"…). */
  comment: string | null;
  /** Códigos estáveis do esporte (basquete: `BASKETBALL_PLAYER_STAT_CODES`; os outros em game-stats.ts). */
  stats: Partial<Record<string, number>>;
}

export interface BoxScoreTeam {
  team: { id: number | null; name: string | null };
  players: BoxScorePlayer[];
}

export interface BoxScore {
  source: 'players';
  teams: BoxScoreTeam[];
}

export const providerId = (v: unknown): number | null => {
  const n = num(v);
  return n != null && Number.isInteger(n) && n > 0 ? n : null;
};

/** Uma linha da NBA v2 → jogador do box score (sem jogador identificado → null). */
export function nbaBoxScorePlayer(raw: unknown): BoxScorePlayer | null {
  const r = obj(raw);
  const p = obj(r.player);
  const pid = providerId(p.id);
  const name = [str(p.firstname), str(p.lastname)].filter(Boolean).join(' ') || null;
  if (pid == null && !name) return null;
  const stats: Partial<Record<BasketballPlayerStatCode, number>> = {};
  for (const code of BASKETBALL_PLAYER_STAT_CODES) {
    const v = num(r[NBA_FIELDS[code]]);
    if (v != null) stats[code] = v;
  }
  const position = str(r.pos);
  return { player: { id: pid, name }, starter: false, position, comment: str(r.comment), stats };
}

const STARTERS = 5;

/**
 * Marca os cinco primeiros da lista como titulares. Titular sempre joga: se algum dos cinco não tem minutos, a ordem
 * não é a esperada e ninguém é marcado (melhor sem escalação do que com a errada).
 */
function markStarters(players: BoxScorePlayer[]): BoxScorePlayer[] {
  const first = players.slice(0, STARTERS);
  if (first.length < STARTERS || first.some((p) => !((p.stats.minutes ?? 0) > 0))) return players;
  return players.map((p, i) => ({ ...p, starter: i < STARTERS }));
}

/**
 * NBA v2 `players/statistics?game=` → `detail.box_score` do jogo. Sem `game` nos parâmetros (temporada de um time)
 * o lote sai vazio: a resposta não tem os dois times de cada jogo.
 */
export function normalizeNbaGameBoxScore(
  items: unknown[],
  supplement: (gameId: string) => { detail: Record<string, unknown> | null },
  params: Record<string, string>,
): void {
  const game = str(params.game);
  if (!game) return;
  const byTeam = new Map<string, BoxScoreTeam>();
  for (const raw of items) {
    const r = obj(raw);
    if (str(obj(r.game).id) && str(obj(r.game).id) !== game) continue;
    const t = obj(r.team);
    const tid = providerId(t.id);
    const key = tid == null ? `?${str(t.name) ?? ''}` : String(tid);
    const player = nbaBoxScorePlayer(r);
    if (!player) continue;
    let team = byTeam.get(key);
    if (!team) {
      team = { team: { id: tid, name: str(t.name) }, players: [] };
      byTeam.set(key, team);
    }
    // linha repetida tomaria uma vaga de titular e somaria duas vezes
    if (player.player.id != null && team.players.some((p) => p.player.id === player.player.id)) continue;
    team.players.push(player);
  }
  if (!byTeam.size) return;
  const teams = [...byTeam.values()].map((t) => ({ ...t, players: markStarters(t.players) }));
  const boxScore: BoxScore = { source: 'players', teams };
  supplement(game).detail = { box_score: boxScore };
}

/** Sabe-se quem foi titular neste time? Sem ninguém marcado é "não se sabe", e não "todos no banco". */
export const startersKnown = (team: Pick<BoxScoreTeam, 'players'>): boolean =>
  team.players.some((p) => p.starter);

/** Total do time: a soma dos jogadores (só os códigos somáveis; jogador sem o número não conta). */
export function boxScoreTeamTotals(
  players: readonly Pick<BoxScorePlayer, 'stats'>[],
): Partial<Record<(typeof BASKETBALL_TEAM_SUM_CODES)[number], number>> {
  const out: Partial<Record<(typeof BASKETBALL_TEAM_SUM_CODES)[number], number>> = {};
  for (const code of BASKETBALL_TEAM_SUM_CODES) {
    const values = players.map((p) => p.stats[code]).filter((v): v is number => typeof v === 'number');
    if (values.length) out[code] = values.reduce((a, b) => a + b, 0);
  }
  return out;
}

/** Lê o `detail.box_score` gravado (tolerante: o jsonb pode vir de uma versão anterior). */
export function readBoxScore(detail: unknown): BoxScore | null {
  const b = obj(obj(detail).box_score);
  if (!Array.isArray(b.teams) || !b.teams.length) return null;
  return b as unknown as BoxScore;
}
