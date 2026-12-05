/**
 * Pessoas criadas por um cenário, cada uma com e-mail próprio (`<cenário>-<hex>@galaxie.test`): o `otp-guard` da demo
 * aceita um pedido de código a cada 45 s por e-mail, e um cenário que reaproveitasse o e-mail do `setup` esbarraria
 * nele. Quem cria é o admin, com a sessão gravada pelo `setup`, pela mesma rota de admin do Better Auth que o convite do
 * painel usa.
 */
import { randomBytes } from 'node:crypto';

import { expect, request as playwrightRequest, type Page } from '@playwright/test';

import { ADMIN_STATE, DEMO_URL } from './env.ts';

export type Role = 'admin' | 'support' | 'user' | 'client';

/** E-mail novo, só deste cenário. */
export const uniqueEmail = (scenario: string) => `${scenario}-${randomBytes(4).toString('hex')}@galaxie.test`;

/** Cria a pessoa com a sessão do admin; `tenantId` prende o papel `client` a uma marca. */
export async function createPerson(input: {
  email: string;
  name: string;
  role: Role;
  tenantId?: string;
}): Promise<void> {
  const admin = await playwrightRequest.newContext({ baseURL: DEMO_URL, storageState: ADMIN_STATE });
  try {
    const res = await admin.post('/api/auth/admin/create-user', {
      // o Better Auth confere a origem das chamadas com cookie de sessão
      headers: { origin: DEMO_URL },
      data: {
        email: input.email,
        name: input.name,
        role: input.role,
        ...(input.tenantId ? { data: { tenantId: input.tenantId } } : {}),
      },
    });
    expect(res.ok(), `criar ${input.email} respondeu ${res.status()}`).toBe(true);
  } finally {
    await admin.dispose();
  }
}

/**
 * Dá à página um IP próprio nas chamadas à demo (`X-Forwarded-For`, o cabeçalho que a demo lê atrás do Traefik),
 * inclusive nas ações de servidor do cadastro. O Better Auth limita os pedidos de código a 3 por minuto por IP; sem
 * isto, todos os cenários dividiriam o mesmo 127.0.0.1 e um bloquearia o outro conforme a ordem em que rodam. As
 * chamadas à API (outra origem) ficam como estão: um cabeçalho a mais nelas pediria preflight de CORS.
 */
export async function ownIp(page: Page): Promise<void> {
  const bytes = randomBytes(3);
  const ip = `10.${bytes[0]}.${bytes[1]}.${bytes[2]}`;
  await page.route(`${DEMO_URL}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }),
  );
}
