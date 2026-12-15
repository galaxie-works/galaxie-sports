import { describe, expect, it } from 'vitest';

import { adminAuthErrorKey } from './auth-error';

describe('adminAuthErrorKey (#2120)', () => {
  it('traduz os códigos conhecidos do Better Auth', () => {
    expect(adminAuthErrorKey({ body: { code: 'USER_ALREADY_EXISTS' } })).toBe('userExists');
    expect(adminAuthErrorKey({ body: { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' } })).toBe('userExists');
    expect(adminAuthErrorKey({ body: { code: 'USER_NOT_FOUND' } })).toBe('notFound');
    expect(adminAuthErrorKey({ body: { code: 'INVALID_EMAIL' } })).toBe('invalidEmail');
    expect(adminAuthErrorKey({ body: { code: 'YOU_CANNOT_BAN_YOURSELF' } })).toBe('selfDisable');
    expect(adminAuthErrorKey({ body: { code: 'YOU_CANNOT_REMOVE_YOURSELF' } })).toBe('selfRemove');
    expect(adminAuthErrorKey({ body: { message: 'User already exists' } })).toBe('userExists');
  });

  it('erro desconhecido, do banco ou sem corpo não vira texto na tela', () => {
    expect(
      adminAuthErrorKey({ body: { code: 'FAILED_TO_CREATE_USER', message: 'duplicate key value' } }),
    ).toBeNull();
    expect(adminAuthErrorKey(new Error('connection terminated'))).toBeNull();
    expect(adminAuthErrorKey(null)).toBeNull();
  });
});
