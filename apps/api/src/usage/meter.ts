import { meterSafely, type UsageMeter } from '@galaxie/billing';
import type { FastifyRequest } from 'fastify';

/**
 * Emite uma medida de uso do tenant da requisição (#1138, `meter.add`/`meter.peak`/`meter.distinct` do
 * `@galaxie/billing`): sem tenant, com chave de teste ou sem medidor, nada; a medição nunca segura nem derruba a resposta.
 */
export function meterRequest(
  request: FastifyRequest,
  emit: (meter: UsageMeter, tenantId: string) => Promise<void>,
): void {
  const tenant = request.tenant;
  // chave de teste fica fora de qualquer cobrança, como a cota (server.ts)
  if (!tenant?.tenantId || tenant.env !== 'live') return;
  const tenantId = tenant.tenantId;
  meterSafely(
    request.server.moduleUsage,
    (meter) => emit(meter, tenantId),
    (err) => request.log.warn({ err }, 'medição de uso indisponível'),
  );
}

/** Códigos de região que o ICU nomeia mas não são país. */
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'ZZ']);
const REGIONS = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

/** País que conta para a faixa de mercados (#1138): só código ISO 3166-1 que existe, em maiúsculas; o resto, null. */
export function meterableCountry(code: string | null | undefined): string | null {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return null;
  const upper = code.toUpperCase();
  if (NOT_COUNTRIES.has(upper)) return null;
  const name = REGIONS.of(upper);
  return name && name !== 'Unknown Region' ? upper : null;
}
