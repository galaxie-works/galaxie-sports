import { describe, expect, it } from 'vitest';

import { tabMarkets } from './where-to-watch';

const w = (status: 'resolved' | 'unknown') => ({ status });

describe('abas de país do Onde assistir (#2148)', () => {
  it('só os países com pesquisa de direitos para o jogo, na ordem dos mercados, mais o aberto', () => {
    expect(
      tabMarkets(
        [
          ['BR', w('resolved')],
          ['AR', w('unknown')],
          ['MX', w('resolved')],
          ['CO', null],
          ['CL', w('unknown')],
        ],
        'CL',
      ),
    ).toEqual(['BR', 'MX', 'CL']);
  });

  it('sem outro país para trocar, a fileira some', () => {
    expect(
      tabMarkets(
        [
          ['BR', w('unknown')],
          ['AR', w('unknown')],
        ],
        'BR',
      ),
    ).toEqual([]);
    expect(tabMarkets([['BR', w('resolved')]], 'BR')).toEqual([]);
  });
});
