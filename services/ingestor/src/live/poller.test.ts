import { FakeProvider, normalizeFixtures, type NormalizedBatch } from '@galaxie/providers';
import { describe, expect, it } from 'vitest';
import { apiFixture, cupFinal, wednesdayNight, type WorldMatch } from '../testing/live-world.js';
import { InMemoryLiveStore } from './memory-store.js';
import { TickFencedError } from './leader-epoch.js';
import { LivePoller } from './poller.js';
import type { LiveCandidate } from './types.js';

const MIN = 60_000;
const ids = new Map<string, number>();
const teamId = (name: string) => {
  if (!ids.has(name)) ids.set(name, 5000 + ids.size);
  return ids.get(name)!;
};

function batchAt(matches: WorldMatch[], at: Date, detail = false): NormalizedBatch {
  return normalizeFixtures(
    matches.map((m) => ({
      ...apiFixture(m, at, teamId),
      ...(detail ? { lineups: [], statistics: [] } : {}),
    })),
    at,
  );
}

function setup(matches: WorldMatch[]) {
  const store = new InMemoryLiveStore().seed(
    matches.map((m) => ({
      eventId: `ev-${m.fixtureId}`,
      providerEventId: String(m.fixtureId),
      sport: 'football',
      competitionId: `comp-${m.leagueId}`,
      providerCompetitionId: String(m.leagueId),
      seasonId: `season-${m.leagueId}`,
      startsAt: m.kickoff,
      tier: m.tier,
      livePriority: m.livePriority,
      stageKind: m.stageKind,
      derby: m.derby ?? false,
      importance: 0,
      label: `${m.home} x ${m.away}`,
    })),
  );
  const provider = new FakeProvider('api-sports');
  const finishedIds: string[] = [];
  const poller = new LivePoller(provider, store, {
    sport: 'football',
    jobId: 'job-run:teste',
    onDetailFetched: (id) => {
      finishedIds.push(id);
    },
  });
  const tracked = async (at: Date): Promise<LiveCandidate[]> =>
    store.candidates(
      'football',
      'api-sports',
      new Date(at.getTime() - 86_400_000),
      new Date(at.getTime() + 86_400_000),
    );
  return { store, provider, poller, tracked, finishedIds };
}

describe('LivePoller', () => {
  const match = wednesdayNight()[3]!; // Palmeiras x Corinthians, 22:00 UTC, gols aos 21' e 90'
  const kick = match.kickoff.getTime();

  it('uma chamada listLive com prioridade LIVE; aplica placar e publica o gol', async () => {
    const { store, provider, poller, tracked } = setup([match]);
    const t1 = new Date(kick + 15 * MIN);
    const t2 = new Date(kick + 25 * MIN);
    provider.willReturn('listLive', batchAt([match], t1)).willReturn('listLive', batchAt([match], t2));

    const r1 = await poller.tick({ now: t1, leagues: ['71'], tracked: await tracked(t1), finalizeBudget: 1 });
    expect(provider.calls[0]).toEqual({
      method: 'listLive',
      args: ['football', ['71'], { priority: 'LIVE', jobId: 'job-run:teste' }],
    });
    expect(r1).toMatchObject({ outcome: 'ok', events: 1, calls: 1, vanished: [] });
    expect(r1.changes[0]!.kinds).toContain('status');

    const r2 = await poller.tick({ now: t2, leagues: ['71'], tracked: await tracked(t2), finalizeBudget: 1 });
    const goal = r2.changes.find((c) => c.goal)!;
    expect(goal.score).toMatchObject({ home: 1, away: 0 });
    expect(goal.incidents).toHaveLength(1);
    expect(store.published.filter((c) => c.goal)).toHaveLength(1);
  });

  it('gol que a fonte apaga sem mandar VAR vira VAR de gol anulado só depois de 45 s fora', async () => {
    const { store, provider, poller, tracked } = setup([match]);
    const annulledAt = (at: Date) => {
      const batch = batchAt([match], at);
      const ev = batch.events[0]!;
      ev.incidents = ev
        .incidents!.filter((i) => i.type !== 'goal')
        .map((i, sequence) => ({ ...i, sequence }));
      if (ev.observation.kind === 'valid')
        ev.observation.score = { ...ev.observation.score!, home: 0, away: 0 };
      return batch;
    };
    const t1 = new Date(kick + 25 * MIN);
    const t2 = new Date(t1.getTime() + 15_000);
    const t3 = new Date(t2.getTime() + 30_000);
    const t4 = new Date(t2.getTime() + 45_000);
    provider
      .willReturn('listLive', batchAt([match], t1))
      .willReturn('listLive', annulledAt(t2))
      .willReturn('listLive', annulledAt(t3))
      .willReturn('listLive', annulledAt(t4));

    const tick = async (now: Date) =>
      poller.tick({ now, leagues: ['71'], tracked: await tracked(now), finalizeBudget: 0 });
    await tick(t1);
    // o gol sai e o placar volta, mas nada de VAR ainda
    const left = (await tick(t2)).changes[0]!;
    expect(left.kinds).toEqual(expect.arrayContaining(['score', 'incident']));
    expect(left.goal).toBe(false);
    expect(left.score).toMatchObject({ home: 0, away: 0 });
    expect(left.incidents).toEqual([]);
    expect(left.removedIncidents).toBe(1);
    // São Paulo x Corinthians (#640): o placar caiu, mas a anulação só se confirma com o VAR inferido
    expect(left.goalCancelled).toBe(false);
    expect((await tick(t3)).changes.flatMap((c) => c.incidents)).toEqual([]);
    // 45 s fora: agora é lance
    expect((await tick(t4)).changes.flatMap((c) => c.incidents)).toEqual([
      expect.objectContaining({ type: 'var', detail: 'Goal cancelled', minute: 21, sequence: 100_000 }),
    ]);
    // o sinal de anulação sai no tick do VAR inferido, uma vez só
    expect(store.published.filter((c) => c.goalCancelled)).toHaveLength(1);
  });

  it('falha da fonte: last-known-good (stale) sem inventar placar', async () => {
    const { store, provider, poller, tracked } = setup([match]);
    const t1 = new Date(kick + 30 * MIN);
    provider.willReturn('listLive', batchAt([match], t1));
    await poller.tick({ now: t1, leagues: ['71'], tracked: await tracked(t1), finalizeBudget: 0 });

    const t2 = new Date(kick + 40 * MIN);
    provider.willFail('listLive', { kind: 'http_error', message: 'HTTP 503', retryable: true }, t2);
    const r = await poller.tick({ now: t2, leagues: ['71'], tracked: await tracked(t2), finalizeBudget: 0 });
    expect(r).toMatchObject({ outcome: 'error', staleMarked: 1, calls: 1 });
    expect(store.state('9101')).toMatchObject({ isStale: true, status: 'live', score: { home: 1, away: 0 } });
    expect(r.changes[0]!.kinds).toEqual(['stale']);

    // cota negada pelo Governor não sai para a rede
    provider.willFail('listLive', { kind: 'quota', message: 'cota', retryable: false }, t2);
    const q = await poller.tick({ now: t2, leagues: ['71'], tracked: await tracked(t2), finalizeBudget: 0 });
    expect(q.calls).toBe(0);
  });

  it('erro de normalização (#2027): é bug nosso, o placar não fica stale', async () => {
    const { store, provider, poller, tracked } = setup([match]);
    const t1 = new Date(kick + 30 * MIN);
    provider.willReturn('listLive', batchAt([match], t1));
    await poller.tick({ now: t1, leagues: ['71'], tracked: await tracked(t1), finalizeBudget: 0 });

    const t2 = new Date(kick + 40 * MIN);
    provider.willFail('listLive', { kind: 'parse_error', message: '/fixtures (h): x', retryable: false }, t2);
    const r = await poller.tick({ now: t2, leagues: ['71'], tracked: await tracked(t2), finalizeBudget: 0 });
    expect(r).toMatchObject({ outcome: 'error', staleMarked: 0, changes: [] });
    expect(store.state('9101')).toMatchObject({
      isStale: false,
      status: 'live',
      score: { home: 1, away: 0 },
    });
  });

  it('jogo que some do live é confirmado pelo detalhe (e só ele gasta a chamada extra)', async () => {
    const other = wednesdayNight()[4]!; // Bahia x Fortaleza, mesma liga, começa 4 min depois
    const { store, provider, poller, tracked, finishedIds } = setup([match, other]);
    const t1 = new Date(kick + 100 * MIN);
    provider.willReturn('listLive', batchAt([match, other], t1));
    await poller.tick({ now: t1, leagues: ['71'], tracked: await tracked(t1), finalizeBudget: 2 });

    const t2 = new Date(kick + 111 * MIN); // Palmeiras x Corinthians acabou (FT), o outro segue
    provider
      .willReturn('listLive', batchAt([other], t2))
      .willReturn('getEventDetail', batchAt([match], t2, true));
    const r = await poller.tick({ now: t2, leagues: ['71'], tracked: await tracked(t2), finalizeBudget: 2 });
    expect(r.vanished).toEqual(['9101']);
    expect(r.finalized).toEqual(['9101']);
    expect(r.calls).toBe(2);
    expect(provider.calls.at(-1)).toEqual({
      method: 'getEventDetail',
      args: ['football', '9101', { priority: 'LIVE', jobId: 'job-run:teste' }],
    });
    expect(store.state('9101')).toMatchObject({
      status: 'finished',
      statusDetail: 'FT',
      score: { home: 1, away: 1 },
    });
    expect(finishedIds).toEqual(['9101']);
    expect(store.finished.map((c) => c.providerEventId)).toEqual(['9101']);
    expect(store.state('9102')!.status).toBe('live');
  });

  it('detalhe ainda sem o apito final: tenta de novo com espera, sem desistir no mesmo minuto', async () => {
    const { store, provider, poller, tracked, finishedIds } = setup([match]);
    const at = (min: number) => new Date(kick + min * MIN);
    const tick = async (now: Date) =>
      poller.tick({ now, leagues: ['71'], tracked: await tracked(now), finalizeBudget: 2 });
    const details = () => provider.calls.filter((c) => c.method === 'getEventDetail').length;

    provider.willReturn('listLive', batchAt([match], at(100)));
    await tick(at(100));

    // saiu do live, mas o detalhe ainda diz 2º tempo (a fonte atrasa o FT)
    provider
      .willReturn('listLive', batchAt([], at(101)))
      .willReturn('getEventDetail', batchAt([match], at(100), true));
    const r1 = await tick(at(101));
    expect(r1).toMatchObject({ vanished: ['9101'], finalized: [] });
    expect(store.state('9101')!.status).toBe('live');

    // 30 s depois: ainda na espera, nenhuma chamada de detalhe
    provider.willReturn('listLive', batchAt([], at(101.5)));
    await tick(at(101.5));
    expect(details()).toBe(1);

    // depois da espera: o detalhe confirma o encerramento
    provider
      .willReturn('listLive', batchAt([], at(102.5)))
      .willReturn('getEventDetail', batchAt([match], at(111), true));
    const r2 = await tick(at(102.5));
    expect(details()).toBe(2);
    expect(r2.finalized).toEqual(['9101']);
    expect(store.state('9101')).toMatchObject({ status: 'finished', statusDetail: 'FT' });
    expect(finishedIds).toEqual(['9101']);
  });

  it('jogo que o relógio começou e a fonte dá como NS: conferido de novo em 5 min, sem gastar tentativa', async () => {
    // a fonte atrasou o jogo: nunca vem no live e o detalhe responde NS (postmortem de 31/10)
    const late: WorldMatch = { ...match, delayMin: 180 };
    const { store, provider, poller, tracked } = setup([late]);
    const at = (min: number) => new Date(kick + min * MIN);
    const detailAt: number[] = [];
    let now = at(0);
    const detail = provider.getEventDetail.bind(provider);
    provider.getEventDetail = async (...args) => {
      detailAt.push((now.getTime() - kick) / MIN);
      provider.willReturn('getEventDetail', batchAt([late], now, true));
      return detail(...args);
    };
    const tick = async (min: number) => {
      now = at(min);
      store.advanceClock(now);
      provider.willReturn('listLive', batchAt([], now));
      return poller.tick({ now, leagues: ['71'], tracked: await tracked(now), finalizeBudget: 2 });
    };

    expect((await tick(2)).vanished).toEqual(['9101']);
    expect(poller.exportFinalizeAttempts(at(2))['9101']).toEqual({
      attempts: 0,
      nextAt: at(7).getTime(),
      notStarted: true,
    });
    // a resposta NS devolve o jogo a `starting`; marcado, ele segue conferido de 5 em 5 min, e a conferência mantém o
    // dado fresco: o relógio não o põe em andamento de novo e o status não oscila no change feed. Duas horas e meia de
    // tick a tick (15 s), bem mais que o backoff inteiro da confirmação (~68 min)
    const statuses = new Set<string>();
    for (let s = 2 * 60 + 15; s <= 150 * 60; s += 15) {
      await tick(s / 60);
      statuses.add(store.state('9101')!.status);
    }
    expect(detailAt).toEqual(Array.from({ length: 30 }, (_, i) => 2 + 5 * i)); // o backoff desistia na 7ª
    expect([...statuses]).toEqual(['starting']);
    expect(poller.exportFinalizeAttempts(at(150))['9101']).toMatchObject({ attempts: 0, notStarted: true });
  });

  it('erro no detalhe do jogo marcado como NS não tira a marca: ele segue conferido em 5 min', async () => {
    const late: WorldMatch = { ...match, delayMin: 180 };
    const { store, provider, poller, tracked } = setup([late]);
    const at = (min: number) => new Date(kick + min * MIN);
    const details = () => provider.calls.filter((c) => c.method === 'getEventDetail').length;
    const tick = async (min: number) => {
      store.advanceClock(at(min));
      provider.willReturn('listLive', batchAt([], at(min)));
      return poller.tick({
        now: at(min),
        leagues: ['71'],
        tracked: await tracked(at(min)),
        finalizeBudget: 1,
      });
    };
    provider.willReturn('getEventDetail', batchAt([late], at(2), true));
    await tick(2);
    expect(store.state('9101')!.status).toBe('starting');

    // a conferência de 5 min falha
    provider.willFail('getEventDetail', { kind: 'http_error', message: 'HTTP 503', retryable: true }, at(7));
    await tick(7);
    expect(details()).toBe(2);
    expect(poller.exportFinalizeAttempts(at(7))['9101']).toEqual({
      attempts: 0,
      nextAt: at(12).getTime(),
      notStarted: true,
    });
    // e a próxima sai na hora marcada, com o jogo ainda em `starting`
    provider.willReturn('getEventDetail', batchAt([late], at(12), true));
    await tick(12);
    expect(details()).toBe(3);
  });

  it('jogo que a fonte já deu em campo e volta a NS no detalhe segue o backoff normal', async () => {
    const { store, provider, poller, tracked } = setup([match]);
    const at = (min: number) => new Date(kick + min * MIN);
    provider.willReturn('listLive', batchAt([match], at(20)));
    await poller.tick({ now: at(20), leagues: ['71'], tracked: await tracked(at(20)), finalizeBudget: 1 });
    // sumiu do live e o detalhe, por um soluço da fonte, diz NS
    const ns = batchAt([{ ...match, delayMin: 180 }], at(21), true);
    provider.willReturn('listLive', batchAt([], at(21))).willReturn('getEventDetail', ns);
    await poller.tick({ now: at(21), leagues: ['71'], tracked: await tracked(at(21)), finalizeBudget: 1 });
    expect(store.state('9101')!.status).toBe('live');
    expect(poller.exportFinalizeAttempts(at(21))['9101']).toEqual({ attempts: 1, nextAt: at(22).getTime() });
  });

  it('a confirmação de quem acabou vem antes de quem a fonte ainda não começou', async () => {
    const late: WorldMatch = { ...wednesdayNight()[4]!, delayMin: 300 }; // Bahia x Fortaleza, atrasado
    const { store, provider, poller, tracked, finishedIds } = setup([match, late]);
    const at = (min: number) => new Date(kick + min * MIN);
    provider.willReturn('listLive', batchAt([match], at(95)));
    store.advanceClock(at(95));
    // o atrasado nunca veio no live e responde NS; Palmeiras x Corinthians ainda em campo
    provider.willReturn('getEventDetail', batchAt([late], at(95), true));
    await poller.tick({ now: at(95), leagues: ['71'], tracked: await tracked(at(95)), finalizeBudget: 1 });
    expect(poller.exportFinalizeAttempts(at(95))['9102']).toMatchObject({ notStarted: true });

    // o atrasado (marcado, em `starting`) e Palmeiras x Corinthians (acabou) fora do live, com orçamento para um só:
    // vai para o que acabou
    store.advanceClock(at(111));
    provider
      .willReturn('listLive', batchAt([], at(111)))
      .willReturn('getEventDetail', batchAt([match], at(111), true));
    const r = await poller.tick({
      now: at(111),
      leagues: ['71'],
      tracked: await tracked(at(111)),
      finalizeBudget: 1,
    });
    expect(r.vanished).toEqual(['9101', '9102']);
    expect(r.finalized).toEqual(['9101']);
    expect(provider.calls.at(-1)).toMatchObject({
      method: 'getEventDetail',
      args: ['football', '9101', expect.anything()],
    });
    expect(finishedIds).toEqual(['9101']);
  });

  it('o atrasado que entra no live perde a marca: ao sair, a confirmação do resultado começa do zero', async () => {
    const late: WorldMatch = { ...match, delayMin: 10 };
    const { store, provider, poller, tracked } = setup([late]);
    const at = (min: number) => new Date(kick + min * MIN);
    store.advanceClock(at(2));
    provider
      .willReturn('listLive', batchAt([], at(2)))
      .willReturn('getEventDetail', batchAt([late], at(2), true));
    await poller.tick({ now: at(2), leagues: ['71'], tracked: await tracked(at(2)), finalizeBudget: 1 });
    expect(poller.exportFinalizeAttempts(at(2))['9101']).toMatchObject({ notStarted: true });

    // a fonte apita 10 min depois: o jogo vem no live
    provider.willReturn('listLive', batchAt([late], at(12)));
    await poller.tick({ now: at(12), leagues: ['71'], tracked: await tracked(at(12)), finalizeBudget: 1 });
    expect(poller.exportFinalizeAttempts(at(12))).toEqual({});
  });

  it('sem orçamento de confirmação, o jogo que sumiu fica para o próximo tick', async () => {
    const { provider, poller, tracked } = setup([match]);
    const t1 = new Date(kick + 100 * MIN);
    provider.willReturn('listLive', batchAt([match], t1));
    await poller.tick({ now: t1, leagues: ['71'], tracked: await tracked(t1), finalizeBudget: 0 });
    const t2 = new Date(kick + 112 * MIN);
    provider.willReturn('listLive', batchAt([], t2));
    const r = await poller.tick({ now: t2, leagues: ['71'], tracked: await tracked(t2), finalizeBudget: 0 });
    expect(r).toMatchObject({ outcome: 'empty', vanished: ['9101'], finalized: [], calls: 1 });
    expect(provider.calls.filter((c) => c.method === 'getEventDetail')).toHaveLength(0);
  });

  it('detalhe ao vivo do jogo em destaque quando o plano permite', async () => {
    const final = cupFinal();
    const { provider, poller, tracked, finishedIds } = setup([final]);
    const t1 = new Date(final.kickoff.getTime() + 20 * MIN);
    provider
      .willReturn('listLive', batchAt([final], t1))
      .willReturn('getEventDetail', batchAt([final], t1, true));
    const live = await tracked(t1);
    const r0 = await poller.tick({ now: t1, leagues: ['73'], tracked: live, finalizeBudget: 0 });
    expect(r0.featured).toBeUndefined();
    const live2 = await tracked(t1);
    provider.willReturn('listLive', batchAt([final], t1));
    const r = await poller.tick({
      now: t1,
      leagues: ['73'],
      tracked: live2,
      featured: live2[0],
      finalizeBudget: 0,
    });
    expect(r.featured).toBe('9500');
    expect(r.calls).toBe(2);
    expect(finishedIds).toEqual([]); // ainda em andamento: o cursor do detalhe não é marcado
  });

  it('no encerramento (SIGTERM) o tick grava o listLive e não abre chamada de detalhe; a confirmação fica para depois', async () => {
    const final = cupFinal();
    const { store, provider, poller, tracked } = setup([match, final]);
    const t1 = new Date(kick + 100 * MIN);
    provider.willReturn('listLive', batchAt([match], t1));
    await poller.tick({ now: t1, leagues: ['71'], tracked: await tracked(t1), finalizeBudget: 2 });

    // o jogo saiu do live (pediria a confirmação) e há destaque: com o encerramento já pedido, nenhum detalhe
    const t2 = new Date(kick + 112 * MIN);
    const stop = new AbortController();
    stop.abort();
    provider.willReturn('listLive', batchAt([], t2));
    const live = await tracked(t2);
    const r = await poller.tick({
      now: t2,
      leagues: ['71', '73'],
      tracked: live,
      featured: live.find((c) => c.providerEventId === '9500'),
      finalizeBudget: 2,
      stop: stop.signal,
    });
    expect(r).toMatchObject({ vanished: ['9101'], finalized: [], calls: 1 });
    expect(r.featured).toBeUndefined();
    expect(provider.calls.filter((c) => c.method === 'getEventDetail')).toHaveLength(0);
    expect(store.state('9101')!.status).toBe('live');
    // a tentativa não foi gasta: o bastão passa a confirmação para a próxima líder fazer já no primeiro tick
    expect(poller.exportFinalizeAttempts(t2)).toEqual({});
  });

  describe('líder e reserva', () => {
    const at = (min: number) => new Date(kick + min * MIN);
    const details = (provider: FakeProvider) =>
      provider.calls.filter((c) => c.method === 'getEventDetail').length;

    it('a nova líder herda as tentativas de confirmar o resultado: não repete a chamada da antiga', async () => {
      const { store, provider, poller, tracked } = setup([match]);
      provider.willReturn('listLive', batchAt([match], at(100)));
      await poller.tick({
        now: at(100),
        leagues: ['71'],
        tracked: await tracked(at(100)),
        finalizeBudget: 2,
      });
      // sumiu do live, e o detalhe ainda não diz que acabou
      provider
        .willReturn('listLive', batchAt([], at(101)))
        .willReturn('getEventDetail', batchAt([match], at(100), true));
      await poller.tick({
        now: at(101),
        leagues: ['71'],
        tracked: await tracked(at(101)),
        finalizeBudget: 2,
      });
      expect(details(provider)).toBe(1);

      const successor = new LivePoller(provider, store, { sport: 'football' });
      successor.restoreFinalizeAttempts(
        JSON.parse(JSON.stringify(poller.exportFinalizeAttempts(at(101)))) as Record<
          string,
          { attempts: number; nextAt: number }
        >,
      );
      // dentro do backoff de 1 min da antiga: nada
      provider.willReturn('listLive', batchAt([], at(101.5)));
      await successor.tick({
        now: at(101.5),
        leagues: ['71'],
        tracked: await tracked(at(101.5)),
        finalizeBudget: 2,
      });
      expect(details(provider)).toBe(1);
      // passado o backoff: agora sim
      provider
        .willReturn('listLive', batchAt([], at(102)))
        .willReturn('getEventDetail', batchAt([match], at(112), true));
      await successor.tick({
        now: at(102),
        leagues: ['71'],
        tracked: await tracked(at(102)),
        finalizeBudget: 2,
      });
      expect(details(provider)).toBe(2);
    });

    it('o bastão esquece tentativas de mais de um dia', async () => {
      const { poller } = setup([match]);
      poller.restoreFinalizeAttempts({
        velho: { attempts: 3, nextAt: 0 },
        novo: { attempts: 1, nextAt: 1_000 },
      });
      expect(Object.keys(poller.exportFinalizeAttempts(new Date(1_000)))).toEqual(['velho', 'novo']);
      expect(Object.keys(poller.exportFinalizeAttempts(new Date(24 * 60 * MIN + 500)))).toEqual(['novo']);
    });

    it('o tick tira da memória as tentativas de mais de um dia (#2052)', async () => {
      const { provider, poller, tracked } = setup([match]);
      const now = at(24 * 60 + 10);
      poller.restoreFinalizeAttempts({
        abandonado: { attempts: 9, nextAt: 0 },
        recente: { attempts: 1, nextAt: now.getTime() },
      });
      provider.willReturn('listLive', batchAt([], now));
      await poller.tick({ now, leagues: ['71'], tracked: await tracked(now), finalizeBudget: 0 });
      expect(poller.finalizeAttemptsSize()).toBe(1);
    });

    it('trava perdida antes do tick: nenhuma chamada', async () => {
      const { provider, poller, tracked } = setup([match]);
      const fence = AbortSignal.abort();
      await expect(
        poller.tick({
          now: at(15),
          leagues: ['71'],
          tracked: await tracked(at(15)),
          finalizeBudget: 1,
          fence,
        }),
      ).rejects.toBeInstanceOf(TickFencedError);
      expect(provider.calls).toHaveLength(0);
    });

    it('trava perdida com a chamada no ar: descarta a resposta, sem gravar nem publicar', async () => {
      const { store, provider, poller, tracked } = setup([match]);
      const list = await tracked(at(25));
      provider.willReturn('listLive', batchAt([match], at(25)));
      const fence = new AbortController();
      const listLive = provider.listLive.bind(provider);
      provider.listLive = async (...args) => {
        const result = await listLive(...args);
        fence.abort();
        return result;
      };
      await expect(
        poller.tick({ now: at(25), leagues: ['71'], tracked: list, finalizeBudget: 1, fence: fence.signal }),
      ).rejects.toBeInstanceOf(TickFencedError);
      expect(store.state('9101')).toMatchObject({ status: 'scheduled' });
      expect(store.published).toHaveLength(0);
    });

    it('trava perdida entre as chamadas de detalhe: nenhuma chamada nova e nada gravado', async () => {
      const { store, provider, poller, tracked } = setup([match]);
      provider.willReturn('listLive', batchAt([match], at(100)));
      const first = await tracked(at(100));
      await poller.tick({ now: at(100), leagues: ['71'], tracked: first, finalizeBudget: 1 });
      const batches = store.batches;
      const published = store.published.length;

      // sumiu do live; a trava cai com a primeira confirmação no ar
      const fence = new AbortController();
      const later = await tracked(at(111));
      provider
        .willReturn('listLive', batchAt([], at(111)))
        .willReturn('getEventDetail', batchAt([match], at(111), true));
      const detail = provider.getEventDetail.bind(provider);
      provider.getEventDetail = async (...args) => {
        const result = await detail(...args);
        fence.abort();
        return result;
      };
      await expect(
        poller.tick({
          now: at(111),
          leagues: ['71'],
          tracked: later,
          finalizeBudget: 2,
          fence: fence.signal,
        }),
      ).rejects.toBeInstanceOf(TickFencedError);
      expect(store.batches).toBe(batches);
      expect(store.published).toHaveLength(published);
    });

    it('banco recusou a época: o tick não grava nem publica, e o erro chega a quem chamou', async () => {
      const { store, provider, poller, tracked } = setup([match]);
      provider.willReturn('listLive', batchAt([match], at(25)));
      const list = await tracked(at(25));
      store.atomic = () => Promise.reject(new TickFencedError());
      await expect(
        poller.tick({ now: at(25), leagues: ['71'], tracked: list, finalizeBudget: 1 }),
      ).rejects.toBeInstanceOf(TickFencedError);
      expect(store.batches).toBe(0);
      expect(store.published).toHaveLength(0);
    });
  });
});
