/**
 * Leitura de Ajustes → Revisão → Textos de contexto (só no servidor, #2641): os textos de cenário e resumo que o
 * validador reprovou (`enrich.event_context_review`), com o jogo e o texto que está no ar.
 */
import { pool } from '@/lib/auth/db';
import { EVENT_JOINS, EVENT_SELECT, toEvent, type EventCols } from '@/lib/event-overrides/server';

import type { ContextReviewFilter, ContextReviewRow } from './types';

/** Linhas por lista (a tela é de revisão, não um relatório). */
export const CONTEXT_REVIEWS_LIMIT = 100;

type Violation = { kind: string; value: string };
type Row = EventCols & {
  id: string;
  kind: ContextReviewRow['kind'];
  locale: string;
  sentences: string[];
  attempts: { violations: Violation[] }[];
  current: string | null;
  review_status: ContextReviewRow['status'];
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

/** O texto no ar do mesmo jogo, idioma e tipo: a versão mais recente que a revisão não rejeitou. */
const SERVED = `left join lateral (
    select ec.content->>'text' as text, ec.content->>'factsHash' as facts_hash
      from enrich.event_context ec
     where ec.event_id = r.event_id and ec.locale = r.locale and ec.kind = r.kind and ec.review_status <> 'rejected'
     order by ec.created_at desc limit 1) served on true`;

const WHERE: Record<ContextReviewFilter, string> = {
  pending: `r.status = 'pending_review' and served.facts_hash = r.facts_hash`,
  outdated: `r.status = 'pending_review' and served.facts_hash is distinct from r.facts_hash`,
  decided: `r.status <> 'pending_review'`,
};

/** A mesma violação pode vir de mais de uma frase: uma vez basta para quem lê. */
function unique(violations: readonly Violation[]): Violation[] {
  return [...new Map(violations.map((v) => [`${v.kind}|${v.value}`, v])).values()];
}

export async function listContextReviews(filter: ContextReviewFilter): Promise<ContextReviewRow[]> {
  const { rows } = await pool.query<Row>(
    `select r.id::text, r.kind, r.locale, r.sentences, r.attempts, r.status as review_status, r.decided_by,
            r.decided_at, r.created_at, r.updated_at, served.text as current, ${EVENT_SELECT}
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
    sentences: r.sentences,
    violations: unique(r.attempts.at(-1)?.violations ?? []),
    current: r.current,
    status: r.review_status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  }));
}

/** Quantos textos esperam decisão (o selo da aba e o do menu): os desatualizados não contam. */
export async function countContextReviews(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from enrich.event_context_review r ${SERVED} where ${WHERE.pending}`,
  );
  return rows[0]?.n ?? 0;
}
