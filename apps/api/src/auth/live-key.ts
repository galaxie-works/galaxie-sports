import type { TenantContext } from './authenticator.js';
import { problems } from '../errors.js';

/**
 * Escrita de configuração que vale em produção (#2015): a chave de teste usa os mesmos dados da produção
 * (docs/politica-de-chaves.md, decisão 1), então uma escrita com ela trocaria o que os widgets servem no ar.
 * Ler continua livre; mudar a configuração exige a chave secreta de produção.
 */
export function assertLiveKey(tenant: Pick<TenantContext, 'env'>): void {
  if (tenant.env !== 'live') throw problems.liveKeyRequired();
}
