import type { Locale } from '@/lib/i18n/config';

/**
 * Idioma das respostas da Cosmos AI, na instrução que vai ao modelo: o mesmo espanhol neutro da interface (decisão de
 * 16/12/2026, #2207), sem voseo nem regionalismo de um país só.
 */
export const PROMPT_LANGUAGE: Readonly<Record<Locale, string>> = {
  'pt-BR': 'Brazilian Portuguese',
  es: 'neutral Latin American Spanish, tu form, no voseo',
  en: 'English',
};
