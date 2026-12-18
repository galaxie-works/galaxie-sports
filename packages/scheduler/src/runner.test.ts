import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@galaxie/observability';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runExitCode, runJob, type RunRecorder } from './runner.js';
import type { ScheduledJob } from './schedule.js';

let dir: string;
const logger = createLogger({ service: 'test', level: 'silent' });

class MemoryRecorder implements RunRecorder {
  rows = new Map<
    string,
    { job: string; status: string; error: string | null; stats?: Record<string, unknown> }
  >();
  async start(job: string, stats?: Record<string, unknown>) {
    const id = `run-${this.rows.size + 1}`;
    this.rows.set(id, { job, status: 'running', error: null, ...(stats ? { stats } : {}) });
    return id;
  }
  async finish(
    id: string,
    status: 'ok' | 'error' | 'budget_skipped',
    error: string | null,
    stats: Record<string, unknown>,
  ) {
    const prev = this.rows.get(id)!;
    this.rows.set(id, { ...prev, status, error, stats: { ...prev.stats, ...stats } });
  }
}

const job = (script: string, extra: Partial<ScheduledJob> = {}): ScheduledJob => ({
  name: 'teste',
  description: '',
  cron: '* * * * *',
  script,
  args: [],
  timeoutMs: 10_000,
  ...extra,
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'galaxie-runner-'));
  await writeFile(join(dir, 'ok.mjs'), 'if (!process.env.GALAXIE_SCHEDULER_RUN_ID) process.exit(3);');
  await writeFile(join(dir, 'fail.mjs'), 'process.exit(2);');
  // job que gravou o determinístico por falta de orçamento de IA (só sabe que veio do scheduler pelo env)
  await writeFile(
    join(dir, 'budget.mjs'),
    "if (process.env.GALAXIE_INVOKER !== 'scheduler') process.exit(3); process.exit(75);",
  );
  await writeFile(join(dir, 'hang.mjs'), 'setInterval(() => {}, 1000);');
  // sai 0 só se o heap do processo for o pedido (velho + 24 MB da geração nova, ±10%) e o nome da sessão do
  // Postgres for o do job
  await writeFile(
    join(dir, 'heap.mjs'),
    [
      "import { getHeapStatistics } from 'node:v8';",
      'const mb = getHeapStatistics().heap_size_limit / 2 ** 20;',
      'const want = Number(process.argv[2]) + 24;',
      "if (process.env.PGAPPNAME !== 'galaxie-job:teste') process.exit(4);",
      'process.exit(Math.abs(mb - want) / want < 0.1 ? 0 : 5);',
    ].join('\n'),
  );
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('runJob', () => {
  it('registra sucesso e repassa o id da execução ao processo filho', async () => {
    const recorder = new MemoryRecorder();
    const result = await runJob(job('ok.mjs'), { cwd: dir, recorder, logger, trigger: 'manual' });
    expect(result).toMatchObject({ status: 'ok', exitCode: 0, runId: 'run-1' });
    expect(recorder.rows.get('run-1')).toMatchObject({ job: 'teste', status: 'ok', error: null });
    expect(recorder.rows.get('run-1')!.stats).toMatchObject({ exit_code: 0, trigger: 'manual' });
  });

  it('o filho roda com o heap do job (ou o padrão) e com o nome do job no Postgres', async () => {
    const own = await runJob(job('heap.mjs', { heapMb: 96, args: ['96'] }), {
      cwd: dir,
      logger,
      trigger: 'manual',
    });
    expect(own).toMatchObject({ status: 'ok', exitCode: 0 });
    const fallback = await runJob(job('heap.mjs', { args: ['160'] }), {
      cwd: dir,
      logger,
      trigger: 'manual',
      heapMb: 160,
    });
    expect(fallback).toMatchObject({ status: 'ok', exitCode: 0 });
  });

  it('registra falha com o código de saída', async () => {
    const recorder = new MemoryRecorder();
    const result = await runJob(job('fail.mjs'), { cwd: dir, recorder, logger, trigger: 'schedule' });
    expect(result.status).toBe('error');
    expect(recorder.rows.get('run-1')).toMatchObject({
      status: 'error',
      error: 'processo terminou com código 2',
    });
  });

  it('saída 75 (orçamento de IA recusou) vira budget_skipped, não erro; o job sabe que veio do scheduler', async () => {
    const recorder = new MemoryRecorder();
    const result = await runJob(job('budget.mjs'), { cwd: dir, recorder, logger, trigger: 'schedule' });
    expect(result).toMatchObject({ status: 'budget_skipped', exitCode: 75 });
    expect(recorder.rows.get('run-1')).toMatchObject({ status: 'budget_skipped', error: null });
  });

  it('scheduler --run sai 0 com budget_skipped (gravou o determinístico) e 1 com erro', () => {
    expect(runExitCode('ok')).toBe(0);
    expect(runExitCode('budget_skipped')).toBe(0);
    expect(runExitCode('error')).toBe(1);
    expect(runExitCode('skipped')).toBe(1);
  });

  it('encerra o job que passa do tempo limite', async () => {
    const recorder = new MemoryRecorder();
    const result = await runJob(job('hang.mjs', { timeoutMs: 300 }), {
      cwd: dir,
      recorder,
      logger,
      trigger: 'schedule',
      killGraceMs: 200,
    });
    expect(result).toMatchObject({ status: 'error', timedOut: true });
    expect(recorder.rows.get('run-1')!.error).toMatch(/tempo limite/);
  });

  it('o job que fica no ar (keepAlive) não tem tempo limite: só o encerramento o para', async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 400);
    const result = await runJob(job('hang.mjs', { keepAlive: true, timeoutMs: 100 }), {
      cwd: dir,
      logger,
      trigger: 'keepalive',
      signal: stop.signal,
    });
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(350);
  });

  it('roda mesmo sem banco para registrar', async () => {
    const result = await runJob(job('fail.mjs'), { cwd: dir, logger, trigger: 'manual' });
    expect(result).toMatchObject({ status: 'error', runId: undefined });
  });

  it('trava ocupada por outro processo: pula sem rodar nem registrar', async () => {
    const recorder = new MemoryRecorder();
    const result = await runJob(job('ok.mjs'), {
      cwd: dir,
      recorder,
      logger,
      trigger: 'manual',
      lock: async () => null,
    });
    expect(result).toMatchObject({
      status: 'skipped',
      skipReason: 'already_running',
      runId: undefined,
      exitCode: null,
    });
    expect(recorder.rows.size).toBe(0);
  });

  it('solta a trava ao terminar (também em falha) e pula a execução se a trava não responder', async () => {
    const released: string[] = [];
    const lock = async (name: string) => ({
      release: async () => {
        released.push(name);
      },
    });
    const recorder = new MemoryRecorder();
    expect(
      (await runJob(job('fail.mjs'), { cwd: dir, recorder, logger, trigger: 'schedule', lock })).status,
    ).toBe('error');
    expect(released).toEqual(['teste']);
    const offline = await runJob(job('ok.mjs'), {
      cwd: dir,
      recorder,
      logger,
      trigger: 'schedule',
      lock: async () => {
        throw new Error('banco fora');
      },
    });
    expect(offline).toMatchObject({ status: 'skipped', skipReason: 'lock_error', runId: undefined });
    expect(recorder.rows.size).toBe(1);
  });

  it('trava por cópia: o nome leva a cópia do scheduler, que fica na execução (a outra cópia confere a órfã por ela)', async () => {
    const asked: string[] = [];
    const lock = async (name: string) => {
      asked.push(name);
      return { release: async () => {} };
    };
    const recorder = new MemoryRecorder();
    await runJob(job('ok.mjs', { lock: 'instance' }), {
      cwd: dir,
      recorder,
      logger,
      trigger: 'keepalive',
      lock,
      instance: 'copia-a',
    });
    await runJob(job('ok.mjs'), {
      cwd: dir,
      recorder,
      logger,
      trigger: 'schedule',
      lock,
      instance: 'copia-a',
    });
    expect(asked).toEqual(['teste@copia-a', 'teste']);
    expect(recorder.rows.get('run-1')!.stats).toMatchObject({ instance: 'copia-a', trigger: 'keepalive' });
    expect(recorder.rows.get('run-2')!.stats).not.toHaveProperty('instance');
  });
});
