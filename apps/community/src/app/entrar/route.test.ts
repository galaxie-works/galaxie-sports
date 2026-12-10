import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = {
  site: vi.fn(),
  redeem: vi.fn(),
  revoke: vi.fn(),
};

vi.mock('@/lib/galaxie', async (orig) => ({
  ...(await orig<typeof import('@/lib/galaxie')>()),
  galaxie: () => client,
}));

const { GET } = await import('./route');

const req = (query: string, cookie = 'gca_login=n0nce') =>
  new Request(`http://interno:3100/entrar${query}`, {
    headers: { host: 'clube.comunidade.example.com', ...(cookie ? { cookie } : {}) },
  });

const P1 = {
  profile_id: '11111111-1111-4111-8111-111111111111',
  nickname: 'Ana',
  avatar_url: null,
  age_band: '18plus',
};
const P2 = {
  profile_id: '22222222-2222-4222-8222-222222222222',
  nickname: 'Bia',
  avatar_url: null,
  age_band: '13_17',
};

describe('/entrar', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    client.site.mockResolvedValue({ slug: 'clube' });
  });

  it('um Perfil: grava a sessão e o Perfil e volta ao caminho pedido, sem o código na URL', async () => {
    client.redeem.mockResolvedValue({ session: 'gcs_s', expires_at: '2027-01-01T00:00:00Z', profiles: [P1] });
    const res = await GET(req('?code=gch_c&return_to=%2Fcomunidades%3Fgca_login%3Dn0nce'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://clube.comunidade.example.com/comunidades');
    const cookies = res.headers.getSetCookie().join('\n');
    expect(cookies).toMatch(/gca_session=gcs_s;.*HttpOnly/i);
    expect(cookies).toContain(`gca_profile=${P1.profile_id}`);
    expect(client.redeem).toHaveBeenCalledWith('clube.comunidade.example.com', 'gch_c');
    expect(cookies).toMatch(/gca_login=;/);
  });

  it('um Perfil: guarda também o idioma dele, para o app abrir nele (#2092)', async () => {
    client.redeem.mockResolvedValue({
      session: 'gcs_s',
      expires_at: '2027-01-01T00:00:00Z',
      profiles: [{ ...P1, locale: 'es-EC' }],
    });
    const res = await GET(req('?code=gch_c&return_to=%2F%3Fgca_login%3Dn0nce'));
    expect(res.headers.getSetCookie().join('\n')).toMatch(/gca_profile_locale=es-EC;.*HttpOnly/i);
  });

  it('mais de um Perfil: pergunta qual usar', async () => {
    client.redeem.mockResolvedValue({
      session: 'gcs_s',
      expires_at: '2027-01-01T00:00:00Z',
      profiles: [P1, P2],
    });
    const res = await GET(req('?code=gch_c&return_to=%2F%3Fgca_login%3Dn0nce'));
    expect(res.headers.get('location')).toBe('https://clube.comunidade.example.com/perfil?return_to=%2F');
    expect(res.headers.getSetCookie().join('\n')).not.toContain(`gca_profile=${P1.profile_id}`);
  });

  it('código vencido, sem Perfil ou sem código: volta à capa com o aviso', async () => {
    client.redeem.mockResolvedValueOnce(null);
    expect((await GET(req('?code=gch_c'))).headers.get('location')).toMatch(/\/\?entrada=invalida$/);
    client.redeem.mockResolvedValueOnce({
      session: 'gcs_s',
      expires_at: '2027-01-01T00:00:00Z',
      profiles: [],
    });
    expect((await GET(req('?code=gch_c'))).headers.get('location')).toMatch(/\/\?entrada=sem-perfil$/);
    expect(client.revoke).toHaveBeenCalledWith('clube.comunidade.example.com', 'gcs_s');
    expect((await GET(req(''))).headers.get('location')).toMatch(/\/\?entrada=invalida$/);
  });

  it('sem a marca do /login (link de outra pessoa): não troca a Conta, guarda a sessão pendente e pergunta', async () => {
    client.redeem.mockResolvedValue({ session: 'gcs_x', expires_at: '2027-01-01T00:00:00Z', profiles: [P1] });
    const res = await GET(req('?code=gch_c&return_to=/comunidades', ''));
    expect(res.headers.get('location')).toBe(
      'https://clube.comunidade.example.com/entrar/confirmar?return_to=%2Fcomunidades',
    );
    const cookies = res.headers.getSetCookie().join('\n');
    expect(cookies).not.toContain('gca_session=');
    expect(cookies).not.toContain('gca_profile=');
    expect(cookies).toMatch(
      new RegExp(`gca_pending=${Date.parse('2027-01-01T00:00:00Z')}\\.gcs_x;.*HttpOnly`, 'i'),
    );
  });

  it('cookie do /login sem a mesma marca no código (código de outra Conta): pergunta, e a marca não vale de novo', async () => {
    client.redeem.mockResolvedValue({ session: 'gcs_x', expires_at: '2027-01-01T00:00:00Z', profiles: [P1] });
    for (const rt of ['%2Fcomunidades', '%2Fcomunidades%3Fgca_login%3Doutra']) {
      const res = await GET(req(`?code=gch_c&return_to=${rt}`));
      expect(res.headers.get('location')).toBe(
        'https://clube.comunidade.example.com/entrar/confirmar?return_to=%2Fcomunidades',
      );
      const cookies = res.headers.getSetCookie().join('\n');
      expect(cookies).not.toContain('gca_session=');
      expect(cookies).toMatch(/gca_login=;/);
    }
  });

  it('a marca some também quando a entrada falha', async () => {
    client.redeem.mockResolvedValue(null);
    const res = await GET(req('?code=gch_c&return_to=%2F%3Fgca_login%3Dn0nce'));
    expect(res.headers.get('location')).toMatch(/\/\?entrada=invalida$/);
    expect(res.headers.getSetCookie().join('\n')).toMatch(/gca_login=;/);
  });

  it('uma confirmação anterior que ficou pela metade é encerrada', async () => {
    client.redeem.mockResolvedValue({ session: 'gcs_x', expires_at: '2027-01-01T00:00:00Z', profiles: [P1] });
    client.revoke.mockResolvedValue(undefined);
    await GET(req('?code=gch_c', 'gca_pending=1798761600000.gcs_velha'));
    expect(client.revoke).toHaveBeenCalledWith('clube.comunidade.example.com', 'gcs_velha');
  });
});
