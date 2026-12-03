import { SPORTS } from '@galaxie/contracts/sports';
import { describe, expect, it } from 'vitest';
import { sportRows } from './persist.js';

describe('sportRows (core.sport a partir da lista única, #1450)', () => {
  it('os 12 esportes na ordem da lista, com o nome de navigation.sports', () => {
    const rows = sportRows();
    expect(rows.map((r) => r.slug)).toEqual([...SPORTS]);
    expect(rows.find((r) => r.slug === 'handball')?.name).toEqual({
      en: 'Handball',
      'pt-BR': 'Handebol',
      es: 'Balonmano',
    });
    for (const r of rows) expect(r.name['pt-BR'] && r.name.es && r.name.en, r.slug).toBeTruthy();
  });

  it('reprova se a navegação não tiver um esporte da lista', () => {
    expect(() => sportRows({ navigationSports: [] })).toThrow(/navigation\.sports sem o esporte football/);
  });
});
