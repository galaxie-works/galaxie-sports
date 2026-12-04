/**
 * Provedor e modelo de cada função da Cosmos (#1088). A equipe Galaxie escolhe por função, no catálogo
 * (`cosmos.function_def`); sem escolha, vale o padrão. O preço vem da tabela do ai-ledger, e o crédito sai do custo
 * real: trocar para um modelo mais barato baixa os créditos cobrados sem mexer nos pacotes.
 */
import { effectiveModelPrices } from '@galaxie/ai-ledger/pricing';
import { COSMOS_PROVIDERS, type CosmosProvider } from '@galaxie/db/schema';
import {
  AI_PROVIDER_MODEL_PREFIX,
  COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA,
  cosmosFunctionHasPersonalData,
  defaultModelOf,
  personalDataFallback,
  providerTakesPersonalData,
} from '@galaxie/runtime-config';

export {
  COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA,
  COSMOS_PROVIDERS,
  cosmosFunctionHasPersonalData,
  type CosmosProvider,
};

/** Provedor das funções sem escolha. */
export const COSMOS_DEFAULT_PROVIDER: CosmosProvider = 'anthropic';

/** Modelo leve de cada provedor (o mesmo nível dos agentes internos, pelo registro). */
export const defaultModelFor = (provider: CosmosProvider): string => defaultModelOf(provider, 'light');

export const isCosmosProvider = (value: unknown): value is CosmosProvider =>
  typeof value === 'string' && (COSMOS_PROVIDERS as readonly string[]).includes(value);

/** Provedor e modelo efetivos de uma função. */
export interface FunctionModel {
  provider: CosmosProvider;
  model: string;
}

/** O que está gravado na função (null = padrão) vira o provedor e o modelo que a chamada usa. */
export function resolveFunctionModel(row: {
  provider: CosmosProvider | null;
  model: string | null;
}): FunctionModel {
  const provider = row.provider ?? COSMOS_DEFAULT_PROVIDER;
  return { provider, model: row.model?.trim() || defaultModelFor(provider) };
}

/** A função pode usar o provedor? Função com dado pessoal não usa a DeepSeek (#1854). */
export const providerAllowedFor = (functionName: string, provider: CosmosProvider): boolean =>
  !cosmosFunctionHasPersonalData(functionName) || providerTakesPersonalData(provider);

/**
 * Provedor e modelo que a chamada usa de fato: o gravado, ou, numa função com dado pessoal gravada na DeepSeek (antes
 * da trava ou direto no banco), a Anthropic ou a OpenAI (a primeira com a chave da Cosmos), no modelo leve padrão.
 * `replaced` é o provedor gravado que foi trocado.
 */
export function functionModelFor(
  row: { name: string; provider: CosmosProvider | null; model: string | null },
  env: Record<string, string | undefined> = process.env,
): FunctionModel & { replaced?: CosmosProvider } {
  const resolved = resolveFunctionModel(row);
  if (providerAllowedFor(row.name, resolved.provider)) return resolved;
  const provider = personalDataFallback((p) => isCosmosProvider(p) && cosmosApiKey(p, env) !== null);
  return { provider, model: defaultModelFor(provider), replaced: resolved.provider };
}

const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{1,80}$/;
/** Snapshot datado: `-AAAA-MM-DD` (OpenAI) ou `-AAAAMMDD` (Anthropic). */
const DATED = /-(?:\d{4}-\d{2}-\d{2}|\d{8})$/;

/**
 * O modelo pode ser cobrado? Precisa ter preço próprio na tabela do ai-ledger (com AI_MODEL_PRICES por cima): o nome exato ou um snapshot datado
 * dele (`modelo-AAAA-MM-DD` ou `modelo-AAAAMMDD`). Sem preço, o custo sairia zero; casar por prefixo cobraria um modelo novo pelo preço
 * de outro.
 */
export function isPricedModel(model: string): boolean {
  if (!MODEL_ID.test(model)) return false;
  const prices = effectiveModelPrices();
  if (prices[model]) return true;
  return DATED.test(model) && Boolean(prices[model.replace(DATED, '')]);
}

/** Modelo de um provedor chamado no outro sempre falha (prefixo do catálogo único). */
export const modelMatchesProvider = (model: string, provider: CosmosProvider): boolean =>
  model.startsWith(AI_PROVIDER_MODEL_PREFIX[provider]);

/** Variável com a chave da Cosmos no provedor (separada das chaves da IA interna). */
export const cosmosApiKeyEnv = (provider: CosmosProvider) => `COSMOS_${provider.toUpperCase()}_API_KEY`;

/** Chave da Cosmos no provedor; null = esse provedor está indisponível para a Cosmos. */
export function cosmosApiKey(
  provider: CosmosProvider,
  env: Record<string, string | undefined> = process.env,
): string | null {
  return env[cosmosApiKeyEnv(provider)]?.trim() || null;
}
