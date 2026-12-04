import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/**
 * Canal do Postgres que avisa a API de mensagem do chat tirada do ar ou devolvida pela equipe no painel (#1705). O
 * painel roda fora da API e não alcança as conexões da sala; o aviso sai no commit e toda instância da API ouve:
 *
 * - **tirada do ar**: cada instância manda `chat.removed` às conexões dela;
 * - **devolvida ao ar**: uma instância só relê a mensagem e a põe na fila da sala, marcada `released`.
 */
export const CHAT_VISIBILITY_CHANNEL = 'chat_message_visibility';

export interface ChatVisibilityNotice {
  tenantId: string;
  roomId: string;
  /** Jogo da sala (a sala do stream é `<tenant>:<jogo>`). */
  fixtureId: string;
  messageId: string;
  hidden: boolean;
  /** Hora da decisão (ms): separa duas decisões seguidas sobre a mesma mensagem. */
  at: number;
}

/** Avisa o canal. Dentro da transação, sai no commit (e não sai se ela voltar atrás). */
export async function notifyChatVisibility(
  db: Pick<Database, 'execute'>,
  notice: ChatVisibilityNotice,
): Promise<void> {
  const payload = JSON.stringify({
    t: notice.tenantId,
    r: notice.roomId,
    f: notice.fixtureId,
    m: notice.messageId,
    h: notice.hidden,
    at: notice.at,
  });
  await db.execute(sql`select pg_notify(${CHAT_VISIBILITY_CHANNEL}, ${payload})`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lê o aviso do canal; `null` para o que não for um aviso válido. */
export function parseChatVisibility(payload: string): ChatVisibilityNotice | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const { t, r, f, m, h, at } = o;
  if (typeof t !== 'string' || !UUID.test(t)) return null;
  if (typeof r !== 'string' || !UUID.test(r)) return null;
  if (typeof m !== 'string' || !UUID.test(m)) return null;
  if (typeof f !== 'string' || !f || f.length > 64) return null;
  if (typeof h !== 'boolean' || typeof at !== 'number' || !Number.isFinite(at)) return null;
  return { tenantId: t, roomId: r, fixtureId: f, messageId: m, hidden: h, at };
}
