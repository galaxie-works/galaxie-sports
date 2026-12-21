import { describe, expect, it } from 'vitest';

import { sideRank } from './detail.js';

describe('sideRank', () => {
  it('mandante antes do visitante e, na luta, vermelho antes do azul, em qualquer ordem de chegada', () => {
    const order = (sides: (string | null)[]) => sides.sort((a, b) => sideRank(a) - sideRank(b));
    expect(order(['away', 'home'])).toEqual(['home', 'away']);
    expect(order(['corner_blue', 'corner_red'])).toEqual(['corner_red', 'corner_blue']);
    expect(order([null, 'away'])).toEqual(['away', null]);
  });
});
