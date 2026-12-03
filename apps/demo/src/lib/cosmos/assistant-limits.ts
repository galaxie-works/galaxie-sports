import { COSMOS_LIMIT_DEFAULTS } from '@galaxie/runtime-config';

/**
 * Limite da estimativa do assistente (#1003): ela não chama o provedor nem reserva, mas lê o banco a cada pausa na
 * digitação. Janela de um minuto por pessoa, na memória do processo; a pergunta de verdade tem o limite no banco
 * (`assistantLimitError`), que vale para todos os processos. O número vem de Ajustes → Cosmos
 * (`COSMOS_ESTIMATES_PER_MINUTE`, #1442); este é o padrão.
 */
export const ESTIMATES_PER_MINUTE = COSMOS_LIMIT_DEFAULTS.estimatesPerMinute;

const windows = new Map<string, number[]>();

export function allowEstimate(
  userId: string,
  now: number = Date.now(),
  max: number = ESTIMATES_PER_MINUTE,
): boolean {
  const since = now - 60_000;
  const recent = (windows.get(userId) ?? []).filter((t) => t > since);
  if (recent.length >= max) {
    windows.set(userId, recent);
    return false;
  }
  recent.push(now);
  windows.set(userId, recent);
  // não cresce sem fim: quem sumiu sai na próxima passada
  if (windows.size > 10_000) for (const [k, v] of windows) if (!v.some((t) => t > since)) windows.delete(k);
  return true;
}

/**
 * Testes da moderação por pessoa por minuto (cada um chama o modelo e gasta créditos). Vem de Ajustes → Cosmos
 * (`COSMOS_PREVIEWS_PER_MINUTE`); este é o padrão.
 */
export const PREVIEWS_PER_MINUTE = COSMOS_LIMIT_DEFAULTS.previewsPerMinute;
const previews = new Map<string, number[]>();

/** Mesma janela de um minuto, para o "testar com uma mensagem" (#999). */
export function allowPreview(
  userId: string,
  now: number = Date.now(),
  max: number = PREVIEWS_PER_MINUTE,
): boolean {
  const since = now - 60_000;
  const recent = (previews.get(userId) ?? []).filter((t) => t > since);
  if (recent.length >= max) {
    previews.set(userId, recent);
    return false;
  }
  recent.push(now);
  previews.set(userId, recent);
  if (previews.size > 10_000)
    for (const [k, v] of previews) if (!v.some((t) => t > since)) previews.delete(k);
  return true;
}
