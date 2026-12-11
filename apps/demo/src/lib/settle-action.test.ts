import { afterEach, describe, expect, it, vi } from 'vitest';

import { settleAction } from './settle-action';

describe('settleAction (#2121)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('devolve o resultado da ação como veio', async () => {
    await expect(settleAction(async () => ({ ok: true, link: 'x' }))).resolves.toEqual({
      ok: true,
      link: 'x',
    });
    await expect(settleAction(async () => ({ ok: false, error: 'cargo' }))).resolves.toEqual({
      ok: false,
      error: 'cargo',
    });
  });

  it('a exceção vira falha sem mensagem, para a tela mostrar a genérica', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await settleAction<{ ok: boolean; error?: string }>(async () => {
      throw new Error('boom');
    });
    expect(r).toEqual({ ok: false });
    expect(log).toHaveBeenCalledOnce();
  });
});
