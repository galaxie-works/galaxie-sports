/**
 * Pico da Sala do Jogo (#987): grava o que o Valkey mediu (só cresce, então duas instâncias gravando juntas ou a
 * mesma leitura gravada de novo não estragam nada) e lê para o painel e o relatório. Só contagem.
 */
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { tenant } from './schema/api.js';
import { chatRoomStats } from './schema/chat.js';

export interface ChatRoomStatsReading {
  tenantId: string;
  eventId: string;
  peakConnections: number;
  peakAt: Date | null;
  overflowConnections: number;
  firstOverflowAt: Date | null;
}

export async function saveChatRoomStats(db: Database, rows: ChatRoomStatsReading[]): Promise<void> {
  if (!rows.length) return;
  // a mesma sala duas vezes no lote: fica a leitura maior (o upsert recusa linha repetida)
  const merged = new Map<string, ChatRoomStatsReading>();
  for (const r of rows) {
    const k = `${r.tenantId}:${r.eventId}`;
    const prev = merged.get(k);
    merged.set(
      k,
      !prev
        ? r
        : {
            ...r,
            peakConnections: Math.max(prev.peakConnections, r.peakConnections),
            peakAt: prev.peakConnections >= r.peakConnections ? prev.peakAt : r.peakAt,
            overflowConnections: Math.max(prev.overflowConnections, r.overflowConnections),
            firstOverflowAt:
              prev.firstOverflowAt && r.firstOverflowAt
                ? new Date(Math.min(prev.firstOverflowAt.getTime(), r.firstOverflowAt.getTime()))
                : (prev.firstOverflowAt ?? r.firstOverflowAt),
          },
    );
  }
  // cliente apagado entre a medição e a gravação: a linha dele sai (senão a FK derruba o lote inteiro a cada rodada)
  const ids = [...new Set([...merged.values()].map((r) => r.tenantId))];
  const alive = new Set(
    (await db.select({ id: tenant.id }).from(tenant).where(inArray(tenant.id, ids))).map((r) => r.id),
  );
  const values = [...merged.values()].filter((r) => alive.has(r.tenantId));
  if (!values.length) return;
  const t = chatRoomStats;
  await db
    .insert(t)
    .values(values)
    .onConflictDoUpdate({
      target: [t.tenantId, t.eventId],
      set: {
        peakAt: sql`case when excluded.peak_connections > ${t.peakConnections} then excluded.peak_at else ${t.peakAt} end`,
        peakConnections: sql`greatest(${t.peakConnections}, excluded.peak_connections)`,
        overflowConnections: sql`greatest(${t.overflowConnections}, excluded.overflow_connections)`,
        firstOverflowAt: sql`least(${t.firstOverflowAt}, excluded.first_overflow_at)`,
        updatedAt: sql`now()`,
      },
    });
}

/** Pico e estouro de uma sala (null: ninguém entrou ainda). */
export async function readChatRoomStats(
  db: Database,
  tenantId: string,
  eventId: string,
): Promise<ChatRoomStatsReading | null> {
  const [row] = await db
    .select()
    .from(chatRoomStats)
    .where(and(eq(chatRoomStats.tenantId, tenantId), eq(chatRoomStats.eventId, eventId)))
    .limit(1);
  return row ?? null;
}

/** Salas do mês (UTC, `YYYY-MM`) em que a faixa estourou, e quantas conexões entraram só leitura nelas. */
export async function chatOverflowInMonth(
  db: Database,
  tenantId: string,
  month: string,
): Promise<{ rooms: number; connections: number }> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error(`mês inválido: ${month}`);
  const from = new Date(`${month}-01T00:00:00Z`);
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + 1);
  const [row] = await db
    .select({
      rooms: sql<string>`count(*)`,
      connections: sql<string>`coalesce(sum(${chatRoomStats.overflowConnections}), 0)`,
    })
    .from(chatRoomStats)
    .where(
      and(
        eq(chatRoomStats.tenantId, tenantId),
        gte(chatRoomStats.firstOverflowAt, from),
        lt(chatRoomStats.firstOverflowAt, to),
      ),
    );
  return { rooms: Number(row?.rooms ?? 0), connections: Number(row?.connections ?? 0) };
}
