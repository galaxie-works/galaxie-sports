/**
 * Política de execução versionada (config/ai-policy.yaml, #357): a faixa de orçamento de cada agente e as
 * exceções de prioridade por competição. As porcentagens das faixas, o teto global, o corte P0/P1 e a virada
 * do dia ficam nas runtime settings (painel); aqui fica o que muda com o código, por PR.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AI_CALL_BANDS, AI_TIERS, type AiCallBand, type AiTier } from '@galaxie/runtime-config';
import { parse } from 'yaml';
import { LlmError } from './errors.js';
import { agentKey } from './state.js';

/** Faixa de um agente: fixa, ou `priority` (a prioridade da competição da chamada: p0, p1 ou rest). */
export type AgentBand = AiCallBand | 'priority';

/** Prioridade de uma chamada pela competição (`rest` = fora do futebol que o produto prioriza). */
export type AiPriority = 'p0' | 'p1' | 'rest';

/**
 * Etapas com chamada ao LLM (#1441): `agente.etapa`. Cada uma tem o tamanho da resposta e a temperature em
 * config/ai-policy.yaml (`calls:`); etapa fora do arquivo invalida a política (nada de padrão escondido no código).
 */
export const AI_CALL_STEPS = [
  'context.write',
  'curator.team',
  'curator.stadium',
  'curator.translate',
  'wtw.allocation',
  'wtw.rights',
  'wtw.channel',
  'lineups.discovery',
  'lineups.plan_pages',
  'lineups.extract',
  'lineups.search',
  'review.decide',
  'channels.match',
  'live.prioritize',
  // Cosmos (#2071): pedidos dos clientes; o que é teto de custo segue no painel
  'cosmos.assistant',
  'cosmos.task',
  'cosmos.brandbook',
  'cosmos.moderation',
  'cosmos.moderation_image',
] as const;
export type AiCallStep = (typeof AI_CALL_STEPS)[number];

/** Opções de uma etapa: teto da resposta, temperature (ausente = a do provedor) e, no contexto, o teto por idioma. */
export interface AiCallOptions {
  /** Modelo da etapa (#2658); ausente só nas etapas da Cosmos, que escolhem o modelo por função. */
  tier?: AiTier;
  maxOutputTokens: number;
  temperature?: number;
  /** Teto por idioma pedido na chamada; vale o maior entre ele × idiomas e `maxOutputTokens` (o piso). */
  maxOutputTokensPerLocale?: number;
  /** Tempo máximo da chamada ao provedor (ms), quando a etapa o lê (Cosmos, #2071). */
  timeoutMs?: number;
}

export interface AiPolicy {
  agents: Record<string, AgentBand>;
  /** Tamanho da resposta e temperature de cada etapa (`calls:`). */
  calls: Partial<Record<AiCallStep, AiCallOptions>>;
  /** Faixa do agente fora da lista. */
  defaultBand: AiCallBand;
  /** Exceções por competição (slug), acima da regra da audiência. */
  competitions: { p0: readonly string[]; p1: readonly string[] };
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** Arquivo da política: AI_POLICY_FILE (imagem) ou config/ai-policy.yaml do repositório. */
export function defaultAiPolicyFile(env: Record<string, string | undefined> = process.env): string {
  return (
    env.AI_POLICY_FILE?.trim() || fileURLToPath(new URL('../../../config/ai-policy.yaml', import.meta.url))
  );
}

const invalid = (why: string) => new LlmError(`config/ai-policy.yaml inválido: ${why}.`, 'config', false);

/** Valida o YAML já interpretado. */
export function parseAiPolicy(raw: unknown): AiPolicy {
  const doc = raw as {
    schema_version?: unknown;
    agents?: unknown;
    default_band?: unknown;
    competitions?: unknown;
    calls?: unknown;
  } | null;
  if (!doc || typeof doc !== 'object') throw invalid('o arquivo precisa ser um objeto');
  if (doc.schema_version !== 1) throw invalid('schema_version precisa ser 1');
  const bands: readonly string[] = AI_CALL_BANDS;
  const agents: Record<string, AgentBand> = {};
  if (!doc.agents || typeof doc.agents !== 'object')
    throw invalid('agents precisa ser um mapa agente: faixa');
  for (const [name, band] of Object.entries(doc.agents as Record<string, unknown>)) {
    if (typeof band !== 'string' || (band !== 'priority' && !bands.includes(band)))
      throw invalid(`agents.${name}: use priority ou uma faixa (${AI_CALL_BANDS.join(', ')})`);
    agents[agentKey(name)] = band as AgentBand;
  }
  const defaultBand = doc.default_band ?? 'rest';
  if (typeof defaultBand !== 'string' || !bands.includes(defaultBand))
    throw invalid(`default_band: use uma faixa (${AI_CALL_BANDS.join(', ')})`);
  const comps = (doc.competitions ?? {}) as Record<string, unknown>;
  const list = (key: 'p0' | 'p1'): string[] => {
    const v = comps[key] ?? [];
    if (!Array.isArray(v) || v.some((s) => typeof s !== 'string' || !SLUG.test(s)))
      throw invalid(`competitions.${key} precisa ser uma lista de slugs`);
    return v as string[];
  };
  const p0 = list('p0');
  const p1 = list('p1');
  const both = p0.filter((s) => p1.includes(s));
  if (both.length) throw invalid(`competição em p0 e p1 ao mesmo tempo: ${both.join(', ')}`);
  for (const key of Object.keys(comps))
    if (key !== 'p0' && key !== 'p1') throw invalid(`competitions.${key}: só p0 e p1`);
  return {
    agents,
    defaultBand: defaultBand as AiCallBand,
    competitions: { p0, p1 },
    calls: parseCalls(doc.calls),
  };
}

const CALL_FIELDS = [
  'tier',
  'max_output_tokens',
  'temperature',
  'max_output_tokens_per_locale',
  'timeout_ms',
] as const;
const isTokens = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 64_000;

/** `calls:`: toda etapa de AI_CALL_STEPS, nenhuma a mais; tier fora da Cosmos, tokens inteiros de 1 a 64.000, temperature de 0 a 2. */
function parseCalls(raw: unknown): Record<AiCallStep, AiCallOptions> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw invalid('calls precisa ser um mapa agente.etapa: { max_output_tokens, temperature }');
  const steps: readonly string[] = AI_CALL_STEPS;
  const entries = raw as Record<string, unknown>;
  for (const key of Object.keys(entries))
    if (!steps.includes(key))
      throw invalid(`calls.${key}: etapa desconhecida (use ${AI_CALL_STEPS.join(', ')})`);
  const out = {} as Record<AiCallStep, AiCallOptions>;
  for (const step of AI_CALL_STEPS) {
    const e = entries[step] as Record<string, unknown> | undefined;
    if (!e || typeof e !== 'object') throw invalid(`calls.${step} faltando`);
    for (const k of Object.keys(e))
      if (!(CALL_FIELDS as readonly string[]).includes(k))
        throw invalid(`calls.${step}.${k}: use ${CALL_FIELDS.join(', ')}`);
    if (!isTokens(e.max_output_tokens))
      throw invalid(`calls.${step}.max_output_tokens: inteiro de 1 a 64000`);
    const opts: AiCallOptions = { maxOutputTokens: e.max_output_tokens };
    const tiers: readonly unknown[] = AI_TIERS;
    if (step.startsWith('cosmos.')) {
      if (e.tier !== undefined)
        throw invalid(`calls.${step}.tier: a Cosmos escolhe o modelo por função, não por tier`);
    } else if (!tiers.includes(e.tier)) throw invalid(`calls.${step}.tier: use ${AI_TIERS.join(', ')}`);
    else opts.tier = e.tier as AiTier;
    if (e.temperature !== undefined) {
      if (
        typeof e.temperature !== 'number' ||
        !Number.isFinite(e.temperature) ||
        e.temperature < 0 ||
        e.temperature > 2
      )
        throw invalid(`calls.${step}.temperature: número de 0 a 2`);
      opts.temperature = e.temperature;
    }
    if (e.max_output_tokens_per_locale !== undefined) {
      if (!isTokens(e.max_output_tokens_per_locale))
        throw invalid(`calls.${step}.max_output_tokens_per_locale: inteiro de 1 a 64000`);
      opts.maxOutputTokensPerLocale = e.max_output_tokens_per_locale;
    }
    if (e.timeout_ms !== undefined) {
      if (
        typeof e.timeout_ms !== 'number' ||
        !Number.isInteger(e.timeout_ms) ||
        e.timeout_ms < 1_000 ||
        e.timeout_ms > 600_000
      )
        throw invalid(`calls.${step}.timeout_ms: inteiro de 1000 a 600000`);
      opts.timeoutMs = e.timeout_ms;
    }
    out[step] = opts;
  }
  return out;
}

/** Etapas dos agentes: as que têm `tier` na política. */
export type AgentCallStep = Exclude<AiCallStep, `cosmos.${string}`>;

/**
 * Opções da etapa na política. Sem a etapa (política vazia, porque o arquivo faltou ou é inválido) lança LlmError
 * `config`: a chamada não sai e o job segue com o determinístico, como em qualquer falha de configuração da IA.
 */
export function callOptionsOf(
  policy: Pick<AiPolicy, 'calls'>,
  step: AgentCallStep,
  locales?: number,
): { tier: AiTier; maxOutputTokens: number; temperature?: number } {
  const o = policy.calls[step];
  if (!o?.tier)
    throw new LlmError(`config/ai-policy.yaml sem calls.${step}: a chamada não sai.`, 'config', false);
  const max =
    o.maxOutputTokensPerLocale && locales
      ? Math.max(o.maxOutputTokens, o.maxOutputTokensPerLocale * locales)
      : o.maxOutputTokens;
  return {
    tier: o.tier,
    maxOutputTokens: max,
    ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
  };
}

/**
 * Política vazia: todo agente cai em `default_band` (`rest`) e nenhuma competição é exceção. É o que vale
 * quando config/ai-policy.yaml falta ou é inválido (`loadAiPolicyOrEmpty`): os jobs seguem e gravam o
 * determinístico, em vez de sair com erro.
 */
export const EMPTY_AI_POLICY: AiPolicy = {
  agents: {},
  defaultBand: 'rest',
  competitions: { p0: [], p1: [] },
  calls: {},
};

/** Lê e valida a política; sem o arquivo, ou com ele inválido, lança LlmError `config`. */
export function loadAiPolicy(file = defaultAiPolicyFile()): AiPolicy {
  if (!existsSync(file))
    throw new LlmError(`Política de IA não encontrada: ${file} (AI_POLICY_FILE).`, 'config', false);
  return parseAiPolicy(parse(readFileSync(file, 'utf8')));
}

const warnedPolicy = new Set<string>();

/**
 * Como `loadAiPolicy`, mas sem derrubar quem chama: arquivo ausente ou inválido sai no log (uma vez por
 * processo e arquivo) e vale a política vazia (`EMPTY_AI_POLICY`).
 */
export function loadAiPolicyOrEmpty(file = defaultAiPolicyFile()): AiPolicy {
  try {
    return loadAiPolicy(file);
  } catch (err) {
    if (!warnedPolicy.has(file)) {
      warnedPolicy.add(file);
      console.warn(
        `[política de IA] ${err instanceof Error ? err.message : String(err)} Seguindo com a política vazia: todo agente na faixa rest, sem exceções por competição.`,
      );
    }
    return EMPTY_AI_POLICY;
  }
}

/**
 * Faixa da chamada: execução fora do scheduler cai em `manual`; agente `priority` usa a prioridade da
 * competição (sem competição, `rest`); agente com faixa fixa usa a dele; fora da lista, `defaultBand`.
 */
export function bandFor(
  policy: AiPolicy,
  agent: string,
  priority: AiPriority | undefined,
  manual: boolean,
): AiCallBand {
  if (manual) return 'manual';
  const band = policy.agents[agentKey(agent)] ?? policy.defaultBand;
  return band === 'priority' ? (priority ?? 'rest') : band;
}
