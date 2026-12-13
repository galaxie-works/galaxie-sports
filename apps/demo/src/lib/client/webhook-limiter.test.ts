import { describe, expect, it } from 'vitest';

import {
  WEBHOOK_ACTION_WINDOW_MS,
  WEBHOOK_ACTIONS_PER_WINDOW,
  WebhookActionLimiter,
} from './webhook-limiter';

describe('WebhookActionLimiter (#2129)', () => {
  it('aceita até o teto por webhook e ação, e libera quando a janela passa', () => {
    const l = new WebhookActionLimiter();
    for (let i = 0; i < WEBHOOK_ACTIONS_PER_WINDOW; i++)
      expect(l.take('t', 'w', 'test', 1_000 + i)).toBe(true);
    expect(l.take('t', 'w', 'test', 2_000)).toBe(false);
    expect(l.take('t', 'w', 'test', 1_000 + WEBHOOK_ACTION_WINDOW_MS + 10)).toBe(true);
  });

  it('cada webhook, ação e tenant tem o seu teto', () => {
    const l = new WebhookActionLimiter(1);
    expect(l.take('t', 'w', 'test', 0)).toBe(true);
    expect(l.take('t', 'w', 'test', 1)).toBe(false);
    expect(l.take('t', 'w', 'replay', 1)).toBe(true);
    expect(l.take('t', 'w2', 'test', 1)).toBe(true);
    expect(l.take('t2', 'w', 'test', 1)).toBe(true);
  });

  it('o mesmo webhook com outra caixa no id gasta o mesmo teto', () => {
    const l = new WebhookActionLimiter(1);
    const id = '0b6f2a1e-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
    expect(l.take('t', id, 'test', 0)).toBe(true);
    expect(l.take('t', id.toUpperCase(), 'test', 1)).toBe(false);
  });
});
