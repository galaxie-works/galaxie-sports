import { revalidatePath } from 'next/cache';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { revalidateRoute } from './revalidate-route';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

describe('revalidateRoute (#2166)', () => {
  beforeEach(() => vi.mocked(revalidatePath).mockClear());

  it('invalida o caminho reescrito pelo proxy em cada idioma, mantendo o tipo', () => {
    revalidateRoute('/client', 'layout');
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      ['/pt-BR/client', 'layout'],
      ['/en/client', 'layout'],
      ['/es-AR/client', 'layout'],
    ]);
  });

  it('a raiz vira só o idioma', () => {
    revalidateRoute('/');
    expect(vi.mocked(revalidatePath).mock.calls.map(([p]) => p)).toEqual(['/pt-BR', '/en', '/es-AR']);
  });
});
