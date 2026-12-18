/**
 * Custo das chamadas que falharam mas podem ter sido cobradas (#2066). No tempo esgotado o provedor pode ter lido
 * o pedido inteiro e gerado a resposta: a conta não chega, e sem ela o teto do dia (`spentTodayUsd`) subestimava o
 * gasto. Recusa da chave, limite de taxa e erro do provedor não são cobrados e continuam devolvendo a reserva.
 */
import { classifyProviderError, LlmError } from '@galaxie/llm';

/**
 * A falha pode ter custado no provedor: tempo esgotado no cliente HTTP, ou o nosso relógio (`AbortSignal.timeout`)
 * cancelando a chamada. O segundo chega como cancelamento (`kind: 'provider'`, de `withRetry`) com o motivo do sinal
 * na causa, um `TimeoutError`.
 */
export function mayHaveBeenBilled(err: unknown): boolean {
  if (err instanceof LlmError && (err.cause as { name?: unknown } | undefined)?.name === 'TimeoutError')
    return true;
  return classifyProviderError(err, 'cosmos').kind === 'timeout';
}

/**
 * Uso estimado, para o lado alto (o teto de segurança prefere sobrar): 3 caracteres por token de entrada (a mesma
 * conta da reserva), os tokens dos anexos e a saída inteira permitida.
 */
export function estimatedFailedUsage(
  req: { system: string; message: string; maxOutputTokens: number },
  extraInputTokens = 0,
): {
  inputTokens: number;
  outputTokens: number;
} {
  return {
    inputTokens: Math.ceil((req.system.length + req.message.length) / 3) + extraInputTokens,
    outputTokens: req.maxOutputTokens,
  };
}
