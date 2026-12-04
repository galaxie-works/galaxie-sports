/**
 * Dados do painel de saúde da moderação (#958), só no servidor: os números da base por sala e por Comunidade no período
 * e os nomes para a tela (o jogo da sala, o nome da Comunidade). O tenant vem sempre da sessão.
 */
import { listCommunities } from '@galaxie/db/community';
import { moderationHealth } from '@galaxie/db/moderation-health';

import { pool } from '@/lib/auth/db';
import { builderDb } from '@/lib/builder/store';
import { communityDb } from '@/lib/client/communities';

import { periodRange, type HealthModule, type HealthPeriod, type HealthPlace } from './health-utils';

export interface HealthData {
  from: string;
  to: string;
  rows: HealthPlace[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Casa x Fora" de cada sala (sala sem jogo achado fica sem nome). */
async function roomNames(tenantId: string, ids: string[]): Promise<Map<string, string>> {
  const valid = ids.filter((id) => UUID.test(id));
  if (valid.length === 0) return new Map();
  const { rows } = await pool.query<{ id: string; home: string | null; away: string | null }>(
    `select r.id::text as id,
        (select coalesce(p.short_name, p.name) from core.event_participant ep
           join core.participant p on p.id = ep.participant_id
          where ep.event_id = r.event_id and ep.side = 'home' limit 1) as home,
        (select coalesce(p.short_name, p.name) from core.event_participant ep
           join core.participant p on p.id = ep.participant_id
          where ep.event_id = r.event_id and ep.side = 'away' limit 1) as away
       from chat.room r
      where r.tenant_id = $1 and r.id = any($2::uuid[])`,
    [tenantId, valid],
  );
  const out = new Map<string, string>();
  for (const r of rows) if (r.home && r.away) out.set(r.id, `${r.home} x ${r.away}`);
  return out;
}

export async function loadHealth(
  tenantId: string,
  input: { period: HealthPeriod; module: HealthModule | null; locale: string },
): Promise<HealthData> {
  const { from, to } = periodRange(input.period);
  const health = await moderationHealth(builderDb(), tenantId, {
    from,
    to,
    ...(input.module ? { module: input.module } : {}),
  });
  const rooms = health.rows.filter((r) => r.kind === 'room').map((r) => r.id);
  const [roomName, communities] = await Promise.all([
    roomNames(tenantId, rooms),
    health.rows.some((r) => r.kind === 'community')
      ? listCommunities(communityDb(), tenantId, { locale: input.locale })
      : Promise.resolve([]),
  ]);
  const communityName = new Map(communities.map((c) => [c.id, c.name]));
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    rows: health.rows.map((r) => ({
      ...r,
      name: (r.kind === 'room' ? roomName.get(r.id) : communityName.get(r.id)) ?? null,
    })),
  };
}
