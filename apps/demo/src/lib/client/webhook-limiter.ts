/**
 * Teto de "Testar" e "Reenviar a DLQ" por webhook (#2129): cada clique enfileira entregas para a URL do cliente, e
 * sem teto um clique repetido ou um script inundaria o endpoint dele e a fila. Fica na memória do processo, como o
 * teto dos avisos de vídeo (a demo roda um processo por contêiner); reiniciar zera a contagem, o que só devolve o
 * teto, nunca abre mais do que ele.
 */

/** Pedidos por webhook e por ação na janela. Testar à mão fica bem abaixo disso. */
export const WEBHOOK_ACTIONS_PER_WINDOW = 5;
export const WEBHOOK_ACTION_WINDOW_MS = 60_000;

export class WebhookActionLimiter {
  /** `tenant|webhook|ação` → instantes dos pedidos aceitos na janela. */
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max = WEBHOOK_ACTIONS_PER_WINDOW,
    private readonly windowMs = WEBHOOK_ACTION_WINDOW_MS,
  ) {}

  /** Conta o pedido; `false` quando o webhook já passou do teto da ação na janela. */
  take(tenantId: string, endpointId: string, action: 'test' | 'replay', now = Date.now()): boolean {
    this.prune(now);
    // o id chega como o navegador mandou: maiúsculas e minúsculas apontam o mesmo webhook no banco (uuid)
    const key = `${tenantId}|${endpointId.toLowerCase()}|${action}`;
    const recent = this.hits.get(key) ?? [];
    if (recent.length >= this.max) return false;
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  private prune(now: number) {
    const since = now - this.windowMs;
    for (const [key, times] of this.hits) {
      const kept = times.filter((t) => t > since);
      if (kept.length) this.hits.set(key, kept);
      else this.hits.delete(key);
    }
  }
}
