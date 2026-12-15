import { describe, expect, it } from 'vitest';
import { normalizeStoredMatches } from './channel-lists.js';
import type { StoredChannelMatch } from './schema/index.js';

const base = {
  country: 'BR',
  broadcasterId: 'globo',
  name: 'Globo',
  access: 'linear' as const,
  channels: [0],
  note: null,
};

describe('normalizeStoredMatches (#2566)', () => {
  it('converte os valores antigos, em português, para os atuais', () => {
    const legacy = [
      { ...base, match: 'exato', origin: 'codigo' },
      { ...base, match: 'feed_generico', origin: 'ia' },
      { ...base, match: 'nome_divergente', origin: 'cliente' },
      { ...base, match: 'sem_canal_na_lista', origin: 'ia', channels: [] },
    ] as unknown as StoredChannelMatch[];
    expect(normalizeStoredMatches(legacy).map((m) => [m.match, m.origin])).toEqual([
      ['exact', 'code'],
      ['generic_feed', 'ai'],
      ['name_mismatch', 'client'],
      ['not_in_list', 'ai'],
    ]);
  });

  it('devolve o mesmo objeto quando já está no formato atual', () => {
    const current: StoredChannelMatch = { ...base, match: 'exact', origin: 'client' };
    expect(normalizeStoredMatches([current])[0]).toBe(current);
  });
});
