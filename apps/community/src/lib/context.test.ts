import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { cookies: {} as Record<string, string>, accept: 'en-US,en;q=0.9' };
const client = { site: vi.fn(), profiles: vi.fn() };

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'clube.comunidade.example.com', 'accept-language': state.accept }),
  cookies: async () => ({
    get: (name: string) => (name in state.cookies ? { name, value: state.cookies[name] } : undefined),
  }),
}));
vi.mock('./galaxie', async (orig) => ({
  ...(await orig<typeof import('./galaxie')>()),
  galaxie: () => client,
}));

const { appContext } = await import('./context');

const PROFILE = '11111111-1111-4111-8111-111111111111';

describe('appContext: idioma (#2092)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.cookies = {};
    client.site.mockResolvedValue({ default_locale: 'pt-BR' });
    client.profiles.mockResolvedValue([{ profile_id: PROFILE, locale: 'es-EC' }]);
  });

  it('com sessão, o idioma do Perfil vence o navegador', async () => {
    state.cookies = { gca_session: 'gcs_s', gca_profile: PROFILE };
    expect((await appContext())?.locale).toBe('es');
  });

  it('a escolha do rodapé vence o Perfil, sem perguntar à API', async () => {
    state.cookies = { gca_session: 'gcs_s', gca_profile: PROFILE, gca_locale: 'pt-BR' };
    expect((await appContext())?.locale).toBe('pt-BR');
    expect(client.profiles).not.toHaveBeenCalled();
  });

  it('sem sessão, ou com a API fora, segue o navegador', async () => {
    expect((await appContext())?.locale).toBe('en');
    state.cookies = { gca_session: 'gcs_s', gca_profile: PROFILE };
    client.profiles.mockRejectedValue(new Error('fora'));
    expect((await appContext())?.locale).toBe('en');
  });
});
