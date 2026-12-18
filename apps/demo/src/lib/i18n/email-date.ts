/**
 * Datas dos e-mails (convite, boas-vindas): o e-mail não sabe o fuso de quem lê, então usa o fuso de referência do
 * país (`@galaxie/geo`): o da organização quando há, senão o do idioma de conteúdo (pt-BR → Brasil, es → es-AR → Argentina).
 * O inglês não diz país e, sem organização, cai no fuso padrão (#2151, #2118).
 */
import { referenceTimeZone } from '@galaxie/geo/country';

import { apiLocale, type Locale } from './config';
import { dateTimeFormat } from './format';

/** Fuso quando nem a organização nem o idioma dão um país conhecido na config geo. */
export const FALLBACK_EMAIL_TIME_ZONE = 'America/Sao_Paulo';

export function emailTimeZone(locale: Locale, country: string | null | undefined): string {
  return (
    referenceTimeZone(country) ??
    referenceTimeZone(apiLocale(locale).split('-')[1] ?? null) ??
    FALLBACK_EMAIL_TIME_ZONE
  );
}

/** Data longa no idioma de quem recebe, no fuso de `emailTimeZone`. */
export const emailLongDate = (locale: Locale, country: string | null | undefined, date: Date): string =>
  dateTimeFormat(locale, { dateStyle: 'long', timeZone: emailTimeZone(locale, country) }).format(date);
