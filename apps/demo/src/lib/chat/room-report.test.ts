import { describe, expect, it } from 'vitest';

import { buildRoomReport, type ReportMessage } from './room-report';

const T0 = Date.UTC(2026, 11, 2, 21, 0, 0);
const at = (min: number, sec = 0) => new Date(T0 + min * 60_000 + sec * 1_000);
const msg = (over: Partial<ReportMessage>): ReportMessage => ({
  visibility: 'hidden',
  flags: [],
  profileId: 'p1',
  nickname: 'Torcedor',
  at: at(0),
  ...over,
});

describe('relatório de fim de jogo do chat', () => {
  it('soma motivos sem as marcas internas, reincidentes e casos', () => {
    const r = buildRoomReport({
      counts: { public: 100, shadow: 3, hidden: 2 },
      flagged: [
        msg({ flags: ['abuse', 'suspect', 'abuse'], profileId: 'p1' }),
        msg({ flags: ['link'], profileId: 'p1', visibility: 'shadow' }),
        msg({ flags: ['abuse', 'muted'], profileId: 'p2', nickname: null }),
      ],
      caseReasons: [
        { reason: 'hate', count: 2 },
        { reason: 'spam', count: 1 },
        { reason: 'hate', count: 1 },
      ],
      plays: [],
      spend: { credits: 12.5, batches: 3 },
    });
    expect(r.total).toBe(105);
    expect(r.ruleReasons).toEqual([
      { reason: 'abuse', count: 2 },
      { reason: 'link', count: 1 },
    ]);
    expect(r.caseReasons).toEqual([
      { reason: 'hate', count: 3 },
      { reason: 'spam', count: 1 },
    ]);
    expect(r.repeat).toEqual([{ profileId: 'p1', nickname: 'Torcedor', count: 2 }]);
    expect(r.spend).toEqual({ credits: 12.5, batches: 3 });
  });

  it('pico de tensão: janela de 2 min com 3 ou mais, colada no lance que veio antes', () => {
    const flagged = [
      // pico depois do gol (min 20): 4 barradas entre 20:30 e 21:50
      ...[30, 45, 80, 110].map((s) => msg({ at: at(20, s), profileId: `a${s}` })),
      // 2 barradas isoladas: não é pico
      msg({ at: at(50), profileId: 'b1' }),
      msg({ at: at(50, 30), profileId: 'b2' }),
      // pico sem lance perto
      ...[0, 10, 20].map((s) => msg({ at: at(80, s), profileId: `c${s}` })),
    ];
    const r = buildRoomReport({
      counts: { public: 0, shadow: 0, hidden: flagged.length },
      flagged,
      caseReasons: [],
      plays: [
        { kind: 'kickoff', minute: 0, extra: null, team: null, at: at(0) },
        { kind: 'goal', minute: 19, extra: null, team: 'Aurora', at: at(19, 50) },
        { kind: 'red_card', minute: 60, extra: null, team: 'Serra', at: at(60) },
      ],
      spend: { credits: 0, batches: 0 },
    });
    expect(r.peaks.map((p) => [p.from.toISOString(), p.count, p.play?.kind ?? null])).toEqual([
      [at(20).toISOString(), 4, 'goal'],
      [at(80).toISOString(), 3, null],
    ]);
  });
});
