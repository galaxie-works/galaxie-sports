import { describe, expect, it } from 'vitest';

import { siteUrl } from './community-app-routes.js';

describe('endereço do App da Comunidade', () => {
  it('https no domínio de produção; http e com a porta no localhost do dev', () => {
    expect(siteUrl({ slug: 'clube' }, 'community.galaxiesports.com')).toBe(
      'https://clube.community.galaxiesports.com',
    );
    expect(siteUrl({ slug: 'clube' }, 'localhost:3100')).toBe('http://clube.localhost:3100');
    expect(siteUrl({ slug: 'clube' }, 'localhost')).toBe('http://clube.localhost');
  });
});
