/**
 * Pico da Sala do Jogo (#987): grava o que o Valkey mediu (só cresce, então duas instâncias gravando juntas ou a
 * mesma leitura gravada de novo não estragam nada) e lê para o painel e o relatório. Só contagem.
 */
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { tenant } from './schema/api.js';
import { chatRoomStats, type ChatGameKind, type ChatRoomMoment } from './schema/chat.js';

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

/** Posição na fila de relatórios pendentes: a próxima página começa depois dela. */
export interface ChatRoomReportCursor {
  /** A hora como o Postgres escreve (com microssegundos). */
  at: string;
  tenantId: string;
  eventId: string;
}

/**
 * Salas medidas ainda sem relatório de fim de jogo, de jogos que começaram entre `startedAfter` e `startedBefore` (a
 * API confere a janela da sala antes de fechar). Jogo que sumiu do catálogo entra pela última medição. Mais antigas
 * primeiro, em páginas (`after`): sala que ainda não pode fechar não segura as outras. Jogo adiado fica de fora (o
 * relatório espera o jogo acontecer). Jogo mais velho que `startedAfter` fica sem relatório: as mensagens e as
 * reações já saíram.
 */
export async function pendingChatRoomReports(
  db: Database,
  startedBefore: Date,
  startedAfter: Date,
  limit = 50,
  after: ChatRoomReportCursor | null = null,
): Promise<{
  rows: { tenantId: string; eventId: string; startedAt: Date }[];
  next: ChatRoomReportCursor | null;
}> {
  const before = startedBefore.toISOString();
  const since = startedAfter.toISOString();
  const page = after
    ? sql`and (coalesce(e.starts_at, rs.updated_at), rs.tenant_id, rs.event_id)
              > (${after.at}::timestamptz, ${after.tenantId}::uuid, ${after.eventId}::uuid)`
    : sql``;
  // a posição vai como texto do Postgres: o Date do JS corta os microssegundos e repetiria a última linha
  const rows = await db.execute<{
    tenant_id: string;
    event_id: string;
    at: Date | string;
    at_key: string;
  }>(sql`
    select rs.tenant_id, rs.event_id, coalesce(e.starts_at, rs.updated_at) as at,
           coalesce(e.starts_at, rs.updated_at)::text as at_key
      from chat.room_stats rs
      left join core.event e on e.id = rs.event_id
     where rs.report_at is null
       and e.status is distinct from 'postponed'
       and coalesce(e.starts_at, rs.updated_at) < ${before}::timestamptz
       and coalesce(e.starts_at, rs.updated_at) > ${since}::timestamptz
       ${page}
     order by coalesce(e.starts_at, rs.updated_at), rs.tenant_id, rs.event_id
     limit ${limit}`);
  const out = rows.map((r) => ({ tenantId: r.tenant_id, eventId: r.event_id, startedAt: new Date(r.at) }));
  const last = rows.at(-1);
  return {
    rows: out,
    next:
      rows.length === limit && last
        ? { at: last.at_key, tenantId: last.tenant_id, eventId: last.event_id }
        : null,
  };
}

/** Os minutos de mais conversa que entram no relatório. */
export const CHAT_REPORT_MOMENTS = 3;

/**
 * Fecha o relatório de fim de jogo da sala (#987 parte 2), uma vez: mensagens que apareceram e as seguradas, quantas
 * pessoas escreveram, as reações do jogo e os minutos de mais conversa, cada um com o lance do jogo mais perto (de 3
 * min antes a 1 min depois do início do minuto; gol anulado não conta). Só contagem: nenhuma mensagem nem torcedor.
 * `false` quando já estava fechado (outra instância chegou antes).
 */
export async function closeChatRoomReport(db: Database, input: ChatRoomReportInput): Promise<boolean> {
  const { tenantId, eventId } = input;
  return db.transaction(async (tx) => {
    // várias instâncias varrem a mesma fila: só quem pega a trava conta (as outras não repetem as consultas)
    const [lock] = await tx.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext('chat.room_report:' || ${tenantId} || ':' || ${eventId})) as ok`,
    );
    if (!lock?.ok) return false;
    const [open] = await tx.execute<{ n: number }>(sql`
      select 1 as n from chat.room_stats
       where tenant_id = ${tenantId} and event_id = ${eventId} and report_at is null`);
    if (!open) return false;
    return closeLocked(tx, input);
  });
}

export interface ChatRoomReportInput {
  tenantId: string;
  eventId: string;
  reactions: Partial<Record<string, number>> | null;
  /**
   * `false` quando o apagamento pelo prazo já pode ter levado mensagens da sala: o relatório fecha sem contagem de
   * mensagens (null) em vez de gravar um número parcial para sempre.
   */
  messagesComplete?: boolean;
}

async function closeLocked(
  db: Parameters<Parameters<Database['transaction']>[0]>[0],
  input: ChatRoomReportInput,
): Promise<boolean> {
  const { tenantId, eventId } = input;
  const t = chatRoomStats;
  if (input.messagesComplete === false) {
    const done = await db
      .update(t)
      .set({
        reportAt: sql`now()`,
        messages: null,
        heldMessages: null,
        writers: null,
        reactions: input.reactions,
        moments: null,
        updatedAt: sql`now()`,
      })
      .where(and(eq(t.tenantId, tenantId), eq(t.eventId, eventId), sql`${t.reportAt} is null`))
      .returning({ eventId: t.eventId });
    return done.length > 0;
  }
  const [totals] = await db.execute<{ messages: string; held: string; writers: string }>(sql`
      select count(*) filter (where m.visibility = 'public') as messages,
             count(*) filter (where m.visibility <> 'public') as held,
             count(distinct m.profile_id) as writers
        from chat.message m
        join chat.room r on r.tenant_id = m.tenant_id and r.id = m.room_id
       where r.tenant_id = ${tenantId} and r.event_id = ${eventId}`);
  const peaks = await db.execute<{
    at: Date | string;
    n: string;
    kind: ChatGameKind | null;
    minute: number | null;
    extra: number | null;
    team: string | null;
  }>(sql`
      with minutes as (
        select date_trunc('minute', m.created_at) as at, count(*) as n
          from chat.message m
          join chat.room r on r.tenant_id = m.tenant_id and r.id = m.room_id
         where r.tenant_id = ${tenantId} and r.event_id = ${eventId} and m.visibility = 'public'
         group by 1
         order by n desc, at
         limit ${CHAT_REPORT_MOMENTS}
      )
      select minutes.at, minutes.n, g.kind, (g.data->>'minute')::int as minute, (g.data->>'extra')::int as extra,
             g.data->'team'->>'name' as team
        from minutes
        left join lateral (
          select gm.kind, gm.data from chat.game_message gm
           where gm.event_id = ${eventId}
             and gm.created_at between minutes.at - interval '3 minutes' and minutes.at + interval '1 minute'
             and coalesce((gm.data->>'cancelled')::boolean, false) = false
           order by abs(extract(epoch from gm.created_at - minutes.at))
           limit 1
        ) g on true
       order by minutes.n desc, minutes.at`);
  const moments: ChatRoomMoment[] = peaks.map((p) => ({
    at: new Date(p.at).toISOString(),
    messages: Number(p.n),
    play: p.kind ? { kind: p.kind, minute: p.minute, extra: p.extra, team: p.team } : null,
  }));
  const done = await db
    .update(t)
    .set({
      reportAt: sql`now()`,
      messages: Number(totals?.messages ?? 0),
      heldMessages: Number(totals?.held ?? 0),
      writers: Number(totals?.writers ?? 0),
      reactions: input.reactions,
      moments,
      updatedAt: sql`now()`,
    })
    .where(and(eq(t.tenantId, tenantId), eq(t.eventId, eventId), sql`${t.reportAt} is null`))
    .returning({ eventId: t.eventId });
  return done.length > 0;
}
