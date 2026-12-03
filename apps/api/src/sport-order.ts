import { SPORTS } from '@galaxie/contracts';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/** `ARRAY['football', ...]` na ordem da lista única: os slugs são constantes do código, sem entrada do cliente. */
const SPORTS_ARRAY = sql.raw(`ARRAY[${SPORTS.map((s) => `'${s}'`).join(', ')}]::text[]`);

/**
 * Desempate de slug de competição repetido entre esportes (#1452): vale o primeiro esporte da lista única
 * (@galaxie/contracts/sports, o futebol primeiro). Esporte fora da lista vai para o fim. Use no `orderBy`.
 */
export function sportPreferenceOrder(sport: AnyColumn | SQL): SQL {
  return sql`array_position(${SPORTS_ARRAY}, ${sport}::text) asc nulls last`;
}
