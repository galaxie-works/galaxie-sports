/**
 * Estatística do futebol para os fatos `football.team_stat` e `football.player_stat` (#1284, épico #1273): lê o
 * espelho do fornecedor (`core.football_fixture.detail`, blocos `statistics[]` e `players[]` da api-sports v3) e devolve
 * números por lado do jogo. O lado vem do id do time no fornecedor (`summary.teams.home.id`/`away.id`); bloco de
 * time que não é nenhum dos dois fica de fora.
 *
 * Os códigos de time são os de `@galaxie/providers` (`api-sports/football/statistics.ts`); a lista fica copiada aqui
 * porque o motor não depende do pacote do fornecedor. Mudou lá, muda aqui.
 */
import type { FootballStats } from './moments.js';

const TEAM_TYPES: Readonly<Record<string, string>> = {
  'ball possession': 'possession_pct',
  'total shots': 'shots_total',
  'shots on goal': 'shots_on_goal',
  'shots off goal': 'shots_off_goal',
  'blocked shots': 'shots_blocked',
  'shots insidebox': 'shots_inside_box',
  'shots outsidebox': 'shots_outside_box',
  expected_goals: 'xg',
  'total passes': 'passes_total',
  'passes accurate': 'passes_accurate',
  'passes %': 'pass_accuracy_pct',
  'corner kicks': 'corners',
  fouls: 'fouls',
  offsides: 'offsides',
  'yellow cards': 'yellow_cards',
  'red cards': 'red_cards',
  'goalkeeper saves': 'saves',
};

/** `12` → 12, `"54%"` → 54, `"7.3"` → 7.3; vazio, null ou texto → undefined. */
function statNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*%?\s*$/.exec(value);
  return m ? Number(m[1]!.replace(',', '.')) : undefined;
}

/** Estatísticas em que null do fornecedor quer dizer 0. */
const CARDS = new Set(['yellow_cards', 'red_cards']);

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Campos de jogador do fornecedor (`statistics[0]`) → código do `football.player_stat`. */
const PLAYER_FIELDS: readonly [string, string, string][] = [
  ['rating', 'games', 'rating'],
  ['minutes', 'games', 'minutes'],
  ['goals', 'goals', 'total'],
  ['assists', 'goals', 'assists'],
  ['saves', 'goals', 'saves'],
  ['shots_total', 'shots', 'total'],
  ['shots_on', 'shots', 'on'],
  ['passes_key', 'passes', 'key'],
  ['tackles', 'tackles', 'total'],
  ['penalty_saved', 'penalty', 'saved'],
];

function only<T>(entries: [string, T | undefined][]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of entries) if (v !== undefined) out[k] = v;
  return out;
}

/**
 * Números por lado a partir do `detail` do fornecedor. Null quando o jogo não tem nenhum dos dois blocos (detalhe
 * não baixado): o fato não conta.
 */
export function footballStatsFromDetail(
  detail: unknown,
  teams: { home: number | null; away: number | null },
): FootballStats | null {
  const d = obj(detail);
  const sideOf = (t: unknown): string | null => {
    const id = obj(t).id;
    if (typeof id !== 'number') return null;
    return id === teams.home ? 'home' : id === teams.away ? 'away' : null;
  };
  const statistics = list(d.statistics);
  const players = list(d.players);
  if (!statistics.length && !players.length) return null;
  const out: FootballStats = { teams: [], players: [] };
  for (const block of statistics.map(obj)) {
    const side = sideOf(block.team);
    if (!side) continue;
    const stats = only(
      list(block.statistics)
        .map(obj)
        .map((s): [string, number | undefined] => {
          const code =
            TEAM_TYPES[
              String(s.type ?? '')
                .trim()
                .toLowerCase()
            ] ?? '';
          // a api-sports manda null, não 0, para cartão que não houve
          return [code, s.value === null && CARDS.has(code) ? 0 : statNumber(s.value)];
        })
        .filter(([k]) => k !== ''),
    );
    out.teams.push({ side, stats });
  }
  for (const block of players.map(obj)) {
    const side = sideOf(block.team);
    if (!side) continue;
    for (const p of list(block.players).map(obj)) {
      const st = obj(list(p.statistics)[0]);
      out.players.push({
        side,
        stats: only(PLAYER_FIELDS.map(([code, group, field]) => [code, statNumber(obj(st[group])[field])])),
      });
    }
  }
  return out;
}
