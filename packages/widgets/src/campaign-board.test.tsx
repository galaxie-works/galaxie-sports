import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_THEMES,
  englishOrdinal,
  ordinal,
  prizeWhen,
  sortCampaigns,
  textsFor,
  type GsCampaign,
  type GsCampaignPrize,
} from './core/model.js';
import { GalaxieWidgetProvider } from './core/react.js';
import { createPreviewFetch } from './fixtures.js';
import { PREVIEW_FAN, PREVIEW_FAN_TOKEN } from './fixtures-game.js';
import { CampaignBoard } from './widgets/campaign-board.js';

afterEach(cleanup);

const T = textsFor('pt-BR').campaigns;

const campaign = (id: string, status: GsCampaign['status'], ends: string): GsCampaign => ({
  id,
  status,
  basis: 'achievements',
  period: null,
  starts_at: '2026-01-01T00:00:00Z',
  ends_at: ends,
  title: { pt: id },
  description: {},
  currency: 'BRL',
  sponsor_id: null,
  prizes: [],
});
const prize = (p: Partial<GsCampaignPrize>): GsCampaignPrize => ({
  id: 'p',
  kind: 'badge',
  name: { pt: 'Selo' },
  description: {},
  unit_value: null,
  trigger: 'rank',
  rank_from: null,
  rank_to: null,
  level: null,
  achievement_id: null,
  step: null,
  quantity: null,
  ...p,
});

describe('Campanhas (contas)', () => {
  it('abertas primeiro (a que termina antes no topo), depois as encerradas (a mais recente no topo)', () => {
    const list = [
      campaign('fechada-velha', 'closed', '2026-03-01T00:00:00Z'),
      campaign('aberta-tarde', 'published', '2026-12-31T00:00:00Z'),
      campaign('fechada-nova', 'closed', '2026-06-01T00:00:00Z'),
      campaign('aberta-cedo', 'published', '2026-12-10T00:00:00Z'),
    ];
    expect(sortCampaigns(list).map((c) => c.id)).toEqual([
      'aberta-cedo',
      'aberta-tarde',
      'fechada-nova',
      'fechada-velha',
    ]);
    expect(sortCampaigns(list, { showClosed: false }).map((c) => c.id)).toEqual([
      'aberta-cedo',
      'aberta-tarde',
    ]);
  });

  it('diz quando o Prêmio sai, em cada idioma', () => {
    const pt = textsFor('pt-BR');
    const en = textsFor('en');
    expect(prizeWhen(prize({ rank_from: 1, rank_to: 1 }), pt, '')).toBe('1º lugar');
    expect(prizeWhen(prize({ rank_from: 2, rank_to: 5 }), pt, '')).toBe('2º ao 5º lugar');
    expect(prizeWhen(prize({ rank_from: 2, rank_to: 3 }), en, '')).toBe('2nd to 3rd place');
    expect(prizeWhen(prize({ trigger: 'level', level: 4 }), pt, '')).toBe('Ao chegar ao Nível 4');
    expect(
      prizeWhen(prize({ trigger: 'achievement_step', achievement_id: 'x', step: 3 }), pt, 'Palpiteiro'),
    ).toBe(`${pt.achievements.steps.gold} de Palpiteiro`);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 111].map(englishOrdinal)).toEqual([
      'st',
      'nd',
      'rd',
      'th',
      'th',
      'th',
      'th',
      'st',
      'nd',
      'th',
    ]);
  });
});

/** A prévia, com o torcedor de exemplo trocado por um de 13 a 17 anos. */
function minorFetch(): typeof fetch {
  const preview = createPreviewFetch();
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.pathname.replace(/\/+$/, '').endsWith('/v1/fans/me'))
      return new Response(JSON.stringify({ data: { ...PREVIEW_FAN, age_band: '13_17' } }), {
        headers: { 'content-type': 'application/json' },
      });
    return preview(input, init);
  };
}

function renderBoard(props: Parameters<typeof CampaignBoard>[0] = {}, fetchImpl = createPreviewFetch()) {
  return render(
    <GalaxieWidgetProvider
      baseUrl="https://api.test"
      publishableKey="pk_test"
      theme={DEFAULT_THEMES.light}
      locale="pt-BR"
      fetch={fetchImpl}
      fanToken={PREVIEW_FAN_TOKEN}
    >
      <CampaignBoard {...props} />
    </GalaxieWidgetProvider>,
  );
}

describe('<CampaignBoard>', () => {
  it('sem torcedor, pede para entrar', async () => {
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.test"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={createPreviewFetch()}
      >
        <CampaignBoard />
      </GalaxieWidgetProvider>,
    );
    expect(await screen.findByText(textsFor('pt-BR').fan.signIn)).toBeTruthy();
  });

  it('mostra as Campanhas com os Prêmios e abre o regulamento', async () => {
    renderBoard();
    expect(await screen.findByText('Craque do Palpite de Dezembro')).toBeTruthy();
    expect(screen.getByText('Palpiteiro de Ouro')).toBeTruthy();
    expect(screen.getByText(T.status.published)).toBeTruthy();
    expect(screen.getByText('2º ao 5º lugar')).toBeTruthy();
    // o Prêmio por Degrau mostra o nome da Conquista do Catálogo
    expect(
      await screen.findByText(`${textsFor('pt-BR').achievements.steps.gold} de Palpiteiro`),
    ).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: T.regulation })[0]!);
    expect(await screen.findByText(/Regulamento de exemplo/)).toBeTruthy();
    expect(screen.getByRole('button', { name: T.hideRegulation })).toBeTruthy();
  });

  it('as datas valem no fuso do programa, não no de quem vê', async () => {
    render(
      <GalaxieWidgetProvider
        baseUrl="https://api.test"
        publishableKey="pk_test"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        timeZone="Europe/Lisbon"
        fetch={createPreviewFetch()}
        fanToken={PREVIEW_FAN_TOKEN}
      >
        <CampaignBoard />
      </GalaxieWidgetProvider>,
    );
    // a encerrada vai de 01/10 a 31/10 em São Paulo (o fim gravado é 01/11 03:00 UTC, exclusivo)
    expect(await screen.findByText('De 01/10/26 a 31/10/26')).toBeTruthy();
    expect(screen.getByText(/100 unidades/)).toBeTruthy();
  });

  it('trocar a aba nas opções acompanha com o widget montado', async () => {
    const view = renderBoard();
    await screen.findByText('Craque do Palpite de Dezembro');
    view.rerender(
      <GalaxieWidgetProvider
        baseUrl="https://api.test"
        publishableKey="pk_test"
        theme={DEFAULT_THEMES.light}
        locale="pt-BR"
        fetch={createPreviewFetch()}
        fanToken={PREVIEW_FAN_TOKEN}
      >
        <CampaignBoard view="prizes" />
      </GalaxieWidgetProvider>,
    );
    expect(await screen.findByText('EXEMPLO-20')).toBeTruthy();
  });

  it('sem as encerradas, só a aberta', async () => {
    renderBoard({ showClosed: false });
    await screen.findByText('Craque do Palpite de Dezembro');
    expect(screen.queryByText('Palpiteiro de Ouro')).toBeNull();
  });

  it('Meus Prêmios mostra o Prêmio ganho com o código', async () => {
    renderBoard({ view: 'prizes' });
    expect(await screen.findByText('EXEMPLO-20')).toBeTruthy();
    expect(screen.getByText(T.prizeStatus.awarded)).toBeTruthy();
  });

  it('de 13 a 17 anos, só o aviso de que Prêmio é para maiores', async () => {
    renderBoard({}, minorFetch());
    expect(await screen.findByText(T.adultsOnly)).toBeTruthy();
    expect(screen.queryByText('Craque do Palpite de Dezembro')).toBeNull();
  });
});

describe('ordinal no idioma do widget (#2195)', () => {
  it('3º, 3.º, 3rd e 3e; 1er no francês', () => {
    expect(ordinal(3, 'pt-BR')).toBe('3º');
    expect(ordinal(3, 'es')).toBe('3.º');
    expect([1, 2, 3, 11, 22].map((n) => ordinal(n, 'en'))).toEqual(['1st', '2nd', '3rd', '11th', '22nd']);
    expect(ordinal(1, 'fr')).toBe('1er');
    expect(ordinal(3, 'fr')).toBe('3e');
  });
});
