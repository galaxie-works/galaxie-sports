import {
  callOptionsOf,
  defaultAiPolicyFile,
  loadAiPolicyOrEmpty,
  type AgentCallStep,
  type AiPolicy,
} from '@galaxie/ai-ledger';

let cached: { file: string; policy: AiPolicy } | null = null;

/**
 * Modelo (tier), tamanho da resposta e temperature da etapa, de config/ai-policy.yaml (`calls:`, #1441). A política é lida uma vez
 * por processo e arquivo (AI_POLICY_FILE). `locales`: idiomas pedidos na chamada (o contexto escala por idioma).
 */
export function callOptions(step: AgentCallStep, locales?: number): ReturnType<typeof callOptionsOf> {
  const file = defaultAiPolicyFile();
  if (cached?.file !== file) cached = { file, policy: loadAiPolicyOrEmpty(file) };
  return callOptionsOf(cached.policy, step, locales);
}
