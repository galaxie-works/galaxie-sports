/**
 * Leitura de Ajustes → Revisão → Textos de contexto (só no servidor, #2641): os textos de cenário e resumo que o
 * validador reprovou (`enrich.event_context_review`), com o jogo e o texto que está no ar.
 */
import { EVENT_CONTEXT_REVIEW_VALID_SQL } from '@galaxie/db/event-context-review';
import { cache } from 'react';

import { pool } from '@/lib/auth/db';
import { EVENT_JOINS, EVENT_SELECT, toEvent, type EventCols } from '@/lib/event-overrides/server';

import { CONTEXT_REVIEWS_LIMIT, type ContextReviewFilter, type ContextReviewRow } from './types';

type Violation = { kind: string; value: string };
type Row = EventCols & {
  id: string;
  kind: ContextReviewRow['kind'];
  locale: string;
  sentences: string[];
  attempts: { violations: Violation[]; text?: string }[];
  current: string | null;
  review_status: ContextReviewRow['status'];
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

/** O texto no ar do mesmo jogo, idioma e tipo: a versão mais recente que a revisão não rejeitou. */
const SERVED = `left join lateral (
    select ec.content
      from enrich.event_context ec
     where ec.event_id = r.event_id and ec.locale = r.locale and ec.kind = r.kind and ec.review_status <> 'rejected'
     order by ec.created_at desc limit 1) served on true`;

const WHERE: Record<ContextReviewFilter, string> = {
  pending: `r.status = 'pending_review' and ${EVENT_CONTEXT_REVIEW_VALID_SQL}`,
  outdated: `r.status = 'pending_review' and ${EVENT_CONTEXT_REVIEW_VALID_SQL} is not true`,
  decided: `r.status <> 'pending_review'`,
};

/** A mesma violação pode vir de mais de uma frase: uma vez basta para quem lê. */
function unique(violations: readonly Violation[]): Violation[] {
  return [...new Map(violations.map((v) => [`${v.kind}|${v.value}`, v])).values()];
}

export async function listContextReviews(filter: ContextReviewFilter): Promise<ContextReviewRow[]> {
  const { rows } = await pool.query<Row>(
    `select r.id::text, r.kind, r.locale, r.sentences, r.attempts, r.status as review_status, r.decided_by,
            r.decided_at, r.created_at, r.updated_at, served.content->>'text' as current, ${EVENT_SELECT}
       from enrich.event_context_review r
       ${SERVED}
       join core.event e on e.id = r.event_id
       ${EVENT_JOINS}
      where ${WHERE[filter]}
      order by ${filter === 'decided' ? 'r.decided_at' : 'r.created_at'} desc, r.id desc
      limit ${CONTEXT_REVIEWS_LIMIT}`,
  );
  return rows.map((r) => ({
    id: r.id,
    event: toEvent(r),
    kind: r.kind,
    locale: r.locale,
    draft: r.attempts.at(-1)?.text ?? r.sentences.join(' '),
    violations: unique(r.attempts.at(-1)?.violations ?? []),
    current: r.current,
    status: r.review_status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  }));
}

/** Quantos textos esperam decisão (o selo da aba e o do menu), uma leitura por requisição. Os desatualizados não contam. */
export const countContextReviews = cache(async (): Promise<number> => {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from enrich.event_context_review r
       join core.event e on e.id = r.event_id
       ${SERVED}
      where ${WHERE.pending}`,
  );
  return rows[0]?.n ?? 0;
});
