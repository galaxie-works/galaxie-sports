import { LIVE_GAME_SPORTS } from '@galaxie/providers';
import { LIVE_GAME_APIS } from '@galaxie/runtime-config';
import { describe, expect, it } from 'vitest';

import { liveTiers } from './module-tiers.js';
import type { LiveRunSummary } from './runner.js';
import { superviseSports } from './sports-supervisor.js';

const log = { info() {}, warn() {}, error() {}, debug() {} };
const summary = (ticks: number): LiveRunSummary => ({
  stoppedBy: 'idle',
  ticks,
  calls: ticks,
  errors: 0,
  changes: 0,
  published: 0,
  goals: 0,
  finalized: 0,
  plans: new Map(),
  gaps: [],
});

/** Relógio que só anda quando alguém dorme; a espera cede a vez para os laços andarem. */
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number, signal?: AbortSignal) => {
      await new Promise((r) => setImmediate(r));
      if (!signal?.aborted) t += ms;
    },
  };
}

describe('superviseSports', () => {
  it('sem esporte ligado, sai sem rodar nada', async () => {
    const ran: string[] = [];
    const run = (s: string) => (ran.push(s), Promise.resolve(summary(1)));
    const totals = await superviseSports(
      { enabled: async () => [], run, clock: fakeClock(), log },
      new AbortController().signal,
    );
    expect(ran).toEqual([]);
    expect(totals.size).toBe(0);
  });

  it('o erro de um esporte não derruba os outros', async () => {
    const totals = await superviseSports(
      {
        enabled: async () => ['nba', 'hockey'],
        run: async (s) => {
          if (s === 'nba') throw new Error('fora do ar');
          return summary(3);
        },
        clock: fakeClock(),
        log,
      },
      new AbortController().signal,
    );
    expect(totals.get('nba')).toMatchObject({ errors: 1, error: 'fora do ar' });
    expect(totals.get('hockey')).toMatchObject({ ticks: 3, calls: 3, errors: 0 });
  });

  it('esporte ligado no painel com o processo no ar entra sem reiniciar; o ocioso espera para voltar', async () => {
    const started: [string, number][] = [];
    const clock = fakeClock();
    let finishNba = () => {};
    const enabled = async () => (clock.now() >= 120_000 ? ['nba', 'rugby'] : ['nba']);
    const totals = await superviseSports(
      {
        enabled,
        run: (s) => {
          started.push([s, clock.now()]);
          if (s === 'rugby') {
            // o segundo começo do rúgbi encerra a NBA, e o processo sai
            if (started.filter(([x]) => x === 'rugby').length === 2) finishNba();
            return Promise.resolve(summary(1));
          }
          return new Promise((resolve) => (finishNba = () => resolve(summary(5))));
        },
        clock,
        log,
      },
      new AbortController().signal,
    );
    const rugby = started.filter(([s]) => s === 'rugby').map(([, at]) => at);
    expect(rugby[0]).toBe(120_000);
    expect(rugby[1]! - rugby[0]!).toBeGreaterThanOrEqual(5 * 60_000);
    expect(totals.get('nba')).toMatchObject({ runs: 1, ticks: 5 });
  });

  it('o erro sai do resumo quando o laço volta a rodar bem', async () => {
    let tries = 0;
    let finishNba = () => {};
    const totals = await superviseSports(
      {
        enabled: async () => ['nba', 'hockey'],
        run: (s) => {
          if (s === 'nba') return new Promise((resolve) => (finishNba = () => resolve(summary(1))));
          tries += 1;
          if (tries === 1) return Promise.reject(new Error('fora do ar'));
          finishNba();
          return Promise.resolve(summary(2));
        },
        clock: fakeClock(),
        log,
      },
      new AbortController().signal,
    );
    expect(totals.get('hockey')).toMatchObject({ runs: 2, errors: 1, ticks: 2 });
    expect(totals.get('hockey')!.error).toBeUndefined();
  });

  it('no encerramento, espera os laços fecharem o tick', async () => {
    const c = new AbortController();
    const totals = await superviseSports(
      {
        enabled: async () => ['nba'],
        run: (_s, signal) =>
          new Promise((resolve) => signal.addEventListener('abort', () => resolve(summary(7)))),
        clock: {
          now: () => 0,
          sleep: async () => {
            await new Promise((r) => setImmediate(r));
            c.abort();
          },
        },
        log,
      },
      c.signal,
    );
    expect(totals.get('nba')).toMatchObject({ ticks: 7 });
  });
});

describe('módulo live dos outros esportes', () => {
  it('painel e provedor têm os mesmos esportes, todos desligados por padrão', () => {
    expect([...LIVE_GAME_APIS].sort()).toEqual(Object.keys(LIVE_GAME_SPORTS).sort());
    for (const s of LIVE_GAME_APIS)
      expect(
        liveTiers(() => null, s),
        s,
      ).toEqual([]);
    expect(
      liveTiers((k) => (k === 'MODULES_AMERICAN_FOOTBALL' ? 'live=on,on,off' : null), 'american-football'),
    ).toEqual([1, 2]);
    expect(liveTiers(() => 'live=on', 'mma')).toEqual([]);
  });
});
