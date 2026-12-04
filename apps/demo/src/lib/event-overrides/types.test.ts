import { describe, expect, it } from 'vitest';

import {
  formatScore,
  isCorrectionScore,
  isCorrectionStatus,
  parseCorrectionFilter,
  parseScoreInput,
} from './types';

describe('correções de jogos: validação da tela (#1690)', () => {
  it('aceita só status do jogo e placar com gols inteiros a partir de zero', () => {
    expect(isCorrectionStatus('cancelled')).toBe(true);
    expect(isCorrectionStatus('apagado')).toBe(false);
    expect(isCorrectionScore({ home: 2, away: 0 })).toBe(true);
    expect(isCorrectionScore({ home: null, away: 1 })).toBe(true);
    expect(isCorrectionScore({ home: -1, away: 0 })).toBe(false);
    expect(isCorrectionScore({ home: 1.5, away: 0 })).toBe(false);
    expect(isCorrectionScore('2-1')).toBe(false);
  });

  it('lê o placar digitado e formata para mostrar', () => {
    expect(parseScoreInput('2-1')).toEqual({ home: 2, away: 1 });
    expect(parseScoreInput(' 3 x 0 ')).toEqual({ home: 3, away: 0 });
    expect(parseScoreInput('dois a um')).toBeNull();
    expect(formatScore({ home: 2, away: null })).toBe('2 × –');
    expect(formatScore(null)).toBe('–');
  });

  it('filtro desconhecido cai em "valendo"', () => {
    expect(parseCorrectionFilter('divergent')).toBe('divergent');
    expect(parseCorrectionFilter('x')).toBe('active');
    expect(parseCorrectionFilter(undefined)).toBe('active');
  });
});
