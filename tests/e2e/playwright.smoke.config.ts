/**
 * Smoke pós-deploy na produção (cenário 9 do brief, docs/qa/README.md; #1326): o caminho que o cliente usa, de fora da
 * VPS (domínio público, borda, TLS, cache, `embed.js` no navegador), só com GET. Não sobe servidor nem banco: fala com as
 * URLs de `SMOKE_SITE_URL` e `SMOKE_API_URL`. Complementa o `infra/vps-telemetry/smoke.mjs`, que roda dentro dos
 * contêineres e continua sendo quem derruba o deploy.
 *
 * ```bash
 * SMOKE_SITE_URL=https://platform.galaxiesports.com SMOKE_API_URL=https://api.galaxiesports.com \
 *   pnpm --filter @galaxie/e2e-tests smoke
 * ```
 *
 * Opcionais: `SMOKE_API_IMAGE` e `SMOKE_DEMO_IMAGE` (a tag `in-<hash>` que o deploy publicou; sem elas, o teste só
 * confere que a API e a demo respondem a versão), `SMOKE_WIDGET_ID` e `SMOKE_WIDGET_KEY` (o widget de referência e a
 * chave publicável da Galaxie presa à origem do site; sem eles, o passo do widget desenhado fica de fora) e
 * `SMOKE_TIMINGS` (arquivo onde cada passo grava o tempo, para o resumo do job).
 */
import { defineConfig, devices } from '@playwright/test';

// na falha, o Playwright grava o snapshot ARIA da página (error-context.md), que leva o texto da chave do widget: desligado
process.env.PLAYWRIGHT_NO_COPY_PROMPT ??= '1';

const CI = Boolean(process.env.CI);
const site = process.env.SMOKE_SITE_URL ?? '';
/** Contra a demo da máquina (`http://localhost:…`), para conferir o próprio teste antes de ir para a produção. */
const loopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site.replace(/\/$/, ''));

export default defineConfig({
  testDir: './smoke',
  outputDir: './test-results/smoke',
  fullyParallel: true,
  forbidOnly: CI,
  // a produção é de verdade: uma falha de rede passageira não pode virar push no celular
  retries: 2,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: CI
    ? [['github'], ['list'], ['html', { open: 'never', outputFolder: 'playwright-report-smoke' }]]
    : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: site,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    // sem trace: ele guarda o HTML do portal e o cabeçalho da chave publicável do widget (vai ao artefato na falha)
    trace: 'off',
    screenshot: 'only-on-failure',
    // a página falsa do portal (`page.route`) não tem endereço e o Chromium a trata como rede pública: contra a demo da
    // máquina, o Local Network Access barraria o `embed.js` do localhost. Na produção, tudo é público e nada muda.
    ...(loopback ? { launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] } } : {}),
  },
  projects: [{ name: 'smoke' }],
});
