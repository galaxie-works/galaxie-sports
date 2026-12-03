import { readCosmosLimits, type CosmosLimits } from '@galaxie/cosmos';
import { COSMOS_LIMIT_DEFAULTS } from '@galaxie/runtime-config';

import { builderDb } from '@/lib/builder/store';

/** Por quanto tempo o processo reaproveita os limites lidos (o mesmo passo do scheduler com o painel). */
const CACHE_MS = 30_000;
let cached: { at: number; limits: Promise<CosmosLimits> } | null = null;

/**
 * Limites da Cosmos de agora (Ajustes → Cosmos, #1442), lidos no banco no máximo a cada 30 s por processo: a
 * estimativa roda a cada pausa da digitação e o limitador dela não pode custar uma consulta por chamada. Banco fora
 * do ar não derruba a tela: valem os padrões, e a pergunta de verdade tem o limite no banco de qualquer jeito.
 */
export async function cosmosLimitsNow(now = Date.now()): Promise<CosmosLimits> {
  if (!cached || now - cached.at >= CACHE_MS)
    cached = { at: now, limits: readCosmosLimits(builderDb()).catch(() => COSMOS_LIMIT_DEFAULTS) };
  return cached.limits;
}
