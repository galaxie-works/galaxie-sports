import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { AGENT_LOCALES, type AgentLocale } from './text.js';

/**
 * Guardas do texto gerado pelos agentes internos (#1444) em `config/guardrails.yaml`: termos proibidos por idioma e por
 * mercado, regras do system prompt e tamanho máximo por superfície. O código só guarda a forma (as categorias e as
 * superfícies que ele sabe tratar); o conteúdo vem do arquivo, lido uma vez por processo.
 *
 * Arquivo faltando ou inválido derruba o job com o motivo: texto para o público nunca sai sem as guardas.
 */

/** Categorias que o filtro sabe tratar (`rivalry` só vale sem rival declarado). */
export const FORBIDDEN_CATEGORIES = ['insult', 'violence', 'discrimination', 'tragedy', 'rivalry'] as const;
export type ForbiddenCategory = (typeof FORBIDDEN_CATEGORIES)[number];

/** Superfícies com limite de tamanho. */
export const SURFACES = ['tv', 'mobile', 'web'] as const;
export type Surface = (typeof SURFACES)[number];

export type TermLists = Record<ForbiddenCategory, readonly string[]>;

export interface LengthLimits {
  total: number;
  sentence: number;
  sentences: number;
}

export const GUARDRAIL_LANGUAGES = ['pt', 'es', 'en'] as const;
export type GuardrailLanguage = (typeof GUARDRAIL_LANGUAGES)[number];

export interface GuardrailsConfig {
  terms: Record<GuardrailLanguage, TermLists>;
  regional: Partial<Record<AgentLocale, Partial<TermLists>>>;
  rules: { factual: readonly string[]; safeLanguage: readonly string[] };
  surfaces: Record<Surface, LengthLimits>;
}

/** Arquivo das guardas: AI_GUARDRAILS_FILE ou config/guardrails.yaml do repositório (a imagem copia config/ inteira). */
export function guardrailsPath(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.AI_GUARDRAILS_FILE?.trim() ||
    fileURLToPath(new URL('../../../../config/guardrails.yaml', import.meta.url))
  );
}

const fail = (why: string): never => {
  throw new Error(`config/guardrails.yaml inválido: ${why}.`);
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function strings(v: unknown, where: string, allowEmpty = true): string[] {
  if (!Array.isArray(v)) return fail(`${where} precisa ser uma lista`);
  if (!allowEmpty && v.length === 0) fail(`${where} está vazia`);
  return v.map((s, i) => {
    if (typeof s !== 'string' || !s.trim()) return fail(`${where}[${i}] precisa ser um texto`);
    return s.trim();
  });
}

function onlyKnown(obj: Record<string, unknown>, known: readonly string[], where: string) {
  for (const k of Object.keys(obj))
    if (!known.includes(k)) fail(`${where}.${k} desconhecido (aceitos: ${known.join(', ')})`);
}

function termLists(v: unknown, where: string, partial: boolean): Partial<TermLists> {
  if (!isRecord(v)) return fail(`${where} precisa ser um mapa de categorias`);
  onlyKnown(v, FORBIDDEN_CATEGORIES, where);
  const out: Partial<Record<ForbiddenCategory, string[]>> = {};
  for (const c of FORBIDDEN_CATEGORIES) {
    if (v[c] === undefined) {
      if (!partial) fail(`${where}.${c} faltando`);
      continue;
    }
    // termo é normalizado (minúsculas, sem acento): o filtro compara com o texto normalizado
    out[c] = strings(v[c], `${where}.${c}`).map((t) => {
      if (t !== t.toLowerCase() || /[̀-ͯ]/.test(t.normalize('NFD')))
        fail(`${where}.${c}: "${t}" precisa estar em minúsculas e sem acento`);
      return t;
    });
  }
  return out;
}

function positiveInt(v: unknown, where: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return fail(`${where} precisa ser inteiro ≥ 1`);
  return v;
}

/** Valida o documento já lido do yaml. */
export function parseGuardrails(doc: unknown): GuardrailsConfig {
  if (!isRecord(doc)) return fail('o arquivo precisa ser um mapa');
  onlyKnown(doc, ['categories', 'terms', 'regional', 'rules', 'surfaces'], 'raiz');
  const categories = strings(doc.categories, 'categories', false);
  if (categories.join() !== FORBIDDEN_CATEGORIES.join())
    fail(`categories precisa ser exatamente ${FORBIDDEN_CATEGORIES.join(', ')} (o código só trata essas)`);

  if (!isRecord(doc.terms)) fail('terms precisa ser um mapa por idioma');
  const rawTerms = doc.terms as Record<string, unknown>;
  onlyKnown(rawTerms, GUARDRAIL_LANGUAGES, 'terms');
  const terms = {} as Record<GuardrailLanguage, TermLists>;
  for (const lang of GUARDRAIL_LANGUAGES)
    terms[lang] = termLists(rawTerms[lang], `terms.${lang}`, false) as TermLists;

  const regional: GuardrailsConfig['regional'] = {};
  if (doc.regional !== undefined && doc.regional !== null) {
    if (!isRecord(doc.regional)) fail('regional precisa ser um mapa por mercado');
    const raw = doc.regional as Record<string, unknown>;
    onlyKnown(raw, AGENT_LOCALES, 'regional');
    for (const [locale, v] of Object.entries(raw))
      regional[locale as AgentLocale] = termLists(v, `regional.${locale}`, true);
  }

  if (!isRecord(doc.rules)) fail('rules precisa ser um mapa');
  const rules = doc.rules as Record<string, unknown>;
  onlyKnown(rules, ['factual', 'safe_language'], 'rules');

  if (!isRecord(doc.surfaces)) fail('surfaces precisa ser um mapa');
  const rawSurfaces = doc.surfaces as Record<string, unknown>;
  onlyKnown(rawSurfaces, SURFACES, 'surfaces');
  const surfaces = {} as Record<Surface, LengthLimits>;
  for (const s of SURFACES) {
    const v = rawSurfaces[s];
    if (!isRecord(v)) return fail(`surfaces.${s} faltando`);
    onlyKnown(v, ['total', 'sentence', 'sentences'], `surfaces.${s}`);
    const limits = {
      total: positiveInt(v.total, `surfaces.${s}.total`),
      sentence: positiveInt(v.sentence, `surfaces.${s}.sentence`),
      sentences: positiveInt(v.sentences, `surfaces.${s}.sentences`),
    };
    if (limits.sentence > limits.total) fail(`surfaces.${s}: sentence maior que total`);
    surfaces[s] = limits;
  }

  return {
    terms,
    regional,
    rules: {
      factual: strings(rules.factual, 'rules.factual', false),
      safeLanguage: strings(rules.safe_language, 'rules.safe_language', false),
    },
    surfaces,
  };
}

export function loadGuardrails(path: string = guardrailsPath()): GuardrailsConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new Error(`config/guardrails.yaml não encontrado em ${path}`, { cause: err });
  }
  return parseGuardrails(parse(text));
}

let cached: GuardrailsConfig | undefined;

/** As guardas deste processo (lidas na primeira vez que alguém precisa). */
export function guardrails(): GuardrailsConfig {
  cached ??= loadGuardrails();
  return cached;
}
