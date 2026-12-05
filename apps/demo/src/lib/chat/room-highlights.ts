'use server';

/**
 * Destaques do anfitrião na Sala do Jogo (#968, watch party): quem tem `chat.host` no quadro de cargos publica um
 * recado curto que aparece no topo da sala com o selo de anfitrião e o nome da marca (o torcedor nunca vê a pessoa).
 * O texto passa pela base de regras do cliente, como a enquete; publicar e tirar do ar avisam a API no commit e o
 * destaque chega ao stream da sala. Cada ação entra na auditoria da base (#953).
 */
import {
  COSMOS_HOST,
  listRoomHighlights,
  postRoomHighlight,
  removeRoomHighlight,
  ROOM_HIGHLIGHT_LABEL_MAX,
  ROOM_HIGHLIGHT_MAX,
} from '@galaxie/db/chat-highlight';
import { recordModerationDecision, type ModerationActor } from '@galaxie/db/moderation-queue';
import { screen, STAFF_SCREEN_LOCALES } from '@galaxie/engage';
import { sql } from 'drizzle-orm';

import { pool } from '@/lib/auth/db';
import { builderDb } from '@/lib/builder/store';
import { allowed } from '@/lib/client/permissions';
import { withStaffAudit } from '@/lib/client/staff';
import { readClientContext } from '@/lib/client/session';
import { compiledTenantLists } from '@/lib/engage/moderation-lists';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { clocksFor, NoPolicyError } from '@/lib/moderation/clocks';

import { hasLiveChat } from './access';
import { ROOM_HOST_RULE } from './panel-utils';

export interface RoomHighlightView {
  id: string;
  body: string;
  hostLabel: string;
  minute: number | null;
  createdAt: string;
  /** Publicado pela Cosmos como anfitriã (#1828). */
  byCosmos: boolean;
}

/** A Cosmos como anfitriã nesta sala (#1828): o ajuste da sala (null = segue o cliente) e o padrão do cliente. */
export interface RoomCosmosHostView {
  room: boolean | null;
  tenantDefault: boolean;
}

export interface RoomHighlightResult {
  ok: boolean;
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fixtureOf = (raw: string): string | null =>
  typeof raw === 'string' && UUID.test(raw) ? raw.toLowerCase() : null;

async function session() {
  const [ctx, locale] = await Promise.all([readClientContext(), getRequestLocale()]);
  const T = getDictionary(locale).chatPolls.highlights.errors;
  if (!ctx?.tenant || !ctx.actor) return { error: T.forbidden } as const;
  const actor: ModerationActor =
    ctx.actor.kind === 'galaxie_staff'
      ? { id: `galaxie:${ctx.userId}`, kind: 'galaxie' }
      : { id: `user:${ctx.userId}`, kind: 'person' };
  return { ctx: { ...ctx, tenant: ctx.tenant }, actor, T } as const;
}

/** Destaques no ar da sala, do mais novo ao mais antigo; null sem o cargo ou o módulo. */
export async function roomHighlightsAction(rawFixtureId: string): Promise<RoomHighlightView[] | null> {
  const s = await session();
  const fixtureId = fixtureOf(rawFixtureId);
  if ('error' in s || !fixtureId || !hasLiveChat(s.ctx)) return null;
  if (!allowed(s.ctx, 'moderation.queue.view', { room: fixtureId }).ok) return null;
  const rows = await listRoomHighlights(builderDb(), s.ctx.tenant.id, fixtureId);
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    hostLabel: r.hostLabel,
    minute: r.minute,
    createdAt: r.createdAt.toISOString(),
    byCosmos: r.postedBy === COSMOS_HOST,
  }));
}

/** O ajuste da Cosmos anfitriã da sala; null sem o cargo ou o módulo. */
export async function roomCosmosHostAction(rawFixtureId: string): Promise<RoomCosmosHostView | null> {
  const s = await session();
  const fixtureId = fixtureOf(rawFixtureId);
  if ('error' in s || !fixtureId || !hasLiveChat(s.ctx)) return null;
  if (!allowed(s.ctx, 'moderation.queue.view', { room: fixtureId }).ok) return null;
  const { rows } = await pool.query<{ room: boolean | null; tenant_default: boolean | null }>(
    `select (select cosmos_host from chat.room where tenant_id = $1 and event_id = $2) as room,
            (select cosmos_host from chat.tenant_config where tenant_id = $1) as tenant_default`,
    [s.ctx.tenant.id, fixtureId],
  );
  return { room: rows[0]?.room ?? null, tenantDefault: rows[0]?.tenant_default === true };
}

/** Liga, desliga ou devolve ao padrão do cliente (null) a Cosmos anfitriã nesta sala. Pede `chat.host` na sala. */
export const setRoomCosmosHostAction = withStaffAudit(
  'chat.cosmos_host',
  async function setRoomCosmosHostAction(input: {
    fixtureId: string;
    value: boolean | null;
  }): Promise<RoomHighlightResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    const fixtureId = fixtureOf(input.fixtureId);
    if (!fixtureId || (input.value !== null && typeof input.value !== 'boolean'))
      return { ok: false, error: T.invalid };
    if (!hasLiveChat(ctx) || !allowed(ctx, ROOM_HOST_RULE, { room: fixtureId }).ok)
      return { ok: false, error: T.role };
    const exists = await pool.query(`select 1 from core.event where id = $1`, [fixtureId]);
    if (!exists.rowCount) return { ok: false, error: T.notFound };
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, null);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    const db = builderDb();
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        insert into chat.room (tenant_id, event_id, cosmos_host) values (${ctx.tenant.id}, ${fixtureId}, ${input.value})
        on conflict (tenant_id, event_id) do update set cosmos_host = excluded.cosmos_host, updated_at = now()`);
      await recordModerationDecision(tx as unknown as typeof db, {
        tenantId: ctx.tenant.id,
        actor,
        action: 'chat.cosmos_host',
        clocks,
        reason: 'chat.cosmos_host',
        rules: { room: fixtureId, cosmosHost: input.value },
      });
    });
    return { ok: true };
  },
);

/** Minuto do lance mais recente do jogo (o destaque fica marcado no tempo do jogo); null antes do início. */
async function currentMinute(fixtureId: string): Promise<number | null> {
  const { rows } = await pool.query<{ minute: number | null }>(
    // o minuto fica dentro de `data` (jsonb), como a API grava o lance
    `select round((data->>'minute')::numeric)::int as minute from chat.game_message
      where event_id = $1 and jsonb_typeof(data->'minute') = 'number'
      order by id desc limit 1`,
    [fixtureId],
  );
  const m = rows[0]?.minute ?? null;
  return m !== null && m >= 0 && m <= 200 ? m : null;
}

/** Publica o destaque na sala. Texto de 1 a 280 caracteres, que a base de regras do cliente deixa passar. */
export const postRoomHighlightAction = withStaffAudit(
  'chat.highlight.post',
  async function postRoomHighlightAction(input: {
    fixtureId: string;
    body: string;
  }): Promise<RoomHighlightResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    const fixtureId = fixtureOf(input.fixtureId);
    if (!fixtureId) return { ok: false, error: T.invalid };
    if (!hasLiveChat(ctx) || !allowed(ctx, ROOM_HOST_RULE, { room: fixtureId }).ok)
      return { ok: false, error: T.role };
    // a ação do servidor recebe o que o navegador mandar: confere o formato antes de usar
    if (typeof input.body !== 'string') return { ok: false, error: T.invalid };
    const body = input.body.trim();
    if (!body || body.length > ROOM_HIGHLIGHT_MAX) return { ok: false, error: T.invalid };
    const lists = await compiledTenantLists(ctx.tenant.id);
    if (
      STAFF_SCREEN_LOCALES.some(
        (locale) => screen(body, { kind: 'poll_option', locale }, lists).action !== 'allow',
      )
    )
      return { ok: false, error: T.refused };
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, null);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    // o torcedor vê a marca, nunca a pessoa da equipe
    const hostLabel = ctx.tenant.name.trim().slice(0, ROOM_HIGHLIGHT_LABEL_MAX) || 'Host';
    const minute = await currentMinute(fixtureId);
    const by = actor.kind === 'galaxie' ? actor.id : `tenant:${actor.id}`;
    const db = builderDb();
    // o destaque e a auditoria entram juntos (o aviso ao stream sai no commit)
    await db.transaction(async (tx) => {
      const row = await postRoomHighlight(tx as unknown as typeof db, {
        tenantId: ctx.tenant.id,
        eventId: fixtureId,
        body,
        hostLabel,
        minute,
        by,
      });
      await recordModerationDecision(tx as unknown as typeof db, {
        tenantId: ctx.tenant.id,
        actor,
        action: 'chat.highlight.post',
        clocks,
        reason: 'chat.highlight.post',
        rules: { room: fixtureId, highlight: row.id },
      });
    });
    return { ok: true };
  },
);

/** Tira o destaque do ar (a linha fica, com quem tirou e quando). */
export const removeRoomHighlightAction = withStaffAudit(
  'chat.highlight.remove',
  async function removeRoomHighlightAction(input: {
    fixtureId: string;
    highlightId: string;
  }): Promise<RoomHighlightResult> {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    const { ctx, actor, T } = s;
    const fixtureId = fixtureOf(input.fixtureId);
    if (!fixtureId || typeof input.highlightId !== 'string' || !UUID.test(input.highlightId))
      return { ok: false, error: T.invalid };
    if (!hasLiveChat(ctx) || !allowed(ctx, ROOM_HOST_RULE, { room: fixtureId }).ok)
      return { ok: false, error: T.role };
    let clocks;
    try {
      clocks = await clocksFor(ctx.tenant.id, null);
    } catch (err) {
      if (err instanceof NoPolicyError) return { ok: false, error: T.noPolicy };
      throw err;
    }
    const by = actor.kind === 'galaxie' ? actor.id : `tenant:${actor.id}`;
    const db = builderDb();
    const done = await db.transaction(async (tx) => {
      const removed = await removeRoomHighlight(tx as unknown as typeof db, {
        tenantId: ctx.tenant.id,
        eventId: fixtureId,
        highlightId: input.highlightId.toLowerCase(),
        by,
      });
      if (!removed) return false;
      await recordModerationDecision(tx as unknown as typeof db, {
        tenantId: ctx.tenant.id,
        actor,
        action: 'chat.highlight.remove',
        clocks,
        reason: 'chat.highlight.remove',
        rules: { room: fixtureId, highlight: input.highlightId.toLowerCase() },
      });
      return true;
    });
    return done ? { ok: true } : { ok: false, error: T.notFound };
  },
);
