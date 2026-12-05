import { meterSafely, type UsageMeter } from '@galaxie/billing';
import type { FastifyRequest } from 'fastify';

/**
 * Emite uma medida de uso do tenant da requisição (#1138, `meter.add`/`meter.peak`/`meter.distinct` do
 * `@galaxie/billing`): sem tenant ou sem medidor, nada; a medição nunca segura nem derruba a resposta.
 */
export function meterRequest(
  request: FastifyRequest,
  emit: (meter: UsageMeter, tenantId: string) => Promise<void>,
): void {
  const tenantId = request.tenant?.tenantId;
  if (!tenantId) return;
  meterSafely(
    request.server.moduleUsage,
    (meter) => emit(meter, tenantId),
    (err) => request.log.warn({ err }, 'medição de uso indisponível'),
  );
}
