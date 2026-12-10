/**
 * Quem tem o Chat ao vivo para os jobs do chat (#2409): a mensagem do jogo e a Cosmos anfitriã seguem os direitos do
 * acordo e o estado do cliente (`FanTenantAccess`, o mesmo das rotas do torcedor), não as colunas do tenant. Módulo
 * retirado ou trial vencido não recebe; módulo concedido recebe. O SQL só pré-filtra o estado.
 */
import { tenant, type Database } from '@galaxie/db';
import { sql } from 'drizzle-orm';
import type { FanTenantAccess } from '../engage/fan-tenant.js';

/** Os clientes com o `live_chat` pelos direitos e em estado com acesso. */
export async function liveChatTenantIds(db: Database, access: FanTenantAccess): Promise<string[]> {
  const rows = await db
    .select({ id: tenant.id })
    .from(tenant)
    .where(sql`${tenant.state} in ('trial', 'active', 'past_due')`);
  const out: string[] = [];
  for (const { id } of rows) if (await access.hasModule(id, 'live_chat')) out.push(id);
  return out;
}
