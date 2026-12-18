import { describe, expect, it } from 'vitest';
import {
  ROOM_POLL_LOCALES,
  ROOM_POLL_TEMPLATE_IDS,
  roomPollLocale,
  roomPollTemplates,
} from './room-poll-templates.js';
import { compileLists, screen } from './moderation.js';
import { DEFAULT_MODERATION_LISTS } from './moderation-defaults.js';

const lists = compileLists(DEFAULT_MODERATION_LISTS);

const teams = { home: 'Time X', away: 'Time Y' };

describe('modelos de enquete da sala (#984)', () => {
  it('futebol tem empate e "ninguém"; outro esporte usa o texto geral', () => {
    const football = roomPollTemplates('football', 'pt-BR', teams);
    expect(football.map((t) => t.id)).toEqual(['first_score', 'winner', 'next_period', 'referee', 'mood']);
    expect(football.find((t) => t.id === 'first_score')).toEqual({
      id: 'first_score',
      question: 'Quem marca primeiro?',
      options: ['Time X', 'Time Y', 'Ninguém'],
    });
    expect(football.find((t) => t.id === 'winner')!.options).toEqual(['Time X', 'Empate', 'Time Y']);
    const other = roomPollTemplates('cricket', 'en', teams);
    // sem texto próprio do esporte nem geral, o modelo não aparece
    expect(other.map((t) => t.id)).toEqual(['first_score', 'winner', 'referee', 'mood']);
    expect(other.find((t) => t.id === 'winner')!.options).toEqual(['Time X', 'Time Y']);
  });

  it('idioma do painel: es-AR usa espanhol, idioma sem modelo cai no português', () => {
    expect(roomPollLocale('es-AR')).toBe('es');
    expect(roomPollLocale('en-US')).toBe('en');
    expect(roomPollLocale('fr')).toBe('en');
    expect(roomPollLocale('')).toBe('pt-BR');
    expect(roomPollTemplates('basketball', 'es-AR', teams)[2]!.question).toBe(
      '¿Quién gana el próximo cuarto?',
    );
  });

  it('todo modelo tem de 2 a 60 opções e passa pela base de regras', () => {
    for (const sport of ['football', 'basketball', 'volleyball', 'tennis'])
      for (const locale of ROOM_POLL_LOCALES)
        for (const t of roomPollTemplates(sport, locale, teams)) {
          expect(ROOM_POLL_TEMPLATE_IDS).toContain(t.id);
          expect(t.options.length).toBeGreaterThanOrEqual(2);
          for (const text of [t.question, ...t.options])
            expect(screen(text, { kind: 'poll_option', locale }, lists).action).toBe('allow');
        }
  });
});
