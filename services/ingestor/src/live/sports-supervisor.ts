/**
 * Ao vivo dos outros esportes (#2744 a #2752): um laço por esporte ligado no painel, todos no mesmo processo (nove
 * processos não caberiam na memória do serviço `live`). Cada laço tem a cota, o plano e o intervalo do esporte dele; o
 * erro de um não derruba os outros.
 */
import type { LiveClock, LiveLogger, LiveRunSummary } from './runner.js';

export interface SportTotals {
  runs: number;
  ticks: number;
  calls: number;
  errors: number;
  changes: number;
  finalized: number;
  /** O laço caiu e ainda não voltou a rodar bem. */
  error?: string;
}

export interface SportsSupervisorDeps {
  /** Esportes com algum tier ligado agora (relido do painel a cada volta). */
  enabled(): Promise<readonly string[]>;
  /** Roda o laço de um esporte até ele ficar ocioso ou `signal` abortar. */
  run(sport: string, signal: AbortSignal): Promise<LiveRunSummary>;
  clock: LiveClock;
  log: LiveLogger;
  /** Intervalo da releitura do painel. */
  pollMs?: number;
  /** Espera antes de subir de novo o laço que ficou ocioso ou caiu. */
  restartMs?: number;
}

/** Termina quando nenhum laço está no ar (o cron do scheduler sobe o job de novo) ou quando `signal` aborta. */
export async function superviseSports(
  deps: SportsSupervisorDeps,
  signal: AbortSignal,
): Promise<Map<string, SportTotals>> {
  const pollMs = deps.pollMs ?? 60_000;
  const restartMs = deps.restartMs ?? 5 * 60_000;
  const totals = new Map<string, SportTotals>();
  const running = new Map<string, Promise<void>>();
  const restartAt = new Map<string, number>();

  const start = (sport: string) => {
    const t = totals.get(sport) ?? { runs: 0, ticks: 0, calls: 0, errors: 0, changes: 0, finalized: 0 };
    totals.set(sport, t);
    t.runs += 1;
    const loop = (async () => {
      try {
        const s = await deps.run(sport, signal);
        t.ticks += s.ticks;
        t.calls += s.calls;
        t.errors += s.errors;
        t.changes += s.changes;
        t.finalized += s.finalized;
        delete t.error;
      } catch (err) {
        t.errors += 1;
        t.error = err instanceof Error ? err.message : String(err);
        deps.log.error({ sport, err }, 'o ao vivo do esporte caiu; os outros seguem');
      } finally {
        running.delete(sport);
        restartAt.set(sport, deps.clock.now() + restartMs);
      }
    })();
    running.set(sport, loop);
  };

  let enabled = await deps.enabled();
  while (!signal.aborted) {
    for (const sport of enabled)
      if (!running.has(sport) && deps.clock.now() >= (restartAt.get(sport) ?? -Infinity)) start(sport);
    if (!running.size) break;
    const wake = new AbortController();
    await Promise.race([
      deps.clock.sleep(pollMs, AbortSignal.any([signal, wake.signal])),
      Promise.all(running.values()),
    ]);
    wake.abort();
    if (!running.size) break;
    try {
      enabled = await deps.enabled();
    } catch (err) {
      deps.log.warn({ err }, 'não foi possível reler os esportes do ao vivo; mantendo os atuais');
    }
  }
  await Promise.all(running.values());
  return totals;
}
