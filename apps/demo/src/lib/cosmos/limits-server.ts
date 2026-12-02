import { readCosmosLimits, type CosmosLimits } from '@galaxie/cosmos';
import { COSMOS_LIMIT_DEFAULTS } from '@galaxie/runtime-config';

import { builderDb } from '@/lib/builder/store';

/**
 * Limites da Cosmos de agora (Ajustes → Cosmos, #1442). Banco fora do ar não derruba a tela: valem os padrões, e a
 * pergunta de verdade tem o limite no banco de qualquer jeito.
 */
export async function cosmosLimitsNow(): Promise<CosmosLimits> {
  return readCosmosLimits(builderDb()).catch(() => COSMOS_LIMIT_DEFAULTS);
}
