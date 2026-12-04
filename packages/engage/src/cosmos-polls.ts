/**
 * Enquetes da Cosmos anfitriã nos momentos do jogo (#1828). Com a Cosmos ligada na Sala do Jogo, ela lança uma
 * enquete curta em três momentos, sempre com frase pronta e as opções do próprio jogo (sem IA e sem créditos):
 *
 * - **início:** "Quem vence o jogo?" (mandante, empate, visitante), aberta 30 min;
 * - **gol que vale:** "Quem marca o próximo gol?" (mandante, visitante, ninguém), aberta 10 min;
 * - **intervalo:** "Quem marca primeiro na volta?" (mandante, visitante, ninguém), aberta 15 min.
 *
 * A chave (`auto_kind`) começa por `cosmos:` e é única por lance e sala; fora do contrato público ela vira null.
 */
import type { GameText } from './chat-game.js';

export const COSMOS_POLL_PREFIX = 'cosmos:';

export interface CosmosMomentPoll {
  /** `auto_kind` da enquete: um por lance e sala. */
  autoKind: string;
  question: GameText;
  /** A opção do meio (empate) ou a última (ninguém), além dos dois times. */
  extra: { position: 'middle' | 'last'; label: GameText };
  /** Quanto tempo a votação fica aberta. */
  openMs: number;
}

const DRAW: GameText = { 'pt-BR': 'Empate', es: 'Empate', en: 'Draw' };
const NOBODY: GameText = { 'pt-BR': 'Ninguém', es: 'Nadie', en: 'No one' };

/**
 * A enquete que a Cosmos lança neste lance, ou null. `sourceKey` é a chave da mensagem do jogo (`goal:...`,
 * `status:break:1`), que torna a enquete única por lance; gol anulado não ganha enquete.
 */
export function cosmosMomentPoll(i: {
  kind: string;
  sourceKey: string;
  cancelled?: boolean | null | undefined;
}): CosmosMomentPoll | null {
  if (i.kind === 'kickoff')
    return {
      autoKind: `${COSMOS_POLL_PREFIX}winner`,
      question: { 'pt-BR': 'Quem vence o jogo?', es: '¿Quién gana el partido?', en: 'Who wins the match?' },
      extra: { position: 'middle', label: DRAW },
      openMs: 30 * 60_000,
    };
  if (i.kind === 'goal' && i.cancelled !== true)
    return {
      autoKind: `${COSMOS_POLL_PREFIX}next_goal:${i.sourceKey}`,
      question: {
        'pt-BR': 'Quem marca o próximo gol?',
        es: '¿Quién anota el próximo gol?',
        en: 'Who scores the next goal?',
      },
      extra: { position: 'last', label: NOBODY },
      openMs: 10 * 60_000,
    };
  if (i.kind === 'half_time')
    return {
      autoKind: `${COSMOS_POLL_PREFIX}after_break:${i.sourceKey}`,
      question: {
        'pt-BR': 'Quem marca primeiro na volta?',
        es: '¿Quién anota primero a la vuelta?',
        en: 'Who scores first after the break?',
      },
      extra: { position: 'last', label: NOBODY },
      openMs: 15 * 60_000,
    };
  return null;
}
