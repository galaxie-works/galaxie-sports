import { describe, expect, it } from 'vitest';
import { createMetrics, DB_COLLECTOR_TTL_MS } from './registry.js';

describe('createMetrics sem banco', () => {
  it('expõe latência HTTP, intervalo ao vivo e métricas do processo', async () => {
    const { registry, httpDuration } = createMetrics({ livePollIntervalSeconds: 120 });
    httpDuration.observe({ method: 'GET', route: '/health', status_code: '200' }, 0.012);
    const text = await registry.metrics();
    expect(text).toContain(
      'galaxie_http_request_duration_seconds_bucket{le="0.025",method="GET",route="/health",status_code="200"} 1',
    );
    expect(text).toContain('galaxie_live_poll_interval_seconds 120');
    expect(text).toContain('process_cpu_user_seconds_total');
    expect(text).not.toContain('galaxie_quota_remaining');
  });

  it('métricas do pico do ao vivo nascem em 0 (o increase() dos alertas vê o primeiro incremento)', async () => {
    const { registry, sseConnections, gapsAbandoned } = createMetrics({ defaultMetrics: false });
    sseConnections.set(3);
    gapsAbandoned.inc({ consumer: 'sse', reason: 'timeout' });
    const text = await registry.metrics();
    expect(text).toContain('galaxie_sse_connections_open 3');
    expect(text).toContain('galaxie_sse_connections_rejected_total{reason="process_limit"} 0');
    expect(text).toContain('galaxie_change_feed_gaps_abandoned_total{consumer="sse",reason="timeout"} 1');
    expect(text).toContain(
      'galaxie_change_feed_gaps_abandoned_total{consumer="cache-purge",reason="max_seen"} 0',
    );
    expect(text).toContain('galaxie_cache_requests_total{result="stale"} 0');
  });

  it('chat ao vivo (#980): salas e pessoas lidas da fonte no scrape; envios e lotes nascem em 0', async () => {
    const { registry, chat } = createMetrics({ defaultMetrics: false });
    let text = await registry.metrics();
    expect(text).toContain('galaxie_chat_rooms_active 0');
    expect(text).toContain('galaxie_chat_messages_total{outcome="flood"} 0');
    expect(text).toContain('galaxie_chat_batches_total{mode="crowd"} 0');
    chat.viewers.source = () => [
      { tenant: 't1', listeners: 5 },
      { tenant: 't1', listeners: 2 },
      { tenant: 't2', listeners: 9 },
    ];
    chat.messages.inc({ outcome: 'published' });
    chat.delivery.observe(0.8);
    text = await registry.metrics();
    expect(text).toContain('galaxie_chat_viewers{tenant="t1"} 7');
    expect(text).toContain('galaxie_chat_viewers{tenant="t2"} 9');
    expect(text).toContain('galaxie_chat_rooms_active 3');
    expect(text).toContain('galaxie_chat_room_viewers_max 9');
    expect(text).toContain('galaxie_chat_messages_total{outcome="published"} 1');
    expect(text).toContain('galaxie_chat_delivery_seconds_bucket{le="1"} 1');
    // tenant sem ninguém some da série (não fica preso no último valor)
    chat.viewers.source = () => [{ tenant: 't2', listeners: 1 }];
    text = await registry.metrics();
    expect(text).not.toContain('galaxie_chat_viewers{tenant="t1"}');
  });

  it('exige a política de cota quando há banco', () => {
    expect(() => createMetrics({ db: {} as never, defaultMetrics: false })).toThrow(/policyFor/);
  });
});

describe('intervalo dos coletores de banco', () => {
  it('nenhum lê o banco mais de uma vez por scrape (30 s); jobs a cada minuto e tamanho a cada 10 min', () => {
    for (const ms of Object.values(DB_COLLECTOR_TTL_MS)) expect(ms).toBeGreaterThanOrEqual(25_000);
    // o ao vivo renova a cada scrape: com o prazo igual ao intervalo, parte das coletas reaproveitaria a anterior
    expect(DB_COLLECTOR_TTL_MS.live).toBeLessThan(30_000);
    expect(DB_COLLECTOR_TTL_MS.jobs).toBeGreaterThanOrEqual(60_000);
    expect(DB_COLLECTOR_TTL_MS.db_size).toBeGreaterThanOrEqual(600_000);
  });
});
