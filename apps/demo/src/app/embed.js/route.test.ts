import { EMBED_INTEGRITY } from '@galaxie/widgets/embed-meta';
import { EMBED_VERSION } from '@galaxie/widgets/embed-script';
import { describe, expect, it, vi } from 'vitest';

// a gravação da versão (#2185) tem teste de integração próprio; aqui o banco fica de fora
vi.mock('@/lib/embed/versions', () => ({ ensurePublished: vi.fn(), hasEmbedDb: () => false }));

import { GET } from './route';

describe('rota pública /embed.js', () => {
  it('serve o script do <galaxie-widget> como JavaScript, com ETag', async () => {
    const res = GET(new Request('http://localhost/embed.js'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/javascript');
    expect(res.headers.get('etag')).toBe(`"${EMBED_VERSION}"`);
    // a versão e o hash SRI do que está no ar, para quem fixa a versão
    expect(res.headers.get('x-galaxie-embed-version')).toBe(EMBED_VERSION);
    expect(res.headers.get('x-galaxie-embed-integrity')).toBe(EMBED_INTEGRITY);
    const body = await res.text();
    expect(body).toContain('galaxie-widget');
    expect(body).not.toMatch(/gs_pk_live_[A-Za-z0-9_-]{8}/);
  });

  it('com o mesmo ETag responde 304 sem corpo', async () => {
    const res = GET(
      new Request('http://localhost/embed.js', { headers: { 'if-none-match': `"${EMBED_VERSION}"` } }),
    );
    expect(res.status).toBe(304);
    expect(await res.text()).toBe('');
  });
});
