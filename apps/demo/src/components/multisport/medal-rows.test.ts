import type { MedalTable } from '@galaxie/contracts';
import { describe, expect, it } from 'vitest';

import { medalRows } from './medal-rows';

type Row = MedalTable['data'][number];

const row = (
  code: string,
  name: string,
  gold: number,
  total: number,
  byGold: number,
  byTotal: number,
): Row => ({
  noc: { code, name, iso2: null },
  gold,
  silver: 0,
  bronze: total - gold,
  total,
  rank: byGold,
  rank_by_gold: byGold,
  rank_by_total: byTotal,
});

const ROWS = [
  row('USA', 'Estados Unidos', 40, 126, 1, 1),
  row('BRA', 'Brasil', 3, 20, 3, 2),
  row('MEX', 'México', 0, 5, 5, 4),
  row('CHN', 'China', 40, 91, 1, 3),
  row('ARG', 'Argentina', 1, 3, 4, 5),
];
const LATAM = new Set(['BRA', 'MEX', 'ARG']);
const base = { region: 'all' as const, latam: LATAM, query: '', locale: 'pt-BR' };

describe('medalRows', () => {
  it('ordena por ouros e desempata pelo nome', () => {
    expect(medalRows(ROWS, { ...base, sort: 'gold' }).map((r) => r.noc.code)).toEqual([
      'CHN',
      'USA',
      'BRA',
      'ARG',
      'MEX',
    ]);
  });

  it('ordena pelo total', () => {
    expect(medalRows(ROWS, { ...base, sort: 'total' }).map((r) => r.noc.code)).toEqual([
      'USA',
      'BRA',
      'CHN',
      'MEX',
      'ARG',
    ]);
  });

  it('recorta a América Latina sem mudar a posição do quadro inteiro', () => {
    const latam = medalRows(ROWS, { ...base, sort: 'total', region: 'latam' });
    expect(latam.map((r) => [r.noc.code, r.rank_by_total])).toEqual([
      ['BRA', 2],
      ['MEX', 4],
      ['ARG', 5],
    ]);
  });

  it('busca pelo nome sem acento e pelo código', () => {
    expect(medalRows(ROWS, { ...base, sort: 'gold', query: 'mexico' }).map((r) => r.noc.code)).toEqual([
      'MEX',
    ]);
    expect(medalRows(ROWS, { ...base, sort: 'gold', query: 'chn' }).map((r) => r.noc.code)).toEqual(['CHN']);
  });
});
