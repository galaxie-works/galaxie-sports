/**
 * Cenário 5 do brief (docs/qa/README.md), onda 1, #1319: a API montada (build de produção, sem navegador) aceita e
 * recusa como o contrato diz, com chave secreta e publicável, por módulo, esporte, mercado e estado do tenant.
 *
 * Não substitui os testes de integração da API: confere o servidor de verdade, com a configuração do build. Os códigos
 * esperados vêm do `ERROR_CODES` de `@galaxie/contracts` e os corpos são validados pelos schemas do OpenAPI.
 */
import { Competition, ERROR_CODES, Event, Problem, Team, type ErrorCode } from '@galaxie/contracts';
import { expect, test, type APIResponse } from '@playwright/test';

import { API_URL, DEMO_URL, seeded } from '../../src/env.ts';
import type { StateCase } from '../../src/seed.ts';
import type { SportsSeed } from '../../src/sports.ts';

// o trace guarda os cabeçalhos das chamadas, com o texto das chaves gs_: desligado neste arquivo, como nos specs de UI
test.use({ trace: 'off' });

const code = (value: ErrorCode): ErrorCode => {
  // falha aqui se o código sair do contrato (renomeado ou removido)
  expect(ERROR_CODES).toContain(value);
  return value;
};

const sports = () => JSON.parse(seeded('E2E_SPORTS')) as SportsSeed;
const stateKeys = () => JSON.parse(seeded('E2E_STATE_KEYS')) as Record<StateCase, string>;

const secret = (key: string) => ({ 'x-galaxie-key': key });
const publishable = (key: string, origin?: string) => ({
  'x-galaxie-publishable-key': key,
  ...(origin ? { origin } : {}),
});

/** Erro RFC 9457: `application/problem+json`, corpo no schema `Problem`, status e código esperados. */
async function expectProblem(res: APIResponse, status: number, expected: ErrorCode) {
  expect(res.status(), `esperava ${status} ${expected}, veio ${res.status()}: ${await res.text()}`).toBe(
    status,
  );
  expect(res.headers()['content-type']).toMatch(/^application\/problem\+json/);
  const body = Problem.parse(await res.json());
  expect(body.code).toBe(code(expected));
  expect(body.status).toBe(status);
  expect(body.type).toBeTruthy();
  expect(body.title).toBeTruthy();
  return body;
}

test.describe('serviço no ar', () => {
  test('GET /health e GET /version respondem 200', async ({ request }) => {
    const health = await request.get(`${API_URL}/health`);
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok' });
    const version = await request.get(`${API_URL}/version`);
    expect(version.status()).toBe(200);
    expect(await version.json()).toMatchObject({ service: 'api' });
  });
});

test.describe('chave secreta da marca de referência', () => {
  const headers = () => secret(seeded('E2E_API_KEY'));

  test('time, jogo e campeonato do seed respondem 200 no formato do OpenAPI', async ({ request }) => {
    const seed = sports();

    const team = await request.get(`${API_URL}/v1/teams/${seed.homeTeamId}`, { headers: headers() });
    expect(team.status()).toBe(200);
    expect(Team.parse(await team.json()).id).toBe(seed.homeTeamId);

    const event = await request.get(`${API_URL}/v1/events/${seed.eventId}`, { headers: headers() });
    expect(event.status()).toBe(200);
    expect(Event.parse(await event.json()).id).toBe(seed.eventId);

    const competition = await request.get(`${API_URL}/v1/competitions/${seed.competitionId}`, {
      headers: headers(),
    });
    expect(competition.status()).toBe(200);
    expect(Competition.parse(await competition.json()).id).toBe(seed.competitionId);
  });

  test('módulo fora do plano: 403 MODULE_NOT_IN_PLAN', async ({ request }) => {
    // odds só existe no enterprise; a marca de referência está no Fan Experience
    const res = await request.get(`${API_URL}/v1/events/${sports().eventId}/odds`, { headers: headers() });
    await expectProblem(res, 403, 'MODULE_NOT_IN_PLAN');
  });

  test('mercado fora do plano: 403 MARKET_NOT_IN_PLAN', async ({ request }) => {
    // o trial da marca de referência contratou só o Brasil
    const res = await request.get(`${API_URL}/v1/platforms?country=AR`, { headers: headers() });
    await expectProblem(res, 403, 'MARKET_NOT_IN_PLAN');
  });
});

test('esporte fora do plano: 403 MODULE_NOT_IN_PLAN', async ({ request }) => {
  const res = await request.get(`${API_URL}/v1/events?sport=basketball`, {
    headers: secret(seeded('E2E_FOOTBALL_ONLY_API_KEY')),
  });
  await expectProblem(res, 403, 'MODULE_NOT_IN_PLAN');
});

// #2000: a guarda de esportes vale também nas rotas de catálogo e nas de esporte fixo, antes do cache
for (const path of [
  '/v1/competitions?sport=basketball',
  '/v1/navigation?sport=basketball',
  '/v1/sports/formula-1/legends',
])
  test(`esporte fora do plano em ${path}: 403 MODULE_NOT_IN_PLAN`, async ({ request }) => {
    const res = await request.get(`${API_URL}${path}`, {
      headers: secret(seeded('E2E_FOOTBALL_ONLY_API_KEY')),
    });
    await expectProblem(res, 403, 'MODULE_NOT_IN_PLAN');
  });

test('a lista de esportes da chave só de futebol traz só o futebol (#2000)', async ({ request }) => {
  const res = await request.get(`${API_URL}/v1/sports`, {
    headers: secret(seeded('E2E_FOOTBALL_ONLY_API_KEY')),
  });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { data: { slug?: string; id?: string; key?: string }[] };
  const sports = body.data.map((s) => s.slug ?? s.key ?? s.id);
  expect(sports).toEqual(['football']);
});

test.describe('chave que não autentica: 401 INVALID_KEY', () => {
  const account = `${API_URL}/v1/account`;

  test('sem chave', async ({ request }) => {
    await expectProblem(await request.get(account), 401, 'INVALID_KEY');
  });

  test('chave malformada', async ({ request }) => {
    await expectProblem(
      await request.get(account, { headers: secret('gs_test_nao-e-uma-chave') }),
      401,
      'INVALID_KEY',
    );
  });

  test('chave revogada', async ({ request }) => {
    const res = await request.get(account, { headers: secret(seeded('E2E_REVOKED_API_KEY')) });
    await expectProblem(res, 401, 'INVALID_KEY');
  });

  test('chave de teste com o prefixo trocado para live', async ({ request }) => {
    const swapped = seeded('E2E_API_KEY').replace(/^gs_test_/, 'gs_live_');
    expect(swapped.startsWith('gs_live_')).toBe(true);
    await expectProblem(await request.get(account, { headers: secret(swapped) }), 401, 'INVALID_KEY');
  });
});

test.describe('chave publicável', () => {
  const key = () => seeded('E2E_PUBLISHABLE_KEY');

  test('em rota de backend: 403 PUBLISHABLE_KEY_NOT_ALLOWED', async ({ request }) => {
    const res = await request.get(`${API_URL}/v1/account`, { headers: publishable(key(), DEMO_URL) });
    await expectProblem(res, 403, 'PUBLISHABLE_KEY_NOT_ALLOWED');
  });

  test('de uma origem não permitida: 403 ORIGIN_NOT_ALLOWED', async ({ request }) => {
    const res = await request.get(`${API_URL}/v1/events/${sports().eventId}`, {
      headers: publishable(key(), 'http://localhost:9999'),
    });
    await expectProblem(res, 403, 'ORIGIN_NOT_ALLOWED');
  });

  test('da origem permitida: 200', async ({ request }) => {
    const res = await request.get(`${API_URL}/v1/events/${sports().eventId}`, {
      headers: publishable(key(), DEMO_URL),
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(Event.parse(await res.json()).id).toBe(sports().eventId);
  });
});

test.describe('estado do tenant', () => {
  const cases: { state: StateCase; status: number; code: ErrorCode | null; upgrade?: boolean }[] = [
    { state: 'pending_review', status: 401, code: 'TENANT_PENDING_REVIEW' },
    { state: 'rejected', status: 401, code: 'TENANT_REJECTED' },
    { state: 'trial_expired', status: 401, code: 'TRIAL_EXPIRED', upgrade: true },
    { state: 'suspended', status: 402, code: 'SUBSCRIPTION_SUSPENDED', upgrade: true },
    { state: 'cancelled', status: 401, code: 'TENANT_CANCELLED' },
    { state: 'past_due', status: 200, code: null },
  ];

  for (const c of cases) {
    test(`${c.state}: ${c.status}${c.code ? ` ${c.code}` : ''}`, async ({ request }) => {
      const res = await request.get(`${API_URL}/v1/teams/${sports().homeTeamId}`, {
        headers: secret(stateKeys()[c.state]),
      });
      if (!c.code) {
        expect(res.status(), await res.text()).toBe(200);
        return;
      }
      const body = await expectProblem(res, c.status, c.code);
      if (c.upgrade) expect(body.upgrade_url).toMatch(/^https?:\/\//);
      else expect(body.upgrade_url).toBeUndefined();
    });
  }
});
