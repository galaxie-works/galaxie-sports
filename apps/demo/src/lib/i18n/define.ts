import type { Locale } from './config';

/**
 * Textos de um assunto nos três idiomas. O pt-BR define o formato; inglês e espanhol têm de ter
 * exatamente as mesmas chaves (o TypeScript recusa chave a mais ou a menos, e o teste dos dicionários
 * confere também as variáveis `{x}` e as tags `<x>` de cada texto).
 *
 * Formato não é origem: nos textos de marketing (`landing.ts`, `site.ts`) o master é o inglês, e o pt-BR e o
 * espanhol saem dele (#2218). O cabeçalho de cada arquivo diz qual idioma é o master.
 */
export function defineMessages<T extends object>(
  ptBR: T,
  translations: { en: NoInfer<T>; 'es-AR': NoInfer<T> },
): Record<Locale, T> {
  return { 'pt-BR': ptBR, ...translations };
}
