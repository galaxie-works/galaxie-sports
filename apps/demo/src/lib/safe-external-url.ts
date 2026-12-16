/**
 * Link externo vindo da API, de um importador ou da IA (#2165): só `http:` e `https:` viram `href`.
 *
 * O React já recusa `javascript:`, mas `data:`, `vbscript:`, `file:` e esquemas de app (`intent:`, `itms:`) passariam.
 * Quem chama passa o resultado direto para `href`: sem URL segura, o `<a>` fica sem destino e mostra só o texto.
 */
export function safeExternalUrl(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
