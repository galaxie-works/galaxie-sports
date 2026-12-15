/**
 * Trocar o acesso de um usuário grava papel, prazo e tenant numa escrita só (#2124): uma falha não deixa o papel novo
 * com o tenant e o prazo antigos.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const adminUpdateUser = vi.fn();
const setRole = vi.fn();
const query = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/auth/admin', () => ({
  requireAdmin: async () => ({ id: 'u-admin', email: 'a@galaxie.test' }),
}));
vi.mock('@/lib/auth/db', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
vi.mock('@/lib/auth/server', () => ({
  auth: {
    api: {
      adminUpdateUser: (a: unknown) => adminUpdateUser(a),
      setRole: (a: unknown) => setRole(a),
    },
  },
}));
vi.mock('@/lib/client/members', () => ({ removeMembershipsOf: vi.fn() }));
vi.mock('@/lib/client/tenants', () => ({ tenantExists: async () => true }));
vi.mock('@/lib/i18n/server', () => ({ getRequestLocale: async () => 'pt-BR' }));

const { updateAccess } = await import('./actions');

const TENANT = '01a16029-0000-7000-8000-000000000001';

beforeEach(() => {
  [adminUpdateUser, setRole, query].forEach((m) => m.mockReset());
  query.mockResolvedValue({ rows: [{ tenant_id: null }] });
  adminUpdateUser.mockResolvedValue({});
});

describe('updateAccess (#2124)', () => {
  it('papel, prazo e tenant vão numa chamada só, sem setRole', async () => {
    const res = await updateAccess('u1', { role: 'client', accessExpiresAt: '2027-01-31', tenantId: TENANT });
    expect(res).toEqual({ ok: true });
    expect(setRole).not.toHaveBeenCalled();
    expect(adminUpdateUser).toHaveBeenCalledOnce();
    expect(adminUpdateUser.mock.calls[0]![0]).toMatchObject({
      body: { userId: 'u1', data: { role: 'client', accessExpiresAt: '2027-01-31', tenantId: TENANT } },
    });
  });

  it('equipe da Galaxie fica sem prazo nem tenant', async () => {
    await updateAccess('u1', { role: 'admin', accessExpiresAt: '2027-01-31', tenantId: TENANT });
    expect(adminUpdateUser.mock.calls[0]![0]).toMatchObject({
      body: { data: { role: 'admin', accessExpiresAt: null, tenantId: null } },
    });
  });

  it('a gravação recusada volta como erro, sem escrita pela metade', async () => {
    adminUpdateUser.mockRejectedValue(new Error('falhou'));
    const res = await updateAccess('u1', { role: 'client', accessExpiresAt: null, tenantId: TENANT });
    expect(res.ok).toBe(false);
    expect(setRole).not.toHaveBeenCalled();
  });
});
