import { describe, expect, it } from 'vitest';
import { rowInt, rowMs, rowPaging, rowParams } from './raw-source.js';

describe('conversores das linhas do raw (#2055)', () => {
  it('fetched_ms aceita número e texto numérico; o resto falha com o nome do campo', () => {
    expect(rowMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(rowMs('1700000000000.5')).toBe(1_700_000_000_000.5);
    expect(() => rowMs('ontem')).toThrow(/fetched_ms inválido/);
    expect(() => rowMs(null)).toThrow(/fetched_ms/);
  });

  it('inteiros: null passa, decimal e texto não numérico falham', () => {
    expect(rowInt(null, 'teams.home.id')).toBeNull();
    expect(rowInt('42', 'fixture.id')).toBe(42);
    expect(() => rowInt(1.5, 'fixture.id')).toThrow(/fixture.id inválido/);
  });

  it('paging fora do formato vira null; params precisa ser objeto', () => {
    expect(rowPaging({ current: 1, total: 3 })).toEqual({ current: 1, total: 3 });
    expect(rowPaging({ current: '1', total: 3 })).toBeNull();
    expect(rowPaging(null)).toBeNull();
    expect(rowParams({ league: '71' })).toEqual({ league: '71' });
    expect(() => rowParams('league=71')).toThrow(/params inválido/);
  });
});
