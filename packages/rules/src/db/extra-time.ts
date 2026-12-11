import type { MatchResult } from '../standings/types.js';

type Pair = { home?: number | null; away?: number | null } | null | undefined;

/** Placar de `core.event` como os carregadores o leem: só as parciais interessam aqui. */
export interface ScoreWithPeriods {
  periods?: Record<string, Pair> | null;
}

/**
 * Marca o jogo decidido fora do tempo normal (`MatchResult.overtime`), que vale outros pontos com
 * `points.overtime`: prorrogação ou shootout nas parciais (hóquei) e o quinto set, o tie-break, do vôlei (o 3 a 2
 * vale 2 e 1 na Superliga). No empate do placar final, o shootout decide. Muta `m`.
 */
export function markExtraTime(m: MatchResult, score: ScoreWithPeriods | null | undefined): void {
  const ot = score?.periods?.ot;
  const so = score?.periods?.so;
  // `s5` só existe no vôlei: o quinto set é o tie-break, jogado só no 2 a 2 (o placar em sets fecha em 3 a 2; um
  // quinto set vazio mandado como 0 a 0 não marca nada)
  const tieBreakSet = score?.periods?.s5 && m.homeGoals + m.awayGoals === 5;
  if (ot || so || tieBreakSet) m.overtime = true;
  // com parciais e sem prorrogação: decidido no tempo normal. Sem parciais fica em aberto (`undefined`), e quem
  // depende da marca (`points.overtime`) não reconstrói a tabela com ela
  else if (score?.periods && Object.keys(score.periods).length) m.overtime = false;
  if (m.homeGoals === m.awayGoals && typeof so?.home === 'number' && typeof so.away === 'number') {
    if (so.home > so.away) m.homeGoals++;
    else if (so.away > so.home) m.awayGoals++;
  }
}
