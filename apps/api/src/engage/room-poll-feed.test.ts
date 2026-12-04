import type { CommunityPoll } from '@galaxie/contracts';
import { describe, expect, it } from 'vitest';
import { isStalePoll, streamPoll } from './room-poll-feed.js';

const poll = (over: Partial<CommunityPoll>): CommunityPoll => ({
  id: 'p1',
  scope: 'room',
  community_id: null,
  fixture_id: 'f1',
  kind: 'free',
  question: 'Quem marca primeiro?',
  auto_kind: null,
  question_i18n: null,
  open: true,
  closes_at: null,
  total_votes: 0,
  my_option_id: null,
  options: [],
  created_at: '2026-12-02T20:00:00.000Z',
  ...over,
});

describe('enquete no stream da sala (#984)', () => {
  it('leitura mais velha não volta a tela: fechada não reabre, aberta não perde voto', () => {
    expect(isStalePoll(undefined, poll({}))).toBe(false);
    expect(isStalePoll(poll({ total_votes: 11 }), poll({ total_votes: 10 }))).toBe(true);
    expect(isStalePoll(poll({ total_votes: 10 }), poll({ total_votes: 11 }))).toBe(false);
    expect(isStalePoll(poll({ total_votes: 10 }), poll({ total_votes: 10 }))).toBe(false);
    expect(isStalePoll(poll({ open: false, total_votes: 12 }), poll({ open: true, total_votes: 15 }))).toBe(
      true,
    );
    // fechar vale mesmo lido antes do último voto
    expect(isStalePoll(poll({ total_votes: 12 }), poll({ open: false, total_votes: 11 }))).toBe(false);
  });

  it('o stream não leva o voto de ninguém', () => {
    expect(streamPoll(poll({ my_option_id: 'o1' })).my_option_id).toBeNull();
  });
});
