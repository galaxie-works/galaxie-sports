import type { ApiModule, CountUsageMetric, DistinctUsageMetric, ModuleUsageMetric } from '@galaxie/db/schema';

/**
 * Medição por módulo (plataforma comercial F6, #1138): **o módulo emite, o núcleo soma**. Quem usa um módulo chama
 * `meter.add` (contador), `meter.peak` (maior valor do mês) ou `meter.distinct` (membros distintos); quem guarda é a
 * implementação (Valkey na API, memória nos testes), consolidada em `api.module_usage_monthly` e lida pela avaliação de
 * faixa (`assessUsage`) e pelo fechamento do mês. O módulo não sabe de fatura nem de faixa.
 */
export interface UsageMeter {
  /** Soma `n` a um contador do mês (`widget_views`, `clicks`, `credits`…). */
  add(tenantId: string, module: ApiModule, metric: CountUsageMetric, n: number, at?: Date): Promise<void>;
  /** Valor visto agora; o mês guarda só o maior (`peak_connections`). */
  peak(tenantId: string, module: ApiModule, metric: PeakUsageMetric, value: number, at?: Date): Promise<void>;
  /** Membro distinto do mês (`active_fans`, `active_markets`, `enriched_games`). */
  distinct(
    tenantId: string,
    module: ApiModule,
    metric: DistinctUsageMetric,
    member: string,
    at?: Date,
  ): Promise<void>;
}

/** Métricas de maior valor do mês. */
export type PeakUsageMetric = Extract<ModuleUsageMetric, 'peak_connections'>;

/**
 * A medição nunca segura nem derruba o pedido (fail-open, como a cota): dispara sem esperar e engole o erro, que vai
 * para o `onError` (log). Medidor ausente = nada a fazer.
 */
export function meterSafely(
  meter: UsageMeter | null | undefined,
  emit: (meter: UsageMeter) => Promise<void>,
  onError?: (err: unknown) => void,
): void {
  if (!meter) return;
  try {
    void emit(meter).catch((err: unknown) => onError?.(err));
  } catch (err) {
    onError?.(err);
  }
}
