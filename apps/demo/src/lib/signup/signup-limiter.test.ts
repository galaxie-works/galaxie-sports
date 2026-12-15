import { describe, expect, it } from 'vitest';

import { SignupLimiter } from './signup-limiter';

describe('SignupLimiter (#2115)', () => {
  it('trava o IP depois do teto e libera quando a janela passa', () => {
    const l = new SignupLimiter(2, 10, 1000);
    expect(l.take('1.1.1.1', null, 0)).toBe(true);
    expect(l.take('1.1.1.1', null, 1)).toBe(true);
    expect(l.take('1.1.1.1', null, 2)).toBe(false);
    expect(l.take('2.2.2.2', null, 2)).toBe(true);
    expect(l.take('1.1.1.1', null, 1001)).toBe(true);
  });

  it('trava o domínio de empresa vindo de IPs diferentes, sem diferença de maiúsculas', () => {
    const l = new SignupLimiter(10, 2, 1000);
    expect(l.take('1.1.1.1', 'empresa.com', 0)).toBe(true);
    expect(l.take('2.2.2.2', 'EMPRESA.com', 0)).toBe(true);
    expect(l.take('3.3.3.3', 'empresa.com', 0)).toBe(false);
  });

  it('a tentativa recusada não conta', () => {
    const l = new SignupLimiter(1, 1, 1000);
    expect(l.take('1.1.1.1', 'a.com', 0)).toBe(true);
    // IP novo, domínio cheio: recusa sem gastar o teto do IP novo
    expect(l.take('2.2.2.2', 'a.com', 0)).toBe(false);
    expect(l.take('2.2.2.2', 'b.com', 0)).toBe(true);
  });
});
