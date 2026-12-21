import { describe, expect, it } from 'vitest';
import { batchKey, type ModerationItem } from './moderation-run.js';

const item = (over: Partial<ModerationItem>): ModerationItem =>
  ({
    tenantId: 't1',
    module: 'match_chat',
    room: 'sala-1',
    community: null,
    targetId: 'm1',
    targetProfileId: null,
    source: 'filter',
    ...over,
  }) as ModerationItem;

describe('lote da moderação por idioma (#2073)', () => {
  it('sem contexto, idiomas diferentes não dividem o lote; variantes do mesmo idioma dividem', () => {
    expect(batchKey(item({ locale: 'pt-BR' }))).not.toBe(batchKey(item({ locale: 'es-AR' })));
    expect(batchKey(item({ locale: 'es-AR' }))).toBe(batchKey(item({ locale: 'es-MX' })));
    expect(batchKey(item({}))).toBe(batchKey(item({ locale: 'pt-BR' })));
  });

  it('com contexto do lugar, o locale inteiro separa (gírias próprias)', () => {
    expect(batchKey(item({ locale: 'es-AR', context: 'x' }))).not.toBe(
      batchKey(item({ locale: 'es-MX', context: 'x' })),
    );
    expect(batchKey(item({ locale: 'es', context: 'x' }))).not.toBe(batchKey(item({ locale: 'es-AR' })));
  });
});
