/**
 * Ao vivo dos esportes com `/games` (#2744 a #2752), um laço por esporte no mesmo processo.
 *   pnpm --filter @galaxie/ingestor live:sports                      # os esportes com o módulo `live` ligado no painel
 *   pnpm --filter @galaxie/ingestor live:sports --esporte nba        # só um (repita para vários), se estiver ligado
 * O módulo nasce desligado em todos os esportes e tiers (MODULES_<ESPORTE>, Ajustes → Dados → Módulos por esporte):
 * sem nenhum ligado, sai sem chamar o fornecedor (só fecha no banco as janelas que um esporte desligado deixou). Quem entra é decidido só pelo tier: uma chamada
 * traz todas as ligas do esporte, então liga a mais não custa cota. O futebol é do live-run.
 * Roda uma cópia por vez (trava do job no scheduler); sai quando não há jogo perto, e o cron sobe de novo.
 */
import { parseArgs } from 'node:util';
import { closeDb, readRuntimeOverrides } from '@galaxie/db';
import { ApiSportsLiveGamesProvider, isLiveGameSport, LIVE_GAME_SPORTS } from '@galaxie/providers';
import { applyOverrides, runtimeBaseEnv } from '@galaxie/runtime-config';
import { settingsSecretBox } from '@galaxie/runtime-config/sealed';
import { contextFromEnv } from '../context.js';
import { PgJobRunStore } from '../jobs/runtime/job-run-store.js';
import { liveTiers } from '../live/module-tiers.js';
import { LiveRunner, systemLiveClock } from '../live/runner.js';
import { superviseSports } from '../live/sports-supervisor.js';
import { closeLiveStates, liveStateFromPlan, saveLiveState } from '../live/state.js';
import { PgLiveStore } from '../live/store.js';
import { PgLiveTickStore } from '../live/tick-record.js';
import { logger } from '../logger.js';
import { runCli } from './job-cli.js';

const JOB = 'live:sports';
const IDLE_EXIT_MS = 15 * 60_000;
/** Sai sozinho, com a execução em dia, antes do limite de 20 h do scheduler; o cron sobe outra em até 5 min. */
const MAX_RUN_MS = 18 * 3_600_000;
/** Jogo que a fonte ainda dá em andamento segue no plano até 6 h (beisebol com chuva, prorrogações). */
const HARD_CAP_MIN = 360;
/** Estado igual só é regravado neste intervalo. */
const STATE_EVERY_MS = 60_000;
const baseEnv = runtimeBaseEnv(process.env);
const log = logger.child({ component: 'live-sports' });

await runCli(async () => {
  const { values } = parseArgs({
    options: { esporte: { type: 'string', multiple: true, default: [] } },
    strict: true,
  });
  const unknown = values.esporte.filter((s) => !isLiveGameSport(s));
  if (unknown.length)
    throw new Error(
      `Sem ao vivo por este job: ${unknown.join(', ')}. Válidos: ${Object.keys(LIVE_GAME_SPORTS).join(', ')}.`,
    );
  const sports = values.esporte.length ? values.esporte : Object.keys(LIVE_GAME_SPORTS);
  const enabledIn = (env: NodeJS.ProcessEnv) => sports.filter((s) => liveTiers((k) => env[k], s).length > 0);

  const ctx = contextFromEnv();
  try {
    const panel = async (): Promise<NodeJS.ProcessEnv> =>
      applyOverrides(baseEnv, await readRuntimeOverrides(ctx.db), {
        secrets: settingsSecretBox(baseEnv),
        services: ['live'],
      }).env;
    const enabledNow = enabledIn(await panel());
    // só o scheduler tem a trava do job: à mão, pode haver outra cópia no ar, e o estado e a execução são dela
    const owner = process.env.GALAXIE_INVOKER === 'scheduler';
    if (owner)
      await closeLiveStates(
        ctx.db,
        sports.filter((s) => !enabledNow.includes(s)),
      );
    if (!enabledNow.length) {
      console.log(
        'Nenhum esporte com o ao vivo ligado (Ajustes → Dados → Módulos por esporte); nada a fazer.',
      );
      return;
    }
    if (ctx.offline) throw new Error('Sem APISPORTS_KEY o ao vivo não tem fonte.');
    const runs = new PgJobRunStore(ctx.db);
    // com a trava do job, execução ainda aberta é de um processo que morreu
    if (owner) await runs.closeInterrupted(JOB, 'interrompido: o processo morreu sem encerrar');
    const runId = await runs.start(JOB);
    const jobId = `job-run:${runId}`;
    const controller = new AbortController();
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.once(signal, () => {
        log.info({ signal }, 'encerrando o ao vivo depois dos ticks em andamento');
        controller.abort();
      });

    const deadline = setTimeout(() => {
      log.info('tempo máximo da execução; encerrando para o cron subir outra');
      controller.abort();
    }, MAX_RUN_MS);
    deadline.unref();

    try {
      const totals = await superviseSports(
        {
          enabled: async () => enabledIn(await panel()),
          clock: systemLiveClock,
          log,
          run: (sport, signal) => {
            const options = (env: NodeJS.ProcessEnv) => ({ tiers: liveTiers((k) => env[k], sport) });
            let lastState = { key: '', at: 0 };
            return new LiveRunner({
              sport,
              provider: new ApiSportsLiveGamesProvider(ctx.client, { priority: 'LIVE', jobId }),
              store: new PgLiveStore(ctx.db),
              governor: ctx.governor,
              log: logger.child({ component: 'live-sports', sport }),
              jobId,
              tickRecord: new PgLiveTickStore(ctx.db, 'api-sports'),
              // o tier decide; o detalhe do jogo em destaque é do futebol
              options: {
                ...options(process.env),
                minPriority: 'none',
                featured: 'off',
                hardCapMin: HARD_CAP_MIN,
                callPerDate: isLiveGameSport(sport) && LIVE_GAME_SPORTS[sport] === 'date',
                idleExitMs: IDLE_EXIT_MS,
              },
              refresh: { everyMs: 60_000, load: async () => options(await panel()) },
              hooks: {
                onPlan: async (plan) => {
                  const state = liveStateFromPlan(plan, new Date());
                  const key = JSON.stringify({ ...state, updatedAt: null });
                  if (key === lastState.key && Date.now() - lastState.at < STATE_EVERY_MS) return;
                  lastState = { key, at: Date.now() };
                  await saveLiveState(ctx.db, state).catch((err: unknown) =>
                    log.warn({ sport, err }, 'não foi possível gravar o estado do ao vivo'),
                  );
                },
              },
            }).run(signal);
          },
        },
        controller.signal,
      );
      const failed = [...totals].filter(([, t]) => t.error);
      await runs.finish(runId, {
        status: !failed.length ? 'ok' : failed.length === totals.size ? 'error' : 'partial',
        callsSpent: [...totals.values()].reduce((n, t) => n + t.calls, 0),
        stats: Object.fromEntries(totals),
        ...(failed.length ? { error: failed.map(([s, t]) => `${s}: ${t.error}`).join('; ') } : {}),
      });
      if (failed.length) process.exitCode = 1;
      log.info(Object.fromEntries(totals), 'ao vivo dos outros esportes encerrado');
    } catch (err) {
      await runs.finish(runId, { status: 'error', callsSpent: 0, stats: {}, error: String(err) });
      throw err;
    } finally {
      clearTimeout(deadline);
    }
  } finally {
    await closeDb(ctx.db);
  }
});
