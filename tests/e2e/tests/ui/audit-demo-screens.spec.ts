/**
 * Auditoria da demo (#2112, épico #1998), segunda parte: as correções que mudam o que alguém vê no painel, conferidas
 * no build de produção. A primeira parte, de permissões e textos, fica em `audit-demo.spec.ts`.
 *
 * - #2128: na aba de tarefas, a resposta atrasada da tarefa anterior não toma o lugar da que está aberta.
 * - #2133: Ajustes → Usuários avisa quando a lista passa do teto (1.000), em vez de esconder os mais antigos.
 * - #2127: a volta do Checkout da Cosmos sai de "processando" quando o prazo de consulta acaba.
 * - #2139: ligar ou desligar a Cosmos numa aba aparece nas outras ao recarregar (as telas são revalidadas no servidor).
 *
 * A data do e-mail de boas-vindas no fuso do país (#2118) fica no `signup.spec.ts`, que faz o cadastro.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { closeDb, createDb } from '@galaxie/db';
import { enqueue } from '@galaxie/db/queue';
import { expect, test, type Browser, type Page } from '@playwright/test';
import postgres from 'postgres';

import { ADMIN_STATE, CLIENT_STATE, DEMO_URL, seeded } from '../../src/env.ts';
import { ownIp } from '../../src/people.ts';

const contextFor = (browser: Browser, storageState: string) =>
  browser.newContext({ baseURL: DEMO_URL, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', storageState });

test.describe.configure({ mode: 'serial' });

test('#2128: trocar de tarefa rápido não mostra a resposta atrasada da anterior', async ({ browser }) => {
  const run = randomBytes(4).toString('hex');
  const marks = { first: `tarefa-a-${run}`, second: `tarefa-b-${run}` };
  const db = createDb(seeded('E2E_DATABASE_URL'), { profile: 'job', applicationName: 'galaxie-e2e-audit' });
  const ids: Record<keyof typeof marks, string> = { first: '', second: '' };
  try {
    // tarefas paradas na fila (o e2e não sobe worker): só o painel lê
    for (const key of Object.keys(marks) as (keyof typeof marks)[]) {
      const r = await enqueue(db, {
        type: 'example.echo',
        params: { mensagem: marks[key], repeticoes: 1 },
        requestedBy: 'e2e',
      });
      ids[key] = r.id;
    }
  } finally {
    await closeDb(db);
  }

  const ctx = await contextFor(browser, ADMIN_STATE);
  const page = await ctx.newPage();
  // a leitura da primeira tarefa (ação de servidor com o id no corpo) volta 3 s depois
  await page.route('**/settings/tasks**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST' && req.headers()['next-action'] && (req.postData() ?? '').includes(ids.first))
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue();
  });
  await page.goto('/settings/tasks');
  const row = (id: string) => page.locator(`tr[data-task="${id}"]`);
  await row(ids.first).getByRole('button', { name: 'Ver' }).click();
  await page.keyboard.press('Escape');
  await row(ids.second).getByRole('button', { name: 'Ver' }).click();

  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText(marks.second).first()).toBeVisible();
  // a resposta da primeira chega depois: a folha continua na segunda
  await page.waitForTimeout(4_000);
  await expect(sheet.getByText(marks.second).first()).toBeVisible();
  await expect(sheet.getByText(marks.first)).toHaveCount(0);
  await ctx.close();
});

test('#2133: com mais usuários que o teto, Ajustes → Usuários avisa quantos ficaram de fora', async ({
  browser,
}) => {
  const run = randomBytes(4).toString('hex');
  const sql = postgres(seeded('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
  try {
    // 1.000 contas antigas de uma vez (antes de todas as outras): com as do seed e dos testes, a lista passa do teto
    await sql`
      insert into demo_auth."user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt")
      select 'e2e-teto-' || ${run} || '-' || g, 'Teto ' || g, 'teto-' || ${run} || '-' || g || '@galaxie.test', false,
             'user', now() - interval '400 days', now() - interval '400 days'
        from generate_series(1, 1000) g`;
    const [counted] = await sql<{ total: number }[]>`select count(*)::int as total from demo_auth."user"`;
    const total = counted!.total;

    const ctx = await contextFor(browser, ADMIN_STATE);
    const page = await ctx.newPage();
    await page.goto('/settings/users');
    // o total pode crescer com cadastros de outros testes no meio: confere o formato e que passou do teto
    const status = page.getByRole('status').filter({ hasText: 'Mostrando os' });
    await expect(status).toBeVisible();
    const text = (await status.innerText()).replace(/\./g, '');
    const [, shown, of] = /Mostrando os (\d+) cadastros mais recentes de (\d+)/.exec(text) ?? [];
    expect(Number(shown)).toBe(1000);
    expect(Number(of)).toBeGreaterThanOrEqual(total);
    await ctx.close();
  } finally {
    await sql`delete from demo_auth."user" where id like ${`e2e-teto-${run}-%`}`;
    await sql.end();
  }
});

test('#2127: a volta do Checkout da Cosmos sai de "processando" quando o prazo de consulta acaba', async ({
  browser,
}) => {
  const ctx = await contextFor(browser, CLIENT_STATE);
  const page = await ctx.newPage();
  await ownIp(page);
  // o relógio do navegador anda pelo teste: 100 consultas de 3 s sem resposta do Stripe
  await page.clock.install();
  await page.goto(`/client/cosmos?purchase=${randomUUID()}&status=success`);
  await expect(
    page.getByText('Os créditos entram assim que o Stripe confirmar.', { exact: false }),
  ).toBeVisible();
  const timeout = page.getByText('O pagamento ainda não confirmou');
  await expect(async () => {
    await page.clock.fastForward(3_000);
    await expect(timeout).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 120_000, intervals: [0] });
  await expect(page.getByRole('button', { name: 'Conferir de novo' })).toBeVisible();
  await ctx.close();
});

test('#2139: ligar ou desligar a Cosmos numa aba aparece na outra ao recarregar', async ({ browser }) => {
  const ctx = await contextFor(browser, CLIENT_STATE);
  const open = async () => {
    const page = await ctx.newPage();
    await ownIp(page);
    await page.goto('/client/cosmos');
    return page;
  };
  const sw = (page: Page) => page.getByRole('switch', { name: 'Habilitar Cosmos AI' });
  const watcher = await open();
  const actor = await open();
  const before = await sw(watcher).isChecked();

  const flip = async (to: boolean) => {
    await sw(actor).click();
    await expect(
      actor.getByText(to ? 'Cosmos AI ligada' : 'Cosmos AI desligada', { exact: false }),
    ).toBeVisible();
    await watcher.reload();
    if (to) await expect(sw(watcher)).toBeChecked();
    else await expect(sw(watcher)).not.toBeChecked();
  };
  await flip(!before);
  // volta ao estado do começo, para os outros testes da marca
  await actor.reload();
  await flip(before);
  await ctx.close();
});
