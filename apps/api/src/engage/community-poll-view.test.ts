import { describe, expect, it } from 'vitest';
import type { CommunityPollRow } from '@galaxie/db';
import { pollView } from './community-poll-routes.js';

const row = (over: Partial<CommunityPollRow> = {}): CommunityPollRow => ({
  id: 'p1',
  scope: 'community',
  communityId: 'c1',
  eventId: 'e1',
  kind: 'free',
  question: 'Quem marca primeiro?',
  autoKind: 'first_scorer',
  closesAt: null,
  closedAt: null,
  createdAt: new Date('2026-12-01T12:00:00Z'),
  open: true,
  totalVotes: 0,
  myOptionId: null,
  options: [],
  ...over,
});

describe('pollView (#2094)', () => {
  it('enquete automática sai no idioma de quem lê; os três idiomas seguem em question_i18n', () => {
    expect(pollView(row(), 'es-EC').question).toBe('¿Quién anota primero?');
    expect(pollView(row(), 'en').question).toBe('Who scores first?');
    expect(pollView(row(), 'pt-BR').question).toBe('Quem marca primeiro?');
    // idioma sem texto próprio lê o inglês
    expect(pollView(row(), 'fr-CA').question).toBe('Who scores first?');
    expect(pollView(row(), 'es').question_i18n?.es).toBe('¿Quién anota primero?');
  });

  it('craque do jogo (gravado sem pergunta) ganha o texto no idioma de quem lê', () => {
    const mom = row({ autoKind: 'man_of_match', question: null });
    expect(pollView(mom, 'es').question).toBe('¿Quién fue la figura del partido?');
    expect(pollView(mom).question).toBeNull();
  });

  it('sem idioma, fica a gravada; enquete da equipe nunca muda o texto', () => {
    expect(pollView(row()).question).toBe('Quem marca primeiro?');
    const staff = row({ autoKind: null, question: 'Melhor reforço?' });
    expect(pollView(staff, 'es').question).toBe('Melhor reforço?');
    expect(pollView(staff, 'es').question_i18n).toBeNull();
  });
});
