import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_THEMES,
  albumTotals,
  buildAlbum,
  textsFor,
  type GsAchievementCatalogEntry,
  type GsFanCard,
} from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { createPreviewFetch } from './fixtures.js';
import { PREVIEW_FAN_TOKEN } from './fixtures-game.js';
import { CardAlbum } from './widgets/card-album.js';

afterEach(cleanup);

const T = textsFor('pt-BR').album;
const A = textsFor('pt-BR').achievements;

const entry = (id: string, family: string, keys: (string | null)[]): GsAchievementCatalogEntry => ({
  id,
  sport: null,
  category: 'participation',
  family,
  stepped: keys.length > 1,
  seasonal: false,
  name: { pt: id },
  description: {},
  steps: keys.map((card_key, i) => ({ step: i + 1, threshold: (i + 1) * 5, card_key })),
});
const card = (card_key: string, granted_at: string, season = 'all'): GsFanCard => ({
  card_key,
  achievement_id: card_key.split('.').slice(0, -1).join('.'),
  season,
  step: Number(card_key.split('.').at(-1)),
  granted_at,
});

describe('álbum (contas)', () => {
  const catalog = [
    entry('b.loyal', 'loyalty', ['b.loyal.1', 'b.loyal.2', null]),
    entry('a.moment', 'moments', ['a.moment.1']),
    entry('z.new', 'zzz', ['z.new.1']),
  ];
  const mine = [
    card('b.loyal.1', '2026-09-01T00:00:00Z'),
    card('b.loyal.1', '2026-08-01T00:00:00Z', '2026'),
    card('a.moment.1', '2026-10-01T00:00:00Z'),
    card('fora.do.catalogo.1', '2026-10-01T00:00:00Z'),
  ];

  it('agrupa pela família, conta cópias e guarda a primeira vez', () => {
    const groups = buildAlbum(catalog, mine);
    expect(groups.map((g) => g.family)).toEqual(['loyalty', 'moments', 'zzz']);
    expect(groups[0]!.cards.map((c) => [c.cardKey, c.copies, c.firstAt])).toEqual([
      ['b.loyal.1', 2, '2026-08-01T00:00:00Z'],
      ['b.loyal.2', 0, null],
    ]);
    expect(groups[0]!.owned).toBe(1);
  });

  it('filtra o que tem e o que falta, e o total ignora Carta fora do Catálogo', () => {
    expect(
      buildAlbum(catalog, mine, { show: 'owned' }).flatMap((g) => g.cards.map((c) => c.cardKey)),
    ).toEqual(['b.loyal.1', 'a.moment.1']);
    expect(buildAlbum(catalog, mine, { show: 'missing' }).map((g) => g.family)).toEqual(['loyalty', 'zzz']);
    expect(albumTotals(catalog, mine)).toEqual({ owned: 2, total: 4 });
  });

  it('leva a arte da Carta que o torcedor tem (#1838); a que falta fica sem arte', () => {
    const art = {
      png: 'https://cdn/a.png',
      webp_600: 'https://cdn/a.600.webp',
      webp_300: null,
      webp_120: null,
    };
    const groups = buildAlbum(catalog, [{ ...card('b.loyal.1', '2026-09-01T00:00:00Z'), art }]);
    expect(groups[0]!.cards.map((c) => [c.cardKey, c.art])).toEqual([
      ['b.loyal.1', art],
      ['b.loyal.2', null],
    ]);
  });
});

function renderAlbum(props: Parameters<typeof CardAlbum>[0] = {}, fetch = createPreviewFetch()) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.test"
      publishableKey="pk_test"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      fetch={fetch}
      fanToken={PREVIEW_FAN_TOKEN}
    >
      <CardAlbum {...props} />
    </GalaxieWidgetProvider>,
  );
}

describe('<CardAlbum>', () => {
  it('sem torcedor, pede para entrar', async () => {
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.test"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={createPreviewFetch()}
      >
        <CardAlbum />
      </GalaxieWidgetProvider>,
    );
    expect(await screen.findByText(textsFor('pt-BR').fan.signIn)).toBeTruthy();
  });

  it('mostra as que tem e as que faltam, com cópias e como ganhar', async () => {
    renderAlbum();
    expect(await screen.findByText('4 de 16 Cartas')).toBeTruthy();
    const owned = screen.getByRole('button', { name: `Fiel, ${A.steps.bronze}, x2` });
    expect(owned.textContent).toContain('x2');
    const missing = screen.getByRole('button', { name: `Fiel, ${A.steps.platinum}, ${T.missing}` });
    fireEvent.click(missing);
    expect(await screen.findByText(`${A.steps.platinum} de Fiel: 38`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T.close }));
    expect(
      await screen.findByRole('button', { name: `Fiel, ${A.steps.platinum}, ${T.missing}` }),
    ).toBeTruthy();
  });

  it('o filtro mostra só as que faltam', async () => {
    renderAlbum({ show: 'missing' });
    await screen.findByText('4 de 16 Cartas');
    expect(screen.queryByRole('button', { name: `Fiel, ${A.steps.bronze}, x2` })).toBeNull();
    // abrir uma Carta e trocar o filtro fecha o detalhe (não volta sozinho depois)
    fireEvent.click(screen.getByRole('button', { name: `Fiel, ${A.steps.platinum}, ${T.missing}` }));
    expect(await screen.findByRole('button', { name: T.close })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T.filters.all }));
    expect(screen.queryByRole('button', { name: T.close })).toBeNull();
    expect(screen.getByRole('button', { name: `Fiel, ${A.steps.bronze}, x2` })).toBeTruthy();
  });

  it('Carta com arte mostra a imagem no quadro e no detalhe; sem arte, o placeholder (#1838)', async () => {
    const preview = createPreviewFetch();
    const withArt: typeof preview = async (input, init) => {
      const res = await preview(input, init);
      if (!String(input).includes('/v1/fans/me/cards')) return res;
      const body = (await res.json()) as { data: { cards: GsFanCard[] } };
      body.data.cards = body.data.cards.map((c) =>
        c.card_key === 'loyalty.watched.1'
          ? {
              ...c,
              rarity: 'rare',
              art: {
                png: 'https://cdn.test/c.png',
                webp_600: 'https://cdn.test/c.600.webp',
                webp_300: 'https://cdn.test/c.300.webp',
                webp_120: 'https://cdn.test/c.120.webp',
              },
            }
          : c,
      );
      return new Response(JSON.stringify(body), { status: 200, headers: res.headers });
    };
    const { container } = renderAlbum({}, withArt);
    const tile = await screen.findByRole('button', { name: `Fiel, ${A.steps.bronze}, Rara, x2` });
    const img = tile.querySelector('img.gs-album-art')!;
    expect(img.getAttribute('src')).toBe('https://cdn.test/c.300.webp');
    expect(img.getAttribute('srcset')).toContain('https://cdn.test/c.120.webp 120w');
    expect(img.getAttribute('alt')).toBe('');
    expect(tile.hasAttribute('data-art')).toBe(true);
    // a que não tem arte continua com o placeholder
    expect(container.querySelectorAll('img.gs-album-art')).toHaveLength(1);
    // moldura vetor da raridade por cima da arte (#1822), decorativa
    expect(tile.getAttribute('data-frame')).toBe('rare');
    const frame = tile.querySelector('svg.gs-card-frame')!;
    expect(frame.getAttribute('data-rarity')).toBe('rare');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('svg.gs-card-frame')).toHaveLength(1);
    fireEvent.click(tile);
    const detail = await screen.findByRole('region', { name: 'Fiel' });
    expect(detail.querySelector('img.gs-album-detail-art')).toBeTruthy();
    expect(detail.querySelector('.gs-album-detail-card[data-frame="rare"] svg.gs-card-frame')).toBeTruthy();
  });
});
