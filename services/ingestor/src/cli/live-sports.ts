/**
 * Ao vivo dos esportes com `/games` (#2744 a #2752), um laço por esporte no mesmo processo.
 *   pnpm --filter @galaxie/ingestor live:sports                      # os esportes com o módulo `live` ligado no painel
 *   pnpm --filter @galaxie/ingestor live:sports --esporte nba        # só um (repita para vários), se estiver ligado
 * O módulo nasce desligado em todos os esportes e tiers (MODULES_<ESPORTE>, Ajustes → Dados → Módulos por esporte):
 * sem nenhum ligado, sai sem abrir o banco nem chamar o fornecedor. Quem entra é decidido só pelo tier: uma chamada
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
import { liveStateFromPlan, saveLiveState } from '../live/state.js';
import { PgLiveStore } from '../live/store.js';
import { PgLiveTickStore } from '../live/tick-record.js';
import { logger } from '../logger.js';
import { runCli } from './job-cli.js';

const JOB = 'live:sports';
const IDLE_EXIT_MS = 15 * 60_000;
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
  if (!enabledIn(process.env).length) {
    console.log('Nenhum esporte com o ao vivo ligado (Ajustes → Dados → Módulos por esporte); nada a fazer.');
    return;
  }

  const ctx = contextFromEnv();
  try {
    if (ctx.offline) throw new Error('Sem APISPORTS_KEY o ao vivo não tem fonte.');
    const panel = async (): Promise<NodeJS.ProcessEnv> =>
      applyOverrides(baseEnv, await readRuntimeOverrides(ctx.db), {
        secrets: settingsSecretBox(baseEnv),
        services: ['live'],
      }).env;
    const runs = new PgJobRunStore(ctx.db);
    const runId = await runs.start(JOB);
    const jobId = `job-run:${runId}`;
    const controller = new AbortController();
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.once(signal, () => {
        log.info({ signal }, 'encerrando o ao vivo depois dos ticks em andamento');
        controller.abort();
      });

    try {
      const totals = await superviseSports(
        {
          enabled: async () => enabledIn(await panel()),
          clock: systemLiveClock,
          log,
          run: (sport, signal) => {
            const options = (env: NodeJS.ProcessEnv) => ({ tiers: liveTiers((k) => env[k], sport) });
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
                idleExitMs: IDLE_EXIT_MS,
              },
              refresh: { everyMs: 60_000, load: async () => options(await panel()) },
              hooks: {
                onPlan: (plan) =>
                  saveLiveState(ctx.db, liveStateFromPlan(plan, new Date())).catch((err: unknown) =>
                    log.warn({ sport, err }, 'não foi possível gravar o estado do ao vivo'),
                  ),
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
    }
  } finally {
    await closeDb(ctx.db);
  }
});
