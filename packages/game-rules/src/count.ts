/**
 * Contagem das Conquistas (#1280, épico #1273; linguagem, seção 5). Sem `count`, cada entrada que casa soma 1
 * (`each`). `distinct` soma 1 só quando a chave do jogo é nova para o Perfil, a Conquista e a temporada. `streak` faz
 * o progresso ser o tamanho da sequência atual: falhar a unidade zera, e o Degrau já concedido não se perde.
 *
 * Aqui fica só a regra pura: qual chave o jogo tem e como a sequência anda. O banco guarda as chaves vistas
 * (`game.achievement_progress_key`) e a sequência (`streak_len`, `streak_last` no progresso).
 */
import { localClock, type WhereContext } from './where.js';

export const DISTINCT_KEYS = Object.freeze([
  'competition',
  'country',
  'sport',
  'team',
  'stage',
  'season',
  'month',
  'weekday',
] as const);
export type DistinctKey = (typeof DISTINCT_KEYS)[number];

export const STREAK_UNITS = Object.freeze(['round', 'game', 'day', 'prediction', 'event'] as const);
export type StreakUnit = (typeof STREAK_UNITS)[number];

export type CountRule =
  { mode: 'each' } | { mode: 'distinct'; key: DistinctKey } | { mode: 'streak'; unit: StreakUnit };

/** O `count` da regra, se o motor sabe ler (null = formato desconhecido; nunca conta). */
export function parseCount(count: unknown): CountRule | null {
  if (count === undefined) return { mode: 'each' };
  if (!count || typeof count !== 'object' || Array.isArray(count)) return null;
  const c = count as Record<string, unknown>;
  const keys = Object.keys(c);
  if (c.mode === 'each' && keys.length === 1) return { mode: 'each' };
  if (
    c.mode === 'distinct' &&
    keys.length === 2 &&
    (DISTINCT_KEYS as readonly string[]).includes(String(c.key))
  )
    return { mode: 'distinct', key: c.key as DistinctKey };
  if (
    c.mode === 'streak' &&
    keys.length === 2 &&
    (STREAK_UNITS as readonly string[]).includes(String(c.unit))
  )
    return { mode: 'streak', unit: c.unit as StreakUnit };
  return null;
}

export const countSupported = (count: unknown): boolean => parseCount(count) !== null;

/** O jogo como a contagem lê: o contexto do `where` mais a competição, a temporada e a rodada. */
export interface CountContext extends WhereContext {
  /** `core.event.id`: desempata a marca da sequência de eventos (`unit: event`) entre eventos do mesmo horário. */
  eventId?: string;
  competitionId: string | null;
  /** País da competição (ISO alfa-2); null em competição internacional. */
  competitionCountry: string | null;
  /** Temporada do jogo (`core.season.id`). */
  seasonId: string | null;
  /** Ordem da fase na temporada (`core.stage.order`): rodada N da fase regular = 2000 + N. */
  stageOrder: number | null;
}

/** `AAAA-MM-DD` no fuso. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/**
 * Chaves do jogo para o `distinct` (vazio = o jogo não tem a chave e não conta). `team` dá os dois times do jogo.
 * Competição sem país (internacional) não conta em `country`.
 */
export function distinctKeys(key: DistinctKey, ctx: CountContext): string[] {
  switch (key) {
    case 'competition':
      return ctx.competitionId ? [ctx.competitionId] : [];
    case 'country':
      return ctx.competitionCountry ? [ctx.competitionCountry] : [];
    case 'sport':
      return [ctx.sport];
    case 'team':
      return [...new Set(ctx.participants)];
    case 'stage':
      return ctx.stageKind ? [ctx.stageKind] : [];
    case 'season':
      return ctx.seasonId ? [ctx.seasonId] : [];
    case 'month':
      return [localDate(ctx.startsAt, ctx.timeZone).slice(0, 7)];
    case 'weekday':
      return [localClock(ctx.startsAt, ctx.timeZone).weekday];
  }
}

/**
 * Marca da unidade da sequência para este jogo (`streak_last`), ou null quando o jogo não serve à unidade (sem
 * rodada numerada, por exemplo: não conta nem zera).
 * - `day`: o dia local do jogo.
 * - `round`: temporada e ordem da rodada (`season:order`); só a fase regular numerada.
 * - `game`: o início do jogo (ISO), para achar os jogos do time do coração que ficaram no meio.
 * - `prediction`: o instante do fechamento (ISO); a ordem é a do fechamento.
 * - `event`: o início do jogo (ISO) e o id do evento (`ISO|id`), para achar os eventos do alcance da regra (`where`)
 *   que ficaram no meio (#1284) e não confundir dois eventos do mesmo horário.
 */
export function streakMark(unit: StreakUnit, ctx: CountContext, closedAt?: Date): string | null {
  switch (unit) {
    case 'day':
      return localDate(ctx.startsAt, ctx.timeZone);
    case 'round':
      return ctx.seasonId && ctx.stageKind === 'regular' && ctx.stageOrder !== null
        ? `${ctx.seasonId}:${ctx.stageOrder}`
        : null;
    case 'game':
      return ctx.startsAt.toISOString();
    case 'event':
      return ctx.eventId ? `${ctx.startsAt.toISOString()}|${ctx.eventId}` : null;
    case 'prediction':
      return (closedAt ?? ctx.startsAt).toISOString();
  }
}

/** Quantas ligas a sequência de rodadas acompanha ao mesmo tempo (as mais recentes ficam). */
const ROUND_LEAGUES_KEPT = 8;

/** Lê o estado da sequência de rodadas: `temporada:rodada:tamanho|...`, ou o formato antigo `temporada:rodada`. */
function roundLeagues(prev: {
  len: number;
  last: string | null;
}): Map<string, { round: number; len: number }> {
  const out = new Map<string, { round: number; len: number }>();
  if (!prev.last) return out;
  for (const part of prev.last.split('|')) {
    const [season, round, len] = part.split(':');
    if (!season || round === undefined) continue;
    out.set(season, { round: Number(round), len: len === undefined ? prev.len : Number(len) });
  }
  return out;
}

const dayNumber = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

/**
 * Próximo passo da sequência quando a unidade foi cumprida. `missedBetween` vale para `game` e `event`: houve jogo
 * do time do coração (`game`) ou evento do alcance da regra (`event`) encerrado entre a marca anterior e esta que não
 * contou (o banco confere).
 * Repetir a mesma unidade (outro jogo no mesmo dia, outro Palpite na mesma rodada) não muda nada; unidade fora de
 * ordem (mais antiga que a anterior) também não.
 */
export function streakAdvance(
  unit: StreakUnit,
  prev: { len: number; last: string | null },
  mark: string,
  missedBetween = false,
): { len: number; last: string } | null {
  if (prev.last === null || prev.len === 0) return { len: 1, last: mark };
  switch (unit) {
    case 'day': {
      const gap = dayNumber(mark) - dayNumber(prev.last);
      if (gap <= 0) return null;
      return gap === 1 ? { len: prev.len + 1, last: mark } : { len: 1, last: mark };
    }
    case 'round': {
      // uma sequência por liga (temporada): Palpite em outra liga não zera a desta. `last` guarda
      // `temporada:rodada:tamanho` de cada liga, separados por `|`; o progresso é a maior sequência em curso
      const leagues = roundLeagues(prev);
      const [ms, mo] = mark.split(':');
      const cur = leagues.get(ms!);
      let len = 1;
      if (cur) {
        const gap = Number(mo) - cur.round;
        if (gap <= 0) return null;
        if (gap === 1) len = cur.len + 1;
      }
      leagues.delete(ms!);
      leagues.set(ms!, { round: Number(mo), len });
      const kept = [...leagues].slice(-ROUND_LEAGUES_KEPT);
      return {
        len: Math.max(...kept.map(([, v]) => v.len)),
        last: kept.map(([k, v]) => `${k}:${v.round}:${v.len}`).join('|'),
      };
    }
    case 'game':
    case 'event': {
      if (mark <= prev.last) return null;
      return missedBetween ? { len: 1, last: mark } : { len: prev.len + 1, last: mark };
    }
    case 'prediction': {
      // cada Palpite certo soma uma vez (o fechamento é único); dois Palpites fechados na mesma varredura têm a mesma
      // marca e os dois contam
      if (mark < prev.last) return null;
      return { len: prev.len + 1, last: mark };
    }
  }
}
