import { describe, expect, it } from 'vitest';

import { eventIcs, textsFor, type GsEvent } from './core/model.js';

const event = {
  id: 'evt-1',
  sport: 'football',
  competition: { id: 'c1', slug: 'liga', name: 'Liga Exemplo', logo: null },
  stage: null,
  starts_at: '2026-12-20T19:00:00Z',
  status: 'scheduled',
  clock: null,
  participants: [
    { side: 'home', id: 'a', name: 'Clube Aurora', short_name: null, logo: null, winner: null },
    { side: 'away', id: 'b', name: 'Atlético Boreal', short_name: null, logo: null, winner: null },
  ],
  score: { home: null, away: null, penalty: null },
  venue: { name: 'Estádio Central', city: 'Cidade' },
} as GsEvent;
const now = new Date('2026-12-11T00:00:00Z');

describe('eventIcs (#2197)', () => {
  it('separador dos times no idioma do widget e PRODID neutro', () => {
    const summary = (ics: string) => ics.split('\r\n').find((l) => l.startsWith('SUMMARY:'));
    expect(summary(eventIcs(event, { versus: textsFor('en').versus, now }))).toBe(
      'SUMMARY:Clube Aurora vs Atlético Boreal (Liga Exemplo)',
    );
    expect(summary(eventIcs(event, { versus: textsFor('pt-BR').versus, now }))).toBe(
      'SUMMARY:Clube Aurora x Atlético Boreal (Liga Exemplo)',
    );
    expect(summary(eventIcs(event, { versus: textsFor('fr').versus, now }))).toBe(
      'SUMMARY:Clube Aurora c. Atlético Boreal (Liga Exemplo)',
    );
    const ics = eventIcs(event, now);
    expect(ics).toContain('PRODID:-//Galaxie Sports//Widgets//EN\r\n');
    expect(ics).not.toContain('//PT');
    expect(ics).toContain('DTSTAMP:20261211T000000Z');
  });

  it('dobra linhas longas em 75 octetos sem partir acento', () => {
    const long = {
      ...event,
      competition: {
        ...event.competition!,
        name: 'Campeonato Estadual de Futebol Profissional — Série Única',
      },
    } as GsEvent;
    const ics = eventIcs(long, { versus: 'x', now });
    for (const line of ics.split('\r\n'))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain(
      'SUMMARY:Clube Aurora x Atlético Boreal (Campeonato Estadual de Futebol Profissional — Série Única)',
    );
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});
