import { sql } from 'drizzle-orm';
import type { Database } from '@galaxie/db';

/**
 * Dois recálculos da mesma temporada ao mesmo tempo (o normalize e o pós-jogo, por ex.) apagam e gravam as mesmas
 * linhas em ordens diferentes e podem se travar: o segundo espera o primeiro terminar (trava da transação, solta
 * no commit).
 */
export async function lockSeason(tx: Database, seasonId: string | number): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('standings.recompute'), hashtext(${String(seasonId)}))`,
  );
}
