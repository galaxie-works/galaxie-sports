/**
 * Lances do jogo no futebol americano, no hóquei e na AFL (`games/events`, #2709 e #2704) → `detail.events`.
 *
 * Ficam no espelho do jogo, e não em `core.event_incident`: aquela tabela e quem a lê seguem regras do futebol (VAR,
 * gol contra, dois tempos). Formatos conferidos em respostas reais de 18/12/2026:
 * - futebol americano: só pontuações, com o relógio regressivo do quarto e o placar depois do lance. No field goal, o
 *   `player` vem errado (Darius Slay, da defesa, nos quatro chutes de Jake Elliott): vale o nome do `comment`;
 * - hóquei: gols e penalidades, só com o nome abreviado do jogador ("S. Reinhart"), sem ID;
 * - AFL: gols e behinds, só com o ID do jogador.
 */
import { num, obj, providerId, str } from './box-score.js';

export const GAME_EVENT_KINDS = [
  'touchdown',
  'field_goal',
  'safety',
  'goal',
  'behind',
  'penalty',
  'other',
] as const;
export type GameEventKind = (typeof GAME_EVENT_KINDS)[number];

interface Ref {
  id: number | null;
  name: string | null;
}

export interface GameEvent {
  kind: GameEventKind;
  /** `q1`–`q4`, `p1`–`p3`, `ot`…: os mesmos códigos das parciais do placar. */
  period: string | null;
  /** Minuto dentro do período; `null` no futebol americano, que conta para trás. */
  minute: number | null;
  /** Relógio como aparece na transmissão: "6:15" (faltando) ou "04". */
  clock: string | null;
  team: Ref;
  player: Ref | null;
  assists: Ref[];
  /** Texto do fornecedor: descrição da jogada, motivo da penalidade, "Empty net". */
  text: string | null;
  /** Placar depois do lance, quando o fornecedor manda. */
  score: { home: number; away: number } | null;
}

export interface GameEvents {
  items: GameEvent[];
}

type Supplement = (gameId: string) => { detail: Record<string, unknown> | null };
type Params = Record<string, string>;

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const refOf = (v: unknown): Ref => ({ id: providerId(obj(v).id), name: str(obj(v).name) });
const named = (r: Ref): Ref | null => (r.id == null && !r.name ? null : r);

const QUARTERS: Readonly<Record<string, string>> = {
  first: 'q1',
  second: 'q2',
  third: 'q3',
  fourth: 'q4',
  overtime: 'ot',
};

const NFL_KINDS: Readonly<Record<string, GameEventKind>> = {
  td: 'touchdown',
  fg: 'field_goal',
  sf: 'safety',
};

/**
 * Autor da pontuação: o `player` só vale se a descrição começa com o nome dele; senão, o nome antes das jardas
 * ("Jake Elliott 48 Yd Field Goal"), sem ID.
 */
function nflScorer(player: Ref, comment: string | null): Ref | null {
  if (!comment || (player.name && comment.startsWith(player.name))) return named(player);
  const name = /^(.+?)\s+\d+\s+Yds?\b/i.exec(comment)?.[1];
  return name ? { id: null, name } : null;
}

function nflEvent(raw: unknown): GameEvent {
  const e = obj(raw);
  const quarter = str(e.quarter)?.toLowerCase() ?? null;
  const home = num(obj(e.score).home);
  const away = num(obj(e.score).away);
  const text = str(e.comment);
  return {
    kind: NFL_KINDS[str(e.type)?.toLowerCase() ?? ''] ?? 'other',
    period: quarter ? (QUARTERS[quarter] ?? quarter) : null,
    minute: null,
    clock: str(e.minute),
    team: refOf(e.team),
    player: nflScorer(refOf(e.player), text),
    assists: [],
    text,
    score: home != null && away != null ? { home, away } : null,
  };
}

function hockeyEvent(raw: unknown): GameEvent {
  const e = obj(raw);
  const type = str(e.type)?.toLowerCase();
  const names = (v: unknown): Ref[] =>
    arr(v).flatMap((n) => {
      const name = str(n);
      return name ? [{ id: null, name }] : [];
    });
  return {
    kind: type === 'goal' || type === 'penalty' ? type : 'other',
    period: str(e.period)?.toLowerCase() ?? null,
    minute: num(e.minute),
    clock: str(e.minute),
    team: refOf(e.team),
    player: names(e.players)[0] ?? null,
    assists: names(e.assists),
    text: str(e.comment),
    score: null,
  };
}

function aflEvent(raw: unknown): GameEvent {
  const e = obj(raw);
  const type = str(e.type)?.toLowerCase();
  const period = num(e.period);
  return {
    kind: type === 'goal' || type === 'behind' ? type : 'other',
    period: period == null ? null : period <= 4 ? `q${period}` : period === 5 ? 'ot' : `ot${period - 4}`,
    minute: num(e.minute),
    clock: str(e.minute),
    team: refOf(e.team),
    player: named(refOf(e.player)),
    assists: [],
    text: null,
    score: null,
  };
}

function put(supplement: Supplement, game: string | null, items: GameEvent[]): void {
  if (!game || !items.length) return;
  const s = supplement(game);
  const events: GameEvents = { items };
  s.detail = { ...(s.detail ?? {}), events };
}

/** Esporte → normalizador de `games/events`. A ordem do fornecedor é a do jogo. */
export const GAME_EVENTS_NORMALIZERS: Readonly<
  Record<string, (items: unknown[], supplement: Supplement, params: Params) => void>
> = {
  'american-football': (items, supplement, params) =>
    put(supplement, str(params.id) ?? str(params.game), items.map(nflEvent)),
  hockey: (items, supplement, params) => {
    const byGame = new Map<string, GameEvent[]>();
    for (const raw of items) {
      const game = str(obj(raw).game_id) ?? str(params.game) ?? str(params.id);
      if (game) byGame.set(game, [...(byGame.get(game) ?? []), hockeyEvent(raw)]);
    }
    for (const [game, events] of byGame) put(supplement, game, events);
  },
  afl: (items, supplement, params) => {
    for (const r of items.map(obj))
      put(supplement, str(obj(r.game).id) ?? str(params.id), arr(r.events).map(aflEvent));
  },
};

/** Lê o `detail.events` gravado (tolerante: o jsonb pode vir de uma versão anterior). */
export function readGameEvents(detail: unknown): GameEvents | null {
  const e = obj(obj(detail).events);
  return Array.isArray(e.items) && e.items.length ? (e as unknown as GameEvents) : null;
}
