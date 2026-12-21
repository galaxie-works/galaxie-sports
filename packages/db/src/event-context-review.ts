/**
 * Decisão humana sobre o texto de contexto que o validador reprovou (`enrich.event_context_review`, #2062 e #2641).
 * Aprovar publica o rascunho como versão nova de `enrich.event_context`, com `review_status = reviewed`; descartar só
 * fecha a pendência, e o texto determinístico segue no ar.
 */
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { publishChange } from './change-feed.js';
import type { Database } from './client.js';
import { lockEventContext } from './event-context-lock.js';
import { event, eventContext, eventContextReview } from './schema/index.js';

export const EVENT_CONTEXT_DECISIONS = ['approve', 'discard'] as const;
export type EventContextDecision = (typeof EVENT_CONTEXT_DECISIONS)[number];

/**
 * `not_found`: a pendência não existe. `decided`: outra pessoa já decidiu. `changed`: a IA trocou o rascunho depois que
 * a tela abriu. `outdated`: o jogo seguiu depois do rascunho (fatos novos, texto melhor no ar, começou ou mudou de placar), e
 * publicá-lo diria o que já não vale.
 */
export type EventContextReviewErrorCode = 'not_found' | 'decided' | 'changed' | 'outdated';

export class EventContextReviewError extends Error {
  constructor(readonly code: EventContextReviewErrorCode) {
    super(code);
  }
}

/** Confiança de um texto do LLM aprovado por uma pessoa: a mesma de um aceito na 2ª tentativa. */
const REVIEWED_CONFIDENCE = '0.80';
/** Sem a medida gravada com o rascunho, o texto não promete caber em superfície nenhuma. */
const UNKNOWN_FIT = { tv: false, mobile: false, web: false };
/** Campos que explicam por que o determinístico saiu: não valem para o texto aprovado. */
const FALLBACK_FIELDS = ['fallbackReason', 'budgetRefusal', 'fallbackViolations'] as const;

/**
 * O rascunho ainda vale? Só enquanto o jogo mostra o texto automático que entrou no lugar dele (mesmos fatos, por
 * reprovação). O cenário é de antes do jogo: vale até ele começar, como na geração. O resumo vale
 * com o jogo encerrado e, quando tem placar (`final_score` no futebol, `facts.result` nas ligas), enquanto ele é o
 * mesmo; F1 e MMA não têm esse par e seguem só pelos fatos. `r` = pendência, `served` = `content` do texto no ar, `e` = jogo.
 */
export const EVENT_CONTEXT_REVIEW_VALID_SQL = `(
  served.content->>'factsHash' = r.facts_hash
  and served.content->>'origin' = 'fallback' and served.content->>'fallbackReason' = 'rejected'
  and case when r.kind = 'scenario' then e.status in ('scheduled', 'starting') and e.starts_at > now()
      else e.status = 'finished'
        and (coalesce(served.content#>'{data,final_score}', served.content#>'{data,facts,result}') is null
          or (coalesce(served.content#>'{data,final_score}', served.content#>'{data,facts,result}')->>'home' = e.score->>'home'
            and coalesce(served.content#>'{data,final_score}', served.content#>'{data,facts,result}')->>'away' = e.score->>'away'))
      end)`;

export interface DecideEventContextReviewInput {
  id: string;
  decision: EventContextDecision;
  /** `updatedAt` do rascunho que a pessoa leu (ISO 8601). */
  seenAt: string;
  decidedBy: string;
}

/** Decide uma pendência, numa transação. Devolve o evento, para quem precisa purgar o cache. */
export async function decideEventContextReview(
  db: Database,
  input: DecideEventContextReviewInput,
): Promise<{ eventId: string }> {
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ eventId: eventContextReview.eventId })
      .from(eventContextReview)
      .where(eq(eventContextReview.id, input.id));
    if (!target) throw new EventContextReviewError('not_found');
    // a mesma trava da geração: a decisão nunca passa por cima de um texto que está sendo gravado
    await lockEventContext(tx, target.eventId);
    const [review] = await tx
      .select()
      .from(eventContextReview)
      .where(eq(eventContextReview.id, input.id))
      .for('update');
    if (!review) throw new EventContextReviewError('not_found');
    if (review.status !== 'pending_review') throw new EventContextReviewError('decided');
    if (review.updatedAt.getTime() !== Date.parse(input.seenAt)) throw new EventContextReviewError('changed');

    if (input.decision === 'approve') {
      const [current] = await tx
        .select()
        .from(eventContext)
        .where(
          and(
            eq(eventContext.eventId, review.eventId),
            eq(eventContext.locale, review.locale),
            eq(eventContext.kind, review.kind),
            ne(eventContext.reviewStatus, 'rejected'),
          ),
        )
        .orderBy(desc(eventContext.createdAt))
        .limit(1);
      if (!current) throw new EventContextReviewError('outdated');
      const [valid] = await tx.execute<{ ok: boolean | null }>(sql`
        select ${sql.raw(EVENT_CONTEXT_REVIEW_VALID_SQL)} as ok
          from ${eventContextReview} r
          join ${event} e on e.id = r.event_id
          cross join (select ${JSON.stringify(current.content)}::jsonb as content) served
         where r.id = ${review.id}`);
      if (!valid?.ok) throw new EventContextReviewError('outdated');
      const served = current.content as Record<string, unknown>;

      const draft = review.attempts.at(-1);
      const now = new Date();
      const content: Record<string, unknown> = {
        ...served,
        text: draft?.text ?? review.sentences.join(' '),
        sentences: review.sentences,
        origin: 'llm',
        generatedAt: now.toISOString(),
        fits: draft?.fits ?? UNKNOWN_FIT,
        reviewId: review.id,
      };
      for (const field of FALLBACK_FIELDS) delete content[field];
      await tx.insert(eventContext).values({
        eventId: review.eventId,
        locale: review.locale,
        kind: review.kind,
        content,
        sources: current.sources,
        model: review.model ?? 'llm',
        confidence: REVIEWED_CONFIDENCE,
        reviewStatus: 'reviewed',
        createdAt: now,
      });
    }

    await tx
      .update(eventContextReview)
      .set({
        status: input.decision === 'approve' ? 'approved' : 'discarded',
        decidedBy: input.decidedBy,
        decidedAt: sql`now()`,
      })
      .where(eq(eventContextReview.id, review.id));

    // o trigger do insert já publicou; aqui vão os mesmos campos da geração, fundidos na mesma linha do change feed
    if (input.decision === 'approve')
      await publishChange(tx, {
        topic: 'event.context_published',
        entityType: 'event_context',
        entityId: review.eventId,
        payload: {
          kind: review.kind,
          locales: [review.locale],
          origins: { [review.locale]: 'llm' },
          tags: [`event_context:${review.eventId}`],
        },
      });
    return { eventId: review.eventId };
  });
}
