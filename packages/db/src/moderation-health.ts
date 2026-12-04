/**
 * Saúde da moderação (#958): números por sala do chat e por Comunidade num período, para o painel do cliente em
 * Engajamento → Moderação. Tudo sai das tabelas que já existem (mensagens, posts, fila única e auditoria #953, apelações
 * e o extrato da Cosmos); nada é gravado aqui. Sem dado pessoal: só contagens e somas por lugar.
 */
import { sql } from 'drizzle-orm';

import type { Database } from './client.js';

/** Lugar do painel: a sala do chat (`chat:<sala>`) ou a Comunidade (`community:<id>`), o formato do extrato. */
export type HealthPlaceKind = 'room' | 'community';

export interface HealthCounts {
  /** Mensagens (sala) ou posts e comentários de pessoas (Comunidade) no período. */
  items: number;
  /** Desses, os que não estão públicos (retidos para revisão ou tirados do ar). */
  hidden: number;
  /** Denúncias de torcedores. */
  reports: number;
  /** Decisões da Cosmos. */
  byCosmos: number;
  /** Decisões automáticas do filtro de palavras e links. */
  byFilter: number;
  /** Decisões de pessoas (equipe do cliente, voluntários e Galaxie). */
  byPeople: number;
  /** Casos fechados por pessoas no período e a soma do tempo até a decisão, em segundos. */
  responded: number;
  responseSeconds: number;
  /** Apelações abertas no período: quantas, quantas esperam, quantas passaram do prazo esperando e quantas saíram atrasadas. */
  appeals: number;
  appealsPending: number;
  appealsOverdue: number;
  appealsLate: number;
  /** Créditos da Cosmos gastos no lugar (todas as funções). */
  credits: number;
}

export interface HealthRow extends HealthCounts {
  /** `chat:<sala>` ou `community:<id>`. */
  key: string;
  kind: HealthPlaceKind;
  id: string;
}

export interface HealthFilter {
  from: Date;
  to: Date;
  module?: 'chat' | 'communities';
  room?: string;
  community?: string;
}

export interface ModerationHealth {
  from: Date;
  to: Date;
  rows: HealthRow[];
  total: HealthCounts;
}

const EMPTY: HealthCounts = {
  items: 0,
  hidden: 0,
  reports: 0,
  byCosmos: 0,
  byFilter: 0,
  byPeople: 0,
  responded: 0,
  responseSeconds: 0,
  appeals: 0,
  appealsPending: 0,
  appealsOverdue: 0,
  appealsLate: 0,
  credits: 0,
};

/** Período mais longo do painel: 93 dias (um trimestre). Mais que isso pesa no banco sem ajudar a leitura. */
export const HEALTH_MAX_DAYS = 93;

/** Menor UUIDv7 do instante: os ids das mensagens e dos posts crescem com o tempo, e o índice usa o id. */
export function uuidV7Floor(at: Date): string {
  const hex = Math.max(0, Math.floor(at.getTime())).toString(16).padStart(12, '0').slice(-12);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-0000-0000-000000000000`;
}

/** Chave do lugar a partir da sala ou da Comunidade do caso (a sala vence: o chat da Comunidade é uma sala). */
export function placeKey(room: string | null, community: string | null): string | null {
  if (room) return `chat:${room}`;
  if (community) return `community:${community}`;
  return null;
}

const kindOf = (key: string): HealthPlaceKind => (key.startsWith('chat:') ? 'room' : 'community');

type Num = string | number | null;
const n = (v: Num) => (v == null ? 0 : Number(v));

/**
 * Números da moderação por lugar no período `[from, to)`. Só o tenant da sessão. Os filtros de módulo, sala e Comunidade
 * cortam as linhas; o total soma as linhas que sobraram.
 */
export async function moderationHealth(
  db: Database,
  tenantId: string,
  filter: HealthFilter,
): Promise<ModerationHealth> {
  const { from, to } = filter;
  if (!(to.getTime() > from.getTime())) throw new RangeError('período vazio');
  if (to.getTime() - from.getTime() > HEALTH_MAX_DAYS * 86_400_000)
    throw new RangeError('período longo demais');
  const wantChat = filter.module !== 'communities' && !filter.community;
  const wantCommunities = filter.module !== 'chat' && !filter.room;
  const idFloor = uuidV7Floor(from);
  const f = sql`${from.toISOString()}::timestamptz`;
  const t = sql`${to.toISOString()}::timestamptz`;
  const rows = new Map<string, HealthRow>();
  const row = (key: string | null): HealthRow | null => {
    if (!key) return null;
    const kind = kindOf(key);
    if (kind === 'room' && !wantChat) return null;
    if (kind === 'community' && !wantCommunities) return null;
    const id = key.slice(key.indexOf(':') + 1);
    if (filter.room && id !== filter.room) return null;
    if (filter.community && id !== filter.community) return null;
    let r = rows.get(key);
    if (!r) {
      r = { key, kind, id, ...EMPTY };
      rows.set(key, r);
    }
    return r;
  };

  const [messages, posts, comments, reports, decisions, responses, appeals, credits] = await Promise.all([
    wantChat
      ? db.execute<{ place: string; items: Num; hidden: Num }>(sql`
          select m.room_id::text as place, count(*) as items, count(*) filter (where m.visibility <> 'public') as hidden
            from chat.message m
           where m.tenant_id = ${tenantId} and m.id >= ${idFloor}::uuid
             and m.created_at >= ${f} and m.created_at < ${t}
             ${filter.room ? sql`and m.room_id = ${filter.room}::uuid` : sql``}
           group by m.room_id`)
      : [],
    wantCommunities
      ? db.execute<{ place: string; items: Num; hidden: Num }>(sql`
          select p.community_id::text as place, count(*) as items,
                 count(*) filter (where p.visibility <> 'public') as hidden
            from community.post p
           where p.tenant_id = ${tenantId} and p.id >= ${idFloor}::uuid and p.author <> 'system'
             and p.created_at >= ${f} and p.created_at < ${t}
             ${filter.community ? sql`and p.community_id = ${filter.community}::uuid` : sql``}
           group by p.community_id`)
      : [],
    wantCommunities
      ? db.execute<{ place: string; items: Num; hidden: Num }>(sql`
          select p.community_id::text as place, count(*) as items,
                 count(*) filter (where c.visibility <> 'public') as hidden
            from community.comment c
            join community.post p on p.tenant_id = c.tenant_id and p.id = c.post_id
           where c.tenant_id = ${tenantId} and c.id >= ${idFloor}::uuid
             and c.created_at >= ${f} and c.created_at < ${t}
             ${filter.community ? sql`and p.community_id = ${filter.community}::uuid` : sql``}
           group by p.community_id`)
      : [],
    db.execute<{ room: string | null; community: string | null; n: Num }>(sql`
      select c.room, c.community, count(*) as n
        from engage.moderation_report r
        join engage.moderation_case c on c.tenant_id = r.tenant_id and c.id = r.case_id
       where r.tenant_id = ${tenantId} and r.created_at >= ${f} and r.created_at < ${t}
         and c.module in ('chat', 'communities')
       group by 1, 2`),
    // decisões: a auditoria sem as ações do torcedor (denunciar, apelar) e sem o "pulei" da Cosmos
    db.execute<{ room: string | null; community: string | null; actor_kind: string; n: Num }>(sql`
      select coalesce(c.room, a.rules->>'room') as room, coalesce(c.community, a.rules->>'community') as community,
             a.actor_kind, count(*) as n
        from engage.moderation_audit a
        left join engage.moderation_case c on c.tenant_id = a.tenant_id and c.id = a.case_id
       where a.tenant_id = ${tenantId} and a.created_at >= ${f} and a.created_at < ${t}
         and a.actor_kind <> 'fan' and a.action not in ('report', 'appeal', 'cosmos.skip')
         and coalesce(c.module, a.rules->>'module', case when a.rules ? 'community' then 'communities' end)
             in ('chat', 'communities')
       group by 1, 2, 3`),
    // tempo de resposta: casos fechados por pessoas no período (as apelações têm prazo e conta própria)
    db.execute<{ room: string | null; community: string | null; n: Num; secs: Num }>(sql`
      select c.room, c.community, count(*) as n,
             sum(extract(epoch from (c.resolved_at - c.created_at))) as secs
        from engage.moderation_case c
       where c.tenant_id = ${tenantId} and c.resolved_at >= ${f} and c.resolved_at < ${t}
         and c.source <> 'appeal' and c.module in ('chat', 'communities')
         and c.resolved_by is not null and c.resolved_by not in ('cosmos', 'system')
       group by 1, 2`),
    db.execute<{
      room: string | null;
      community: string | null;
      n: Num;
      pending: Num;
      overdue: Num;
      late: Num;
    }>(sql`
      select c.room, c.community, count(*) as n,
             count(*) filter (where a.status = 'pending') as pending,
             count(*) filter (where a.status = 'pending' and a.due_at < now()) as overdue,
             count(*) filter (where a.decided_at > a.due_at) as late
        from engage.moderation_appeal a
        join engage.moderation_case c on c.tenant_id = a.tenant_id and c.id = a.case_id
       where a.tenant_id = ${tenantId} and a.created_at >= ${f} and a.created_at < ${t}
         and c.module in ('chat', 'communities')
       group by 1, 2`),
    db.execute<{ scope: string; credits: Num }>(sql`
      select l.scope, sum(-l.credits) as credits
        from cosmos.ledger l
       where l.tenant_id = ${tenantId} and l.kind = 'usage'
         and l.created_at >= ${f} and l.created_at < ${t}
         and (l.scope like 'chat:%' or l.scope like 'community:%')
       group by l.scope`),
  ]);

  for (const m of messages) {
    const r = row(`chat:${m.place}`);
    if (r) {
      r.items += n(m.items);
      r.hidden += n(m.hidden);
    }
  }
  for (const p of [...posts, ...comments]) {
    const r = row(`community:${p.place}`);
    if (r) {
      r.items += n(p.items);
      r.hidden += n(p.hidden);
    }
  }
  for (const x of reports) {
    const r = row(placeKey(x.room, x.community));
    if (r) r.reports += n(x.n);
  }
  for (const x of decisions) {
    const r = row(placeKey(x.room, x.community));
    if (!r) continue;
    if (x.actor_kind === 'cosmos') r.byCosmos += n(x.n);
    else if (x.actor_kind === 'system') r.byFilter += n(x.n);
    else r.byPeople += n(x.n);
  }
  for (const x of responses) {
    const r = row(placeKey(x.room, x.community));
    if (r) {
      r.responded += n(x.n);
      r.responseSeconds += n(x.secs);
    }
  }
  for (const x of appeals) {
    const r = row(placeKey(x.room, x.community));
    if (r) {
      r.appeals += n(x.n);
      r.appealsPending += n(x.pending);
      r.appealsOverdue += n(x.overdue);
      r.appealsLate += n(x.late);
    }
  }
  for (const x of credits) {
    const r = row(x.scope);
    if (r) r.credits += n(x.credits);
  }

  const list = [...rows.values()].sort(
    (a, b) => b.items - a.items || b.reports - a.reports || a.key.localeCompare(b.key),
  );
  const total = { ...EMPTY };
  for (const r of list) {
    for (const k of Object.keys(EMPTY) as (keyof HealthCounts)[]) total[k] += r[k];
  }
  total.credits = Math.round(total.credits * 1000) / 1000;
  return { from, to, rows: list, total };
}
