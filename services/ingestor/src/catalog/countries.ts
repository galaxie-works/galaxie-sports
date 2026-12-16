import type { I18nText } from '@galaxie/db';

/** As nações do Reino Unido têm código próprio (extensão da api-sports); "GB" é o Reino Unido. */
export const UK_NATIONS: Record<string, string> = {
  england: 'GB-ENG',
  scotland: 'GB-SCT',
  wales: 'GB-WLS',
  'northern-ireland': 'GB-NIR',
};

/**
 * Códigos que a api-sports divide entre mais de um nome (GB: as nações do Reino Unido; UA: a Crimeia). O código fica
 * com o nome do país, nunca com o da primeira linha que aparecer ("GB Wales"). Os nomes vêm do CLDR
 * (`Intl.DisplayNames`), não de tradução à mão (#2057).
 */
const CANONICAL_CODES = new Set(['GB', 'UA']);
const CANONICAL_LOCALES = ['en', 'pt-BR', 'es'] as const;

function cldrName(code: string): I18nText | null {
  const out: I18nText = {};
  for (const locale of CANONICAL_LOCALES) {
    const name = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }).of(code);
    if (!name) return null;
    out[locale] = name;
  }
  return out;
}

/** Nome do país para gravar no código: o canônico, se o código tiver um; senão o do fornecedor. */
export function canonicalCountryName(code: string, name: I18nText): I18nText {
  return (CANONICAL_CODES.has(code) ? cldrName(code) : null) ?? name;
}
