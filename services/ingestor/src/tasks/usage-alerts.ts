/**
 * `billing.usage_alerts` (plataforma comercial F6, #1138): de hora em hora, os avisos de 80%, 100% e excedente das
 * faixas do mês (`../mail/usage-alerts.ts`). Avisa, nunca desliga. Idempotente: a segunda rodada do mês só manda o
 * nível novo que alguém alcançou desde a anterior.
 */
import { pgUsageAlertDeps, sendUsageAlerts, type UsageAlertDeps } from '../mail/usage-alerts.js';
import type { TaskHandler } from './run.js';

export function billingUsageAlerts(deps: () => UsageAlertDeps = pgUsageAlertDeps): TaskHandler {
  return async ({ db, params, save: checkpoint, checkStop }) => {
    checkStop();
    const now = typeof params.now === 'string' ? new Date(params.now) : new Date();
    const r = await sendUsageAlerts(db, now, deps());
    const log = [
      `${r.month}: ${r.examined} marca(s) com uso no mês`,
      `${r.sent.length} aviso(s) enviado(s), ${r.registered.length} registrado(s) sem entrega, ${r.failed.length} com falha`,
      ...r.sent.map((n) => `${n.tenant}: ${n.kind} ${n.ref} → ${n.recipients}`),
      ...r.failed.map((n) => `${n.tenant}: ${n.kind} ${n.ref} falhou (${n.error})`),
    ];
    await checkpoint({ log, progresso: { feitos: r.examined, total: r.examined } });
    return {
      detail: `${r.examined} marca(s), ${r.sent.length} aviso(s) de uso`,
      stats: {
        mes: r.month,
        examinadas: r.examined,
        avisosEnviados: r.sent.length,
        avisosRegistrados: r.registered.length,
        avisosComFalha: r.failed.length,
      },
    };
  };
}
