/**
 * Teto de pedidos dos cartões da TV (#2826): percorrer uma lista longa (130 jogos ao vivo) pede a linha do tempo e
 * a tabela de cada cartão que fica na tela. O proxy `/api/tv/*` aceita {@link TV_PROXY_REQUESTS_PER_MINUTE} por
 * minuto por IP; os cartões ficam abaixo disso com folga para a tela do jogo e as listas.
 *
 * Módulo puro (sem React nem Node): serve aos cartões e aos testes.
 */

/**
 * Pedidos novos de detalhe dos cartões por minuto (o proxy aceita 120 por IP). A atualização dos cartões ao vivo na
 * tela (uns 8 a 10 cartões, a cada 30 s) fica fora deste teto: a soma fica abaixo de 120 com folga.
 */
export const CARD_REQUESTS_PER_MINUTE = 60;

/**
 * Janela deslizante: `take(now)` devolve 0 quando o pedido pode sair agora (e o conta), ou quantos ms esperar até
 * caber de novo.
 */
export function createRequestBudget(limit = CARD_REQUESTS_PER_MINUTE, windowMs = 60_000) {
  const spent: number[] = [];
  return {
    take(now: number): number {
      while (spent.length && spent[0]! <= now - windowMs) spent.shift();
      if (spent.length < limit) {
        spent.push(now);
        return 0;
      }
      return spent[0]! + windowMs - now;
    },
    get used(): number {
      return spent.length;
    },
  };
}
