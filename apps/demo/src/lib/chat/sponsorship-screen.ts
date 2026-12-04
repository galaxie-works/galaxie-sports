import { screen, type CompiledLists } from '@galaxie/engage';

/** Idiomas em que o texto fixo do patrocinador é conferido (aparece para torcedores de qualquer um). */
const LOCALES = ['pt-BR', 'en', 'es-AR'] as const;

/**
 * Texto fixo do patrocinador na sala (#985): não passa pela fila humana, então qualquer motivo recusa, inclusive o
 * palavrão, que numa mensagem do chat passa como suspeito.
 */
export function pinnedTextRefused(text: string, lists: CompiledLists): boolean {
  return LOCALES.some((locale) => {
    const r = screen(text, { kind: 'chat_message', locale }, lists);
    return r.action !== 'allow' || r.suspect || r.reasons.length > 0;
  });
}
