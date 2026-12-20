/**
 * App de smart TV (#710): regras de tela sem React. Ordem da faixa de jogos, maquete de fundo de cada esporte, recorte
 * da tabela em volta dos dois times e a frase do confronto no destaque.
 */
import {
  matchStakesView,
  LIVE_STATUSES,
  sidesOf,
  type GsEvent,
  type GsTimeline,
  type GsHeadToHead,
  type GsParticipant,
  type GsStandingRow,
  type GsStandings,
} from '@galaxie/widgets';

/** Maquetes em `public/smarttv`; esporte sem maquete própria usa a mesa com todas (`arena`). */
const BACKDROPS: Record<string, string> = {
  football: 'football',
  basketball: 'basketball',
  'formula-1': 'racing',
  mma: 'fight',
  equestrian: 'equestrian',
};

export function backdropOf(sport: string | null | undefined): string {
  return `/smarttv/${(sport && BACKDROPS[sport]) || 'arena'}.jpg`;
}

const OVER = new Set<GsEvent['status']>(['finished', 'abandoned']);
const OFF = new Set<GsEvent['status']>(['postponed', 'cancelled', 'suspended']);

const group = (e: GsEvent) =>
  LIVE_STATUSES.has(e.status) ? 0 : OVER.has(e.status) ? 2 : OFF.has(e.status) ? 3 : 1;

/** Ao vivo, por jogar, encerrados e adiados; dentro de cada grupo fica a ordem da API (relevância no país). */
export function railOrder(events: readonly GsEvent[]): GsEvent[] {
  return events
    .map((event, i) => ({ event, i }))
    .sort((a, b) => group(a.event) - group(b.event) || a.i - b.i)
    .map((x) => x.event);
}

/** Os dois lados do jogo; null em corrida e em outros eventos sem mandante e visitante. */
export function duelOf(event: GsEvent): { home: GsParticipant; away: GsParticipant } | null {
  if (event.participants.length !== 2) return null;
  const { home, away } = sidesOf(event);
  return home && away ? { home, away } : null;
}

export const shortName = (p: { name: string; short_name?: string | null | undefined }) =>
  p.short_name ?? p.name;

/** Tamanho do título do destaque: nome comprido diminui para caber em duas linhas. */
export function titleSize(title: string): 'lg' | 'md' | 'sm' {
  return title.length <= 24 ? 'lg' : title.length <= 38 ? 'md' : 'sm';
}

/** Competições dos jogos, sem repetir, na ordem em que aparecem. */
export function competitionsOf(events: readonly GsEvent[]) {
  const seen = new Map<string, NonNullable<GsEvent['competition']> & { sport: string }>();
  for (const e of events)
    if (e.competition && !seen.has(e.competition.id))
      seen.set(e.competition.id, { ...e.competition, sport: e.sport });
  return [...seen.values()];
}

/** Linhas da tabela para a tela do jogo: os dois times e, até `max`, os primeiros colocados do mesmo grupo. */
export function standingsAround(
  standings: GsStandings,
  teamIds: readonly string[],
  max = 6,
): GsStandingRow[] {
  const has = (rows: GsStandingRow[]) => rows.filter((r) => teamIds.includes(r.participant.id)).length;
  const best = standings.groups.reduce<GsStandingRow[]>(
    (found, g) => (has(g.rows) > has(found) ? g.rows : found),
    [],
  );
  const picked = new Set(best.filter((r) => teamIds.includes(r.participant.id)));
  for (const row of best) {
    if (picked.size >= max) break;
    picked.add(row);
  }
  return best.filter((r) => picked.has(r));
}

export type HeadToHeadFact =
  | { kind: 'wins'; team: string; wins: number; played: number; since: number }
  | { kind: 'even'; wins: number; played: number; since: number };

/** O fato do confronto para o destaque; null com histórico curto demais para dizer alguma coisa. */
export function headToHeadFact(h2h: GsHeadToHead | null): HeadToHeadFact | null {
  const summary = h2h?.summary;
  if (!h2h || !summary?.since || summary.played < 5 || summary.teams.length !== 2) return null;
  const [a, b] = summary.teams as [(typeof summary.teams)[0], (typeof summary.teams)[0]];
  const base = { played: summary.played, since: summary.since };
  if (a.wins === b.wins) return a.wins > 1 ? { kind: 'even', wins: a.wins, ...base } : null;
  const top = a.wins > b.wins ? a : b;
  const team = h2h.participants.find((p) => p.id === top.id)?.name;
  return team && top.wins > 1 ? { kind: 'wins', team, wins: top.wins, ...base } : null;
}

/** Há o que mostrar em "O que está em jogo": clássico, ou o que o widget mostra de cada lado. */
export function hasStakes(event: GsEvent): boolean {
  const shown = { all: false, showResultStakes: true, showFanTags: true, showCheer: true };
  return Boolean(event.derby) || matchStakesView(event, shown).hasContent;
}

/** Cor do time para a faixa do cartão; a API manda a primária em hexadecimal, ou nada. */
export function teamColor(p: GsParticipant): string | null {
  const color = (p as { colors?: { primary?: string | null } | null }).colors?.primary;
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
}

/** Posição do time na tabela do campeonato (em grupos, a do grupo dele). */
export function rankOf(standings: GsStandings | null | undefined, teamId: string): number | null {
  for (const g of standings?.groups ?? []) {
    const row = g.rows.find((r) => r.participant.id === teamId);
    if (row) return row.rank;
  }
  return null;
}

/** 4 → "4º" (pt-BR), "4th" (en), "4.º" (es). */
export function ordinal(n: number, locale: string): string {
  if (locale.startsWith('pt')) return `${n}º`;
  if (locale.startsWith('es')) return `${n}.º`;
  const suffix: Partial<Record<Intl.LDMLPluralRule, string>> = { one: 'st', two: 'nd', few: 'rd' };
  return `${n}${suffix[new Intl.PluralRules('en', { type: 'ordinal' }).select(n)] ?? 'th'}`;
}

const GOALS = new Set(['goal', 'penalty_goal', 'own_goal']);
const OTHERS = new Set(['red_card', 'second_yellow', 'yellow_card', 'penalty_missed']);

/** Gol, cartão ou pênalti perdido, com o lado que ele ocupa no cartão. */
export interface Moment {
  id: number;
  kind: string;
  side: 'home' | 'away';
  minute: string;
  name: string | null;
  photo: string | null;
  assist: string | null;
  score: string | null;
}

/** Momentos do jogo na ordem em que aconteceram. Gol contra fica do lado de quem somou; gol anulado não entra. */
export function keyMoments(timeline: GsTimeline, event: GsEvent): Moment[] {
  const moments: Moment[] = [];
  for (const i of timeline.incidents) {
    const goal = GOALS.has(i.kind);
    if (i.disallowed || (!goal && !OTHERS.has(i.kind))) continue;
    const team = (goal ? i.scoring_team : null) ?? i.team;
    const side = team?.side ?? event.participants.find((p) => p.id === team?.id)?.side;
    if (side !== 'home' && side !== 'away') continue;
    moments.push({
      id: i.sequence,
      kind: i.kind,
      side,
      minute: i.clock?.display ?? (i.minute === null ? '' : `${i.minute}${i.extra ? `+${i.extra}` : ''}'`),
      name: i.player?.name ?? null,
      photo: (i.player as { photo?: string | null } | null)?.photo ?? null,
      assist: i.kind === 'goal' ? (i.assist?.name ?? null) : null,
      score: goal && i.score_after ? `${i.score_after.home} – ${i.score_after.away}` : null,
    });
  }
  return moments;
}

/**
 * Os momentos que cabem, na ordem do jogo. O cartão amarelo só entra se sobrar lugar; `hidden` conta os gols,
 * expulsões e pênaltis perdidos que ficaram de fora (uma linha fica para esse aviso).
 */
export function topMoments(moments: readonly Moment[], room: number): { shown: Moment[]; hidden: number } {
  const minor = (m: Moment) => m.kind === 'yellow_card';
  const major = moments.filter((m) => !minor(m)).length;
  const slots = major > room ? room - 1 : room;
  const keep = new Set(
    moments
      .map((m, i) => ({ i, rank: minor(m) ? 1 : 0 }))
      .sort((a, b) => a.rank - b.rank || b.i - a.i)
      .slice(0, slots)
      .map((x) => x.i),
  );
  return { shown: moments.filter((_, i) => keep.has(i)), hidden: Math.max(0, major - slots) };
}

/** Quem marcou por um time, numa linha: "Bruno Fernandes 16', 48'". */
export function scorersOf(moments: readonly Moment[], side: 'home' | 'away'): string {
  const by = new Map<string, string[]>();
  for (const m of moments)
    if (m.side === side && GOALS.has(m.kind) && m.name)
      by.set(m.name, [...(by.get(m.name) ?? []), m.minute].filter(Boolean));
  return [...by].map(([name, minutes]) => [name, minutes.join(', ')].filter(Boolean).join(' ')).join(', ');
}

/** Esportes em que a fonte não tem pontos: `points` da tabela traz as vitórias. */
const BY_WINS = new Set(['nba', 'basketball', 'baseball', 'american-football']);
export function byWins(sport: string | null | undefined): boolean {
  return BY_WINS.has(sport ?? '');
}

/**
 * Campeão da última edição, ou `null` quando a lista tem lacuna no fim: a edição mais nova que conhecemos não é a última
 * disputada. O intervalo mais comum entre edições diz se a competição é anual ou mais espaçada: uma lacuna no meio da
 * lista não a faz parecer espaçada.
 */
export function currentChampion<T extends { season_year: number; decided_on: string }>(
  editions: readonly T[],
  now: Date,
): T | null {
  const last = [...editions].sort((a, b) => b.decided_on.localeCompare(a.decided_on))[0];
  if (!last) return null;
  const seasons = [...new Set(editions.map((e) => e.season_year))].sort((a, b) => a - b);
  const gaps = seasons.slice(1).map((year, i) => year - seasons[i]!);
  gaps.sort((a, b) => a - b);
  // mediana, a menor das duas do meio: na dúvida, o fato some em vez de aparecer errado
  const years = gaps[Math.floor((gaps.length - 1) / 2)] ?? 1;
  const days = (now.getTime() - Date.parse(last.decided_on)) / 86_400_000;
  // dois meses de folga: o calendário muda de um ano para o outro
  return days <= years * 366 + 60 ? last : null;
}
