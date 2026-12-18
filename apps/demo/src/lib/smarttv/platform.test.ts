import { describe, expect, it, vi } from 'vitest';

import { EXIT_MESSAGE, exitTvApp } from './platform';

const win = (extra: object) => extra as unknown as Parameters<typeof exitTvApp>[0];

describe('sair do app de smart TV (#710)', () => {
  it('Samsung: fecha pelo Tizen', () => {
    const exit = vi.fn();
    exitTvApp(win({ tizen: { application: { getCurrentApplication: () => ({ exit }) } } }));
    expect(exit).toHaveBeenCalled();
  });

  it('LG: volta pelo webOS', () => {
    const platformBack = vi.fn();
    exitTvApp(win({ webOS: { platformBack } }));
    expect(platformBack).toHaveBeenCalled();
  });

  it('WebView: pede ao app que hospeda a página para fechar', () => {
    const postMessage = vi.fn();
    exitTvApp(win({ ReactNativeWebView: { postMessage } }));
    expect(postMessage).toHaveBeenCalledWith(EXIT_MESSAGE);
  });

  it('navegador: não faz nada', () => {
    expect(() => exitTvApp(win({}))).not.toThrow();
  });
});
