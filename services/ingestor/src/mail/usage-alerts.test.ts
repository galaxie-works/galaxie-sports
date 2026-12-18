import { describe, expect, it } from 'vitest';
import { loadCatalog, type Entitlements } from '@galaxie/billing';
import type { Database, TenantNotificationAudience } from '@galaxie/db';
import { composeUsageMail, sendUsageAlerts, usageMonth, type UsageAlertDeps } from './usage-alerts.js';

const db = {} as Database;
const catalog = loadCatalog();
const now = new Date('2026-12-05T14:35:00Z');

const ent = {
  modules: ['core_data', 'where_to_watch'],
  tiers: { 'where_to_watch.markets': 5 },
  capacity: { viewsPerMonth: 1000, peakConcurrent: 100 },
  isGalaxie: false,
} as unknown as Entitlements;

const audience: TenantNotificationAudience = {
  tenantId: 't1',
  tenantName: 'Marca Um',
  tenantSlug: 'marca-um',
  organizationId: 'o1',
  organizationName: 'Org',
  locale: 'pt-BR',
  country: 'BR',
  recipients: [
    { email: 'dono@example.test', name: 'Ana Souza', role: 'owner', locale: null },
    { email: 'fin@example.test', name: null, role: 'billing', locale: 'es' },
  ],
};

function fakeDeps(over: Partial<UsageAlertDeps> = {}) {
  const claimed = new Set<string>();
  const marks: { id: string; delivered: boolean; recipients: readonly string[] }[] = [];
  const released: string[] = [];
  const sent: { to: string[]; subject: string; text: string }[] = [];
  const deps: UsageAlertDeps = {
    tenants: async () => [{ id: 't1', slug: 'marca-um' }],
    readings: async () => [
      { module: 'where_to_watch', metric: 'active_markets', value: 6 },
      { module: 'core_data', metric: 'widget_views', value: 850 },
    ],
    entitlements: async () => ent,
    catalog: () => catalog,
    audience: async () => audience,
    claim: async (_db, key) => {
      const k = `${key.kind}|${key.ref}`;
      if (claimed.has(k)) return null;
      claimed.add(k);
      return k;
    },
    markSent: async (_db, id, input) => {
      marks.push({ id, delivered: input.delivered, recipients: input.recipients });
    },
    release: async (_db, id) => {
      released.push(id);
      claimed.delete(id);
    },
    send: async (mail) => {
      sent.push({ to: [...mail.to], subject: mail.subject, text: mail.text });
      return { delivered: true };
    },
    links: { console: 'https://console.example.test', store: 'https://console.example.test/store' },
    ...over,
  };
  return { deps, marks, released, sent, claimed };
}

describe('avisos de uso do mês (#1138)', () => {
  it('manda o nível mais alto de cada faixa, registra os de baixo e não repete na rodada seguinte', async () => {
    const { deps, marks, sent } = fakeDeps();
    const r = await sendUsageAlerts(db, now, deps);
    expect(r.month).toBe('2026-12');
    expect(r.examined).toBe(1);
    expect(r.sent.map((n) => [n.kind, n.ref, n.recipients])).toEqual([
      ['usage_warn', '2026-12:capacity.viewsPerMonth', 2],
      ['usage_over', '2026-12:where_to_watch.markets', 2],
    ]);
    expect(r.registered.map((n) => n.kind)).toEqual(['usage_warn', 'usage_full']);
    expect(marks.filter((m) => !m.delivered)).toHaveLength(2);
    expect(sent).toHaveLength(4);
    const over = sent.find((m) => m.subject.includes('passou da faixa'));
    expect(over?.subject).toBe('A marca Marca Um passou da faixa de países do mês');
    expect(over?.text).toContain('6 de 5 países (Where to Watch) neste mês: 1 acima da faixa');
    const views = sent.find((m) => m.subject.includes('80%'));
    expect(views?.text).toContain('850 de 1.000 visualizações de widget (capacidade)');
    // Cada pessoa recebe no próprio idioma (#2213): o financeiro escolheu espanhol.
    const fin = sent.filter((m) => m.to.includes('fin@example.test'));
    expect(fin).toHaveLength(2);
    expect(fin.every((m) => !m.subject.includes('passou da faixa') && !m.subject.includes('A marca'))).toBe(
      true,
    );

    const again = await sendUsageAlerts(db, now, deps);
    expect(again.sent).toHaveLength(0);
    expect(again.registered).toHaveLength(0);
  });

  it('ninguém recebeu: apaga o registro para a próxima rodada tentar; uma marca com erro não derruba as outras', async () => {
    const { deps, released } = fakeDeps({
      tenants: async () => [
        { id: 'tx', slug: 'quebrada' },
        { id: 't1', slug: 'marca-um' },
      ],
      entitlements: async (_db, id) => {
        if (id === 'tx') throw new Error('falhou');
        return ent;
      },
      send: async () => {
        throw new Error('smtp fora');
      },
    });
    const r = await sendUsageAlerts(db, now, deps);
    expect(r.failed.map((f) => [f.tenant, f.error])).toEqual([
      ['quebrada', 'falhou'],
      ['marca-um', 'smtp fora'],
      ['marca-um', 'smtp fora'],
    ]);
    expect(released).toHaveLength(2);
  });

  it('tenant da Galaxie e faixas sem teto não avisam', async () => {
    const { deps, sent } = fakeDeps({
      entitlements: async () => ({ ...ent, isGalaxie: true }) as Entitlements,
    });
    const r = await sendUsageAlerts(db, now, deps);
    expect(r.sent).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('texto em inglês e espanhol, com número no formato do idioma', () => {
    const due = {
      kind: 'usage_full' as const,
      ref: '2026-12:capacity.viewsPerMonth',
      send: true,
      check: { key: 'capacity.viewsPerMonth', used: 10000, limit: 10000, level: 'full' as const, overage: 0 },
    };
    const links = { console: 'https://c.test', store: null };
    const en = composeUsageMail(due, audience, audience.recipients[0]!, 'en', links, {
      metric: 'widget_views',
      module: null,
    });
    expect(en.subject).toBe('Marca Um has reached its monthly widget views tier');
    expect(en.text).toContain('10,000 of 10,000 widget views (capacity)');
    const es = composeUsageMail(due, audience, audience.recipients[0]!, 'es', links, {
      metric: 'widget_views',
      module: null,
    });
    expect(es.text).toContain('vistas de widget (capacidad)');
    expect(usageMonth(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });
});
