import { describe, expect, it } from 'vitest';

import {
  avgResponse,
  cosmosShare,
  healthCsv,
  healthPlaceOf,
  hiddenPct,
  HEALTH_CSV_COLUMNS,
  perMinute,
  periodRange,
  pickHealthModule,
  pickPeriod,
  shortDuration,
  sumPlaces,
  type HealthPlace,
} from './health-utils';

const place = (patch: Partial<HealthPlace> = {}): HealthPlace => ({
  key: 'chat:r1',
  kind: 'room',
  id: 'r1',
  name: 'Flamengo x Vasco',
  items: 120,
  hidden: 6,
  reports: 3,
  byCosmos: 4,
  byFilter: 2,
  byPeople: 2,
  responded: 2,
  responseSeconds: 900,
  appeals: 1,
  appealsPending: 1,
  appealsOverdue: 0,
  appealsLate: 0,
  credits: 1.25,
  ...patch,
});

describe('saúde da moderação (#958)', () => {
  it('lê período e módulo da URL, com padrão de 7 dias e todos os módulos', () => {
    expect(pickPeriod('24h')).toBe('24h');
    expect(pickPeriod('1y')).toBe('7d');
    expect(pickPeriod(undefined)).toBe('7d');
    expect(pickHealthModule('communities')).toBe('communities');
    expect(pickHealthModule('shopping')).toBeNull();
    const now = new Date('2026-12-03T12:00:00Z');
    expect(periodRange('24h', now)).toEqual({ from: new Date('2026-12-02T12:00:00Z'), to: now });
  });

  it('faz as contas da tela', () => {
    const from = new Date('2026-12-03T10:00:00Z');
    const to = new Date('2026-12-03T12:00:00Z');
    expect(perMinute(120, from, to)).toBe(1);
    expect(hiddenPct(place())).toBe(5);
    expect(hiddenPct(place({ items: 0, hidden: 0 }))).toBeNull();
    expect(avgResponse(place())).toBe(450);
    expect(avgResponse(place({ responded: 0, responseSeconds: 0 }))).toBeNull();
    expect(cosmosShare(place())).toBe(50);
    expect(cosmosShare(place({ byCosmos: 0, byFilter: 0, byPeople: 0 }))).toBeNull();
    expect([null, 30, 450, 3 * 3600 + 300, 50 * 3600].map(shortDuration)).toEqual([
      '—',
      '30 s',
      '8 min',
      '3 h 05',
      '2 d 2 h',
    ]);
    expect(healthPlaceOf(place())).toEqual({ room: 'r1' });
    expect(healthPlaceOf(place({ kind: 'community', id: 'c1' }))).toEqual({ community: 'c1' });
    expect(sumPlaces([place(), place({ items: 30, credits: 0.5 })])).toMatchObject({
      items: 150,
      credits: 1.75,
    });
  });

  it('CSV com total no fim, fórmulas neutralizadas e sem créditos para quem não vê o dinheiro', () => {
    const header = Object.fromEntries(HEALTH_CSV_COLUMNS.map((c) => [c, c])) as Record<
      (typeof HEALTH_CSV_COLUMNS)[number],
      string
    >;
    const base = {
      header,
      kinds: { room: 'Sala', community: 'Comunidade' },
      totalLabel: 'Total',
      rows: [place(), place({ key: 'community:c1', kind: 'community', id: 'c1', name: '=HYPERLINK("x")' })],
      from: new Date('2026-12-03T10:00:00Z'),
      to: new Date('2026-12-03T12:00:00Z'),
    };
    const lines = healthCsv({ ...base, credits: true })
      .trim()
      .split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]!.split(',')).toHaveLength(HEALTH_CSV_COLUMNS.length);
    expect(lines[1]).toContain('"Flamengo x Vasco"');
    expect(lines[2]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[3]!.startsWith('"Total","","","240"')).toBe(true);
    expect(lines[3]).toContain('"2.5"');
    const noCredits = healthCsv({ ...base, credits: false })
      .trim()
      .split('\n');
    expect(noCredits[0]).not.toContain('credits');
    expect(noCredits[0]!.split(',')).toHaveLength(HEALTH_CSV_COLUMNS.length - 1);
  });
});
