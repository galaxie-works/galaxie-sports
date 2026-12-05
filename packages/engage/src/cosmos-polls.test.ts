import { describe, expect, it } from 'vitest';
import { cosmosMomentPoll } from './cosmos-polls.js';

describe('enquetes da Cosmos nos momentos do jogo (#1828)', () => {
  it('início: quem vence, com o empate no meio, aberta 30 min', () => {
    const p = cosmosMomentPoll({ kind: 'kickoff', sourceKey: 'status:live' });
    expect(p).toMatchObject({
      autoKind: 'cosmos:winner',
      extra: { position: 'middle' },
      openMs: 30 * 60_000,
    });
    expect(p!.question['pt-BR']).toBe('Quem vence o jogo?');
  });

  it('gol que vale: próximo gol, único por gol; gol anulado não ganha enquete', () => {
    const p = cosmosMomentPoll({ kind: 'goal', sourceKey: 'goal:a:p:12' });
    expect(p).toMatchObject({ autoKind: 'cosmos:next_goal:goal:a:p:12', extra: { position: 'last' } });
    expect(p!.extra.label.es).toBe('Nadie');
    expect(cosmosMomentPoll({ kind: 'goal', sourceKey: 'goal:a:p:12', cancelled: true })).toBeNull();
  });

  it('intervalo: quem marca primeiro na volta, uma por intervalo', () => {
    expect(cosmosMomentPoll({ kind: 'half_time', sourceKey: 'status:break:1' })?.autoKind).toBe(
      'cosmos:after_break:status:break:1',
    );
  });

  it('os outros lances não lançam enquete', () => {
    for (const kind of ['red_card', 'var', 'full_time', 'substitution'])
      expect(cosmosMomentPoll({ kind, sourceKey: 'x' })).toBeNull();
  });
});
