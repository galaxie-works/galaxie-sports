/**
 * Playwright do E2E (docs/qa/README.md). Roda pelo executor (`src/run.ts`), que cria o banco descartável e passa o
 * endereço dele e as chaves semeadas por variável de ambiente.
 *
 * Projetos:
 * - `setup`: login de verdade por código (Mailpit) do admin e do cliente de referência; grava as sessões em `.auth/`;
 * - `api`: chamadas HTTP à API com a chave semeada, sem navegador;
 * - `chromium`: os testes no navegador, com as sessões do `setup`;
 * - `visual-desktop` e `visual-mobile` (só com `E2E_VISUAL=1`): capturas comparadas com as referências de
 *   `visual/__screenshots__/`, que só o CI grava, na imagem oficial do Playwright (README › Teste visual).
 *
 * Servidores: a API (`apps/api/dist`) e a demo em build de produção (`next start`, `APP_ROLE` vazio = site e console
 * num processo só), nas portas do `src/env.ts`. Os dois precisam estar construídos antes (`pnpm build`, ou o passo de
 * build do job `e2e`). `E2E_REUSE_SERVERS=1` usa servidores que já estejam no ar nessas portas.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig, devices } from '@playwright/test';

import { ADMIN_EMAIL, API_PORT, API_URL, DEMO_PORT, DEMO_URL, SMTP_HOST, SMTP_PORT } from './src/env.ts';

// na falha, o Playwright grava o snapshot ARIA da página (error-context.md), com o texto das chaves gs_ das telas do
// cadastro, do staff e do console: desligado, como o trace e a captura nesses specs
process.env.PLAYWRIGHT_NO_COPY_PROMPT ??= '1';

const CI = Boolean(process.env.CI);
const root = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

/**
 * A demo carrega o `.env` da raiz no `next.config.ts` (só o que ainda não está no ambiente). Na máquina, esse `.env` tem
 * chaves de fornecedor, SMTP de verdade e o banco de desenvolvimento: tudo que parece segredo, endereço ou porta sai
 * vazio no ambiente dos servidores de teste, e o que o teste precisa é definido logo abaixo. No CI não há `.env`.
 */
function isolatedFromRootEnv(): Record<string, string> {
  const file = root('.env');
  if (!existsSync(file)) return {};
  const risky = /KEY|TOKEN|SECRET|PASSWORD|KEK|URL|SMTP|REVIEWER|STRIPE|PORT|HOST|GITHUB|BUCKET|S3_/;
  return Object.fromEntries(
    Object.keys(parseEnv(readFileSync(file, 'utf8')))
      .filter((key) => risky.test(key))
      .map((key) => [key, '']),
  );
}

const runId = process.env.E2E_RUN_ID ?? 'e2e-local';

/**
 * Teste visual (#1325). Fica de fora da execução comum: as referências dependem das fontes e do Chromium da imagem
 * oficial do Playwright, e o job `visual` do CI roda só ele, dentro dela, num banco só dele.
 */
const VISUAL = process.env.E2E_VISUAL === '1';
const visualProject = (name: string, viewport: { width: number; height: number }, mobile: boolean) => ({
  name,
  testDir: './visual',
  testMatch: /.*\.visual\.ts/,
  dependencies: ['setup'],
  use: {
    ...devices['Desktop Chrome'],
    viewport,
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    // trace e captura de falha ficam desligados: a página do cadastro e o widget mostram texto de chave
    trace: 'off' as const,
    screenshot: 'off' as const,
    // o fundo de estrelas do login e do cadastro (canvas) desenha um quadro parado, com o Math.random de semente fixa
    // do shot.ts: mesma imagem a cada execução, sem máscara cobrindo a página
    contextOptions: { reducedMotion: 'reduce' as const },
    // o portal do widget sai por `page.route` (página sem endereço): sem isto o Local Network Access barra o embed.js
    launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
  },
});
const databaseUrl = process.env.E2E_DATABASE_URL ?? '';

/** O que a API e a demo de teste nunca fazem: chamar fornecedor, YouTube ou LLM (nem gastar cota). */
const OFFLINE = {
  AI_STATUS: 'off',
  YOUTUBE_SEARCH: 'off',
  APISPORTS_KEY: '',
};

const sharedEnv = {
  ...isolatedFromRootEnv(),
  ...OFFLINE,
  NODE_ENV: 'production',
  LOG_LEVEL: process.env.E2E_SERVER_LOG_LEVEL ?? 'warn',
  DATABASE_URL: databaseUrl,
  REDIS_URL: process.env.REDIS_URL ?? '',
  // o Valkey pode ser compartilhado (o de desenvolvimento, na máquina): as chaves da execução ficam num prefixo só dela
  REDIS_KEY_PREFIX: `${runId}:`,
};

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  ...(CI ? { workers: 2 } : {}),
  timeout: 60_000,
  expect: {
    timeout: 10_000,
    // nunca mais frouxo que 2 % (#1325); a tolerância por pixel cobre o anti-aliasing
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.002,
      threshold: 0.2,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  // as referências não levam o sistema no nome: só o CI (Linux, imagem oficial) grava e compara
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{testFilePath}/{arg}{ext}',
  reporter: CI
    ? [['github'], ['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: DEMO_URL,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    { name: 'api', testMatch: /api\/.*\.spec\.ts/ },
    {
      name: 'chromium',
      testMatch: /ui\/.*\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'] },
    },
    ...(VISUAL
      ? [
          visualProject('visual-desktop', { width: 1440, height: 900 }, false),
          visualProject('visual-mobile', { width: 390, height: 844 }, true),
        ]
      : []),
  ],
  webServer: [
    {
      name: 'API',
      command: 'node dist/main.js',
      cwd: root('apps/api'),
      url: `${API_URL}/health`,
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...sharedEnv,
        API_PORT: String(API_PORT),
        API_PUBLIC_URL: API_URL,
        CORS_ORIGINS: DEMO_URL,
        // a base semântica da fixture ainda não passou por revisão editorial
        SEMANTIC_MIN_REVIEW_STATUS: 'draft',
        UPGRADE_URL_BASE: `${DEMO_URL}/client/plans`,
        // em produção a API não sobe sem ele (#2019); um por execução
        STREAM_TOKEN_SECRET: randomBytes(32).toString('hex'),
      },
    },
    {
      name: 'demo',
      command: `pnpm exec next start --port ${DEMO_PORT}`,
      cwd: root('apps/demo'),
      url: `${DEMO_URL}/api/version`,
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...sharedEnv,
        // vazio = `all`: site e console num processo só (lib/app-role.ts)
        APP_ROLE: '',
        PORT: String(DEMO_PORT),
        DEMO_DATABASE_URL: databaseUrl,
        DEMO_CACHE_FEED: 'off',
        DEMO_INTERNAL_URL: DEMO_URL,
        GALAXIE_API_URL: API_URL,
        GALAXIE_DEMO_KEY: process.env.E2E_DEMO_KEY ?? '',
        BETTER_AUTH_URL: DEMO_URL,
        BETTER_AUTH_SECRET: process.env.E2E_AUTH_SECRET ?? '',
        DEMO_ADMIN_EMAIL: ADMIN_EMAIL,
        DEMO_ADMIN_NAME: 'Admin E2E',
        // SMTP falso (Mailpit aceita qualquer usuário e senha); sem TLS na porta 1025
        SMTP_HOST,
        SMTP_PORT: String(SMTP_PORT),
        SMTP_USER: 'e2e',
        SMTP_PASSWORD: 'e2e',
        SMTP_FROM: 'Galaxie Sports E2E <no-reply@galaxie.test>',
      },
    },
  ],
});
