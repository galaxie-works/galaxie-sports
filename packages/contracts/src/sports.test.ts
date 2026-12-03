import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isOtherSport, isSport, OTHER_SPORTS, SPORTS } from './sports.js';

const competitionsDir = resolve(import.meta.dirname, '../../../config/competitions');

describe('lista única dos esportes (#1450)', () => {
  it('um config/competitions/<esporte>.yaml para cada esporte da lista, e nenhum a mais', () => {
    const files = readdirSync(competitionsDir)
      .filter((f) => f.endsWith('.yaml'))
      .map((f) => f.replace(/\.yaml$/, ''));
    expect([...files].sort()).toEqual([...SPORTS].sort());
  });

  it('OTHER_SPORTS é a lista sem o futebol, na mesma ordem', () => {
    expect(OTHER_SPORTS).toEqual(SPORTS.slice(1));
    expect(OTHER_SPORTS).toHaveLength(11);
  });

  it('isSport e isOtherSport', () => {
    expect(isSport('nba')).toBe(true);
    expect(isSport('cricket')).toBe(false);
    expect(isOtherSport('football')).toBe(false);
    expect(isOtherSport('mma')).toBe(true);
  });
});
