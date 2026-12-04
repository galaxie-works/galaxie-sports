/**
 * Destaques do anfitrião na Sala do Jogo (#968, watch party). Quem tem `chat.host` no quadro de cargos conduz a sala:
 * publica destaques (recado curto com o selo de anfitrião e o nome da marca) e lança enquetes. O painel roda fora da
 * API: o destaque publicado ou tirado do ar avisa o canal `chat_room_highlight` no commit, e cada instância da API
 * manda o aviso às conexões da sala dela.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatRoomHighlight } from './schema/chat.js';

export const CHAT_HIGHLIGHT_CHANNEL = 'chat_room_highlight';

/** Destaques que a sala mostra (o mais novo no topo; os outros, na lista). */
export const ROOM_HIGHLIGHTS_SHOWN = 5;
export const ROOM_HIGHLIGHT_MAX = 280;
export const ROOM_HIGHLIGHT_LABEL_MAX = 40;

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export interface RoomHighlight {
  id: string;
  body: string;
  hostLabel: string;
  minute: number | null;
  postedBy: string;
  createdAt: Date;
}

/** Destaques no ar da sala, do mais novo ao mais antigo. */
export async function listRoomHighlights(
  db: Db,
  tenantId: string,
  eventId: string,
  limit = ROOM_HIGHLIGHTS_SHOWN,
): Promise<RoomHighlight[]> {
  return db
    .select({
      id: chatRoomHighlight.id,
      body: chatRoomHighlight.body,
      hostLabel: chatRoomHighlight.hostLabel,
      minute: chatRoomHighlight.minute,
      postedBy: chatRoomHighlight.postedBy,
      createdAt: chatRoomHighlight.createdAt,
    })
    .from(chatRoomHighlight)
    .where(
      and(
        eq(chatRoomHighlight.tenantId, tenantId),
        eq(chatRoomHighlight.eventId, eventId),
        isNull(chatRoomHighlight.removedAt),
      ),
    )
    .orderBy(desc(chatRoomHighlight.id))
    .limit(limit);
}

export interface ChatHighlightNotice {
  tenantId: string;
  /** Jogo da sala (a sala do stream é `<tenant>:<jogo>`). */
  fixtureId: string;
  highlightId: string;
  removed: boolean;
}

async function notify(db: Pick<Database, 'execute'>, n: ChatHighlightNotice) {
  await db.execute(sql`select pg_notify(${CHAT_HIGHLIGHT_CHANNEL}, json_build_object(
    't', ${n.tenantId}::text, 'f', ${n.fixtureId}::text, 'h', ${n.highlightId}::text,
    'x', ${n.removed}::boolean)::text)`);
}

/** Publica o destaque e avisa a API (dentro da transação de quem chama, o aviso sai no commit). */
export async function postRoomHighlight(
  db: Db,
  input: {
    tenantId: string;
    eventId: string;
    body: string;
    hostLabel: string;
    minute: number | null;
    by: string;
  },
): Promise<RoomHighlight> {
  const [row] = await db
    .insert(chatRoomHighlight)
    .values({
      tenantId: input.tenantId,
      eventId: input.eventId,
      body: input.body,
      hostLabel: input.hostLabel,
      minute: input.minute,
      postedBy: input.by,
    })
    .returning({
      id: chatRoomHighlight.id,
      body: chatRoomHighlight.body,
      hostLabel: chatRoomHighlight.hostLabel,
      minute: chatRoomHighlight.minute,
      postedBy: chatRoomHighlight.postedBy,
      createdAt: chatRoomHighlight.createdAt,
    });
  await notify(db, {
    tenantId: input.tenantId,
    fixtureId: input.eventId,
    highlightId: row!.id,
    removed: false,
  });
  return row!;
}

/** Tira o destaque do ar e avisa a API; `false` quando ele não existe ou já tinha saído. */
export async function removeRoomHighlight(
  db: Db,
  input: { tenantId: string; eventId: string; highlightId: string; by: string },
): Promise<boolean> {
  const rows = await db
    .update(chatRoomHighlight)
    .set({ removedAt: sql`now()`, removedBy: input.by })
    .where(
      and(
        eq(chatRoomHighlight.tenantId, input.tenantId),
        eq(chatRoomHighlight.eventId, input.eventId),
        eq(chatRoomHighlight.id, input.highlightId),
        isNull(chatRoomHighlight.removedAt),
      ),
    )
    .returning({ id: chatRoomHighlight.id });
  if (!rows.length) return false;
  await notify(db, {
    tenantId: input.tenantId,
    fixtureId: input.eventId,
    highlightId: input.highlightId,
    removed: true,
  });
  return true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lê o aviso do canal; `null` para o que não for um aviso válido. */
export function parseChatHighlight(payload: string): ChatHighlightNotice | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const { t, f, h, x } = raw as Record<string, unknown>;
  if (typeof t !== 'string' || !UUID.test(t)) return null;
  if (typeof f !== 'string' || !UUID.test(f)) return null;
  if (typeof h !== 'string' || !UUID.test(h)) return null;
  if (typeof x !== 'boolean') return null;
  return { tenantId: t, fixtureId: f, highlightId: h, removed: x };
}

/** Um destaque pelo id (no ar), para a API montar o aviso que vai ao stream. */
export async function readRoomHighlight(
  db: Db,
  tenantId: string,
  highlightId: string,
): Promise<RoomHighlight | null> {
  const [row] = await db
    .select({
      id: chatRoomHighlight.id,
      body: chatRoomHighlight.body,
      hostLabel: chatRoomHighlight.hostLabel,
      minute: chatRoomHighlight.minute,
      postedBy: chatRoomHighlight.postedBy,
      createdAt: chatRoomHighlight.createdAt,
    })
    .from(chatRoomHighlight)
    .where(
      and(
        eq(chatRoomHighlight.tenantId, tenantId),
        eq(chatRoomHighlight.id, highlightId),
        isNull(chatRoomHighlight.removedAt),
      ),
    );
  return row ?? null;
}
