import { guardrails, SURFACES, type LengthLimits, type Surface } from './config.js';
import { splitSentences } from './text.js';

/**
 * Limites de tamanho por superfície, em config/guardrails.yaml (#1444, `surfaces`). TV conectada é lida à distância:
 * textos curtos (docs/06 §4.3). `total` e `sentence` em caracteres; `sentences` = máximo de frases.
 */
export { SURFACES, type LengthLimits, type Surface } from './config.js';

/** Limites de cada superfície (do yaml). */
export const maxLength = (surface: Surface): LengthLimits => guardrails().surfaces[surface];

export interface LengthViolation {
  kind: 'too_long' | 'sentence_too_long' | 'too_many_sentences' | 'empty';
  detail: string;
}

/** Confere o texto contra os limites da superfície. Lista vazia = cabe. */
export function checkLength(text: string, surface: Surface): LengthViolation[] {
  const limits = maxLength(surface);
  const out: LengthViolation[] = [];
  const trimmed = text.trim();
  if (!trimmed) return [{ kind: 'empty', detail: 'texto vazio' }];
  if (trimmed.length > limits.total)
    out.push({
      kind: 'too_long',
      detail: `${trimmed.length} caracteres (máx. ${limits.total} em ${surface})`,
    });
  const sentences = splitSentences(trimmed);
  if (sentences.length > limits.sentences)
    out.push({
      kind: 'too_many_sentences',
      detail: `${sentences.length} frases (máx. ${limits.sentences} em ${surface})`,
    });
  for (const s of sentences) {
    if (s.length > limits.sentence)
      out.push({
        kind: 'sentence_too_long',
        detail: `frase com ${s.length} caracteres (máx. ${limits.sentence} em ${surface})`,
      });
  }
  return out;
}

/** Superfícies em que o texto cabe (ex.: `{ tv: false, mobile: true, web: true }`). */
export function surfaceFit(text: string): Record<Surface, boolean> {
  return Object.fromEntries(SURFACES.map((s) => [s, checkLength(text, s).length === 0])) as Record<
    Surface,
    boolean
  >;
}
