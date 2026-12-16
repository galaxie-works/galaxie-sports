/**
 * Custo das chamadas que falharam mas podem ter sido cobradas (#2066). No tempo esgotado o provedor pode ter lido
 * o pedido inteiro e gerado a resposta: a conta não chega, e sem ela o teto do dia (`spentTodayUsd`) subestimava o
 * gasto. Recusa da chave, limite de taxa e erro do provedor não são cobrados e continuam devolvendo a reserva.
 */
import { classifyProviderError } from '@galaxie/llm';

/** A falha pode ter custado no provedor (tempo esgotado ou cancelado pelo nosso relógio). */
export function mayHaveBeenBilled(err: unknown): boolean {
  return classifyProviderError(err, 'cosmos').kind === 'timeout';
}

/**
 * Uso estimado, para o lado alto (o teto de segurança prefere sobrar): ~4 caracteres por token de entrada e a
 * saída inteira permitida.
 */
export function estimatedFailedUsage(req: { system: string; message: string; maxOutputTokens: number }): {
  inputTokens: number;
  outputTokens: number;
} {
  return {
    inputTokens: Math.ceil((req.system.length + req.message.length) / 4),
    outputTokens: req.maxOutputTokens,
  };
}
