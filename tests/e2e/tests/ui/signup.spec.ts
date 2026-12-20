/**
 * Cenário 2 do brief (docs/qa/README.md), onda 2, #1321: um cliente novo se cadastra sozinho e sai com a marca
 * provisionada, pronta para usar.
 *
 * Cada execução cria organização, marca e e-mail próprios: o cadastro aceita um trial por domínio de e-mail da empresa,
 * então o domínio também é novo a cada vez (`empresa-<hex>.test`). O seed liga o cadastro (`SIGNUP_ENABLED=on`,
 * `SIGNUP_TERMS_VERSION=e2e`); o último teste desliga e religa pelo banco da execução.
 *
 * As chaves mostradas no fim do assistente ficam só em variáveis: nada de `console.log`, e o arquivo roda sem trace e
 * sem captura de tela, que guardariam o texto delas.
 */
import { createDb, closeDb } from '@galaxie/db';
import { writeRuntimeSetting } from '@galaxie/db/runtime-settings';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

import { API_URL, MAILPIT_URL, seeded } from '../../src/env.ts';
import { mailboxIds, otpFrom, waitForMail } from '../../src/mailpit.ts';
import { ownIp } from '../../src/people.ts';
import { randomBytes } from 'node:crypto';

// o passo 10 desliga o cadastro para todo o servidor: os testes do arquivo rodam em fila
test.describe.configure({ mode: 'serial' });
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const hex = () => randomBytes(4).toString('hex');

/**
 * Erros de console conhecidos, cada um com a issue que o corrige. O pattern do campo Identificador é inválido com a
 * flag `v` do navegador (#1662); sai daqui quando a correção entrar.
 */
const KNOWN_CONSOLE_ERRORS = [/Pattern attribute value .* is not a valid regular expression/];

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !KNOWN_CONSOLE_ERRORS.some((re) => re.test(m.text()))) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Passo 1: `/signup`, e-mail de trabalho, código do SMTP falso. Termina em `/signup/organization`. */
async function signUp(page: Page, email: string) {
  await page.goto('/signup');
  await page.getByLabel('Seu nome').fill('Pessoa Cadastro E2E');
  await page.getByLabel('E-mail de trabalho').fill(email);
  const seen = await mailboxIds(page.request, email);
  await page.getByRole('button', { name: 'Criar conta' }).click();
  const code = otpFrom(await waitForMail(page.request, email, seen));
  // o campo envia sozinho ao completar os 6 dígitos
  await page.getByLabel('Código de acesso').fill(code);
  await page.waitForURL('**/signup/organization');
}

/** Passo 2: organização, país e aceite dos termos. */
async function organizationStep(page: Page, name: string) {
  await page.getByLabel('Nome da organização').fill(name);
  await expect(page.getByRole('combobox', { name: 'País principal' })).toContainText('Brasil');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continuar' }).click();
}

/** Passo 3: marca, identificador, esporte, domínio e cor. */
async function brandStep(page: Page, brand: { name: string; slug: string; color?: string }) {
  await page.getByRole('textbox', { name: 'Nome da marca' }).fill(brand.name);
  await page.getByRole('textbox', { name: 'Identificador' }).fill(brand.slug);
  await page.getByRole('button', { name: 'Futebol', exact: true }).click();
  await page.getByRole('textbox', { name: 'Domínio do site (opcional)' }).fill(`www.${brand.slug}.test`);
  if (brand.color) await page.getByRole('textbox', { name: 'Cor principal (opcional)' }).fill(brand.color);
  await page.getByRole('button', { name: 'Continuar' }).click();
}

/** Passo 4: uso declarado na calculadora de capacidade. */
async function declareUsage(page: Page, views: string, peak: string, chat: string) {
  await page.getByRole('textbox', { name: 'Visualizações de widget por mês' }).fill(views);
  await page.getByRole('textbox', { name: 'Pessoas ao mesmo tempo no pico' }).fill(peak);
  await page.getByRole('textbox', { name: 'Pessoas escrevendo no chat no pico' }).fill(chat);
}

/** A faixa que a calculadora mostra, como "C2". */
const declaredTier = (page: Page) =>
  page.getByText('Faixa que o uso declarado pediria').locator('..').innerText();

test.describe('autoatendimento ligado', () => {
  const run = hex();
  const domain = `empresa-${run}.test`;
  const email = `signup-${run}@${domain}`;
  const brand = { name: `Marca Cadastro ${run}`, slug: `marca-${run}`, color: '#e11d48' };
  /** A chave de teste mostrada no fim; só em memória. */
  let testKey = '';

  test.beforeEach(async ({ page }) => {
    await ownIp(page);
  });

  test('cadastro, organização, marca e calculadora até as chaves, que aparecem uma vez só, e o console pronto', async ({
    page,
  }) => {
    const errors = watchErrors(page);

    // 1-3
    await signUp(page, email);
    await organizationStep(page, `Organização ${run}`);
    await brandStep(page, brand);

    // 4. a faixa sugerida acompanha o uso declarado
    await declareUsage(page, '50000000', '200000', '5000');
    await expect.poll(() => declaredTier(page)).toContain('C3');
    await expect(page.getByRole('button', { name: 'Pedir proposta' })).toBeVisible();
    await declareUsage(page, '3000000', '8000', '100');
    await expect.poll(() => declaredTier(page)).toContain('C2');
    await expect(page.getByRole('button', { name: 'Pedir proposta' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Criar organização' }).click();

    // 5. as chaves, com o aviso para copiar
    await expect(page.getByRole('heading', { name: 'Tudo pronto' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(brand.name).first()).toBeVisible();
    await expect(page.getByText('C1 no trial (o uso declarado pediria C2)')).toBeVisible();
    await expect(page.getByText(/^Trial até \d{2} de \p{L}+ de \d{4}$/u)).toBeVisible();
    await expect(page.getByText('Copie agora: elas não aparecem de novo', { exact: false })).toBeVisible();
    const keys = page.locator('code');
    const all = await keys.allInnerTexts();
    const live = all.find((k) => /^gs_live_/.test(k));
    const test_ = all.find((k) => /^gs_test_/.test(k));
    const publishable = all.find((k) => /^gs_pk_live_/.test(k));
    expect(live, 'chave secreta de produção na tela').toBeTruthy();
    expect(test_, 'chave secreta de teste na tela').toBeTruthy();
    expect(publishable, 'chave publicável na tela').toBeTruthy();
    testKey = test_!;

    // o comando de primeira chamada da tela funciona contra a API (hoje usa Bearer: #1661)
    const curl = all.find((k) => k.startsWith('curl '));
    expect(curl, 'comando de primeira chamada na tela').toBeTruthy();
    test.info().annotations.push({
      type: 'issue',
      description: '#1661: o curl da tela usa Authorization: Bearer, que a API não aceita',
    });

    // ao recarregar, o texto das chaves some
    await page.reload();
    await page.waitForLoadState('networkidle');
    const body = await page.locator('body').innerText();
    for (const key of [live!, test_!, publishable!])
      expect(body.includes(key), 'a chave voltou na tela').toBe(false);

    // 6. a sessão do cadastro segue no console: trial no cabeçalho e o checklist da primeira sessão no topo
    await page.goto('/client');
    await expect(page.getByText('Em teste').first()).toBeVisible();
    await expect(page.getByText(/até \d{2} de [\p{L}.]+ de \d{4}/u).first()).toBeVisible();
    await expect(page.getByText('Primeira sessão').first()).toBeVisible();
    await expect(page.getByText(/\d de \d passos feitos/).first()).toBeVisible();

    // tema da marca com a cor escolhida
    await page.goto('/client/themes');
    await expect(page.getByText(brand.name).first()).toBeVisible();
    await expect(
      page.locator('main').locator('[style*="225, 29, 72"], [style*="#e11d48" i]').first(),
    ).toBeAttached();

    // widget de exemplo no Builder
    await page.goto('/client/builder');
    await expect(page.getByText('Placar do dia').first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('o e-mail de boas-vindas chega em português', async ({ request }) => {
    test.skip(!testKey, 'depende do cadastro do teste anterior');
    // 7. o primeiro e-mail é o código; o de boas-vindas vem depois
    const subjects = async () => {
      const res = await request.get(`${MAILPIT_URL}/api/v1/search`, {
        params: { query: `to:"${email}"`, limit: '50' },
      });
      return ((await res.json()) as { messages: { Subject: string }[] | null }).messages?.map(
        (m) => m.Subject,
      );
    };
    await expect.poll(subjects).toContain(`Boas-vindas à Galaxie Sports: ${brand.name} está pronta`);
  });

  test('a chave de teste responde 200 numa rota do plano', async ({ request }) => {
    test.skip(!testKey, 'depende do cadastro do teste anterior');
    // 8
    const account = await request.get(`${API_URL}/v1/account`, { headers: { 'x-galaxie-key': testKey } });
    expect(account.status()).toBe(200);
    const competitions = await request.get(`${API_URL}/v1/competitions`, {
      headers: { 'x-galaxie-key': testKey },
    });
    expect(competitions.status()).toBe(200);
  });

  test('#2115: outro e-mail do domínio que já está em trial recebe resposta genérica, sem o nome da organização', async ({
    page,
  }) => {
    test.skip(!testKey, 'depende do cadastro do teste anterior');
    await page.goto('/signup');
    await page.getByLabel('Seu nome').fill('Colega Cadastro E2E');
    await page.getByLabel('E-mail de trabalho').fill(`colega-${run}@${domain}`);
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(
      page.getByText('Sua empresa já tem uma conta na Galaxie Sports.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByText(`Organização ${run}`)).toHaveCount(0);
  });

  test('#2115: o sexto cadastro novo do mesmo IP na hora é recusado antes de criar o usuário', async ({
    page,
  }) => {
    // usuários da demo ficam no schema demo_auth. Um domínio de empresa por tentativa: só o teto por IP (5 na hora) conta. O Better Auth também limita o envio
    // do código (3 por minuto por IP) e responde com o mesmo texto, mas depois do createUser: o banco separa os dois
    const emails = Array.from({ length: 6 }, (_, i) => `limite-${i}@limite-${hex()}.test`);
    for (const [i, email] of emails.entries()) {
      await page.goto('/signup');
      await page.getByLabel('Seu nome').fill(`Teto ${i + 1}`);
      await page.getByLabel('E-mail de trabalho').fill(email);
      await page.getByRole('button', { name: 'Criar conta' }).click();
      const limited = page.getByText('Muitas tentativas em pouco tempo.', { exact: false });
      if (i < 5) await expect(page.getByLabel('Código de acesso').or(limited).first()).toBeVisible();
      else await expect(limited).toBeVisible();
    }
    const sql = postgres(seeded('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
    try {
      const rows = await sql<
        { email: string }[]
      >`select lower(email) as email from demo_auth."user" where lower(email) in ${sql(emails)}`;
      expect(rows.map((r) => r.email).sort()).toEqual(emails.slice(0, 5).sort());
    } finally {
      await sql.end();
    }
  });

  test('#2118: o e-mail de boas-vindas mostra o fim do trial no fuso do país da organização', async ({
    page,
  }) => {
    const run3 = hex();
    const mxEmail = `signup-mx-${run3}@empresa-mx-${run3}.test`;
    const mxBrand = { name: `Marca México ${run3}`, slug: `mexico-${run3}` };
    await signUp(page, mxEmail);
    await page.getByLabel('Nome da organização').fill(`Organização México ${run3}`);
    await page.getByRole('combobox', { name: 'País principal' }).click();
    await page.getByRole('option', { name: 'México' }).click();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continuar' }).click();
    await brandStep(page, mxBrand);
    await declareUsage(page, '100000', '1000', '0');
    await page.getByRole('button', { name: 'Criar organização' }).click();
    await expect(page.getByRole('heading', { name: 'Tudo pronto' })).toBeVisible({ timeout: 20_000 });

    const sql = postgres(seeded('E2E_DATABASE_URL'), { max: 1, onnotice: () => {} });
    let trialEndsAt: Date;
    try {
      const [row] = await sql<{ trial_ends_at: Date }[]>`
        select trial_ends_at from api.tenant where slug = ${mxBrand.slug}`;
      trialEndsAt = row!.trial_ends_at;
    } finally {
      await sql.end();
    }
    // a data no fuso de referência do México, no idioma de quem se cadastrou (a tela em pt-BR), com o nome do fuso depois
    const expected = new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'long',
      timeZone: 'America/Mexico_City',
    }).format(trialEndsAt);
    const subject = `Boas-vindas à Galaxie Sports: ${mxBrand.name} está pronta`;
    // o primeiro e-mail é o código; o de boas-vindas vem depois
    let welcomeId = '';
    await expect
      .poll(async () => {
        const res = await page.request.get(`${MAILPIT_URL}/api/v1/search`, {
          params: { query: `to:"${mxEmail}"`, limit: '50' },
        });
        const list = ((await res.json()) as { messages: { ID: string; Subject: string }[] | null }).messages;
        welcomeId = list?.find((m) => m.Subject === subject)?.ID ?? '';
        return Boolean(welcomeId);
      })
      .toBe(true);
    const res = await page.request.get(`${MAILPIT_URL}/api/v1/message/${welcomeId}`);
    const mail = (await res.json()) as { Text: string };
    expect(mail.Text).toContain(expected);
  });

  // O comando que a tela "Tudo pronto" manda copiar usa `Authorization: Bearer` e a API responde 401 (#1661).
  test.fixme('o comando de primeira chamada da tela "Tudo pronto" responde 200', async ({ request }) => {
    const res = await request.get(`${API_URL}/v1/account`, {
      headers: { authorization: `Bearer ${testKey}` },
    });
    expect(res.status()).toBe(200);
  });

  test('e-mail de provedor grátis vai para revisão manual, sem chaves', async ({ page }) => {
    // 9. O brief pedia recusa; o produto (F2, doc 02 §Cadastro) aceita e segura a organização em revisão, sem chaves.
    const errors = watchErrors(page);
    const run2 = hex();
    await signUp(page, `signup-${run2}@gmail.com`);
    await organizationStep(page, `Organização Grátis ${run2}`);
    await brandStep(page, { name: `Marca Grátis ${run2}`, slug: `gratis-${run2}` });
    await declareUsage(page, '100000', '1000', '0');
    await page.getByRole('button', { name: 'Criar organização' }).click();
    await expect(page.getByRole('heading', { name: 'Cadastro em revisão' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('e-mail de provedor grátis', { exact: false })).toBeVisible();
    const codes = await page.locator('code').allInnerTexts();
    expect(
      codes.some((c) => /^gs_(live|test|pk_live)_/.test(c)),
      'nenhuma chave antes da revisão',
    ).toBe(false);
    expect(errors).toEqual([]);
  });
});

test('com o cadastro desligado, /signup mostra "em breve" e o contato comercial', async ({ page }) => {
  // 10
  const db = createDb(seeded('E2E_DATABASE_URL'), { profile: 'job', applicationName: 'galaxie-e2e-signup' });
  const set = (value: 'on' | 'off') =>
    writeRuntimeSetting(db, { key: 'SIGNUP_ENABLED', value, valueType: 'enum', by: 'cli:e2e-signup' });
  try {
    await set('off');
    await page.goto('/signup');
    await expect(page.getByText('Cadastro em breve', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Falar com a equipe' })).toBeVisible();
    await expect(page.getByRole('link', { name: /@/ })).toBeVisible();
    await expect(page.getByLabel('E-mail de trabalho')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Criar conta' })).toHaveCount(0);
  } finally {
    await set('on');
    await closeDb(db);
  }
});
