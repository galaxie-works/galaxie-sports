import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORG = '11111111-1111-4111-8111-111111111111';

const h = vi.hoisted(() => ({
  role: 'admin',
  current: { isGalaxie: false, reviewStatus: 'approved' },
  updateOrganization: vi.fn(async () => true),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/admin', () => ({ requireStaff: vi.fn(async () => ({ id: 'staff-1', role: h.role })) }));
vi.mock('@/lib/auth/db', () => ({ pool: {} }));
vi.mock('@/lib/auth/invite', () => ({ sendInvite: vi.fn() }));
vi.mock('@/lib/auth/server', () => ({ auth: { api: {} } }));
vi.mock('@/lib/builder/store', () => ({ builderDb: vi.fn() }));
vi.mock('@/lib/client/entitlements', () => ({ catalog: vi.fn() }));
vi.mock('@/lib/client/organizations', () => ({
  getOrganization: vi.fn(async () => h.current),
  updateOrganization: h.updateOrganization,
}));
vi.mock('@/lib/client/welcome-email', () => ({ sendWelcomeForOrganization: vi.fn() }));
vi.mock('@/lib/client/provision', () => ({
  issueMissingKeys: vi.fn(),
  listOrganizationBrands: vi.fn(async () => []),
  ProvisionError: class extends Error {},
  provisionOrganization: vi.fn(),
}));
vi.mock('@/lib/i18n/server', () => ({ getRequestLocale: vi.fn(async () => 'pt-BR') }));
vi.mock('@/lib/signup/settings-db', () => ({ readSignupSettings: vi.fn() }));

const { updateOrganizationAction } = await import('./actions');
const { getDictionary } = await import('@/lib/i18n/dictionary');
const errors = getDictionary('pt-BR').platformStaff.errors;

describe('cliente zero só pelo admin (#2116)', () => {
  beforeEach(() => {
    h.current = { isGalaxie: false, reviewStatus: 'approved' };
    h.updateOrganization.mockClear();
  });

  it('o support não marca a organização como da Galaxie', async () => {
    h.role = 'support';
    const result = await updateOrganizationAction({ id: ORG, isGalaxie: true, reason: 'teste de permissão' });
    expect(result).toEqual({ ok: false, error: errors.galaxieAdminOnly });
    expect(h.updateOrganization).not.toHaveBeenCalled();
  });

  it('o support não desmarca a organização da Galaxie', async () => {
    h.role = 'support';
    h.current = { isGalaxie: true, reviewStatus: 'approved' };
    const result = await updateOrganizationAction({
      id: ORG,
      isGalaxie: false,
      reason: 'teste de permissão',
    });
    expect(result).toEqual({ ok: false, error: errors.galaxieAdminOnly });
  });

  it('o support segue editando o resto quando a chave volta igual', async () => {
    h.role = 'support';
    const result = await updateOrganizationAction({
      id: ORG,
      capacityTier: 'C2',
      isGalaxie: false,
      reason: 'ajuste de faixa',
    });
    expect(result.ok).toBe(true);
    expect(h.updateOrganization).toHaveBeenCalledWith(
      expect.objectContaining({ patch: expect.objectContaining({ isGalaxie: false }) }),
    );
  });

  it('o admin marca', async () => {
    h.role = 'admin';
    const result = await updateOrganizationAction({ id: ORG, isGalaxie: true, reason: 'cliente zero' });
    expect(result.ok).toBe(true);
    expect(h.updateOrganization).toHaveBeenCalledWith(
      expect.objectContaining({ patch: { isGalaxie: true } }),
    );
  });
});
