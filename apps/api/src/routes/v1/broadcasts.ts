import { and, asc, eq, inArray, isNull, ne, or, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  BroadcastExternalIdBody,
  BroadcastParams,
  BroadcastsQuery,
  fromBroadcastId,
  parseExternalRef,
  toBroadcastId,
  type Broadcast,
  type BroadcastIdScheme,
  type BroadcastList,
} from '@galaxie/contracts';
import { broadcastExternalId, matchChannel, type Database } from '@galaxie/db';
import { assertMarket } from '../../auth/authenticator.js';
import { assertResourceSport } from '../../auth/sport-guard.js';
import { requireDb, type AppContext } from '../../context.js';
import { assertLiveKey } from '../../auth/live-key.js';
import { problems } from '../../errors.js';
import { formatInstant } from '../../i18n.js';
import { parseInput } from '../../util.js';

const MODULE = { module: 'where_to_watch' } as const;

type Row = typeof matchChannel.$inferSelect;

/** IDs externos que o tenant enxerga: curadoria nossa (sem tenant) e os dele. */
const visibleTo = (tenantId: string | null): SQL =>
  tenantId
    ? or(isNull(broadcastExternalId.tenantId), eq(broadcastExternalId.tenantId, tenantId))!
    : isNull(broadcastExternalId.tenantId);

async function externalIdsOf(
  db: Database,
  ids: string[],
  tenantId: string | null,
): Promise<Map<string, { scheme: BroadcastIdScheme; value: string }[]>> {
  const out = new Map<string, { scheme: BroadcastIdScheme; value: string }[]>();
  if (!ids.length) return out;
  const rows = await db
    .select({
      broadcastId: broadcastExternalId.broadcastId,
      scheme: broadcastExternalId.scheme,
      value: broadcastExternalId.value,
    })
    .from(broadcastExternalId)
    .where(and(inArray(broadcastExternalId.broadcastId, ids), visibleTo(tenantId)))
    .orderBy(asc(broadcastExternalId.scheme), asc(broadcastExternalId.value));
  for (const r of rows) {
    const list = out.get(r.broadcastId) ?? [];
    list.push({ scheme: r.scheme, value: r.value });
    out.set(r.broadcastId, list);
  }
  return out;
}

const dto = (row: Row, externalIds: { scheme: BroadcastIdScheme; value: string }[]): Broadcast => ({
  id: toBroadcastId(row.id),
  event_id: row.eventId,
  country: row.countryCode,
  broadcaster_id: row.broadcasterId,
  channel: row.channelName,
  status: row.status,
  confidence: Number(row.confidence),
  first_confirmed_at: formatInstant(row.firstConfirmedAt, 'UTC'),
  confirmed_at: formatInstant(row.confirmedAt, 'UTC'),
  post_match_confirmed: !!row.postConfirmedAt,
  external_ids: externalIds,
});

/** `gsb_…` ou `scheme:value` → a transmissão, só entre os IDs externos que o tenant enxerga. */
async function resolve(db: Database, id: string, tenantId: string | null): Promise<Row | null> {
  const uuid = fromBroadcastId(id);
  if (uuid) {
    const [row] = await db.select().from(matchChannel).where(eq(matchChannel.id, uuid)).limit(1);
    return row ?? null;
  }
  const ref = parseExternalRef(id);
  if (!ref) return null;
  // o ID da grade do cliente só resolve para o próprio cliente
  if (ref.scheme === 'tenant' && !tenantId) return null;
  const [hit] = await db
    .select({ row: matchChannel })
    .from(broadcastExternalId)
    .innerJoin(matchChannel, eq(matchChannel.id, broadcastExternalId.broadcastId))
    .where(
      and(
        eq(broadcastExternalId.scheme, ref.scheme),
        eq(broadcastExternalId.value, ref.value),
        visibleTo(tenantId),
      ),
    )
    // o do próprio tenant vale mais que a curadoria
    .orderBy(asc(broadcastExternalId.tenantId))
    .limit(1);
  return hit?.row ?? null;
}

/**
 * Tenant cujos IDs externos entram na resposta: só com a chave secreta. A publicável fica no código da
 * página, então com ela saem só o `gsb_…` e a curadoria (nunca o ID da grade do cliente).
 */
const idsTenant = (request: FastifyRequest): string | null =>
  request.tenant && request.tenant.keyKind === 'secret' ? request.tenant.tenantId : null;

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
};

/**
 * IDs permanentes de transmissão (#2392, épico #2374): GET /v1/broadcasts?event_id=&country=, GET
 * /v1/broadcasts/{id} (por `gsb_…` ou `scheme:value`) e PUT /v1/broadcasts/{id}/external-ids. O ID é o
 * `match_channel.id`, sorteado na primeira confirmação e nunca recalculado. Respostas sem cache: trazem os
 * IDs externos do tenant.
 */
export async function broadcastRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const noStore = {
    onSend: async (_request: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
    },
  };

  app.get('/v1/broadcasts', { config: MODULE, ...noStore }, async (request) => {
    const query = parseInput(BroadcastsQuery, request.query);
    if (request.tenant) assertMarket(request.tenant, query.country);
    const db = requireDb(ctx);
    const rows = await db
      .select()
      .from(matchChannel)
      .where(and(eq(matchChannel.eventId, query.event_id), eq(matchChannel.countryCode, query.country)))
      .orderBy(asc(matchChannel.status), asc(matchChannel.firstConfirmedAt), asc(matchChannel.id));
    const ext = await externalIdsOf(
      db,
      rows.map((r) => r.id),
      idsTenant(request),
    );
    const body: BroadcastList = {
      event_id: query.event_id,
      country: query.country,
      data: rows.map((r) => dto(r, ext.get(r.id) ?? [])),
    };
    return body;
  });

  app.get('/v1/broadcasts/:id', { config: MODULE, ...noStore }, async (request) => {
    const params = parseInput(BroadcastParams, request.params);
    const tenantId = idsTenant(request);
    const db = requireDb(ctx);
    const row = await resolve(db, params.id, tenantId);
    if (!row) throw problems.notFound('Broadcast');
    // fora dos mercados ou dos esportes do plano (#2000): 404, sem confirmar que a transmissão existe
    if (request.tenant) {
      try {
        assertMarket(request.tenant, row.countryCode);
        await assertResourceSport(db, request.tenant, 'event', row.eventId);
      } catch {
        throw problems.notFound('Broadcast');
      }
    }
    const ext = await externalIdsOf(db, [row.id], tenantId);
    return dto(row, ext.get(row.id) ?? []);
  });

  app.put('/v1/broadcasts/:id/external-ids', { config: MODULE, ...noStore }, async (request) => {
    const t = request.tenant;
    if (!t) throw problems.invalidKey();
    if (t.keyKind !== 'secret') throw problems.publishableKeyNotAllowed();
    assertLiveKey(t);
    const params = parseInput(BroadcastParams, request.params);
    const body = parseInput(BroadcastExternalIdBody, request.body ?? {});
    const db = requireDb(ctx);
    const row = await resolve(db, params.id, t.tenantId);
    if (!row) throw problems.notFound('Broadcast');
    assertMarket(t, row.countryCode);
    const now = ctx.now();
    try {
      await db.transaction(async (tx) => {
        // o mesmo ID do tenant já aponta para outra transmissão: 409, nunca mover em silêncio
        const [taken] = await tx
          .select({ id: broadcastExternalId.id })
          .from(broadcastExternalId)
          .where(
            and(
              eq(broadcastExternalId.scheme, body.scheme),
              eq(broadcastExternalId.value, body.value),
              eq(broadcastExternalId.tenantId, t.tenantId),
              ne(broadcastExternalId.broadcastId, row.id),
            ),
          )
          .limit(1);
        if (taken)
          throw problems.conflict(`${body.scheme}:${body.value} already points to another broadcast.`);
        await tx
          .insert(broadcastExternalId)
          .values({
            broadcastId: row.id,
            scheme: body.scheme,
            value: body.value,
            tenantId: t.tenantId,
            createdBy: `tenant:${t.tenantId}`,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              broadcastExternalId.broadcastId,
              broadcastExternalId.scheme,
              broadcastExternalId.tenantId,
            ],
            set: { value: body.value, updatedAt: now },
          });
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw problems.conflict(`${body.scheme}:${body.value} already points to another broadcast.`);
      throw err;
    }
    const ext = await externalIdsOf(db, [row.id], t.tenantId);
    return dto(row, ext.get(row.id) ?? []);
  });
}
