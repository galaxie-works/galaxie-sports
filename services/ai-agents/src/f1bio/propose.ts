/**
 * Biografia de piloto de F1 para a base semântica (perfil `draft`, revisado no painel antes de ser servido).
 *
 * O LLM (tier `research`, com busca na web) recebe os fatos da nossa base (F1DB) como âncora e devolve frases
 * curtas em pt-BR, cada uma com a URL da fonte. Regras, no código e não no prompt:
 * - frase sem fonte, ou com fonte que não veio da busca (`groundedUrls` do Gemini) ou de domínio não
 *   permitido, **não entra** — não se inventa nada;
 * - termo proibido, padrão de prompt injection ou letra de música reprovam a frase;
 * - o prompt já traz as regras que o validador confere (tamanho, linguagem segura, fonte da busca), para a frase
 *   reprovável nem ser escrita (#2068);
 * - frase reprovada só pela forma (longa, termo proibido, validador da base) é reescrita até `REWRITE_ROUNDS` vezes,
 *   com a **mesma fonte**; problema de fonte não se reescreve (nada se inventa);
 * - **nada é cortado** (#2068, decisão do Wagner): o que continuar reprovado entra na bio marcado em `findings`, com o
 *   trecho, a regra e o motivo, e o painel de revisão mostra. Só texto com padrão de prompt injection fica de fora
 *   (nunca é gravado), listado no relatório;
 * - sem nenhuma frase com fonte verificável, não há proposta.
 */
import { checkProse } from '@galaxie/knowledge';
import type { EditorialFinding } from '@galaxie/knowledge';
import {
  detectPromptInjection,
  findForbiddenTerms,
  isAllowedUrl,
  safeLanguageRules,
  UNTRUSTED_DATA_RULE,
} from '../guardrails/index.js';
import type { LlmClient, LlmUsage } from '../llm/types.js';

export interface DriverFacts {
  f1dbId: string;
  name: string;
  /** ISO2 do país do piloto (do F1DB). */
  country: string | null;
  abbreviation: string | null;
  seasons: { first: number; last: number } | null;
  teams: string[];
  titles: number[];
  wins: number;
  races: number;
}

export interface BioSentence {
  text: string;
  source: string;
}

export interface BioProposal {
  facts: DriverFacts;
  status: 'accepted' | 'rejected';
  reasons: string[];
  officialName: string | null;
  city: string | null;
  region: string | null;
  nicknames: string[];
  identity: BioSentence[];
  /** Só o texto com padrão de prompt injection, que nunca é gravado (para o relatório). */
  dropped: { text: string; reason: string }[];
  /** Achados das frases que continuaram reprovadas: elas entram na bio marcadas, para o painel (#2068). */
  findings?: EditorialFinding[];
  /** Frases que passaram só depois de reescritas: o texto original, o motivo e a versão aceita. */
  rewritten?: { from: string; reason: string; to: string }[];
  model?: string;
  usage?: LlmUsage;
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['official_name', 'city', 'region', 'nicknames', 'identity'],
  properties: {
    official_name: { type: ['string', 'null'] },
    city: { type: ['string', 'null'], description: 'Cidade natal.' },
    region: { type: ['string', 'null'], description: 'Estado ou província natal.' },
    nicknames: { type: 'array', items: { type: 'string' } },
    identity: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'source'],
        properties: {
          text: { type: 'string', description: 'Uma frase factual em português, até 220 caracteres.' },
          source: { type: 'string', description: 'URL da fonte que sustenta a frase.' },
        },
      },
    },
  },
} as const;

export function bioPrompt(f: DriverFacts): string {
  const facts = [
    `Nome: ${f.name}${f.abbreviation ? ` (${f.abbreviation})` : ''}`,
    f.country ? `País: ${f.country}` : null,
    f.seasons ? `Temporadas na F1: ${f.seasons.first}–${f.seasons.last}` : null,
    f.teams.length ? `Equipes: ${f.teams.join(', ')}` : null,
    `Corridas: ${f.races}; vitórias: ${f.wins}${f.titles.length ? `; títulos mundiais: ${f.titles.join(', ')}` : ''}`,
  ]
    .filter(Boolean)
    .join('\n');
  return [
    `Escreva o perfil biográfico do piloto de Fórmula 1 abaixo para uma base de dados esportiva (TV e streaming na América Latina).`,
    `Fatos da nossa base (confiáveis; use como âncora, não precisa repetir números):\n${facts}`,
    'Pesquise na web e devolva:',
    '- official_name: nome completo de registro; city e region: cidade e estado/província natal;',
    '- nicknames: apelidos conhecidos e verificáveis (vazio se não houver);',
    '- identity: de 3 a 6 frases curtas em português do Brasil, cada uma com UM fato marcante e verificável da carreira ou da vida (origem, estreia, títulos, momentos históricos, legado), cada uma com a URL da fonte que a sustenta.',
    'Regras: só fatos com fonte; nada de opinião, adjetivo exagerado ou especulação; não copie texto literal das páginas; prefira fontes de referência (enciclopédias, imprensa esportiva, sites oficiais).',
    // as mesmas regras que o validador confere depois (#2068): a frase reprovável não deve nem ser escrita
    [
      'Cada frase será conferida por um validador; escreva já dentro destas regras:',
      `- no máximo ${MAX_SENTENCE} caracteres, uma ideia por frase;`,
      '- a URL da fonte tem de ser uma página que você abriu nesta pesquisa (nada de URL de memória);',
      ...safeLanguageRules().map((r) => `- ${r}`),
      '- se um fato só puder ser contado com termo de violência, ofensa, tragédia ou rivalidade, reescreva-o em tom neutro ou não o use.',
    ].join('\n'),
  ].join('\n\n');
}

/** Tamanho que o prompt pede; o validador só reprova acima de `MAX_LENGTH` (folga para a pontuação). */
const MAX_SENTENCE = 220;
const MAX_LENGTH = 260;

/** Rodadas de reescrita das frases reprovadas (#2068). */
export const REWRITE_ROUNDS = 2;
const INJECTION = 'padrão de prompt injection';
/** Motivos de forma, que a reescrita pode resolver sem mudar o fato nem a fonte. Os demais ficam de fora. */
const REWRITABLE = new Set([
  'frase longa demais',
  'termo proibido',
  'texto reprovado pelo validador da base',
]);

/** Limite de cada frase da identidade no schema da base (common.schema.json). */
const SCHEMA_MAX = 400;

/** Divide o texto em pedaços que cabem no schema: no fim de frase, senão no último espaço; nada se perde. */
export function splitForSchema(text: string, max = SCHEMA_MAX): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '));
    const cut = stop > max / 3 ? stop + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Regra do achado no painel, pelo motivo da reprovação. */
const RULE_OF: Record<string, string> = {
  'sem fonte': 'source_missing',
  'fonte não veio da busca': 'source_not_grounded',
  'domínio da fonte não permitido': 'source_domain',
  'frase longa demais': 'too_long',
  'termo proibido': 'forbidden_term',
  'texto reprovado pelo validador da base': 'knowledge_validator',
};

interface SentenceCheck {
  grounded: Set<string> | null;
  cited: Set<string>;
}

/** Motivo da reprovação da frase, ou null se ela passa (as mesmas regras de sempre, numa função só). */
export function sentenceProblem(s: BioSentence, ctx: SentenceCheck): string | null {
  const text = s.text;
  // injeção antes de tudo: texto com cara de ataque nunca vai para o prompt da reescrita
  if (detectPromptInjection(text).length) return INJECTION;
  if (!s.source || !/^https?:\/\//.test(s.source)) return 'sem fonte';
  if (ctx.grounded ? !ctx.grounded.has(s.source) : !ctx.cited.has(s.source)) return 'fonte não veio da busca';
  if (!isAllowedUrl(s.source)) return 'domínio da fonte não permitido';
  // forma depois da fonte: frase sem fonte válida não gasta chamada de reescrita
  if (text.length > MAX_LENGTH) return 'frase longa demais';
  if (findForbiddenTerms(text, 'pt-BR').length) return 'termo proibido';
  if (checkProse(text)?.level === 'error') return 'texto reprovado pelo validador da base';
  return null;
}

const REWRITE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['sentences'],
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'text'],
        properties: {
          index: { type: 'integer', description: 'Número da frase na lista recebida.' },
          text: {
            type: ['string', 'null'],
            description: 'A frase reescrita; null se não der sem mudar o fato.',
          },
        },
      },
    },
  },
} as const;

/**
 * Uma rodada de reescrita: o modelo recebe cada frase reprovada pela forma, com o motivo, e devolve o mesmo fato em
 * outra forma (mais curta, sem o termo) ou null. Sem busca e sem escolher fonte: a frase segue com a fonte original.
 */
async function rewriteRound(
  llm: LlmClient,
  facts: DriverFacts,
  bad: { s: BioSentence; reason: string }[],
): Promise<{ rewrites: Map<number, BioSentence>; usage: LlmUsage | undefined }> {
  const list = bad.map((b, i) => `${i + 1}. "${b.s.text}" — motivo: ${b.reason}`);
  const res = await llm.generateJson<{ sentences: { index: number; text: string | null }[] }>({
    tier: 'standard',
    system: `Você revisa frases de uma base de dados esportiva. ${UNTRUSTED_DATA_RULE}`,
    messages: [
      {
        role: 'user',
        content: [
          `Piloto: ${facts.name}. As frases abaixo foram reprovadas pelo validador. Reescreva cada uma em português do Brasil para passar:`,
          '- até 220 caracteres; um fato só; sem opinião, adjetivo exagerado nem termos de violência ou ofensa;',
          '- mantenha exatamente o mesmo fato; não acrescente nada; se não der, devolva text null.',
          `Frases:\n${list.join('\n')}`,
        ].join('\n'),
      },
    ],
    schema: REWRITE_SCHEMA as unknown as Record<string, unknown>,
    schemaName: 'f1_bio_rewrite',
    purpose: `f1bio:rewrite:${facts.f1dbId}`,
  });
  const rewrites = new Map<number, BioSentence>();
  for (const r of res.data.sentences ?? []) {
    const i = Number(r.index) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= bad.length || !r.text) continue;
    rewrites.set(i, { text: r.text.replace(/\s+/g, ' ').trim(), source: bad[i]!.s.source });
  }
  return { rewrites, usage: res.usage };
}

/** Soma o uso de duas chamadas (a pesquisa e as reescritas entram no mesmo custo do piloto). */
function addUsage(a: LlmUsage | undefined, b: LlmUsage | undefined): LlmUsage | undefined {
  if (!a || !b) return a ?? b;
  const sum = (x?: number, y?: number) =>
    x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0);
  const out: LlmUsage = {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
  const cached = sum(a.cachedInputTokens, b.cachedInputTokens);
  if (cached !== undefined) out.cachedInputTokens = cached;
  const write = sum(a.cacheWriteTokens, b.cacheWriteTokens);
  if (write !== undefined) out.cacheWriteTokens = write;
  const cost = sum(a.costUsd, b.costUsd);
  if (cost !== undefined) out.costUsd = cost;
  return out;
}

export async function proposeBio(llm: LlmClient, facts: DriverFacts): Promise<BioProposal> {
  const base: BioProposal = {
    facts,
    status: 'rejected',
    reasons: [],
    officialName: null,
    city: null,
    region: null,
    nicknames: [],
    identity: [],
    dropped: [],
  };
  const result = await llm.generateJson<{
    official_name: string | null;
    city: string | null;
    region: string | null;
    nicknames: string[];
    identity: BioSentence[];
  }>({
    tier: 'research',
    webSearch: true,
    system: `Você é pesquisador de uma base de dados esportiva. ${UNTRUSTED_DATA_RULE}`,
    messages: [{ role: 'user', content: bioPrompt(facts) }],
    schema: SCHEMA as unknown as Record<string, unknown>,
    schemaName: 'f1_driver_bio',
    purpose: `f1bio:${facts.f1dbId}`,
  });
  const grounded = result.groundedUrls ? new Set(result.groundedUrls) : null;
  const cited = new Set(result.citations.map((c) => c.url));
  const out: BioProposal = { ...base, model: result.model, usage: result.usage, rewritten: [] };
  const ctx: SentenceCheck = { grounded, cited };
  // cada frase reprovada guarda o texto original, para o relatório mostrar o antes e o depois
  let pending: { origin: string; s: BioSentence; reason: string }[] = [];
  for (const raw of result.data.identity) {
    const s = { text: raw.text.replace(/\s+/g, ' ').trim(), source: raw.source };
    if (!s.text) continue;
    const reason = sentenceProblem(s, ctx);
    if (reason) pending.push({ origin: s.text, s, reason });
    else out.identity.push(s);
  }
  for (let round = 0; round < REWRITE_ROUNDS; round++) {
    const fixable = pending.filter((p) => REWRITABLE.has(p.reason));
    if (!fixable.length) break;
    let rewrites: Map<number, BioSentence>;
    try {
      const round = await rewriteRound(llm, facts, fixable);
      rewrites = round.rewrites;
      const usage = addUsage(out.usage, round.usage);
      if (usage) out.usage = usage;
    } catch {
      // a reescrita falhou: o que estava reprovado fica de fora, como antes
      break;
    }
    const next = pending.filter((p) => !REWRITABLE.has(p.reason));
    fixable.forEach((p, i) => {
      const fixed = rewrites.get(i);
      if (!fixed) return next.push(p);
      const reason = sentenceProblem(fixed, ctx);
      if (reason) return next.push({ origin: p.origin, s: fixed, reason });
      out.identity.push(fixed);
      out.rewritten!.push({ from: p.origin, reason: p.reason, to: fixed.text });
    });
    pending = next;
  }
  if (!out.identity.length) {
    for (const p of pending) out.dropped.push({ text: p.origin, reason: p.reason });
    out.reasons.push('nenhuma frase com fonte verificável');
    return out;
  }
  // nada se corta (#2068): o que continuou reprovado entra marcado; só injeção nunca é gravada
  const findings: EditorialFinding[] = [];
  for (const p of pending) {
    if (p.reason === INJECTION) {
      out.dropped.push({ text: p.origin, reason: p.reason });
      continue;
    }
    // acima do limite do schema a frase não cabe num item: vai em pedaços, todos marcados (nada se perde)
    for (const text of splitForSchema(p.s.text)) {
      const index = out.identity.length;
      out.identity.push({ text, source: p.s.source });
      findings.push({
        field: `identity[${index}]`,
        start: 0,
        end: text.length,
        rule: RULE_OF[p.reason] ?? 'validator',
        reason: p.reason,
        severity: REWRITABLE.has(p.reason) ? 'alert' : 'severe',
      });
    }
  }
  if (findings.length) out.findings = findings;
  // nome, cidade e apelidos só entram junto de frases com fonte (vêm da mesma pesquisa)
  out.status = 'accepted';
  out.officialName = result.data.official_name?.trim() || null;
  out.city = result.data.city?.trim() || null;
  out.region = result.data.region?.trim() || null;
  out.nicknames = [...new Set(result.data.nicknames.map((n) => n.trim()).filter(Boolean))].slice(0, 5);
  return out;
}

/** Junta as propostas novas às de uma execução anterior: a nova substitui a do mesmo piloto. */
export function mergeProposals(previous: BioProposal[], fresh: BioProposal[]): BioProposal[] {
  const byId = new Map(previous.map((p) => [p.facts.f1dbId, p]));
  for (const p of fresh) byId.set(p.facts.f1dbId, p);
  return [...byId.values()];
}
