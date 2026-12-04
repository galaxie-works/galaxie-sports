import { Registry } from 'prom-client';
import { describe, expect, it } from 'vitest';
import { registerWorkerMetrics } from './worker.js';

describe('registerWorkerMetrics', () => {
  it('lê as tarefas em execução a cada coleta e mede a duração por tipo e destino', async () => {
    const registry = new Registry();
    let running: Record<string, number> = { 'example.echo': 1, 'assets.mirror': 0 };
    const metrics = registerWorkerMetrics(registry, () => running);
    metrics.observe('example.echo', 'done', 12);
    let body = await registry.metrics();
    expect(body).toContain('worker_tasks_running{type="example.echo"} 1');
    expect(body).toContain('worker_tasks_running{type="assets.mirror"} 0');
    expect(body).toContain('worker_task_duration_seconds_count{type="example.echo",result="done"} 1');
    expect(body).toContain(
      'worker_task_duration_seconds_bucket{le="15",type="example.echo",result="done"} 1',
    );
    running = { 'example.echo': 0, 'assets.mirror': 2 };
    body = await registry.metrics();
    expect(body).toContain('worker_tasks_running{type="example.echo"} 0');
    expect(body).toContain('worker_tasks_running{type="assets.mirror"} 2');
  });
});
