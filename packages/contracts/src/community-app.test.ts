import { describe, expect, it } from 'vitest';

import { isLoginUrl } from './community-app.js';

describe('isLoginUrl (#1808)', () => {
  it('https sempre; http só no localhost do desenvolvimento', () => {
    expect(isLoginUrl('https://clube.example.com/entrar-app')).toBe(true);
    expect(isLoginUrl('http://localhost:3000/community-handoff')).toBe(true);
    expect(isLoginUrl('http://demo.localhost:3000/community-handoff')).toBe(true);
    expect(isLoginUrl('http://localhost')).toBe(true);
    expect(isLoginUrl('http://localhost?x=1')).toBe(true);
  });

  it('recusa http fora do localhost e hosts que só parecem localhost', () => {
    expect(isLoginUrl('http://clube.example.com/entrar')).toBe(false);
    expect(isLoginUrl('http://localhost.evil.com/')).toBe(false);
    expect(isLoginUrl('http://evillocalhost/')).toBe(false);
    expect(isLoginUrl('http://localhost@evil.com/')).toBe(false);
    expect(isLoginUrl('ftp://localhost/')).toBe(false);
  });
});
