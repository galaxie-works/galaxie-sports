import { describe, expect, it } from 'vitest';

import {
  durationParts,
  medianSeconds,
  monthOf,
  pickMonth,
  reportMonths,
  shiftMonth,
} from './transparency-utils';

describe('relatório de transparência (#975): meses', () => {
  const now = new Date('2026-12-03T01:30:00Z');

  it('o mês sai no fuso da tela', () => {
    expect(monthOf(now, 'UTC')).toBe('2026-12');
    // 22h30 de 2/12 em São Paulo
    expect(monthOf(new Date('2026-12-01T01:30:00Z'), 'America/Sao_Paulo')).toBe('2026-11');
  });

  it('volta e avança na virada do ano', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-03', -14)).toBe('2025-01');
  });

  it('oferece o mês corrente e os 12 anteriores; o padrão é o último mês fechado', () => {
    const months = reportMonths(now, 'UTC');
    expect(months).toHaveLength(13);
    expect(months[0]).toBe('2026-12');
    expect(months.at(-1)).toBe('2025-12');
    expect(pickMonth(undefined, now, 'UTC')).toBe('2026-11');
    expect(pickMonth('2026-06', now, 'UTC')).toBe('2026-06');
    // fora da janela ou formato errado: o padrão
    expect(pickMonth('2024-06', now, 'UTC')).toBe('2026-11');
    expect(pickMonth('2026-13', now, 'UTC')).toBe('2026-11');
    expect(pickMonth("2026-06' or 1=1", now, 'UTC')).toBe('2026-11');
  });

  it('mediana e duração curta', () => {
    expect(medianSeconds([])).toBeNull();
    expect(medianSeconds([30, 10, 20])).toBe(20);
    expect(medianSeconds([10, 20, 30, 40])).toBe(25);
    expect(durationParts(30)).toEqual({ unit: 'minutes', value: 1 });
    expect(durationParts(3 * 3600)).toEqual({ unit: 'hours', value: 3 });
    expect(durationParts(5 * 86_400)).toEqual({ unit: 'days', value: 5 });
  });
});
