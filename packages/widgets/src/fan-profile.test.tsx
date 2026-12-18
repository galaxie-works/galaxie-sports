import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_THEMES, moveShowcase, showcaseChoices, textsFor } from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { createPreviewFetch } from './fixtures.js';
import {
  PREVIEW_ACHIEVEMENT_CATALOG,
  PREVIEW_FAN_ACHIEVEMENTS,
  PREVIEW_FAN_COLLECTIONS,
  PREVIEW_FAN_TOKEN,
} from './fixtures-game.js';
import { AchievementShelf, type AchievementShelfProps } from './widgets/achievement-shelf.js';

afterEach(cleanup);

const A = textsFor('pt-BR').achievements;
const P = A.profile;
const K = textsFor('pt-BR').album.cosmeticKinds;

const notice = () => document.querySelector('[data-gs-profile-status]')?.textContent;

type Call = { path: string; method: string; body: unknown };

function renderProfile(props: AchievementShelfProps = { view: 'profile' }, fail = false) {
  const preview = createPreviewFetch();
  const calls: Call[] = [];
  const fetchImpl: typeof preview = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      calls.push({ path: url.pathname, method, body: JSON.parse(String(init?.body)) });
      if (fail) return new Response('{"title":"Conflict"}', { status: 409 });
    }
    return preview(input, init);
  };
  render(
    <GalaxieWidgetProvider
      baseUrl="https://api.test"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      fetch={fetchImpl}
      fanToken={PREVIEW_FAN_TOKEN}
    >
      <AchievementShelf {...props} />
    </GalaxieWidgetProvider>,
  );
  return calls;
}

describe('Vitrine (contas)', () => {
  it('oferece as Conquistas com Degrau e as Coleções completas que ainda não estão nela', () => {
    const choices = showcaseChoices(
      PREVIEW_ACHIEVEMENT_CATALOG,
      PREVIEW_FAN_ACHIEVEMENTS,
      PREVIEW_FAN_COLLECTIONS,
      ['achievement:loyalty.watched'],
    );
    expect(choices.map((c) => c.ref)).toEqual([
      'achievement:football.moments.stoppage_time_goal',
      'collection:preview.last_minute',
      'achievement:predictions.correct',
    ]);
    // Conquista sem Degrau (Explorador) e Coleção pela metade não entram
    expect(choices.some((c) => c.ref.includes('explorer') || c.ref.includes('preview.loyal'))).toBe(false);
  });

  it('troca de lugar com a vizinha e ignora a ponta', () => {
    expect(moveShowcase(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveShowcase(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });
});

describe('<AchievementShelf> aba Perfil (#922)', () => {
  it('as três abas aparecem e o Perfil abre pela aba', async () => {
    renderProfile({});
    fireEvent.click(await screen.findByRole('button', { name: A.tabProfile }));
    expect(await screen.findByRole('region', { name: P.cosmeticsTitle })).toBeTruthy();
  });

  it('equipa só o que destravou e mostra como destravar o resto', async () => {
    const calls = renderProfile();
    const frames = await screen.findByRole('radiogroup', { name: K.frame });
    expect(within(frames).getByRole('radio', { name: 'Prata' }).getAttribute('aria-checked')).toBe('true');
    const locked = within(frames).getByRole('radio', { name: 'Arquibancada' });
    expect(locked.getAttribute('aria-disabled')).toBe('true');
    expect((locked as HTMLButtonElement).disabled).toBe(false); // focável: a dica chega ao teclado
    fireEvent.click(locked);
    expect(locked.getAttribute('title')).toBe('Destrava ao completar a Coleção Fiel de carteirinha');

    const titles = screen.getByRole('radiogroup', { name: K.title });
    fireEvent.click(within(titles).getByRole('radio', { name: 'Coração forte' }));
    await waitFor(() =>
      expect(within(titles).getByRole('radio', { name: 'Coração forte' }).getAttribute('aria-checked')).toBe(
        'true',
      ),
    );
    expect(calls).toEqual([
      { path: '/v1/fans/me/profile/cosmetics', method: 'PUT', body: { title: 'title.preview_last_minute' } },
    ]);
    expect(notice()).toBe(P.saved);

    fireEvent.click(within(frames).getByRole('radio', { name: P.none }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.body).toEqual({ frame: null });
  });

  it('arruma a Vitrine: sobe, tira, adiciona e salva na ordem', async () => {
    const calls = renderProfile();
    const showcase = await screen.findByRole('region', { name: P.showcaseTitle });
    expect(showcase.textContent).toContain('3 de 4 espaços (Nível 3)');
    expect(showcase.textContent).toContain(P.showcaseAuto);
    const order = () =>
      [...showcase.querySelectorAll('[data-gs-piece]')].map((li) => li.getAttribute('data-gs-piece'));
    expect(order()).toEqual([
      'collection:preview.last_minute',
      'achievement:football.moments.stoppage_time_goal',
      'achievement:loyalty.watched',
    ]);
    fireEvent.click(within(showcase).getByRole('button', { name: `${P.up}: Fiel` }));
    fireEvent.click(within(showcase).getByRole('button', { name: `${P.remove}: Gol nos acréscimos` }));
    fireEvent.change(within(showcase).getByRole('combobox', { name: P.addLabel }), {
      target: { value: 'achievement:predictions.correct' },
    });
    fireEvent.click(within(showcase).getByRole('button', { name: P.add }));
    fireEvent.click(within(showcase).getByRole('button', { name: P.save }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      path: '/v1/fans/me/profile/showcase',
      method: 'PUT',
      body: {
        showcase: [
          'collection:preview.last_minute',
          'achievement:loyalty.watched',
          'achievement:predictions.correct',
        ],
      },
    });
    // arrumada, ganha o botão de voltar às mais recentes, que manda null
    fireEvent.click(await within(showcase).findByRole('button', { name: P.reset }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.body).toEqual({ showcase: null });
  });

  it('falha ao salvar avisa e mantém o que estava', async () => {
    renderProfile({ view: 'profile' }, true);
    const titles = await screen.findByRole('radiogroup', { name: K.title });
    fireEvent.click(within(titles).getByRole('radio', { name: 'Coração forte' }));
    await waitFor(() => expect(notice()).toBe(P.error));
    expect(within(titles).getByRole('radio', { name: P.none }).getAttribute('aria-checked')).toBe('true');
  });
});
