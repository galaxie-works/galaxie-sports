import { describe, expect, it } from 'vitest';

import { parseChatSponsorship, PINNED_TEXT_MAX } from './sponsorship-utils';

const SPONSOR = '0d6b1c1e-5f3a-4c8e-9b2a-7e4f1a2b3c4d';
const EVENT = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const COMP = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const base = { sponsorId: SPONSOR, scope: 'tenant' };

describe('patrocínio da sala no painel (#985)', () => {
  it('limpa o que veio: espaço sai, vazio vira null, o alvo de outro escopo some', () => {
    const r = parseChatSponsorship({
      ...base,
      scope: 'competition',
      competitionId: COMP.toUpperCase(),
      eventId: EVENT,
      pinnedText: '  Bebidas Aurora apoia a sua torcida  ',
      brandColor: '#FF0055',
      startsAt: '',
      endsAt: '2026-12-31T23:00:00Z',
    });
    expect(r).toEqual({
      ok: true,
      value: {
        sponsorId: SPONSOR,
        scope: 'competition',
        eventId: null,
        competitionId: COMP,
        startsAt: null,
        endsAt: '2026-12-31T23:00:00.000Z',
        pinnedText: 'Bebidas Aurora apoia a sua torcida',
        brandColor: '#ff0055',
      },
    });
    expect(parseChatSponsorship({ ...base, pinnedText: '   ', brandColor: '' })).toMatchObject({
      ok: true,
      value: { pinnedText: null, brandColor: null },
    });
  });

  it('sala precisa do jogo; competição, da competição', () => {
    expect(parseChatSponsorship({ ...base, scope: 'room' })).toEqual({ ok: false, issues: ['target'] });
    expect(parseChatSponsorship({ ...base, scope: 'room', eventId: EVENT })).toMatchObject({
      ok: true,
      value: { eventId: EVENT, competitionId: null },
    });
    expect(parseChatSponsorship({ ...base, scope: 'competition', competitionId: 'abc' })).toEqual({
      ok: false,
      issues: ['target'],
    });
    expect(parseChatSponsorship({ sponsorId: 'x', scope: 'mundo' })).toEqual({
      ok: false,
      issues: ['sponsor', 'scope'],
    });
  });

  it('recusa caractere invisível, de controle e de direção no texto fixado', () => {
    for (const bad of [
      'Aurora\u202Eanirpo',
      'Au\u200Brora',
      'Aurora\u2066x\u2069',
      'linha\num',
      'tab\taqui',
      'soft\u00ADhífen',
      'Hangul\u3164vazio',
    ])
      expect(parseChatSponsorship({ ...base, pinnedText: bad })).toEqual({
        ok: false,
        issues: ['textHidden'],
      });
    // acento, emoji (inclusive os compostos com ZWJ e as bandeiras com tag) e outras escritas passam
    expect(parseChatSponsorship({ ...base, pinnedText: 'Ação ⚽ 응원 ¡Vamos!' }).ok).toBe(true);
    for (const emoji of [
      '\u{1F3F3}\uFE0F\u200D\u{1F308}',
      '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}',
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}',
    ])
      expect(parseChatSponsorship({ ...base, pinnedText: `Vamos ${emoji}` }).ok).toBe(true);
  });

  it('texto até 200 caracteres (emoji conta um), cor #rrggbb e fim depois do início', () => {
    expect(parseChatSponsorship({ ...base, pinnedText: '⚽'.repeat(PINNED_TEXT_MAX) }).ok).toBe(true);
    expect(parseChatSponsorship({ ...base, pinnedText: 'a'.repeat(PINNED_TEXT_MAX + 1) })).toEqual({
      ok: false,
      issues: ['text'],
    });
    expect(parseChatSponsorship({ ...base, brandColor: 'red' })).toEqual({ ok: false, issues: ['color'] });
    expect(parseChatSponsorship({ ...base, brandColor: '#fff' })).toEqual({ ok: false, issues: ['color'] });
    expect(
      parseChatSponsorship({ ...base, startsAt: '2026-12-10T00:00:00Z', endsAt: '2026-12-10T00:00:00Z' }),
    ).toEqual({ ok: false, issues: ['dates'] });
    expect(parseChatSponsorship({ ...base, startsAt: 'ontem' })).toEqual({ ok: false, issues: ['dates'] });
  });
});
