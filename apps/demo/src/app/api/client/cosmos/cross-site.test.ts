import { beforeEach, describe, expect, it, vi } from 'vitest';

const readClientContext = vi.fn();
vi.mock('@/lib/client/session', () => ({ readClientContext }));
// o idioma e o banco só entram depois da sessão; aqui a recusa vem antes
vi.mock('@/lib/i18n/server', () => ({ getRequestLocale: vi.fn(async () => 'pt-BR') }));
vi.mock('@/lib/builder/store', () => ({ builderDb: vi.fn() }));

const { POST: assistant } = await import('./assistant/route');
const { POST: theme } = await import('./theme/route');

const req = (path: string, headers: Record<string, string>, body: BodyInit = '{}') =>
  new Request(`https://platform.example.com${path}`, { method: 'POST', headers, body });

describe('rotas da Cosmos que gastam crédito recusam outra origem (#2113)', () => {
  beforeEach(() => readClientContext.mockReset().mockResolvedValue(null));

  it('assistente: subdomínio do mesmo site com text/plain é recusado antes da sessão', async () => {
    const res = await assistant(
      req('/api/client/cosmos/assistant', {
        'sec-fetch-site': 'same-site',
        origin: 'https://marca.example.com',
        'content-type': 'text/plain',
      }),
    );
    expect(res.status).toBe(403);
    expect(readClientContext).not.toHaveBeenCalled();
  });

  it('assistente: a própria demo sem JSON leva 415; com JSON segue para a sessão', async () => {
    const plain = await assistant(
      req('/api/client/cosmos/assistant', { 'sec-fetch-site': 'same-origin', 'content-type': 'text/plain' }),
    );
    expect(plain.status).toBe(415);
    const json = await assistant(
      req('/api/client/cosmos/assistant', {
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      }),
    );
    expect(json.status).toBe(401);
    expect(readClientContext).toHaveBeenCalledOnce();
  });

  it('tema: multipart de outra origem é recusado antes da sessão; da própria demo segue', async () => {
    const cross = await theme(
      req('/api/client/cosmos/theme?step=estimar', { origin: 'https://marca.example.com' }, new FormData()),
    );
    expect(cross.status).toBe(403);
    expect(readClientContext).not.toHaveBeenCalled();
    const same = await theme(
      req('/api/client/cosmos/theme?step=estimar', { 'sec-fetch-site': 'same-origin' }, new FormData()),
    );
    expect(same.status).toBe(401);
    expect(readClientContext).toHaveBeenCalledOnce();
  });
});
