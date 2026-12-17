/**
 * Países de um cliente com o mesmo país duas vezes (#2513): a ação recusa antes de tocar o banco e devolve o motivo no
 * idioma de quem usa a tela. Pela tela não dá para repetir um país (são caixas de marcar), então o teste chama a ação
 * direto, como um pedido forjado faria.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALES, type Locale } from '@/lib/i18n/config';

let locale: Locale = 'pt-BR';
const revalidate = vi.fn();
vi.mock('@/lib/revalidate-route', () => ({ revalidateRoute: (path: string) => revalidate(path) }));
vi.mock('@/lib/auth/admin', () => ({
  requireAdmin: async () => ({ id: 'u-admin', email: 'a@galaxie.test' }),
}));
vi.mock('@/lib/i18n/server', () => ({ getRequestLocale: async () => locale }));

const { setTenantCountriesAction } = await import('./actions');

/** O espanhol da interface (o código mudou de `es-AR` para `es` com a #2207; o teste vale para os dois). */
const SPANISH = LOCALES.find((l) => l.startsWith('es')) as Locale;
const TENANT = '01a16029-0000-7000-8000-000000000001';
const DUPLICATED = [
  { country: 'BR', primary: true, hardening: null },
  { country: 'br', primary: false, hardening: null },
];

describe('países do cliente com país repetido (#2513)', () => {
  beforeEach(() => revalidate.mockClear());

  it.each<[Locale, string, string]>([
    ['pt-BR', 'A ficha tem campos inválidos.', 'país marcado duas vezes'],
    ['en', 'The rule sheet has invalid fields.', 'country selected twice'],
    [SPANISH, 'La ficha tiene campos inválidos.', 'país marcado dos veces'],
  ])('%s: recusa e explica no idioma da tela', async (l, error, issue) => {
    locale = l;
    const r = await setTenantCountriesAction(TENANT, DUPLICATED);
    expect(r).toEqual({ ok: false, error, issues: [{ path: 'country', message: issue }] });
    expect(revalidate).not.toHaveBeenCalled();
  });
});
