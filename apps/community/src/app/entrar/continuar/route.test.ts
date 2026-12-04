import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = { profiles: vi.fn(), revoke: vi.fn() };

vi.mock('@/lib/galaxie', async (orig) => ({
  ...(await orig<typeof import('@/lib/galaxie')>()),
  galaxie: () => client,
}));

const { POST: CONTINUE } = await import('./route');
const { POST: CANCEL } = await import('../cancelar/route');
const { pendingTag } = await import('@/lib/sign-in');

const EXP = Date.parse('2027-01-01T00:00:00Z');
const P1 = {
  profile_id: '11111111-1111-4111-8111-111111111111',
  nickname: 'Ana',
  avatar_url: null,
  age_band: '18plus',
};

const post = (
  path: string,
  opts: { cookie?: string; fetchSite?: string; returnTo?: string; pending?: string } = {},
) => {
  const body = new URLSearchParams({
    return_to: opts.returnTo ?? '/comunidades',
    pending: opts.pending ?? pendingTag('gcs_x'),
  });
  return new Request(`http://interno:3100${path}`, {
    method: 'POST',
    body,
    headers: {
      host: 'clube.comunidade.example.com',
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': opts.fetchSite ?? 'same-origin',
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
  });
};

describe('/entrar/continuar e /entrar/cancelar', () => {
  beforeEach(() => vi.resetAllMocks());

  it('"sou eu": a sessão pendente vira a sessão do app', async () => {
    client.profiles.mockResolvedValue([P1]);
    const res = await CONTINUE(post('/entrar/continuar', { cookie: `gca_pending=${EXP}.gcs_x` }));
    expect(res.headers.get('location')).toBe('https://clube.comunidade.example.com/comunidades');
    const cookies = res.headers.getSetCookie().join('\n');
    expect(cookies).toMatch(/gca_session=gcs_x;.*Expires=Fri, 01 Jan 2027/i);
    expect(cookies).toContain(`gca_profile=${P1.profile_id}`);
    expect(cookies).toMatch(/gca_pending=;/);
    expect(client.profiles).toHaveBeenCalledWith('clube.comunidade.example.com', 'gcs_x');
  });

  it('a página mostrou outra Conta (outra aba trocou a pendente): não entra e pergunta de novo', async () => {
    client.profiles.mockResolvedValue([P1]);
    const res = await CONTINUE(
      post('/entrar/continuar', { cookie: `gca_pending=${EXP}.gcs_y`, pending: pendingTag('gcs_x') }),
    );
    expect(res.headers.get('location')).toBe(
      'https://clube.comunidade.example.com/entrar/confirmar?return_to=%2Fcomunidades',
    );
    expect(res.headers.getSetCookie().join('\n')).not.toContain('gca_session=');
    expect(client.profiles).not.toHaveBeenCalled();
    const noTag = await CONTINUE(
      post('/entrar/continuar', { cookie: `gca_pending=${EXP}.gcs_x`, pending: '' }),
    );
    expect(noTag.headers.get('location')).toMatch(/\/entrar\/confirmar/);
  });

  it('sem sessão pendente ou pendente vencida: volta à capa com o aviso', async () => {
    let res = await CONTINUE(post('/entrar/continuar'));
    expect(res.headers.get('location')).toMatch(/\/\?entrada=invalida$/);
    client.profiles.mockResolvedValue(null);
    res = await CONTINUE(post('/entrar/continuar', { cookie: `gca_pending=${EXP}.gcs_x` }));
    expect(res.headers.get('location')).toMatch(/\/\?entrada=invalida$/);
    expect(res.headers.getSetCookie().join('\n')).not.toContain('gca_session=gcs');
  });

  it('Conta sem Perfil que entre no app: encerra a sessão pendente', async () => {
    client.profiles.mockResolvedValue([]);
    client.revoke.mockResolvedValue(undefined);
    const res = await CONTINUE(post('/entrar/continuar', { cookie: `gca_pending=${EXP}.gcs_x` }));
    expect(res.headers.get('location')).toMatch(/\/\?entrada=sem-perfil$/);
    expect(client.revoke).toHaveBeenCalledWith('clube.comunidade.example.com', 'gcs_x');
  });

  it('formulário de outro site: recusa', async () => {
    const opts = { cookie: `gca_pending=${EXP}.gcs_x`, fetchSite: 'cross-site' };
    expect((await CONTINUE(post('/entrar/continuar', opts))).status).toBe(403);
    expect((await CANCEL(post('/entrar/cancelar', opts))).status).toBe(403);
    expect(client.profiles).not.toHaveBeenCalled();
    expect(client.revoke).not.toHaveBeenCalled();
  });

  it('"não sou eu": encerra a sessão pendente e não mexe na sessão do app', async () => {
    client.revoke.mockResolvedValue(undefined);
    const res = await CANCEL(
      post('/entrar/cancelar', { cookie: `gca_session=gcs_minha; gca_pending=${EXP}.gcs_x` }),
    );
    expect(res.headers.get('location')).toBe('https://clube.comunidade.example.com/');
    expect(client.revoke).toHaveBeenCalledWith('clube.comunidade.example.com', 'gcs_x');
    const cookies = res.headers.getSetCookie().join('\n');
    expect(cookies).toMatch(/gca_pending=;/);
    expect(cookies).not.toContain('gca_session=');
  });
});
