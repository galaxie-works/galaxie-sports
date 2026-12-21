'use server';

/**
 * Ação de Ajustes → Revisão → Textos de contexto (só admin, #2641): aprovar publica o rascunho da IA como versão nova
 * do texto do jogo; descartar fecha a pendência e o texto automático segue no ar. O autor vem da sessão.
 */
import {
  decideEventContextReview,
  EVENT_CONTEXT_DECISIONS,
  EventContextReviewError,
  type EventContextDecision,
} from '@galaxie/db/event-context-review';

import { requireAdmin } from '@/lib/auth/admin';
import { revalidateApiTags } from '@/lib/cache/revalidate';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { lineupDb } from '@/lib/lineup/store';
import { revalidateRoute } from '@/lib/revalidate-route';

export interface ContextReviewResult {
  ok: boolean;
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function decideContextReview(input: {
  id: string;
  decision: EventContextDecision;
  seenAt: string;
}): Promise<ContextReviewResult> {
  const me = await requireAdmin();
  const t = getDictionary(await getRequestLocale()).review.contexts.errors;
  const { id, decision, seenAt } = input ?? {};
  if (typeof id !== 'string' || !UUID.test(id)) return { ok: false, error: t.not_found };
  if (!EVENT_CONTEXT_DECISIONS.includes(decision) || typeof seenAt !== 'string')
    return { ok: false, error: t.failed };
  try {
    const { eventId } = await decideEventContextReview(lineupDb(), {
      id,
      decision,
      seenAt,
      decidedBy: me.email,
    });
    // a página do jogo mostra o texto aprovado na próxima visita
    if (decision === 'approve') revalidateApiTags([`event_context:${eventId}`, `event:${eventId}`]);
  } catch (err) {
    if (err instanceof EventContextReviewError) return { ok: false, error: t[err.code] };
    console.error('[ajustes] falha ao decidir o texto de contexto', err);
    return { ok: false, error: t.failed };
  }
  revalidateRoute('/settings/review/contexts');
  return { ok: true };
}
