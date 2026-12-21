import { describe, expect, it } from 'vitest';

import { CARD_REQUESTS_PER_MINUTE, createRequestBudget } from './budget';

describe('teto de pedidos dos cartões da TV (#2826)', () => {
  it('deixa sair até o limite por janela e diz quanto esperar', () => {
    const b = createRequestBudget(3, 60_000);
    expect([b.take(0), b.take(10), b.take(20)]).toEqual([0, 0, 0]);
    expect(b.take(30)).toBe(59_970);
    // o primeiro sai da janela: cabe mais um
    expect(b.take(60_000)).toBe(0);
    expect(b.used).toBe(3);
  });

  it('130 cartões em 17 s, descendo e subindo: nunca passa do limite em um minuto', () => {
    const b = createRequestBudget();
    let sent = 0;
    // 2 pedidos (linha do tempo e tabela) por cartão, descendo e subindo
    for (let i = 0; i < 260 * 2; i++) if (b.take(Math.floor((i * 17_000) / 520)) === 0) sent++;
    expect(sent).toBe(CARD_REQUESTS_PER_MINUTE);
    expect(CARD_REQUESTS_PER_MINUTE).toBeLessThan(120);
  });
});
