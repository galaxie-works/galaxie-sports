import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_THEMES,
  albumTotals,
  buildAlbum,
  buildCollectionAlbum,
  textsFor,
  type GsAchievementCatalogEntry,
  type GsFanCard,
  type GsFanCollection,
} from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { createPreviewFetch } from './fixtures.js';
import {
  PREVIEW_ACHIEVEMENT_CATALOG,
  PREVIEW_FAN_CARDS,
  PREVIEW_FAN_COLLECTIONS,
  PREVIEW_FAN_TOKEN,
} from './fixtures-game.js';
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

describe('álbum por Coleção (#922)', () => {
  const keys = (cards: { cardKey: string }[]) => cards.map((c) => c.cardKey);

  it('cada Coleção com as suas Cartas; as de fora vão por família, sem repetir', () => {
    const { collections, loose } = buildCollectionAlbum(
      PREVIEW_FAN_COLLECTIONS,
      PREVIEW_ACHIEVEMENT_CATALOG,
      PREVIEW_FAN_CARDS,
    );
    expect(collections.map((g) => g.collection.collection_id)).toEqual([
      'preview.loyal',
      'preview.last_minute',
      'preview.oracle',
    ]);
    expect(keys(collections[0]!.cards)).toEqual([1, 2, 3, 4, 5].map((n) => `loyalty.watched.${n}`));
    // a Carta de Conquista desligada vira silhueta
    expect(keys(collections[2]!.cards)).toEqual(['predictions.correct.1', 'predictions.correct.2']);
    expect(collections[2]!.unavailable).toBe(1);
    const looseKeys = loose.flatMap((g) => keys(g.cards));
    expect(looseKeys).toContain('predictions.correct.3');
    expect(looseKeys).not.toContain('loyalty.watched.1');
    expect(looseKeys).not.toContain('predictions.correct.1');
  });

  it('o filtro vale dentro da Coleção; a silhueta não entra em "tenho"', () => {
    const owned = buildCollectionAlbum(
      PREVIEW_FAN_COLLECTIONS,
      PREVIEW_ACHIEVEMENT_CATALOG,
      PREVIEW_FAN_CARDS,
      {
        show: 'owned',
      },
    );
    expect(owned.collections.map((g) => [g.collection.collection_id, keys(g.cards), g.unavailable])).toEqual([
      ['preview.loyal', ['loyalty.watched.1', 'loyalty.watched.2', 'loyalty.watched.3'], 0],
      ['preview.last_minute', ['football.moments.stoppage_time_goal.1'], 0],
    ]);
    const missing = buildCollectionAlbum(
      PREVIEW_FAN_COLLECTIONS,
      PREVIEW_ACHIEVEMENT_CATALOG,
      PREVIEW_FAN_CARDS,
      { show: 'missing' },
    );
    expect(missing.collections.map((g) => g.collection.collection_id)).toEqual([
      'preview.loyal',
      'preview.oracle',
    ]);
    expect(missing.collections[1]!.unavailable).toBe(1);
  });

  it('Carta que o torcedor tem de Conquista desligada não vira silhueta', () => {
    const col: GsFanCollection = {
      ...PREVIEW_FAN_COLLECTIONS[2]!,
      cards: [{ card_key: 'x.off.1', rarity: 'common', owned: true, available: false }],
    };
    expect(buildCollectionAlbum([col], [], []).collections).toEqual([]);
  });
});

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

  it('agrupa por Coleção, com o progresso e o cosmético que destrava (#922)', async () => {
    renderAlbum();
    const loyal = await screen.findByRole('region', { name: 'Fiel de carteirinha' });
    expect(loyal.textContent).toContain('3 de 5');
    expect(loyal.textContent).toContain(`Ao completar: ${T.cosmeticKinds.frame} Arquibancada`);
    const done = screen.getByRole('region', { name: 'No último minuto' });
    expect(done.textContent).toContain(`Destravou: ${T.cosmeticKinds.title} Coração forte`);
    const oracle = screen.getByRole('region', { name: 'Vidente' });
    expect(oracle.textContent).toContain(T.paused);
    expect(screen.getAllByRole('img', { name: T.unavailable })).toHaveLength(1);
    // as Cartas fora de Coleção ficam juntas no fim
    const others = screen.getByRole('region', { name: T.otherCards });
    expect(others.textContent).toContain('Palpiteiro');
  });

  it('sem Coleções (API antiga ou falha), o álbum segue por família', async () => {
    const preview = createPreviewFetch();
    const noCollections: typeof preview = async (input, init) =>
      String(input).includes('/v1/fans/me/collections')
        ? new Response('{}', { status: 404 })
        : preview(input, init);
    renderAlbum({}, noCollections);
    await screen.findByText('4 de 16 Cartas');
    expect(screen.queryByRole('region', { name: 'Fiel de carteirinha' })).toBeNull();
    expect(screen.getByRole('region', { name: A.families.loyalty })).toBeTruthy();
  });
});
