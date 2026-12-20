/**
 * Tradutor da base de conhecimento (#2082, decisão do Wagner de 16/12/2026): o texto livre de **todo** time,
 * seleção, piloto e clássico tem de existir em todos os idiomas da plataforma (português, espanhol e inglês).
 * O texto original fica no idioma do arquivo; a tradução entra em `data/knowledge/i18n/<locale>.yaml` como `draft`.
 *
 * Regras (docs/06 §3.3, SCHEMA.md `i18n/<locale>.yaml`):
 * - tradução nunca cria fato: os mesmos fatos, na mesma ordem (o número de frases tem de bater);
 * - apelidos e nomes próprios não se traduzem (glosa entre parênteses só explica);
 * - termo proibido no idioma de destino, idioma, número de fatos e padrão de prompt injection são conferidos;
 * - **o que passa vai direto ao ar** (`approved`) quando o original já está aprovado (decisão do Wagner, 16/12/2026,
 *   opção A); a tradução reprovada numa conferência, ou de original ainda não aprovado, entra `draft`, com o motivo
 *   na `note`, e vai para o painel. Só texto com padrão de prompt injection nunca é gravado;
 * - cada arquivo alterado passa pelo validador da base (`validateKnowledge`) antes de ser aceito.
 */
import { join } from 'node:path';
import { isMap, isSeq, parseDocument, stringify, YAMLSeq } from 'yaml';
import {
  buildKnowledgeBase,
  guessLanguage,
  languageOf,
  LANGUAGE_NAME,
  parseKnowledgeFile,
  textCoverage,
  validateKnowledge,
  type KnowledgeBase,
  type TextLocale,
} from '@galaxie/knowledge';
import { detectPromptInjection, findForbiddenTerms, UNTRUSTED_DATA_RULE } from '../guardrails/index.js';
import { callOptions } from '../llm/call-options.js';
import type { LlmClient, LlmUsage } from '../llm/types.js';
import { unifiedDiff } from '../curator/diff.js';

/** Um locale por idioma da plataforma: o espanhol neutro serve a todos os mercados es-XX (cadeia es-XX → es). */
export const TRANSLATION_TARGETS: readonly TextLocale[] = ['pt-BR', 'es', 'en'];

export interface TranslationSource {
  kind: 'team' | 'derby';
  slug: string;
  file: string;
  from: TextLocale;
  /** `review_status` do original: a tradução nunca fica acima dele (regra `i18n-review` do validador). */
  originalStatus: string;
  /** Os textos a traduzir, na forma do i18n (só os campos que o original tem). */
  texts: Record<string, string | string[]>;
}

export interface TranslationResult {
  source: TranslationSource;
  target: TextLocale;
  /** accepted: passou e vai gravada; flagged: gravada como draft para o painel; rejected: não é gravada. */
  status: 'accepted' | 'flagged' | 'rejected';
  reasons: string[];
  texts: Record<string, string | string[]> | null;
  model?: string;
  usage?: LlmUsage;
}

/** O que falta traduzir, por idioma de destino (a cobertura do `knowledge:i18n`). */
export function missingTranslations(
  kb: KnowledgeBase,
  targets: readonly TextLocale[] = TRANSLATION_TARGETS,
): { target: TextLocale; source: TranslationSource }[] {
  const out: { target: TextLocale; source: TranslationSource }[] = [];
  for (const target of targets) {
    for (const m of textCoverage(kb, target).missing) {
      const source = m.kind === 'team' ? teamSource(kb, m.slug, m.file) : derbySource(kb, m.slug, m.file);
      if (source) out.push({ target, source });
    }
  }
  return out;
}

function teamSource(kb: KnowledgeBase, slug: string, file: string): TranslationSource | null {
  const t = kb.teams.find((x) => x.entry.slug === slug && x.file === file);
  if (!t) return null;
  const e = t.entry;
  const texts: Record<string, string | string[]> = {};
  if (e.identity?.length) texts.identity = e.identity;
  if (e.mascot) texts.mascot = e.mascot;
  if (e.colors?.length) texts.colors = e.colors;
  if (e.fans?.demonym) texts.demonym = e.fans.demonym;
  return { kind: 'team', slug, file, from: t.textLocale, originalStatus: e.review_status, texts };
}

function derbySource(kb: KnowledgeBase, slug: string, file: string): TranslationSource | null {
  const d = kb.derbies.find((x) => x.entry.slug === slug && x.file === file);
  if (!d) return null;
  const texts: Record<string, string | string[]> = {};
  if (d.entry.origin) texts.origin = d.entry.origin;
  if (d.entry.trivia?.length) texts.trivia = d.entry.trivia;
  return { kind: 'derby', slug, file, from: d.textLocale, originalStatus: d.entry.review_status, texts };
}

const TARGET_VOICE: Record<string, string> = {
  'pt-BR': 'português do Brasil',
  es: 'espanhol neutro da América Latina (vocabulário pan-hispânico, sem voseo)',
  en: 'inglês',
};

export function translationPrompt(source: TranslationSource, target: TextLocale): string {
  return [
    `Traduza os textos abaixo de ${LANGUAGE_NAME[languageOf(source.from)]} para ${TARGET_VOICE[target] ?? target}.`,
    'São textos de uma base de dados esportiva exibidos ao torcedor (TV, celular e web).',
    'Regras:',
    '- os mesmos fatos, na mesma ordem: cada item de uma lista vira exatamente um item; nada de fato, número, nome ou data novo;',
    '- apelidos, nomes de clubes, estádios, torcidas e competições não se traduzem; se ajudar, uma glosa curta entre parênteses explica o apelido;',
    '- tom informativo e neutro; nada de ofensa, violência, tragédia como provocação ou linguagem de rivalidade;',
    '- devolva só os campos recebidos, com o mesmo nome.',
    `Textos (JSON):\n${JSON.stringify(source.texts, null, 2)}`,
  ].join('\n');
}

function schemaFor(texts: Record<string, string | string[]>): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(texts))
    properties[k] = Array.isArray(v)
      ? { type: 'array', items: { type: 'string' }, minItems: v.length, maxItems: v.length }
      : { type: 'string' };
  return { type: 'object', additionalProperties: false, required: Object.keys(texts), properties };
}

const INJECTION = 'padrão de prompt injection';

/** Motivo para a tradução não ir ao ar, ou null se ela passa. */
export function translationProblem(
  source: TranslationSource,
  target: TextLocale,
  out: Record<string, unknown>,
): string | null {
  for (const [k, v] of Object.entries(source.texts)) {
    const got = out[k];
    if (Array.isArray(v)) {
      if (
        !Array.isArray(got) ||
        got.length !== v.length ||
        got.some((s) => typeof s !== 'string' || !s.trim())
      )
        return `${k}: o número de itens não bate com o original (tradução não cria nem tira fato)`;
    } else if (typeof got !== 'string' || !got.trim()) return `${k}: vazio na tradução`;
  }
  const all = Object.values(out)
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .map(String);
  if (all.some((s) => detectPromptInjection(s).length)) return INJECTION;
  if (all.some((s) => findForbiddenTerms(s, target).length)) return 'termo proibido no idioma de destino';
  // o idioma só é conferido nos textos longos (cores e mascote são curtos demais para a heurística)
  const long = [...((out.identity as string[]) ?? []), ...((out.trivia as string[]) ?? [])];
  if (typeof out.origin === 'string') long.push(out.origin);
  const lang = languageOf(target);
  if (
    long.some((s) => {
      const g = guessLanguage(s);
      return g !== null && g !== lang;
    })
  )
    return `tradução não está em ${LANGUAGE_NAME[lang]}`;
  return null;
}

export async function translateItem(
  llm: LlmClient,
  source: TranslationSource,
  target: TextLocale,
): Promise<TranslationResult> {
  const result: TranslationResult = { source, target, status: 'rejected', reasons: [], texts: null };
  let res;
  try {
    res = await llm.generateJson<Record<string, unknown>>({
      tier: 'light',
      system: `Você traduz textos de uma base de dados esportiva. ${UNTRUSTED_DATA_RULE}`,
      messages: [{ role: 'user', content: translationPrompt(source, target) }],
      schema: schemaFor(source.texts),
      schemaName: 'knowledge_translation',
      purpose: `curator:translate:${target}:${source.kind}:${source.slug}`,
      ...callOptions('curator.translate'),
    });
  } catch (err) {
    result.reasons.push(`LLM falhou: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }
  result.model = res.model;
  result.usage = res.usage;
  const data = Object.fromEntries(
    Object.entries(res.data ?? {}).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.map((s) => String(s).replace(/\s+/g, ' ').trim()) : String(v ?? '').trim(),
    ]),
  );
  const problem = translationProblem(source, target, data);
  if (problem) {
    result.reasons.push(problem);
    // texto com cara de ataque nunca é gravado; o resto vai ao painel com o motivo
    if (problem === INJECTION) return result;
    // campo vazio não cabe no schema do i18n: nada para o revisor ler, não é gravada
    const empty = Object.values(data).some((v) => (Array.isArray(v) ? !v.length || v.some((x) => !x) : !v));
    if (empty) return result;
    result.status = 'flagged';
    result.texts = data as Record<string, string | string[]>;
    return result;
  }
  result.status = 'accepted';
  result.texts = data as Record<string, string | string[]>;
  return result;
}

/** Item do i18n na forma do schema (o gentílico mora em `fans.demonym`). */
export function i18nItem(r: TranslationResult): Record<string, unknown> {
  const { demonym, ...rest } = r.texts!;
  // vai ao ar só a que passou nas conferências e cujo original já está aprovado (opção A, 16/12/2026)
  const live = r.status === 'accepted' && r.source.originalStatus === 'approved';
  return {
    slug: r.source.slug,
    ...rest,
    ...(demonym ? { fans: { demonym } } : {}),
    note: live
      ? `Tradução automática de ${r.source.file} (${r.source.from}), aprovada pelas conferências.`
      : `Tradução automática de ${r.source.file} (${r.source.from}); revisar: ${r.reasons.join('; ') || 'original ainda não aprovado'}.`.slice(
          0,
          240,
        ),
    review_status: live ? 'approved' : 'draft',
  };
}

/**
 * Acrescenta itens no fim da lista `listKey` **sem reformatar o resto do arquivo** (o diff mostra só o que entrou):
 * insere o texto logo depois do último item da lista; sem a lista, cria no fim. Se o resultado não ficar como o
 * esperado, cai na reescrita pelo documento.
 */
export function appendItems(
  source: string,
  listKey: 'teams' | 'derbies',
  items: Record<string, unknown>[],
): string {
  const doc = parseDocument(source);
  const list = doc.get(listKey, true);
  const indent = /^([ \t]*)- slug:/m.exec(source)?.[1] ?? '  ';
  const snippet = stringify(items, { lineWidth: 0, indent: 2, flowCollectionPadding: false })
    .trimEnd()
    .split('\n')
    .map((l) => indent + l)
    .join('\n');
  let next: string;
  if (isSeq(list) && list.items.length && list.range) {
    const end = list.range[2];
    const before = source.slice(0, end).replace(/\s*$/, '');
    next = `${before}\n${snippet}\n${source.slice(before.length).replace(/^[ \t]*\n?/, '')}`;
  } else if (!list) next = `${source.replace(/\s*$/, '')}\n\n${listKey}:\n${snippet}\n`;
  else next = '';
  const check = next ? parseDocument(next) : null;
  const got = check?.get(listKey);
  const slugs = isSeq(got) ? got.items.map((i) => (isMap(i) ? i.get('slug') : null)) : [];
  const want = items.map((i) => i.slug);
  if (check && !check.errors.length && JSON.stringify(slugs.slice(-want.length)) === JSON.stringify(want))
    return next;
  // fallback: reescrita pelo documento (formatação pode mudar)
  const seq = isSeq(list) ? list : new YAMLSeq();
  if (!isSeq(list)) doc.set(listKey, seq);
  for (const item of items) seq.items.push(doc.createNode(item));
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

const HEADER: Record<string, string> = {
  en: [
    '# yaml-language-server: $schema=../schemas/i18n.schema.json',
    '#',
    '# Inglês: tradução de todo texto livre escrito em português ou espanhol (#2082). Mesmos fatos do original,',
    '# na mesma ordem — tradução nunca acrescenta fato; apelidos e nomes não se traduzem.',
    '',
  ].join('\n'),
};

export interface TranslationChanges {
  /** Arquivo (relativo a data/knowledge) → texto novo. */
  files: Record<string, string>;
  diff: string;
  applied: string[];
  skipped: { item: string; reason: string }[];
}

/** Grava as traduções aceitas nos i18n/<locale>.yaml, revalidando a base a cada arquivo. */
export async function applyTranslations(
  kb: KnowledgeBase,
  results: TranslationResult[],
): Promise<TranslationChanges> {
  const out: TranslationChanges = { files: {}, diff: '', applied: [], skipped: [] };
  const baseline = new Set(
    (await validateKnowledge(kb)).errors.map((e) => `${e.file}|${e.code}|${e.message}`),
  );
  let files = kb.files;
  const validate = async (rel: string, text: string, exists: boolean) => {
    const parsed = parseKnowledgeFile(join(kb.dir, rel), rel, text);
    const candidate = buildKnowledgeBase(
      kb.dir,
      exists ? files.map((f) => (f.rel === rel ? parsed : f)) : [...files, parsed],
    );
    const fresh = (await validateKnowledge(candidate)).errors.filter(
      (e) => !baseline.has(`${e.file}|${e.code}|${e.message}`),
    );
    return { candidate, fresh };
  };
  const append = (text: string, rs: TranslationResult[]) => {
    for (const listKey of ['teams', 'derbies'] as const) {
      const items = rs.filter((r) => (r.source.kind === 'team' ? 'teams' : 'derbies') === listKey);
      if (items.length) text = appendItems(text, listKey, items.map(i18nItem));
    }
    return text;
  };
  for (const target of new Set(results.filter((r) => r.texts).map((r) => r.target))) {
    const rel = `i18n/${target}.yaml`;
    const current = files.find((f) => f.rel === rel);
    const original = current?.source ?? `${HEADER[target] ?? ''}schema_version: 1\nlocale: ${target}\n`;
    const mine = results.filter((r) => r.texts && r.target === target);
    const id = (r: TranslationResult) => `${target}:${r.source.slug}`;
    // o lote inteiro de uma vez; se o validador reprovar, item a item, para um item ruim não derrubar os outros
    let text = append(original, mine);
    let check = await validate(rel, text, !!current);
    let accepted = mine;
    if (check.fresh.length) {
      text = original;
      accepted = [];
      for (const r of mine) {
        const next = append(text, [r]);
        const one = await validate(rel, next, !!current);
        if (one.fresh.length) {
          out.skipped.push({
            item: id(r),
            reason: `validador: ${one.fresh.map((e) => e.message).join('; ')}`,
          });
          continue;
        }
        text = next;
        accepted.push(r);
      }
      if (!accepted.length) continue;
      check = await validate(rel, text, !!current);
    }
    files = check.candidate.files;
    out.files[rel] = text;
    out.diff += unifiedDiff(`data/knowledge/${rel}`, current?.source ?? '', text);
    out.applied.push(...accepted.map(id));
  }
  return out;
}

/** Relatório legível da execução. */
export function translationReport(
  results: TranslationResult[],
  changes: TranslationChanges | null,
  pending: number,
): string {
  // conta o que foi gravado de fato (o validador da base pode recusar um item)
  const written = new Set(changes?.applied ?? []);
  const saved = (r: TranslationResult) => !!r.texts && written.has(`${r.target}:${r.source.slug}`);
  const live = results.filter((r) => saved(r) && i18nItem(r).review_status === 'approved');
  const panel = results.filter((r) => saved(r) && i18nItem(r).review_status !== 'approved');
  const notWritten = results.filter((r) => !saved(r));
  const line = (r: TranslationResult) =>
    `- ${r.target} · ${r.source.kind} \`${r.source.slug}\` (${r.source.file}): ${r.reasons.join('; ') || 'original ainda não aprovado'}`;
  return [
    '# Traduções da base de conhecimento',
    '',
    `No ar (passaram nas conferências): ${live.length} · para o painel: ${panel.length} · não gravadas: ${notWritten.length} · ainda faltando (fora do limite): ${pending}`,
    ...(panel.length ? ['', '## Para o painel (draft)', ...panel.map(line)] : []),
    ...(notWritten.length ? ['', '## Não gravadas', ...notWritten.map(line)] : []),
    ...(changes
      ? [
          '',
          `Gravadas: ${changes.applied.length}`,
          ...changes.skipped.map((s) => `Não gravada: ${s.item} — ${s.reason}`),
        ]
      : []),
  ].join('\n');
}
