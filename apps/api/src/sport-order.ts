import { SPORTS } from '@galaxie/contracts';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/** `ARRAY['football', ...]` na ordem da lista única: os slugs são constantes do código, sem entrada do cliente. */
const SPORTS_ARRAY = sql.raw(`ARRAY[${SPORTS.map((s) => `'${s}'`).join(', ')}]::text[]`);

/**
 * Desempate de slug de competição repetido entre esportes (#1452): vale o primeiro esporte da lista única
 * (@galaxie/contracts/sports, o futebol primeiro). Esporte fora da lista vai para o fim. Use no `orderBy`.
 * Com `planned` (os esportes do plano do tenant), os esportes do plano vêm antes.
 */
export function sportPreferenceOrder(sport: AnyColumn | SQL, planned?: readonly string[]): SQL {
  const byList = sql`array_position(${SPORTS_ARRAY}, ${sport}::text) asc nulls last`;
  if (!planned?.length) return byList;
  // Tenant com recorte de esportes (#2000): o slug repetido resolve primeiro para um esporte do plano, a
  // mesma linha que a guarda de esportes aceita. A chave do cache já varia pelos esportes do plano.
  const inPlan = sql.join(
    planned.map((s) => sql`${s}`),
    sql`, `,
  );
  return sql`(${sport}::text in (${inPlan})) desc, ${byList}`;
}
