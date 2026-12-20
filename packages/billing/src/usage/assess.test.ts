import { describe, expect, it } from 'vitest';
import { loadCatalog, tierUsage } from '../catalog/catalog.js';
import {
  assessUsage,
  dueUsageAlerts,
  levelOf,
  projectedUsage,
  usageAlerts,
  type UsageCheck,
} from './assess.js';

const catalog = loadCatalog();
const usage = tierUsage(catalog);

const ent = {
  modules: ['core_data', 'where_to_watch', 'live_chat'] as const,
  tiers: { 'where_to_watch.markets': 3, 'live_chat.peak_connections': 5_000 },
  capacity: { tier: 'C1' as const, viewsPerMonth: 1_000_000, peakConcurrent: 5_000, chatWriters: 1_000 },
};

describe('assessUsage (F6, #1138)', () => {
  it('níveis: aviso em 80%, cheio em 100%, excedente acima; sem teto é sempre ok', () => {
    expect(levelOf(79, 100)).toBe('ok');
    expect(levelOf(80, 100)).toBe('warn');
    expect(levelOf(100, 100)).toBe('full');
    expect(levelOf(101, 100)).toBe('over');
    expect(levelOf(10 ** 9, null)).toBe('ok');
    expect(levelOf(0, 0)).toBe('ok');
    expect(levelOf(1, 0)).toBe('over');
  });

  it('faixas dos módulos e capacidade da organização', () => {
    const checks = assessUsage(
      { ...ent, modules: [...ent.modules] },
      [
        { tenantId: 't1', module: 'where_to_watch', metric: 'active_markets', value: 4 },
        { tenantId: 't1', module: 'live_chat', metric: 'peak_connections', value: 4_200 },
        { tenantId: 't1', module: 'core_data', metric: 'widget_views', value: 700_000 },
        { tenantId: 't1', module: 'where_to_watch', metric: 'widget_views', value: 450_000 },
      ],
      usage,
      't1',
    );
    expect(checks).toEqual([
      { key: 'capacity.peakConcurrent', used: 4_200, limit: 5_000, level: 'warn', overage: 0 },
      { key: 'capacity.viewsPerMonth', used: 1_150_000, limit: 1_000_000, level: 'over', overage: 150_000 },
      { key: 'live_chat.peak_connections', used: 4_200, limit: 5_000, level: 'warn', overage: 0 },
      { key: 'where_to_watch.markets', used: 4, limit: 3, level: 'over', overage: 1 },
    ]);
    expect(usageAlerts(checks)).toHaveLength(4);
  });

  it('tenant da Galaxie não tem faixa nem excedente', () => {
    expect(
      assessUsage(
        { ...ent, modules: [...ent.modules], isGalaxie: true },
        [{ tenantId: 't1', module: 'core_data', metric: 'widget_views', value: 10 ** 9 }],
        usage,
        't1',
      ),
    ).toEqual([]);
  });

  it('faixa de módulo que o tenant não tem fica de fora', () => {
    const checks = assessUsage({ ...ent, modules: ['core_data'] }, [], usage, 't1');
    expect(checks.map((c) => c.key)).toEqual(['capacity.peakConcurrent', 'capacity.viewsPerMonth']);
  });

  it('a capacidade soma todas as marcas da organização; a faixa do módulo é só da marca (#1965)', () => {
    const readings = [
      { tenantId: 't1', module: 'where_to_watch' as const, metric: 'active_markets' as const, value: 2 },
      { tenantId: 't1', module: 'live_chat' as const, metric: 'peak_connections' as const, value: 3_000 },
      { tenantId: 't1', module: 'core_data' as const, metric: 'widget_views' as const, value: 600_000 },
      { tenantId: 't2', module: 'where_to_watch' as const, metric: 'active_markets' as const, value: 9 },
      { tenantId: 't2', module: 'live_chat' as const, metric: 'peak_connections' as const, value: 2_500 },
      { tenantId: 't2', module: 'core_data' as const, metric: 'widget_views' as const, value: 500_000 },
    ];
    const used = (tenantId: string) =>
      Object.fromEntries(
        assessUsage({ ...ent, modules: [...ent.modules] }, readings, usage, tenantId).map((c) => [
          c.key,
          c.used,
        ]),
      );
    expect(used('t1')).toEqual({
      'capacity.peakConcurrent': 5_500,
      'capacity.viewsPerMonth': 1_100_000,
      'live_chat.peak_connections': 3_000,
      'where_to_watch.markets': 2,
    });
    expect(used('t2')).toMatchObject({ 'capacity.viewsPerMonth': 1_100_000, 'where_to_watch.markets': 9 });
  });

  it('as medidas vêm do metric das faixas no modules.yaml', () => {
    expect(usage).toEqual({
      'live_chat.peak_connections': { module: 'live_chat', metric: 'peak_connections' },
      'where_to_watch.markets': { module: 'where_to_watch', metric: 'active_markets' },
      'live_intelligence.enriched_games': { module: 'live_intelligence', metric: 'enriched_games' },
    });
  });
});

describe('dueUsageAlerts (#1138)', () => {
  const c = (key: string, used: number, limit: number | null): UsageCheck => ({
    key,
    used,
    limit,
    level: levelOf(used, limit),
    overage: limit === null ? 0 : Math.max(0, used - limit),
  });

  it('um aviso por nível até o atual; só o atual sai por e-mail', () => {
    const due = dueUsageAlerts(
      [
        c('capacity.viewsPerMonth', 10, 100),
        c('where_to_watch.markets', 4, 5),
        c('live_chat.peak_connections', 6000, 5000),
      ],
      '2026-12',
    );
    expect(due.map((d) => [d.kind, d.ref, d.send])).toEqual([
      ['usage_warn', '2026-12:where_to_watch.markets', true],
      ['usage_warn', '2026-12:live_chat.peak_connections', false],
      ['usage_full', '2026-12:live_chat.peak_connections', false],
      ['usage_over', '2026-12:live_chat.peak_connections', true],
    ]);
  });

  it('faixa cheia avisa 100%; sem teto nunca avisa', () => {
    const due = dueUsageAlerts(
      [c('where_to_watch.markets', 5, 5), c('capacity.peakConcurrent', 10 ** 6, null)],
      '2026-12',
    );
    expect(due.map((d) => [d.kind, d.send])).toEqual([
      ['usage_warn', false],
      ['usage_full', true],
    ]);
  });
});

describe('projectedUsage (#1138)', () => {
  it('leva o ritmo dos dias corridos ao mês; pico não se projeta', () => {
    // 10 de 30 dias corridos em novembro: o triplo
    expect(projectedUsage(300, 'sum', new Date('2026-11-11T00:00:00Z'))).toBe(900);
    // primeira hora do mês conta um dia inteiro
    expect(projectedUsage(10, 'sum', new Date('2026-11-01T01:00:00Z'))).toBe(300);
    expect(projectedUsage(70, 'max', new Date('2026-11-11T00:00:00Z'))).toBe(70);
    expect(projectedUsage(0, 'sum', new Date('2026-11-11T00:00:00Z'))).toBe(0);
  });
});
