import { ledgerSettingsFromEnv, type LedgerSettings } from '@galaxie/ai-ledger';
import {
  AI_FUNCTIONS,
  AI_PROVIDERS,
  AI_PROVIDER_KEY_ENV,
  aiFunction,
  aiFunctionProblem,
  defaultModelsOf,
  resolveAiFunction,
  type AiFunctionId,
  type AiProvider,
} from '@galaxie/runtime-config';
import { LlmError } from './errors.js';
import type { LlmTier } from './types.js';

// Estado e tetos do dia vivem no ledger compartilhado (@galaxie/ai-ledger): o ingestor lê as mesmas regras.
export {
  AGENT_STATUS_ENTRY,
  AGENT_USD_BUDGET_ENTRY,
  DEFAULT_AGENT_DEFAULT_USD_BUDGET,
  DEFAULT_AGENT_USD_BUDGETS,
  DEFAULT_DAILY_TOKEN_BUDGET,
  DEFAULT_DAILY_USD_BUDGET,
  ZERO_BUDGET_HINT,
  agentKey,
  agentStatusFromEnv,
  agentUsdBudgetsFromEnv,
  aiStatusFromEnv,
  describeAiState,
  ledgerSettingsFromEnv,
  parseAgentStatus,
  parseAgentUsdBudgets,
  type AiStatus,
  type LedgerSettings,
} from '@galaxie/ai-ledger';

// Provedores, chaves e modelos padrão: catálogo único no registro (@galaxie/runtime-config, #1437).
export type LlmProviderName = AiProvider;
export const LLM_PROVIDERS: readonly LlmProviderName[] = AI_PROVIDERS;

/** Modelos padrão por provedor e nível (do catálogo; sobrescreva com AI_MODEL_LIGHT / _STANDARD / _RESEARCH). */
export const DEFAULT_MODELS: Record<LlmProviderName, Record<LlmTier, string>> = Object.fromEntries(
  AI_PROVIDERS.map((p) => [p, defaultModelsOf(p)]),
) as Record<LlmProviderName, Record<LlmTier, string>>;

/** Variável da chave de cada provedor. */
export const API_KEY_ENV: Readonly<Record<LlmProviderName, string>> = AI_PROVIDER_KEY_ENV;

/** Buscas na web por chamada (teto do provedor quando existe; senão instrução no prompt + alerta). */
export const DEFAULT_MAX_SEARCHES_PER_CALL = 5;

export interface LlmSettings extends LedgerSettings {
  provider: LlmProviderName;
  apiKey: string | undefined;
  models: Record<LlmTier, string>;
  /** Buscas na web por chamada; null = sem teto. */
  maxSearchesPerCall: number | null;
  /** Tentativas extras em erros transitórios (429, 5xx, timeout, saída fora do schema). */
  maxRetries: number;
  timeoutMs: number;
}

type Env = Record<string, string | undefined>;

function intEnv(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0)
    throw new LlmError(`${name} precisa ser um inteiro ≥ 0.`, 'config', false);
  return n;
}

const isUnlimited = (raw: string | undefined) => {
  const v = raw?.trim().toLowerCase();
  return v === 'unlimited' || v === '0';
};

/** Lê AI_PROVIDER, chaves, modelos por nível e orçamento do ambiente. */
export function llmSettingsFromEnv(env: Env = process.env): LlmSettings {
  const provider = (env.AI_PROVIDER?.trim().toLowerCase() || 'openai') as LlmProviderName;
  if (!LLM_PROVIDERS.includes(provider))
    throw new LlmError(
      `AI_PROVIDER inválido: ${env.AI_PROVIDER} (use openai, anthropic, gemini ou deepseek).`,
      'config',
      false,
    );
  const defaults = DEFAULT_MODELS[provider];
  return {
    provider,
    apiKey: env[API_KEY_ENV[provider]]?.trim() || undefined,
    models: {
      light: env.AI_MODEL_LIGHT?.trim() || defaults.light,
      standard: env.AI_MODEL_STANDARD?.trim() || defaults.standard,
      research: env.AI_MODEL_RESEARCH?.trim() || defaults.research,
    },
    ...ledgerSettingsFromEnv(env),
    maxSearchesPerCall: isUnlimited(env.AI_MAX_SEARCHES_PER_CALL)
      ? null
      : intEnv(env, 'AI_MAX_SEARCHES_PER_CALL', DEFAULT_MAX_SEARCHES_PER_CALL),
    maxRetries: intEnv(env, 'AI_MAX_RETRIES', 3),
    timeoutMs: intEnv(env, 'AI_TIMEOUT_MS', 180_000),
  };
}

/**
 * Ambiente do cliente de uma função de IA (#1439): o provedor e o modelo escolhidos em Ajustes → IA para a função
 * (catálogo `AI_FUNCTIONS` em @galaxie/runtime-config). Com o mesmo provedor do `AI_PROVIDER`, o modelo da função
 * troca só o nível dela; com outro provedor, os `AI_MODEL_*` (nomes de modelo do outro provedor) não se aplicam.
 * Configuração impossível (provedor sem busca numa função que pesquisa, modelo de outro provedor) lança LlmError
 * `config` com o motivo, antes de qualquer chamada.
 */
export function functionLlmEnv(id: AiFunctionId, env: Env = process.env): Env {
  const problem = aiFunctionProblem(env, id);
  if (problem) throw new LlmError(problem, 'config', false);
  const fn = aiFunction(id);
  const { provider, model, replaced } = resolveAiFunction(env, id);
  if (replaced)
    console.warn(
      `[ia] ${fn.providerKey}: ${replaced} não recebe dado pessoal (#1854); a função ${id} usa ${provider}.`,
    );
  const modelKey = TIER_MODEL_KEY[fn.tier];
  const current = env.AI_PROVIDER?.trim().toLowerCase() || 'openai';
  if (provider === current) return model ? { ...env, [modelKey]: model } : env;
  return {
    ...env,
    AI_PROVIDER: provider,
    AI_MODEL_LIGHT: undefined,
    AI_MODEL_STANDARD: undefined,
    AI_MODEL_RESEARCH: undefined,
    [modelKey]: model,
  };
}

const TIER_MODEL_KEY = {
  light: 'AI_MODEL_LIGHT',
  standard: 'AI_MODEL_STANDARD',
  research: 'AI_MODEL_RESEARCH',
} as const satisfies Record<LlmTier, string>;

/** `functionLlmEnv` pronto para `createAgentLlm(db, agente, envFor)`. */
export const envForFunction =
  (id: AiFunctionId) =>
  (env: Env): Env =>
    functionLlmEnv(id, env);

/** Pesquisa de direitos por temporada (`wtw-rights`): AI_RIGHTS_PROVIDER / AI_RIGHTS_MODEL. */
export const rightsLlmEnv = (env: Env = process.env): Env => functionLlmEnv('rights', env);
/** Revisão de sugestões (`review-suggestions`): AI_REVIEW_PROVIDER (Gemini por padrão) / AI_REVIEW_MODEL. */
export const reviewLlmEnv = (env: Env = process.env): Env => functionLlmEnv('review', env);
/** Casamento da lista de canais (`channel-lists`): AI_CHANNELS_PROVIDER (Gemini por padrão) / AI_CHANNELS_MODEL. */
export const channelsLlmEnv = (env: Env = process.env): Env => functionLlmEnv('channels', env);
/** Canal do jogo (`wtw-channel`): AI_MATCH_CHANNEL_PROVIDER (Gemini por padrão) / AI_MATCH_CHANNEL_MODEL. */
export const matchChannelLlmEnv = (env: Env = process.env): Env => functionLlmEnv('matchChannel', env);

/**
 * Modelos que os agentes usam com este ambiente: os três níveis do AI_PROVIDER e os de cada função (com provedor ou
 * modelo próprios). Para os avisos da tabela de preços (#1438).
 */
export function modelsInUseFromEnv(env: Env = process.env): string[] {
  const models = new Set<string>();
  const envs = [() => env, ...AI_FUNCTIONS.map((f) => () => functionLlmEnv(f.id, env))];
  for (const e of envs) {
    try {
      const m = llmSettingsFromEnv(e()).models;
      models.add(m.light).add(m.standard).add(m.research);
    } catch {
      // provedor inválido ou configuração impossível: o próprio job falha com a mensagem de configuração
    }
  }
  return [...models];
}
