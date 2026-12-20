/**
 * Decisão humana sobre o texto de contexto que o validador reprovou (`enrich.event_context_review`, #2062 e #2641).
 * Aprovar publica o rascunho como versão nova de `enrich.event_context`, com `review_status = reviewed`; descartar só
 * fecha a pendência, e o texto determinístico segue no ar.
 */
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { publishChange } from './change-feed.js';
import type { Database } from './client.js';
import { eventContext, eventContextReview } from './schema/index.js';

export const EVENT_CONTEXT_DECISIONS = ['approve', 'discard'] as const;
export type EventContextDecision = (typeof EVENT_CONTEXT_DECISIONS)[number];

/**
 * `not_found`: a pendência não existe. `decided`: outra pessoa já decidiu. `changed`: a IA trocou o rascunho depois que
 * a tela abriu. `outdated`: os fatos do jogo mudaram depois do rascunho, e publicá-lo diria o que já não vale.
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
      const served = current?.content as Record<string, unknown> | undefined;
      if (!current || served?.factsHash !== review.factsHash) throw new EventContextReviewError('outdated');

      const draft = review.attempts.at(-1);
      const now = new Date();
      const content: Record<string, unknown> = {
        ...served,
        text: draft?.text ?? review.sentences.join(' '),
        sentences: review.sentences,
        origin: 'llm',
        generatedAt: now.toISOString(),
        fits: draft?.fits ?? UNKNOWN_FIT,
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
