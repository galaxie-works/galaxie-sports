import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_THEMES, maxAgeMs, pollDelayMs, queryRetryMs } from './core/model.js';
import { GalaxieWidgetProvider, useGalaxieQuery } from './core/react.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('polling dos widgets (#2178, #2187)', () => {
  it('pollDelayMs: adianta até 15% (no máximo 30 s) e nunca fica abaixo do max-age', () => {
    expect(pollDelayMs(null)).toBeNull();
    expect(pollDelayMs(30_000, null, () => 0)).toBe(30_000);
    expect(pollDelayMs(30_000, null, () => 1)).toBe(25_500);
    expect(pollDelayMs(120 * 60_000, null, () => 1)).toBe(120 * 60_000 - 30_000);
    expect(pollDelayMs(30_000, 60_000, () => 0)).toBe(60_000);
    // o jitter nunca cai abaixo do max-age (a leitura sairia do cache com o mesmo dado)
    expect(pollDelayMs(10_000, 10_000, () => 1)).toBe(10_000);
    expect(pollDelayMs(30_000, 10_000, () => 1)).toBe(25_500);
  });

  it('queryRetryMs: 5 s dobrando até 5 min, entre a metade e o cheio, Retry-After como mínimo', () => {
    expect(queryRetryMs(1, null, () => 1)).toBe(5_000);
    expect(queryRetryMs(1, null, () => 0)).toBe(2_500);
    expect(queryRetryMs(3, null, () => 1)).toBe(20_000);
    expect(queryRetryMs(20, null, () => 1)).toBe(5 * 60_000);
    expect(queryRetryMs(1, '120', () => 1)).toBe(120_000);
    expect(queryRetryMs(1, '3600', () => 1)).toBe(3_600_000); // cota diária: o servidor manda
    expect(queryRetryMs(1, 'Wed, 21 Oct 2026 07:28:00 GMT', () => 1)).toBe(5_000);
  });

  it('maxAgeMs lê o Cache-Control', () => {
    expect(maxAgeMs('public, max-age=15, stale-while-revalidate=30')).toBe(15_000);
    expect(maxAgeMs('no-store')).toBeNull();
    expect(maxAgeMs(null)).toBeNull();
    expect(maxAgeMs('s-maxage=60')).toBeNull();
  });

  function Probe({ id }: { id: string }) {
    const q = useGalaxieQuery<{ v: number }>('/v1/events/e1', {}, () => 30_000);
    return <p data-testid={id}>{q.data ? `v${q.data.v}` : q.error ? `erro ${q.error.status}` : '…'}</p>;
  }

  const tree = (fetchImpl: typeof fetch, ids: string[]) => (
    <GalaxieWidgetProvider
      baseUrl="https://api.exemplo.test"
      publishableKey="pk_test_exemplo"
      theme={DEFAULT_THEMES.dark}
      locale="pt-BR"
      market="BR"
      timeZone="America/Sao_Paulo"
      fetch={fetchImpl}
    >
      {ids.map((id) => (
        <Probe key={id} id={id} />
      ))}
    </GalaxieWidgetProvider>
  );

  const json = (body: unknown, init: ResponseInit = {}) =>
    new Response(JSON.stringify(body), {
      ...init,
      headers: { 'content-type': 'application/json', ...init.headers },
    });

  it('três widgets da mesma URL ao mesmo tempo fazem um GET só', async () => {
    const fetchImpl = vi.fn(async () => json({ v: 1 }));
    render(tree(fetchImpl as typeof fetch, ['a', 'b', 'c']));
    expect(await screen.findByTestId('c')).toBeTruthy();
    await screen.findAllByText('v1');
    expect(screen.getAllByText('v1')).toHaveLength(3);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('erro no primeiro carregamento tenta de novo sozinho, com recuo; 404 não insiste', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    const flaky = vi.fn(async () =>
      ++calls === 1 ? json({ title: 'Unavailable' }, { status: 503 }) : json({ v: 2 }),
    );
    render(tree(flaky as typeof fetch, ['a']));
    expect(await screen.findByText('erro 503')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText('v2')).toBeTruthy();
    expect(flaky).toHaveBeenCalledTimes(2);

    cleanup();
    const missing = vi.fn(async () => json({ title: 'Not found' }, { status: 404 }));
    render(tree(missing as typeof fetch, ['b']));
    expect(await screen.findByText('erro 404')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(missing).toHaveBeenCalledTimes(1);
  });

  it('com o placar na tela, um 403 passageiro não para o polling; 200 sem JSON é erro', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Sem sorteio: com jitter máximo (poll em 25,5 s) e retry mínimo (2,5 s), o retry
    // do 403 cairia dentro dos 30 s e o teste contaria 3 chamadas em vez de 2.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let calls = 0;
    const edge = vi.fn(async () =>
      ++calls === 2 ? json({ title: 'Forbidden' }, { status: 403 }) : json({ v: calls }),
    );
    render(tree(edge as typeof fetch, ['a']));
    expect(await screen.findByText('v1')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(edge).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText('v3')).toBeTruthy();

    cleanup();
    const html = vi.fn(async () => new Response('<!doctype html><p>app</p>', { status: 200 }));
    render(tree(html as typeof fetch, ['b']));
    expect(await screen.findByText('erro 200')).toBeTruthy();
  });
});
