/**
 * Limites das chamadas da Cosmos em config/ai-policy.yaml (`calls.cosmos.*`, #2071): tamanho da resposta e tempo máximo
 * da chamada. Teto de custo (crédito, limites por pessoa) continua no painel. Sem o arquivo, ou com ele inválido, valem
 * os mesmos valores escritos aqui: a Cosmos atende cliente e não para por falta de configuração.
 */
// subpath, não a raiz: a raiz traz o ledger e o @galaxie/db (com o migrate), que a demo não pode empacotar
import {
  defaultAiPolicyFile,
  loadAiPolicyOrEmpty,
  type AiCallStep,
  type AiPolicy,
} from '@galaxie/ai-ledger/policy';

export type CosmosCallStep = Extract<AiCallStep, `cosmos.${string}`>;

export interface CosmosCallLimits {
  maxOutputTokens: number;
  timeoutMs: number;
}

/** Os valores de antes do #2071, para quando a política não tem a etapa. */
export const COSMOS_CALL_DEFAULTS: Record<CosmosCallStep, CosmosCallLimits> = {
  'cosmos.assistant': { maxOutputTokens: 1024, timeoutMs: 120_000 },
  'cosmos.task': { maxOutputTokens: 16_000, timeoutMs: 45_000 },
  'cosmos.brandbook': { maxOutputTokens: 6000, timeoutMs: 150_000 },
  'cosmos.moderation': { maxOutputTokens: 200, timeoutMs: 20_000 },
  'cosmos.moderation_image': { maxOutputTokens: 200, timeoutMs: 20_000 },
};

let cached: { file: string; policy: AiPolicy } | null = null;

/** Limites da etapa: os da política (lida uma vez por processo e arquivo, AI_POLICY_FILE), ou os padrões. */
export function cosmosCall(step: CosmosCallStep): CosmosCallLimits {
  const file = defaultAiPolicyFile();
  if (cached?.file !== file) cached = { file, policy: loadAiPolicyOrEmpty(file) };
  const o = cached.policy.calls[step];
  const d = COSMOS_CALL_DEFAULTS[step];
  return { maxOutputTokens: o?.maxOutputTokens ?? d.maxOutputTokens, timeoutMs: o?.timeoutMs ?? d.timeoutMs };
}

/** Prazo da reserva (s): nunca menor que o tempo máximo da chamada mais 60 s, para a limpeza não devolver uma viva. */
export function reservationTtlSeconds(base: number, timeoutMs: number): number {
  return Math.max(base, Math.ceil(timeoutMs / 1000) + 60);
}
