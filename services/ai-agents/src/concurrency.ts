/** Eventos processados ao mesmo tempo pelos agentes de contexto (#2080): a rodada não soma mais as latências do LLM. */
export const AGENT_EVENT_CONCURRENCY = 3;

/**
 * Roda `fn` para cada item com no máximo `limit` ao mesmo tempo, na ordem da lista. Um erro de `fn` derruba a
 * rodada como num `for ... await` (os agentes já tratam o erro por item dentro de `fn`).
 */
export async function forEachLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}
