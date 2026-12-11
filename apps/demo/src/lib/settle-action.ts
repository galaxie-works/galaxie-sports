/**
 * Roda uma Server Action pela tela e nunca deixa a exceção sumir (#2121). Uma ação que lança (erro do servidor, rede
 * caída, sessão expirada no meio) vira `{ ok: false }` sem `error`, e a tela mostra a mensagem genérica de falha no
 * lugar de voltar o botão ao normal como se tivesse dado certo. O erro original vai para o console do navegador.
 */
export async function settleAction<R extends { ok: boolean; error?: string | null }>(
  action: () => Promise<R>,
): Promise<R | (Partial<R> & { ok: false; error?: undefined })> {
  try {
    return await action();
  } catch (err) {
    console.error('[action] falhou', err);
    return { ok: false } as Partial<R> & { ok: false; error?: undefined };
  }
}
