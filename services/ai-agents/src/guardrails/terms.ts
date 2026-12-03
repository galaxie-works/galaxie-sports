import { FORBIDDEN_CATEGORIES, guardrails, type ForbiddenCategory, type TermLists } from './config.js';
import { escapeRegExp, languageOf, normalizeText, type AgentLocale } from './text.js';

/**
 * Filtro de termos proibidos por locale (docs/06 §4.2 e docs/07 §3): ofensas, violência,
 * discriminação e tragédias nunca aparecem em texto gerado; linguagem de rivalidade só quando o
 * `copy_permission` permite (rival declarado).
 *
 * Os termos ficam em config/guardrails.yaml (#1444), normalizados (minúsculas, sem acento). `*` no fim = qualquer sufixo
 * (ex.: `humilh*` casa humilhou, humilhação). Termos com espaço casam qualquer espaço.
 * As listas são conservadoras: um falso positivo só derruba o texto para o fallback determinístico.
 */

export { FORBIDDEN_CATEGORIES, type ForbiddenCategory, type TermLists } from './config.js';

export function termsFor(locale: string): TermLists {
  const lang = languageOf(locale);
  const { terms, regional } = guardrails();
  const base = lang === 'pt' ? terms.pt : lang === 'en' ? terms.en : terms.es;
  const extra = regional[locale as AgentLocale] ?? {};
  const out = {} as Record<ForbiddenCategory, string[]>;
  for (const c of FORBIDDEN_CATEGORIES) out[c] = [...base[c], ...(extra[c] ?? [])];
  return out;
}

const cache = new Map<string, { category: ForbiddenCategory; term: string; re: RegExp }[]>();

function compiled(locale: string) {
  let list = cache.get(locale);
  if (!list) {
    const terms = termsFor(locale);
    list = FORBIDDEN_CATEGORIES.flatMap((category) =>
      terms[category].map((term) => {
        const wildcard = term.endsWith('*');
        const body = normalizeText(wildcard ? term.slice(0, -1) : term)
          .split(' ')
          .map(escapeRegExp)
          .join('\\s+')
          // `mat*r` (asterisco no meio) = uma letra qualquer
          .replace(/\\\*/g, '[a-z]');
        const re = new RegExp(`(?<![a-z0-9])${body}${wildcard ? '[a-z]*' : ''}(?![a-z0-9])`, 'g');
        return { category, term, re };
      }),
    );
    cache.set(locale, list);
  }
  return list;
}

export interface TermHit {
  category: ForbiddenCategory;
  /** Termo da lista que casou. */
  term: string;
  /** Trecho normalizado encontrado no texto. */
  match: string;
}

export interface TermCheckOptions {
  /** Libera linguagem de rivalidade (só com rival declarado — ver `rivalryAllowed`). */
  allowRivalry?: boolean;
  /**
   * Trechos legítimos que contêm um termo da lista (ex.: nome oficial de um time ou estádio).
   * São removidos do texto antes da busca, só como palavra inteira.
   */
  allowPhrases?: readonly string[];
}

/** Procura termos proibidos no texto do locale. Lista vazia = aprovado. */
export function findForbiddenTerms(text: string, locale: string, options: TermCheckOptions = {}): TermHit[] {
  let t = normalizeText(text);
  // só a frase inteira sai (fronteira de palavra): o nome "Gil" não apaga parte de "giles"; as mais longas antes
  const phrases = [...new Set((options.allowPhrases ?? []).map(normalizeText).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  for (const p of phrases)
    t = t.replace(new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(p)}(?![\\p{L}\\d])`, 'gu'), ' ');
  const hits: TermHit[] = [];
  for (const { category, term, re } of compiled(locale)) {
    if (category === 'rivalry' && options.allowRivalry) continue;
    re.lastIndex = 0;
    const m = re.exec(t);
    if (m) hits.push({ category, term, match: m[0] });
  }
  return hits;
}
