/**
 * Ajustes → Revisão → Textos de contexto (#2641): tipos que a tela e o servidor dividem. A regra da decisão (publicar a
 * versão nova ou só fechar a pendência) fica em `@galaxie/db/event-context-review`.
 */
import type { CorrectionEvent } from '@/lib/event-overrides/types';

/** Linhas por lista (a tela é de revisão, não um relatório). */
export const CONTEXT_REVIEWS_LIMIT = 100;

/** `outdated`: o jogo seguiu depois do rascunho (fatos, placar ou início); não dá mais para publicar. */
export const CONTEXT_REVIEW_FILTERS = ['pending', 'outdated', 'decided'] as const;
export type ContextReviewFilter = (typeof CONTEXT_REVIEW_FILTERS)[number];
export const parseContextReviewFilter = (v: unknown): ContextReviewFilter =>
  (CONTEXT_REVIEW_FILTERS as readonly unknown[]).includes(v) ? (v as ContextReviewFilter) : 'pending';

export interface ContextReviewRow {
  id: string;
  event: CorrectionEvent;
  kind: 'scenario' | 'recap';
  locale: string;
  /** O rascunho da IA que o validador reprovou, como iria ao ar. */
  draft: string;
  /** O que o validador apontou no rascunho, sem repetição. */
  violations: { kind: string; value: string }[];
  /** O texto que está no ar para o mesmo jogo, idioma e tipo; null = nenhum. */
  current: string | null;
  status: 'pending_review' | 'approved' | 'discarded';
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  /** Versão do rascunho: a decisão vale só para o que a pessoa leu. */
  updatedAt: string;
}
