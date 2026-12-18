/**
 * App de smart TV (#710): regras de tela sem React. Ordem da faixa de jogos, maquete de fundo de cada esporte, recorte
 * da tabela em volta dos dois times e a frase do confronto no destaque.
 */
import {
  matchStakesView,
  LIVE_STATUSES,
  sidesOf,
  type GsEvent,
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
