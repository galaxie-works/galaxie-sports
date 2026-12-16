/**
 * Cenário 7 do brief (docs/qa/README.md), onda 1, #1320: as páginas de esporte (jogo, time, campeonato, home e agenda)
 * abrem e se ligam nos três idiomas, com os dados do seed (`src/sports.ts`).
 *
 * As páginas de esporte da demo pedem login (só `/about`, `/example`, o login e o cadastro são públicos sem sessão):
 * o teste navega como o cliente de referência, como um cliente vendo a demo. Só lê: nada muda nas rotas de futebol.
 *
 * O idioma vem do cookie `galaxie-idioma` (a URL não leva prefixo). O fuso do contexto é America/Sao_Paulo
 * (`playwright.config.ts`): os jogos do seed começam às 22:00 UTC, 19:00 no horário de Brasília.
 */
import { expect, test, type Page } from '@playwright/test';

import { CLIENT_STATE, DEMO_URL, seeded } from '../../src/env.ts';
import { SEED_AWAY_TEAM, SEED_COMPETITION, SEED_HOME_TEAM, type SportsSeed } from '../../src/sports.ts';

const LOCALES = ['pt-BR', 'en', 'es-AR'] as const;
type Locale = (typeof LOCALES)[number];

/** Textos das páginas nos três idiomas (apps/demo/src/lib/i18n/messages). */
const TEXT: Record<
  Locale,
  {
    versus: string;
    finished: string;
    scheduled: string;
    halftime: string;
    goal: string;
    stats: string;
    possession: string;
    nextMatch: string;
    standings: string;
    watch: string;
  }
> = {
  'pt-BR': {
    versus: 'x',
    finished: 'Encerrado',
    scheduled: 'Agendado',
    halftime: 'Intervalo 1–0',
    goal: 'Gol',
    stats: 'Estatísticas',
    possession: 'Posse de bola',
    nextMatch: 'Próximo jogo',
    standings: 'Classificação',
    watch: 'Onde assistir',
  },
  en: {
    versus: 'vs',
    finished: 'Finished',
    scheduled: 'Scheduled',
    halftime: 'Half-time 1–0',
    goal: 'Goal',
    stats: 'Stats',
    possession: 'Possession',
    nextMatch: 'Next match',
    standings: 'Standings',
    watch: 'Where to watch',
  },
  'es-AR': {
    versus: 'vs.',
    finished: 'Finalizado',
    scheduled: 'Programado',
    halftime: 'Entretiempo 1–0',
    goal: 'Gol',
    stats: 'Estadísticas',
    possession: 'Posesión',
    nextMatch: 'Próximo partido',
    standings: 'Tabla',
    watch: 'Dónde ver',
  },
};

/**
 * O que só existe no app logado e na operação (a mesma lista do `infra/vps-telemetry/smoke.mjs`): fornecedor de dados,
 * provedores de IA, chaves de flag do painel e endereços da rede interna. `localhost` fica de fora: no teste a demo e a
 * API rodam nele de propósito.
 */
const INTERNAL_TERMS = [
  /api-?sports/i,
  /api-football/i,
  /openai/i,
  /anthropic/i,
  /gemini/i,
  /(?<![\w-])[A-Z][A-Z0-9]+(?:_[A-Z0-9]{2,})+(?![\w-])/,
  /192\.168\.|\bapi:8080\b/,
];

const sports = () => JSON.parse(seeded('E2E_SPORTS')) as SportsSeed;

/**
 * Hora do jogo de amanhã como a página mostra: o seed marca às 22:00 UTC, 19:00 em America/Sao_Paulo (sem horário de
 * verão desde 2019); o inglês usa 12 horas.
 */
const KICKOFF_TIME: Record<Locale, string> = { 'pt-BR': '19:00', en: '7:00 PM', 'es-AR': '19:00' };

/**
 * Dia da semana do jogo agendado do seed (amanhã, 22:00 UTC) no fuso do contexto (UTC−3 nos três idiomas): calculado
 * da data do seed, nunca fixo (um dia da semana escrito no teste só passa num dia em cada sete).
 */
const kickoffWeekday = (locale: Locale, startsAt: string) =>
  new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'America/Sao_Paulo' }).format(
    new Date(startsAt),
  );

/** Erros de console e exceções da página; conferidos no fim de cada teste. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return errors;
}

/** O texto visível da página não traz termo interno. */
async function expectNoInternalTerms(page: Page) {
  const text = await page.locator('body').innerText();
  for (const re of INTERNAL_TERMS) expect(text, `${page.url()} mostra ${re}`).not.toMatch(re);
}

test.use({ storageState: CLIENT_STATE });

for (const locale of LOCALES) {
  test.describe(locale, () => {
    const t = TEXT[locale];

    test.beforeEach(async ({ context }) => {
      await context.addCookies([{ name: 'galaxie-idioma', value: locale, url: DEMO_URL }]);
    });

    test('jogo encerrado → time → campeonato, ligados pelos links', async ({ page }) => {
      const errors = watchErrors(page);
      const seed = sports();

      // 1. jogo encerrado: título, placar, lances e estatísticas
      await page.goto(`/events/${seed.finishedEventId}`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `${SEED_HOME_TEAM} ${t.versus} ${SEED_AWAY_TEAM}`,
      );
      const main = page.locator('main');
      await expect(main.getByText(t.finished).first()).toBeVisible();
      await expect(main.getByText('2–1').first()).toBeVisible();
      await expect(main.getByText(t.halftime)).toBeVisible();
      // os três gols do seed no minuto a minuto
      for (const minute of ["23'", "58'", "81'"])
        await expect(main.getByText(minute, { exact: true })).toBeVisible();
      await expect(main.getByText(t.goal, { exact: true })).toHaveCount(3);
      await page.getByRole('tab', { name: t.stats }).click();
      const stats = page.getByRole('tabpanel');
      await expect(stats.getByText(t.possession)).toBeVisible();
      await expect(stats.getByText('55%')).toBeVisible();
      await expectNoInternalTerms(page);

      // 2. link do time mandante: nome, escudo (ou as iniciais) e o próximo jogo
      await main.getByRole('link', { name: SEED_HOME_TEAM }).first().click();
      await page.waitForURL(`**/teams/${seed.homeTeamId}`);
      // o cabeçalho do app repete o nome da página: o primeiro h1 é o da página
      await expect(page.getByRole('heading', { level: 1, name: SEED_HOME_TEAM }).first()).toBeVisible();
      await expect(page.getByText(t.nextMatch)).toBeVisible();
      await expect(
        page
          .locator('main')
          .getByRole('link', { name: new RegExp(SEED_AWAY_TEAM) })
          .first(),
      ).toBeVisible();
      await expectNoInternalTerms(page);

      // 3. link do campeonato (campanha do time): a página do campeonato abre
      await page
        .locator('main')
        .getByRole('link', { name: new RegExp(SEED_COMPETITION) })
        .first()
        .click();
      await page.waitForURL(/\/competitions\/liga-e2e/);
      await expect(page.getByRole('heading', { level: 1, name: SEED_COMPETITION }).first()).toBeVisible();
      await expect(page.getByRole('tab', { name: t.standings })).toBeVisible();
      await expectNoInternalTerms(page);

      expect(errors).toEqual([]);
    });

    // A aba ativa não casa com nenhuma aba (`standings`/`matches` contra `classificacao`/`jogos`) e a tabela não aparece:
    // #1645. Liga quando a correção entrar.
    test.fixme('o campeonato mostra a tabela da temporada', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(`/competitions/liga-e2e?season=${sports().seasonYear}`);
      await expect(page.getByRole('tab', { name: t.standings })).toHaveAttribute('aria-selected', 'true');
      const table = page.getByRole('table').first();
      await expect(table.getByText(SEED_HOME_TEAM)).toBeVisible();
      await expect(table.getByText(SEED_AWAY_TEAM)).toBeVisible();
      expect(errors).toEqual([]);
    });

    test('jogo agendado mostra data e hora no fuso do contexto', async ({ page }) => {
      const errors = watchErrors(page);
      const seed = sports();
      await page.goto(`/events/${seed.eventId}`);
      const main = page.locator('main');
      await expect(main.getByText(t.scheduled).first()).toBeVisible();
      const when = main.getByText(new RegExp(kickoffWeekday(locale, seed.eventStartsAt), 'i')).first();
      await expect(when).toBeVisible();
      await expect(when).toContainText(KICKOFF_TIME[locale]);
      expect(new Date(seed.eventStartsAt).getUTCHours()).toBe(22);
      await expectNoInternalTerms(page);
      expect(errors).toEqual([]);
    });

    test('onde assistir sem pesquisa de direitos para o jogo não oferece aba de país (#2148)', async ({
      page,
    }) => {
      const errors = watchErrors(page);
      const seed = sports();
      // o jogo do seed não tem direitos em mercado nenhum: antes saíam as abas de todos os países
      await page.goto(`/events/${seed.eventId}`);
      await expect(page.locator('main').getByText(t.scheduled).first()).toBeVisible();
      // o card aparece (a contagem zero abaixo não pode vir de um card que sumiu)
      await expect(page.locator('main').getByText(t.watch, { exact: true }).first()).toBeVisible();
      await expect(page.locator(`main a[href^="/events/${seed.eventId}?"][href*="country="]`)).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test('a home e a agenda abrem e listam o jogo do seed', async ({ page }) => {
      const errors = watchErrors(page);
      const seed = sports();
      for (const path of ['/', '/schedule']) {
        await page.goto(path);
        await expect(page.locator('main')).toBeVisible();
        await expectNoInternalTerms(page);
      }
      // a agenda lista o jogo de amanhã, com link para ele
      await expect(page.locator(`main a[href="/events/${seed.eventId}"]`).first()).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}

test('rota antiga em português leva à rota em inglês com 301', async ({ request }) => {
  const seed = sports();
  for (const [from, to] of [
    [`/times/${seed.homeTeamId}`, `/teams/${seed.homeTeamId}`],
    [`/eventos/${seed.eventId}`, `/events/${seed.eventId}`],
    ['/competicoes/liga-e2e', '/competitions/liga-e2e'],
  ] as const) {
    const res = await request.get(`${DEMO_URL}${from}`, { maxRedirects: 0 });
    expect(res.status(), from).toBe(301);
    expect(new URL(res.headers()['location'] ?? '', DEMO_URL).pathname).toBe(to);
  }
});

// A demo não tem página de "não encontrado" própria: entidade inexistente cai na página padrão do Next, em inglês,
// e responde 200 (o notFound() chega depois do começo do streaming). Achado registrado no #1646; o teste liga
// quando a correção entrar.
test.fixme('entidade inexistente responde 404 com a página de não encontrado no idioma certo', async ({
  page,
}) => {
  const res = await page.goto('/teams/00000000-0000-7000-8000-000000000000');
  expect(res?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
});
