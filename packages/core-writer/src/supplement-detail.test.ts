import { describe, expect, it } from 'vitest';
import { mergeSupplementDetail } from './supplement-detail.js';

const t1 = new Date('2026-12-18T10:00:00Z');
const t2 = new Date('2026-12-18T10:01:00Z');

describe('complementos do jogo com data por parte', () => {
  it('parte nova entra mesmo buscada antes da que já está gravada', () => {
    const first = mergeSupplementDetail(null, null, { box_score: 'b' }, t2)!;
    expect(mergeSupplementDetail(first, t2, { team_stats: 't' }, t1)).toEqual({
      box_score: 'b',
      team_stats: 't',
      _fetched_at: { box_score: t2.toISOString(), team_stats: t1.toISOString() },
    });
  });

  it('a mesma parte mais velha é descartada; mais nova substitui', () => {
    const stored = mergeSupplementDetail(null, null, { box_score: 'novo' }, t2)!;
    expect(mergeSupplementDetail(stored, t2, { box_score: 'velho' }, t1)).toBeNull();
    const old = mergeSupplementDetail(null, null, { box_score: 'velho' }, t1)!;
    expect(mergeSupplementDetail(old, t1, { box_score: 'novo' }, t2)).toMatchObject({ box_score: 'novo' });
  });

  it('detalhe gravado antes das datas por parte vale a data do evento', () => {
    expect(mergeSupplementDetail({ quarters: [1] }, t2, { quarters: [0] }, t1)).toBeNull();
    expect(mergeSupplementDetail({ quarters: [1] }, t2, { box_score: 'b' }, t1)).toMatchObject({
      quarters: [1],
      box_score: 'b',
    });
  });

  it('repetir o mesmo lote dá o mesmo detalhe', () => {
    const once = mergeSupplementDetail(null, null, { results: [1] }, t1)!;
    expect(mergeSupplementDetail(once, t1, { results: [1] }, t1)).toEqual(once);
  });
});
