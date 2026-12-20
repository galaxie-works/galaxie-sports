import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/**
 * Trava dos textos de contexto de um evento até o fim da transação. Quem grava (os agentes e a aprovação no painel,
 * #2641) pega a trava antes de ler o texto no ar e de marcar a hora da versão nova, para a mais recente ser sempre a
 * última decidida.
 */
export async function lockEventContext(tx: Pick<Database, 'execute'>, eventId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`event_context:${eventId}`}, 0))`);
}
