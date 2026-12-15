/**
 * `requireAdmin` deixa passar só o papel `admin`: é a regra das ações que trocam chave de produção em Ajustes
 * (#1019, #2141). O `support` (e qualquer outro) volta para a home.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn();
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
vi.mock('./server', () => ({
  auth: { api: { getSession: () => getSession() } },
  isAccessExpired: () => false,
}));
vi.mock('./db', () => ({ pool: {} }));
vi.mock('@/lib/client/tenants', () => ({ listTenantOptions: vi.fn() }));

const { requireAdmin, requireStaff } = await import('./admin');

const as = (role: string | null) =>
  getSession.mockResolvedValue(role ? { user: { id: 'u', email: 'x@galaxie.test', role } } : null);

beforeEach(() => getSession.mockReset());

describe('requireAdmin (#2141)', () => {
  it('admin passa', async () => {
    as('admin');
    await expect(requireAdmin()).resolves.toMatchObject({ role: 'admin' });
  });

  it.each(['support', 'client', 'user', null])('%s volta para a home', async (role) => {
    as(role);
    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT /');
  });

  it('support passa no requireStaff (vê Ajustes), mas não no requireAdmin', async () => {
    as('support');
    await expect(requireStaff()).resolves.toMatchObject({ role: 'support' });
    await expect(requireAdmin()).rejects.toThrow('NEXT_REDIRECT');
  });
});
