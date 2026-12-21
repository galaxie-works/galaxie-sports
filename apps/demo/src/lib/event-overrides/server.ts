/**
 * Leitura de Ajustes → Correções de jogos (só no servidor, #1690): o histórico das correções manuais de evento
 * (`core.event_override`, #1372) com o jogo de cada uma, e a busca do jogo a corrigir.
 */
import { pool } from '@/lib/auth/db';
import { ACCENTED, fold, PLAIN } from '@/lib/crests/server';

import {
  type CorrectionEvent,
  type CorrectionField,
  type CorrectionFilter,
  type CorrectionRow,
  type CorrectionScore,
} from './types';

/** Linhas por lista (a tela é de revisão, não um relatório). */
export const CORRECTIONS_LIMIT = 200;
export const EVENT_SEARCH_LIMIT = 30;

export type EventCols = {
  event_id: string;
  home: string | null;
  away: string | null;
  competition: string | null;
  starts_at: Date;
  status: string;
  score: CorrectionScore | null;
  provider_id: string | null;
};

/** Mandante, visitante, competição e o ID do fornecedor do jogo `e`. */
export const EVENT_SELECT = `e.id::text as event_id, e.starts_at, e.status::text as status, e.score,
      h.name as home, a.name as away, c.name as competition, pm.provider_id`;
export const EVENT_JOINS = `left join core.competition c on c.id = e.competition_id
      left join lateral (select p.name from core.event_participant ep join core.participant p on p.id = ep.participant_id
                          where ep.event_id = e.id and ep.side = 'home' limit 1) h on true
      left join lateral (select p.name from core.event_participant ep join core.participant p on p.id = ep.participant_id
                          where ep.event_id = e.id and ep.side = 'away' limit 1) a on true
      left join lateral (select m.provider_id from core.provider_map m
                          where m.entity_type = 'event' and m.entity_id = e.id
                          order by (m.provider = 'api-sports') desc limit 1) pm on true`;

export const toEvent = (r: EventCols): CorrectionEvent => ({
  id: r.event_id,
  home: r.home,
  away: r.away,
  competition: r.competition,
  startsAt: r.starts_at.toISOString(),
  status: r.status,
  score: r.score ? { home: r.score.home ?? null, away: r.score.away ?? null } : null,
  providerId: r.provider_id,
});

type Row = EventCols & {
  id: string;
  field: CorrectionField;
  value: string | CorrectionScore | null;
  reason: string;
  created_by: string;
  created_at: Date;
  provider_value: string | CorrectionScore | null;
  diverged_at: Date | null;
  revoked_by: string | null;
  revoked_at: Date | null;
  revoked_reason: string | null;
  active: boolean;
};

/**
 * As correções (o "desfazer" vem junto, na correção que ele desfaz), da mais nova para a mais antiga. Vale a mais
 * recente não desfeita de cada campo do jogo, como no writer.
 */
export async function listCorrections(filter: CorrectionFilter): Promise<CorrectionRow[]> {
  const where =
    filter === 'all'
      ? ''
      : filter === 'divergent'
        ? 'where x.active and x.diverged_at is not null'
        : 'where x.active';
  const { rows } = await pool.query<Row>(
    `select x.*, ${EVENT_SELECT}
       from (
         select o.id::text, o.event_id as eid, o.field, o.value, o.reason, o.created_by, o.created_at,
                o.provider_value, o.diverged_at,
                r.created_by as revoked_by, r.created_at as revoked_at, r.reason as revoked_reason,
                (r.id is null and row_number() over (
                   partition by o.event_id, o.field, (r.id is null)
                   order by o.created_at desc, o.id desc) = 1) as active
           from core.event_override o
           left join core.event_override r on r.revokes = o.id
          where o.revokes is null) x
       join core.event e on e.id = x.eid
       ${EVENT_JOINS}
      ${where}
      order by x.created_at desc, x.id desc
      limit ${CORRECTIONS_LIMIT}`,
  );
  return rows.map((r) => ({
    id: r.id,
    event: toEvent(r),
    field: r.field,
    value: r.value,
    revokes: null,
    reason: r.reason,
    createdBy: r.created_by,
    createdAt: r.created_at.toISOString(),
    providerValue: r.provider_value,
    divergedAt: r.diverged_at?.toISOString() ?? null,
    revoked:
      r.revoked_by && r.revoked_at
        ? { by: r.revoked_by, at: r.revoked_at.toISOString(), reason: r.revoked_reason ?? '' }
        : null,
    active: r.active === true,
  }));
}

/** Quantas correções o fornecedor contradiz hoje (o selo do filtro). */
export async function countDivergentCorrections(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from (
       select distinct on (o.event_id, o.field) o.diverged_at
         from core.event_override o
        where o.revokes is null
          and not exists (select 1 from core.event_override r where r.revokes = o.id)
        order by o.event_id, o.field, o.created_at desc, o.id desc) x
      where x.diverged_at is not null`,
  );
  return rows[0]?.n ?? 0;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Jogos para corrigir: pelo ID do fornecedor (só dígitos), pelo UUID do evento, ou pelo nome de um dos times (sem
 * diferenciar acento nem caixa), os mais perto de hoje primeiro.
 */
export async function searchCorrectionEvents(query: string): Promise<CorrectionEvent[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  let where: string;
  let params: unknown[];
  if (/^\d+$/.test(q)) {
    where = `exists (select 1 from core.provider_map m
                      where m.provider = 'api-sports' and m.entity_type = 'event'
                        and m.entity_id = e.id and m.provider_id = $1)`;
    params = [q];
  } else if (UUID.test(q)) {
    where = 'e.id = $1::uuid';
    params = [q];
  } else {
    const like = `%${fold(q).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where = `exists (select 1 from core.event_participant ep join core.participant p on p.id = ep.participant_id
                      where ep.event_id = e.id
                        and (translate(lower(p.name), $2, $3) like $1
                             or translate(lower(coalesce(p.short_name, '')), $2, $3) like $1))`;
    params = [like, ACCENTED, PLAIN];
  }
  const { rows } = await pool.query<EventCols>(
    `select ${EVENT_SELECT}
       from core.event e
       ${EVENT_JOINS}
      where ${where}
      order by abs(extract(epoch from (e.starts_at - now()))), e.id
      limit ${EVENT_SEARCH_LIMIT}`,
    params,
  );
  return rows.map(toEvent);
}
