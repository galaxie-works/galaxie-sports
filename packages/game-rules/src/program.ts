/**
 * Pedaços do programa que o Palpite precisa sem banco: os assuntos do Palpite de quantidade com o Piso de cada
 * esporte (futebol, basquete, futebol americano e beisebol) e o fuso de cada país para o mês do Ranking.
 *
 * O Piso fica aqui até o Catálogo (#910) ganhar a tela em Ajustes; aí passa a vir do banco, com estes valores de
 * padrão. Só entram assuntos que o placar já traz: o total de pontos (gols, cestas, pontos) do jogo.
 */
import { referenceTimeZone } from '@galaxie/geo/country';
import { WINNER_PICKS, type MatchOutcome, type WinnerPick } from './prediction.js';

/** Total de pontos do jogo (gols no futebol, pontos no basquete e no futebol americano, corridas no beisebol). */
export const TOTAL_SCORE = 'total_score';

/** Piso do Palpite de quantidade por esporte e assunto. Esporte fora daqui não tem Palpite de quantidade. */
export const QUANTITY_FLOORS: Readonly<Record<string, Readonly<Record<string, number>>>> = Object.freeze({
  football: { [TOTAL_SCORE]: 1 },
  basketball: { [TOTAL_SCORE]: 150 },
  nba: { [TOTAL_SCORE]: 180 },
  'american-football': { [TOTAL_SCORE]: 20 },
  // MLB e outras ligas de beisebol (#972): a média passa de 8 corridas por jogo
  baseball: { [TOTAL_SCORE]: 5 },
});

/** Esportes com Palpite. */
export const PREDICTION_SPORTS: readonly string[] = Object.freeze(Object.keys(QUANTITY_FLOORS));

/**
 * Esportes com Palpite em que o jogo nunca termina empatado: o basquete vai para a prorrogação até alguém vencer
 * (#2079). Futebol empata; futebol americano (NFL na temporada regular) e beisebol (NPB, KBO) também podem empatar.
 */
export const DRAWLESS_SPORTS: readonly string[] = Object.freeze(['basketball', 'nba']);

/** O jogo do esporte pode terminar empatado? Esporte desconhecido: sim (na dúvida, não recusa o Palpite). */
export const allowsDraw = (sport: string): boolean => !DRAWLESS_SPORTS.includes(sport);

/** Opções do Palpite de vencedor no esporte: sem empate onde ele não existe. */
export const winnerPicks = (sport: string): readonly WinnerPick[] =>
  allowsDraw(sport) ? WINNER_PICKS : WINNER_PICKS.filter((p) => p !== 'draw');

export const quantityFloors = (sport: string): Readonly<Record<string, number>> =>
  QUANTITY_FLOORS[sport] ?? {};

/** Resultado para a pontuação a partir do placar do jogo. Sem placar (jogo não começou), null. */
export function outcomeFromScore(
  score: { home: number | null; away: number | null } | null | undefined,
): MatchOutcome | null {
  if (!score || score.home === null || score.away === null) return null;
  return { home: score.home, away: score.away, totals: { [TOTAL_SCORE]: score.home + score.away } };
}

/** Fuso de cada país do programa, para o mês do Ranking: o de referência do packages/geo (capital ou maior mercado). */
export const countryTimeZone = (country: string): string => referenceTimeZone(country) ?? 'UTC';
