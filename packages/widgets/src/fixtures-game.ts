// Dados de exemplo da estante de Conquistas e do Ranking (#919): um torcedor fictício com algumas Conquistas, o
// Catálogo de exemplo e o Ranking do mês. Só para a prévia do Builder e os testes (nada de marca real).

import type {
  GsAchievementCatalogEntry,
  GsAchievementEarners,
  GsCampaign,
  GsFanPrize,
  GsFanAchievement,
  GsFanCard,
  GsFanCollection,
  GsFanCosmetic,
  GsFanMe,
  GsShowcase,
  GsShowcaseItem,
  GsMyRanking,
  GsRanking,
} from './core/model.js';

const PROFILE = '00000000-0000-7000-8000-00000000fa01';

function b64url(s: string): string {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Token de exemplo para a prévia: tem o formato `gft_` (corpo com tenant, Perfil e validade longa), mas não vale
 * na API; só a prévia com `createPreviewFetch` responde a ele.
 */
export const PREVIEW_FAN_TOKEN = `gft_${b64url(
  JSON.stringify({ t: 'preview', p: PROFILE, exp: 4_102_444_800 }),
)}.preview`;

export const PREVIEW_FAN: GsFanMe = {
  profile_id: PROFILE,
  nickname: 'Torcedor_Exemplo',
  avatar_url: null,
  age_band: '18plus',
  country: 'BR',
  locale: 'pt-BR',
  capabilities: ['read', 'predict', 'write'],
  age_status: 'can_write',
};

const steps = (thresholds: number[], card = true) =>
  thresholds.map((threshold, i) => ({ step: i + 1, threshold, card_key: card ? `preview.${i + 1}` : null }));

const CATALOG: GsAchievementCatalogEntry[] = [
  {
    id: 'loyalty.watched',
    sport: null,
    category: 'participation',
    family: 'loyalty',
    stepped: true,
    seasonal: true,
    name: { pt: 'Fiel', es: 'Fiel', en: 'Faithful' },
    description: {
      pt: 'Acompanhe os jogos do seu time do começo ao fim.',
      es: 'Sigue los partidos de tu equipo de principio a fin.',
      en: "Follow your team's games from start to finish.",
    },
    steps: steps([1, 5, 15, 38, 100]),
  },
  {
    id: 'predictions.correct',
    sport: null,
    category: 'hit',
    family: 'predictions',
    stepped: true,
    seasonal: true,
    name: { pt: 'Palpiteiro', es: 'Pronosticador', en: 'Forecaster' },
    description: {
      pt: 'Acerte o resultado dos jogos.',
      es: 'Acierta el resultado de los partidos.',
      en: 'Get game results right.',
    },
    steps: steps([3, 10, 30, 80, 200]),
  },
  {
    id: 'predictions.exact_score',
    sport: null,
    category: 'hit',
    family: 'predictions',
    stepped: true,
    seasonal: false,
    name: { pt: 'Na mosca', es: 'En el blanco', en: 'Bullseye' },
    description: {
      pt: 'Acerte o placar exato.',
      es: 'Acierta el marcador exacto.',
      en: 'Get the exact score right.',
    },
    steps: steps([1, 3, 8, 20, 50]),
  },
  {
    id: 'football.moments.stoppage_time_goal',
    sport: 'football',
    category: 'moment',
    family: 'moments',
    stepped: false,
    seasonal: false,
    name: { pt: 'Gol nos acréscimos', es: 'Gol en el descuento', en: 'Stoppage-time goal' },
    description: {
      pt: 'Esteja no jogo quando o seu time marcar nos acréscimos.',
      es: 'Está en el partido cuando tu equipo marque en el descuento.',
      en: 'Be watching when your team scores in stoppage time.',
    },
    steps: steps([1]),
  },
  {
    id: 'explorer.competitions',
    sport: null,
    category: 'participation',
    family: 'explorer',
    stepped: true,
    seasonal: false,
    name: { pt: 'Explorador', es: 'Explorador', en: 'Explorer' },
    description: {
      pt: 'Acompanhe jogos de campeonatos diferentes.',
      es: 'Sigue partidos de torneos diferentes.',
      en: 'Follow games from different competitions.',
    },
    steps: steps([2, 4, 7, 10, 18], false),
  },
];

/** A Carta de cada Degrau tem a chave da Conquista e do Degrau, como no Catálogo real. */
export const PREVIEW_ACHIEVEMENT_CATALOG: GsAchievementCatalogEntry[] = CATALOG.map((a) => ({
  ...a,
  steps: a.steps.map((s) => ({ ...s, card_key: s.card_key ? `${a.id}.${s.step}` : null })),
}));

export const PREVIEW_FAN_ACHIEVEMENTS: GsFanAchievement[] = [
  { achievement_id: 'loyalty.watched', season: 'all', count: 21, steps: 3, next_threshold: 38, rarity: 0.18 },
  {
    achievement_id: 'loyalty.watched',
    season: '2026',
    count: 12,
    steps: 2,
    next_threshold: 15,
    rarity: 0.22,
  },
  {
    achievement_id: 'predictions.correct',
    season: 'all',
    count: 7,
    steps: 1,
    next_threshold: 10,
    rarity: 0.41,
  },
  {
    achievement_id: 'predictions.correct',
    season: '2026',
    count: 7,
    steps: 1,
    next_threshold: 10,
    rarity: 0.41,
  },
  {
    achievement_id: 'football.moments.stoppage_time_goal',
    season: 'all',
    count: 1,
    steps: 1,
    next_threshold: null,
    rarity: 0.03,
  },
  {
    achievement_id: 'explorer.competitions',
    season: 'all',
    count: 1,
    steps: 0,
    next_threshold: 2,
    rarity: null,
  },
];

/** Cartas do torcedor de exemplo: os Degraus que ele tem no PREVIEW_FAN_ACHIEVEMENTS (a Fiel também na temporada). */
export const PREVIEW_FAN_CARDS: GsFanCard[] = [
  {
    card_key: 'loyalty.watched.1',
    achievement_id: 'loyalty.watched',
    season: 'all',
    step: 1,
    granted_at: '2026-08-02T21:10:00Z',
  },
  {
    card_key: 'loyalty.watched.1',
    achievement_id: 'loyalty.watched',
    season: '2026',
    step: 1,
    granted_at: '2026-08-02T21:10:00Z',
  },
  {
    card_key: 'loyalty.watched.2',
    achievement_id: 'loyalty.watched',
    season: 'all',
    step: 2,
    granted_at: '2026-09-14T22:00:00Z',
  },
  {
    card_key: 'loyalty.watched.3',
    achievement_id: 'loyalty.watched',
    season: 'all',
    step: 3,
    granted_at: '2026-10-30T23:40:00Z',
  },
  {
    card_key: 'football.moments.stoppage_time_goal.1',
    achievement_id: 'football.moments.stoppage_time_goal',
    season: 'all',
    step: 1,
    granted_at: '2026-11-08T21:52:00Z',
  },
];

const owned = new Set(PREVIEW_FAN_CARDS.map((c) => c.card_key));
const collectionCards = (keys: string[], rarity = 'common', available = true) =>
  keys.map((card_key) => ({ card_key, rarity, owned: owned.has(card_key), available, art: null }));

/**
 * Coleções do torcedor de exemplo (#922): uma pela metade, uma completa (destravou o título) e uma com Conquista
 * desligada no programa, que aparece como silhueta e não completa. As outras Cartas ficam fora de Coleção.
 */
export const PREVIEW_FAN_COLLECTIONS: GsFanCollection[] = [
  {
    collection_id: 'preview.loyal',
    sport: null,
    name: { pt: 'Fiel de carteirinha', es: 'Fiel de siempre', en: 'Faithful fan' },
    description: {
      pt: 'Os cinco Degraus de quem não perde um jogo.',
      es: 'Los cinco niveles de quien no se pierde un partido.',
      en: 'The five steps of a fan who never misses a game.',
    },
    unlock: { kind: 'frame', id: 'frame.preview_loyal' },
    cards_total: 5,
    cards_owned: 3,
    completable: true,
    completed_at: null,
    cards: collectionCards(['1', '2', '3', '4', '5'].map((n) => `loyalty.watched.${n}`)),
  },
  {
    collection_id: 'preview.last_minute',
    sport: 'football',
    name: { pt: 'No último minuto', es: 'En el último minuto', en: 'At the death' },
    description: {},
    unlock: { kind: 'title', id: 'title.preview_last_minute' },
    cards_total: 1,
    cards_owned: 1,
    completable: true,
    completed_at: '2026-11-08T21:52:00Z',
    cards: collectionCards(['football.moments.stoppage_time_goal.1'], 'rare'),
  },
  {
    collection_id: 'preview.oracle',
    sport: null,
    name: { pt: 'Vidente', es: 'Adivino', en: 'Oracle' },
    description: {},
    unlock: { kind: 'background', id: 'background.preview_oracle' },
    cards_total: 3,
    cards_owned: 0,
    completable: false,
    completed_at: null,
    cards: [
      ...collectionCards(['predictions.correct.1', 'predictions.correct.2']),
      ...collectionCards(['preview.retired.1'], 'special', false),
    ],
  },
];

/** Cosméticos do torcedor de exemplo (#922): os das Coleções e os de Nível; nada é vendido. */
export const PREVIEW_FAN_COSMETICS: GsFanCosmetic[] = [
  {
    id: 'frame.preview_loyal',
    kind: 'frame',
    name: { pt: 'Arquibancada', es: 'Tribuna', en: 'Grandstand' },
    animated: true,
    unlock: { kind: 'collection', ref: 'preview.loyal', step: null },
    owned: false,
    equipped: false,
  },
  {
    id: 'frame.preview_level_3',
    kind: 'frame',
    name: { pt: 'Prata', es: 'Plata', en: 'Silver' },
    animated: false,
    unlock: { kind: 'level', ref: '3', step: null },
    owned: true,
    equipped: true,
  },
  {
    id: 'title.preview_last_minute',
    kind: 'title',
    name: { pt: 'Coração forte', es: 'Corazón fuerte', en: 'Nerves of steel' },
    animated: false,
    unlock: { kind: 'collection', ref: 'preview.last_minute', step: null },
    owned: true,
    equipped: false,
  },
  {
    id: 'background.preview_oracle',
    kind: 'background',
    name: { pt: 'Bola de cristal', es: 'Bola de cristal', en: 'Crystal ball' },
    animated: false,
    unlock: { kind: 'collection', ref: 'preview.oracle', step: null },
    owned: false,
    equipped: false,
  },
  {
    id: 'background.preview_night_game',
    kind: 'background',
    name: { pt: 'Jogo à noite', es: 'Partido nocturno', en: 'Night game' },
    animated: false,
    unlock: { kind: 'achievement', ref: 'loyalty.watched', step: 2 },
    owned: true,
    equipped: false,
  },
];

/** Peças que o torcedor de exemplo pode expor: as Conquistas com Degrau e a Coleção completa. */
const PREVIEW_PIECES: GsShowcaseItem[] = [
  {
    kind: 'achievement',
    id: 'loyalty.watched',
    ref: 'achievement:loyalty.watched',
    name: { pt: 'Fiel', es: 'Fiel', en: 'Faithful' },
    step: 3,
    at: '2026-10-30T23:40:00Z',
  },
  {
    kind: 'collection',
    id: 'preview.last_minute',
    ref: 'collection:preview.last_minute',
    name: { pt: 'No último minuto', es: 'En el último minuto', en: 'At the death' },
    step: null,
    at: '2026-11-08T21:52:00Z',
  },
  {
    kind: 'achievement',
    id: 'football.moments.stoppage_time_goal',
    ref: 'achievement:football.moments.stoppage_time_goal',
    name: { pt: 'Gol nos acréscimos', es: 'Gol en el descuento', en: 'Stoppage-time goal' },
    step: 1,
    at: '2026-11-08T21:52:00Z',
  },
  {
    kind: 'achievement',
    id: 'predictions.correct',
    ref: 'achievement:predictions.correct',
    name: { pt: 'Palpiteiro', es: 'Pronosticador', en: 'Forecaster' },
    step: 1,
    at: '2026-09-20T20:00:00Z',
  },
];

/** Vitrine de exemplo (#922): Nível 3 (4 espaços), ainda arrumada sozinha com as três peças mais recentes. */
export const PREVIEW_FAN_SHOWCASE: GsShowcase = {
  level: 3,
  slots: 4,
  custom: false,
  items: [...PREVIEW_PIECES].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3),
};

/** A prévia não guarda nada: o `PUT` devolve a Vitrine com as peças pedidas, como a API faria. */
function previewShowcase(body: unknown): GsShowcase {
  const refs = (body as { showcase?: string[] | null } | null)?.showcase;
  if (!refs) return PREVIEW_FAN_SHOWCASE;
  const items = refs
    .map((ref) => PREVIEW_PIECES.find((p) => p.ref === ref))
    .filter((p): p is GsShowcaseItem => !!p);
  return { ...PREVIEW_FAN_SHOWCASE, custom: true, items };
}

const equippedOf = (kind: GsFanCosmetic['kind']) =>
  PREVIEW_FAN_COSMETICS.find((c) => c.kind === kind && c.equipped)?.id ?? null;

/** O `PUT` dos cosméticos na prévia: o equipado de exemplo com o que o pedido troca. */
function previewEquip(body: unknown) {
  const change = (body ?? {}) as Partial<Record<GsFanCosmetic['kind'], string | null>>;
  const pick = (kind: GsFanCosmetic['kind']) => (kind in change ? (change[kind] ?? null) : equippedOf(kind));
  return { frame: pick('frame'), background: pick('background'), title: pick('title') };
}

const jsonBody = (init?: RequestInit): unknown => {
  try {
    return typeof init?.body === 'string' ? JSON.parse(init.body) : null;
  } catch {
    return null;
  }
};

const NAMES = [
  'Ana_FC',
  'Joao10',
  'Tricolor_77',
  'Bia.gol',
  'Rafa_Craque',
  'Lu_Torcida',
  'Pedro_9',
  'Mari_Fiel',
];

export function previewRanking(period: string, limit: number): GsRanking {
  const entries = NAMES.map((nickname, i) => ({
    position: i + 1,
    profile_id: `00000000-0000-7000-8000-0000000fb0${String(i + 10)}`,
    nickname,
    points: 1_480 - i * 115,
    full_hits: 9 - i,
  }));
  return { period, program_country: 'BR', entries: entries.slice(0, limit) };
}

export function previewMyRanking(period: string): GsMyRanking {
  return { period, program_country: 'BR', position: 23, points: 410, full_hits: 2 };
}

export function previewEarners(achievementId: string, season: string): GsAchievementEarners {
  return {
    achievement_id: achievementId,
    season,
    total: 1_284,
    earners: NAMES.slice(0, 5).map((nickname, i) => ({
      profile_id: `00000000-0000-7000-8000-0000000fb0${String(i + 10)}`,
      nickname,
      avatar_url: null,
      step: Math.max(1, 5 - i),
    })),
  };
}

const CAMPAIGN_OPEN = '00000000-0000-7000-8000-0000000ca001';
const CAMPAIGN_DONE = '00000000-0000-7000-8000-0000000ca002';

/** Campanhas de exemplo (#941): uma aberta, do Ranking do mês, e uma encerrada, por Conquista. Prêmios fictícios. */
export const PREVIEW_CAMPAIGNS: GsCampaign[] = [
  {
    id: CAMPAIGN_OPEN,
    status: 'published',
    basis: 'ranking_month',
    period: '2026-12',
    starts_at: '2026-12-01T03:00:00.000Z',
    ends_at: '2027-01-01T03:00:00.000Z',
    title: {
      pt: 'Craque do Palpite de Dezembro',
      es: 'Crack del pronóstico de diciembre',
      en: 'December Prediction Ace',
    },
    description: {
      pt: 'Os melhores do Ranking do mês levam prêmios do clube.',
      es: 'Los mejores del ranking del mes se llevan premios del club.',
      en: "The month's leaderboard leaders win club prizes.",
    },
    currency: 'BRL',
    sponsor_id: null,
    prizes: [
      {
        id: '00000000-0000-7000-8000-0000000cb001',
        kind: 'physical',
        name: {
          pt: 'Camisa oficial autografada',
          es: 'Camiseta oficial autografiada',
          en: 'Signed official shirt',
        },
        description: {},
        unit_value: 450,
        trigger: 'rank',
        rank_from: 1,
        rank_to: 1,
        level: null,
        achievement_id: null,
        step: null,
        quantity: null,
      },
      {
        id: '00000000-0000-7000-8000-0000000cb002',
        kind: 'ticket',
        name: { pt: 'Par de ingressos', es: 'Par de entradas', en: 'Pair of tickets' },
        description: {},
        unit_value: 200,
        trigger: 'rank',
        rank_from: 2,
        rank_to: 5,
        level: null,
        achievement_id: null,
        step: null,
        quantity: null,
      },
    ],
  },
  {
    id: CAMPAIGN_DONE,
    status: 'closed',
    basis: 'achievements',
    period: null,
    starts_at: '2026-10-01T03:00:00.000Z',
    ends_at: '2026-11-01T03:00:00.000Z',
    title: { pt: 'Palpiteiro de Ouro', es: 'Pronosticador de oro', en: 'Golden Forecaster' },
    description: {},
    currency: 'BRL',
    sponsor_id: null,
    prizes: [
      {
        id: '00000000-0000-7000-8000-0000000cb003',
        kind: 'coupon',
        name: { pt: 'Cupom de 20% na loja', es: 'Cupón de 20% en la tienda', en: '20% store coupon' },
        description: {},
        unit_value: 50,
        trigger: 'achievement_step',
        rank_from: null,
        rank_to: null,
        level: null,
        achievement_id: 'predictions.correct',
        step: 3,
        quantity: 100,
      },
    ],
  },
];

export const PREVIEW_FAN_PRIZES: GsFanPrize[] = [
  {
    award_id: '00000000-0000-7000-8000-0000000cc001',
    campaign_id: CAMPAIGN_DONE,
    campaign_title: PREVIEW_CAMPAIGNS[1]!.title,
    prize_id: '00000000-0000-7000-8000-0000000cb003',
    kind: 'coupon',
    name: PREVIEW_CAMPAIGNS[1]!.prizes[0]!.name,
    status: 'awarded',
    position: null,
    awarded_at: '2026-10-18T22:10:00.000Z',
    code: 'EXEMPLO-20',
  },
];

/** Regulamento de exemplo da prévia (o de verdade sai do modelo da Galaxie na publicação). */
export function previewRegulation(campaignId: string, locale: string) {
  const lang = locale === 'es' || locale === 'en' ? locale : 'pt';
  const body = {
    pt: 'Regulamento de exemplo.\n\nParticipar é grátis: não há compra, pagamento nem sorteio.',
    es: 'Reglamento de ejemplo.\n\nParticipar es gratis: no hay compra, pago ni sorteo.',
    en: 'Sample rules.\n\nTaking part is free: no purchase, payment or draw.',
  }[lang];
  return { campaign_id: campaignId, version: 1, locale: lang, body };
}

/**
 * Respostas da prévia para as rotas da Gamificação (null = não é rota daqui). Só com o token de exemplo: sem ele,
 * a prévia segue sem torcedor (os outros widgets não ganham um torcedor de mentira).
 */
export function gamePreviewBody(url: URL, init?: RequestInit): unknown {
  if (new Headers(init?.headers).get('authorization') !== `Bearer ${PREVIEW_FAN_TOKEN}`) return null;
  const path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/v1/fans/me')) return { data: PREVIEW_FAN };
  if (path.endsWith('/v1/fans/me/cards'))
    return { data: { program_country: 'BR', cards: PREVIEW_FAN_CARDS } };
  if (path.endsWith('/v1/fans/me/collections')) {
    const sport = url.searchParams.get('sport');
    const list = PREVIEW_FAN_COLLECTIONS.filter((c) => !sport || c.sport === null || c.sport === sport);
    return { data: { program_country: 'BR', collections: list } };
  }
  if (path.endsWith('/v1/fans/me/cosmetics'))
    return {
      data: { program_country: 'BR', equipped: previewEquip(null), cosmetics: PREVIEW_FAN_COSMETICS },
    };
  if (path.endsWith('/v1/fans/me/profile/cosmetics'))
    return { data: { program_country: 'BR', equipped: previewEquip(jsonBody(init)) } };
  if (path.endsWith('/v1/fans/me/showcase'))
    return { data: { program_country: 'BR', ...PREVIEW_FAN_SHOWCASE } };
  if (path.endsWith('/v1/fans/me/profile/showcase'))
    return { data: { program_country: 'BR', ...previewShowcase(jsonBody(init)) } };
  if (path.endsWith('/v1/fans/me/achievements'))
    return { data: { program_country: 'BR', achievements: PREVIEW_FAN_ACHIEVEMENTS } };
  if (path.endsWith('/v1/achievements')) {
    const sport = url.searchParams.get('sport');
    const list = PREVIEW_ACHIEVEMENT_CATALOG.filter((a) => !sport || a.sport === null || a.sport === sport);
    return { data: { program_country: 'BR', achievements: list } };
  }
  if (path.endsWith('/v1/campaigns'))
    return { data: { program_country: 'BR', time_zone: 'America/Sao_Paulo', campaigns: PREVIEW_CAMPAIGNS } };
  if (path.endsWith('/v1/fans/me/prizes'))
    return { data: { program_country: 'BR', prizes: PREVIEW_FAN_PRIZES } };
  const regulation = /\/v1\/campaigns\/([^/]+)\/regulation$/.exec(path);
  if (regulation)
    return {
      data: previewRegulation(decodeURIComponent(regulation[1]!), url.searchParams.get('locale') ?? 'pt'),
    };
  const earners = /\/v1\/achievements\/([^/]+)\/earners$/.exec(path);
  if (earners)
    return { data: previewEarners(decodeURIComponent(earners[1]!), url.searchParams.get('season') ?? 'all') };
  const me = /\/v1\/rankings\/([^/]+)\/me$/.exec(path);
  if (me) return { data: previewMyRanking(decodeURIComponent(me[1]!)) };
  const ranking = /\/v1\/rankings\/([^/]+)$/.exec(path);
  if (ranking)
    return {
      data: previewRanking(decodeURIComponent(ranking[1]!), Number(url.searchParams.get('limit')) || 10),
    };
  return null;
}
