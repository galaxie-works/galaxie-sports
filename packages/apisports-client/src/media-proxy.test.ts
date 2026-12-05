import { describe, expect, it } from 'vitest';

import {
  mediaExtension,
  neutralMediaUrl,
  openMediaRef,
  providerMediaRef,
  sealMediaRef,
} from './media-proxy.js';

const SECRET = 'segredo-de-teste';

describe('URL neutra das imagens do fornecedor (#1844)', () => {
  it('só objetos com o prefixo do fornecedor ou a CDN dele precisam de URL neutra', () => {
    expect(providerMediaRef('api-sports/football/teams/121.png', null)).toEqual({
      kind: 'stored',
      key: 'api-sports/football/teams/121.png',
    });
    expect(providerMediaRef(null, 'https://media-2.api-sports.io/football/players/10.png?x=1')).toEqual({
      kind: 'provider',
      path: 'football/players/10.png',
    });
    expect(providerMediaRef('acervo/x/1.svg', 'https://media.api-sports.io/a.png')).toBeNull();
    expect(providerMediaRef(null, 'https://upload.wikimedia.org/a.png')).toBeNull();
    expect(providerMediaRef(null, null)).toBeNull();
  });

  it('o token é determinístico, não mostra o caminho e volta ao mesmo caminho', () => {
    const ref = { kind: 'stored', key: 'api-sports/football/players/276.png' } as const;
    const a = sealMediaRef(SECRET, ref);
    expect(sealMediaRef(SECRET, ref)).toBe(a);
    expect(a).not.toMatch(/api|sports|players|276/);
    expect(openMediaRef(SECRET, a)).toEqual(ref);
    expect(sealMediaRef(SECRET, { kind: 'stored', key: 'api-sports/football/players/277.png' })).not.toBe(a);
  });

  it('recusa token forjado, de outro segredo ou malformado', () => {
    const t = sealMediaRef(SECRET, { kind: 'provider', path: 'football/teams/1.png' });
    expect(openMediaRef('outro', t)).toBeNull();
    const tampered = t.slice(0, 20) + (t[20] === 'A' ? 'B' : 'A') + t.slice(21);
    expect(openMediaRef(SECRET, tampered)).toBeNull();
    expect(openMediaRef(SECRET, 'curto')).toBeNull();
    expect(openMediaRef(SECRET, '../../etc/passwd')).toBeNull();
  });

  it('a URL leva a extensão da imagem e nada do fornecedor', () => {
    const url = neutralMediaUrl('https://api.example.test/', SECRET, {
      kind: 'provider',
      path: 'flags/br.svg',
    });
    expect(url).toMatch(/^https:\/\/api\.example\.test\/media\/[A-Za-z0-9_-]+\.svg$/);
    expect(url).not.toMatch(/api-sports|flags/);
    expect(mediaExtension({ kind: 'stored', key: 'api-sports/x/y' })).toBe('.img');
  });
});
