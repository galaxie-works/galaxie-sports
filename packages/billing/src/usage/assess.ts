import type { ApiModule, ModuleUsageMetric } from '@galaxie/db/schema';
import type { Entitlements } from '../entitlements/resolve.js';

/**
 * Medição ligada à faixa (plataforma comercial F6, #1138): compara o uso do mês com o que o tenant contratou. Nunca
 * desliga nada: aviso em 80% e em 100%, e o que passa da faixa vira excedente (cobrado no fechamento do mês, F4).
 */

/** Uma leitura consolidada do mês (`api.module_usage_monthly`). */
export type UsageReading = { module: ApiModule; metric: ModuleUsageMetric; value: number };

/** Uma leitura com a marca que a produziu (`organizationUsageReadings` do `@galaxie/db`). */
export type TenantUsageReading = UsageReading & { tenantId: string };

export const USAGE_WARN_RATIO = 0.8;

export type UsageLevel = 'ok' | 'warn' | 'full' | 'over';

export type UsageCheck = {
  /** Faixa do módulo (`live_chat.peak_connections`) ou da capacidade (`capacity.viewsPerMonth`). */
  key: string;
  used: number;
  /** null = sem teto no catálogo (C4, sob reserva): sempre `ok`. */
  limit: number | null;
  level: UsageLevel;
  /** Quanto passou da faixa (0 dentro dela). */
  overage: number;
};

/**
 * Qual medida alimenta cada faixa de módulo: `tierUsage(catalog)`, do `metric` de cada faixa no `modules.yaml` (#1446).
 * Faixa sem medida (ex.: `communities.max_communities`, contada no cadastro e não no uso) fica de fora da avaliação.
 */
export type TierUsage = Readonly<Record<string, { module: ApiModule; metric: ModuleUsageMetric }>>;

export function levelOf(used: number, limit: number | null): UsageLevel {
  if (limit === null) return 'ok';
  if (used > limit) return 'over';
  // faixa zero sem uso não pede aviso
  if (used === limit) return used > 0 ? 'full' : 'ok';
  if (used >= limit * USAGE_WARN_RATIO) return 'warn';
  return 'ok';
}

const check = (key: string, used: number, limit: number | null): UsageCheck => ({
  key,
  used,
  limit,
  level: levelOf(used, limit),
  overage: limit === null ? 0 : Math.max(0, used - limit),
});

/** A faixa é da capacidade da organização (e não de um módulo da marca)? */
export const isCapacityKey = (key: string): boolean => key.startsWith('capacity.');

/**
 * Avalia o mês: as faixas dos módulos que a marca tem, com o uso dela, e a faixa de capacidade, que é da organização
 * (#1965), com o uso de todas as marcas: visualizações de widget somadas; pico ao mesmo tempo = soma do maior
 * `peak_connections` de cada marca (estimativa por cima: os picos podem não ter sido no mesmo minuto; e só o chat mede
 * conexões). Em ordem de chave.
 */
export function assessUsage(
  ent: Pick<Entitlements, 'modules' | 'tiers' | 'capacity'> & Partial<Pick<Entitlements, 'isGalaxie'>>,
  /** Uso de todas as marcas da organização. */
  readings: readonly TenantUsageReading[],
  usage: TierUsage,
  /** A marca avaliada. */
  tenantId: string,
): UsageCheck[] {
  // o tenant da Galaxie (cliente zero) consome sem cobrança: nada de faixa nem excedente
  if (ent.isGalaxie) return [];
  const value = (module: ApiModule, metric: ModuleUsageMetric) =>
    readings
      .filter((r) => r.tenantId === tenantId && r.module === module && r.metric === metric)
      .reduce((max, r) => Math.max(max, r.value), 0);
  const out: UsageCheck[] = [];
  for (const [key, limit] of Object.entries(ent.tiers)) {
    const source = usage[key];
    if (!source || !ent.modules.includes(source.module)) continue;
    out.push(check(key, value(source.module, source.metric), limit));
  }
  const views = readings.filter((r) => r.metric === 'widget_views').reduce((sum, r) => sum + r.value, 0);
  const peaks = new Map<string, number>();
  for (const r of readings)
    if (r.metric === 'peak_connections') peaks.set(r.tenantId, Math.max(peaks.get(r.tenantId) ?? 0, r.value));
  const peak = [...peaks.values()].reduce((sum, v) => sum + v, 0);
  out.push(check('capacity.viewsPerMonth', views, ent.capacity.viewsPerMonth));
  out.push(check('capacity.peakConcurrent', peak, ent.capacity.peakConcurrent));
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** O que pede aviso (80%, 100% ou acima), para o painel e o e-mail. */
export function usageAlerts(checks: readonly UsageCheck[]): UsageCheck[] {
  return checks.filter((c) => c.level !== 'ok');
}

/** O aviso de cada nível acima de `ok` (`billing.tenant_notification.kind`). */
export const USAGE_ALERT_KINDS = { warn: 'usage_warn', full: 'usage_full', over: 'usage_over' } as const;
export type UsageAlertKind = (typeof USAGE_ALERT_KINDS)[keyof typeof USAGE_ALERT_KINDS];

const ALERT_ORDER = ['warn', 'full', 'over'] as const;

export type DueUsageAlert = {
  kind: UsageAlertKind;
  /** `<YYYY-MM>:<faixa>`: um aviso de cada nível por faixa e por mês. */
  ref: string;
  /** false = só registrar (um nível mais alto já foi alcançado no mesmo mês: o mais baixo não chega depois). */
  send: boolean;
  check: UsageCheck;
};

/**
 * Os avisos devidos no mês (puro): para cada faixa em `warn`, `full` ou `over`, um registro de cada nível até o atual;
 * só o do nível atual sai por e-mail, os de baixo ficam registrados sem envio (quem saltou de 50% para 120% recebe só
 * o de excedente). A idempotência é do registro (`tenant_notification`, tenant × kind × ref): a próxima rodada do mês
 * não repete. Nunca desliga nada: o aviso é só aviso.
 */
export function dueUsageAlerts(checks: readonly UsageCheck[], month: string): DueUsageAlert[] {
  const out: DueUsageAlert[] = [];
  for (const check of checks) {
    if (check.level === 'ok') continue;
    const reached = ALERT_ORDER.slice(0, ALERT_ORDER.indexOf(check.level) + 1);
    for (const level of reached)
      out.push({
        kind: USAGE_ALERT_KINDS[level],
        ref: `${month}:${check.key}`,
        send: level === check.level,
        check,
      });
  }
  return out;
}

/**
 * Projeção do uso até o fim do mês (UTC), para o painel do cliente: o ritmo dos dias corridos levado ao mês inteiro;
 * pico (`max`) não se projeta, é o maior visto. Antes de um dia inteiro conta um dia, para a primeira hora do mês não
 * virar um número absurdo.
 */
export function projectedUsage(used: number, aggregate: 'sum' | 'max', now: Date): number {
  if (aggregate === 'max' || used <= 0) return used;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const day = 86_400_000;
  const elapsed = Math.max(day, now.getTime() - start);
  return Math.max(used, Math.round((used * (end - start)) / elapsed));
}
