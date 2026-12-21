import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, i18n, pkUuidV7, updatedAt } from './_shared.js';
import { sameName } from './names.js';
// Import circular (semantic também importa core) é seguro: a referência só é avaliada sob demanda.
import { derby } from './semantic.js';

export const core = pgSchema('core');

// ─── enums ───────────────────────────────────────────────────────────────────────────────────────

export const EVENT_STATUSES = [
  'scheduled',
  'starting',
  'live',
  'break',
  'finished',
  'postponed',
  'cancelled',
  'suspended',
  'abandoned',
] as const;
export const eventStatus = core.enum('event_status', EVENT_STATUSES);

export const competitionType = core.enum('competition_type', ['league', 'cup', 'tournament', 'multisport']);

export const participantKind = core.enum('participant_kind', [
  'club',
  'national_team',
  'athlete',
  'driver',
  'constructor',
  'fighter',
]);

export const assetKind = core.enum('asset_kind', [
  'flag',
  'league_logo',
  'team_logo',
  'venue',
  'player',
  'coach',
  'driver',
  'circuit',
  'fighter',
  'broadcaster_logo',
  /** Foto de carro (construtor numa temporada), do acervo de fotos da Wikimedia Commons. */
  'car',
  /** Arte de uma Carta da gamificação (#1838), gerada pela Galaxie e importada por `game:cartas-arte`. */
  'game_card',
  'other',
]);

/**
 * De onde veio a imagem: `provider` = a fonte dos dados (api-sports, Wikidata, emissoras…), espelhada
 * pelo `assets:mirror`; `acervo` = acervo customizado de logos importado pelo `assets:acervo`, que só
 * aparece na API com a flag ASSETS_CUSTOM_LOGOS ligada (docs/runbooks/acervo-de-logos.md); `commons` =
 * foto de licença livre da Wikimedia Commons (`assets:commons`), sempre servida com o crédito de
 * `core.asset_credit` (docs/runbooks/fotos-commons.md); `galaxie` = arte própria da Galaxie (as Cartas da
 * gamificação, #1838).
 */
export const ASSET_ORIGINS = ['provider', 'acervo', 'commons', 'galaxie'] as const;
export type AssetOrigin = (typeof ASSET_ORIGINS)[number];
export const assetOrigin = core.enum('asset_origin', ASSET_ORIGINS);

// ─── catálogo ────────────────────────────────────────────────────────────────────────────────────

export const sport = core.table('sport', {
  slug: text('slug').primaryKey(),
  name: i18n('name').notNull(),
  createdAt: createdAt(),
});

/**
 * Paleta extraída do escudo (team_logo) pelo espelho de mídia — base das "cores do time" e do
 * gradiente sugerido expostos na API. `version` permite recalcular quando o algoritmo mudar.
 */
export type AssetPalette = {
  version: 1;
  /** Cor predominante (#rrggbb); cinza-escuro neutro quando o escudo é monocromático. */
  dominant: string;
  /** Segunda cor, com matiz distinto da predominante; null quando não há. */
  secondary: string | null;
  /** Escudo essencialmente preto/branco/cinza (ex.: Corinthians, Botafogo, Vasco). */
  monochrome: boolean;
};

/** Formatos publicados de um logo do acervo: cada um é um objeto no storage com a nossa nomenclatura. */
export const ASSET_FORMATS = ['svg', 'png', 'webp'] as const;
export type AssetFormat = (typeof ASSET_FORMATS)[number];
export type AssetVariant = {
  storage_key: string;
  sha256: string;
  bytes: number;
  width: number | null;
  height: number | null;
};
/**
 * Tamanhos fixos gerados do PNG do acervo. O 512 só é gerado quando o `png`/`webp` do escudo não tem já
 * 512×512 (a API usa o próprio `png`/`webp` nesse caso).
 */
export const ASSET_SIZES = [64, 128, 256, 512] as const;
export type AssetSize = (typeof ASSET_SIZES)[number];
export type AssetRasterFormat = Exclude<AssetFormat, 'svg'>;
/**
 * Todos os formatos do mesmo logo (o servido em `storage_key` entra também) e, em `sizes`, o PNG e o WebP
 * em cada tamanho fixo; vazio fora do acervo.
 */
export type AssetVariants = Partial<Record<AssetFormat, AssetVariant>> & {
  sizes?: Partial<Record<`${AssetSize}`, Partial<Record<AssetRasterFormat, AssetVariant>>>>;
};

export const asset = core.table(
  'asset',
  {
    id: pkUuidV7(),
    kind: assetKind('kind').notNull(),
    sourceUrl: text('source_url').notNull(),
    storageKey: text('storage_key'),
    sha256: text('sha256'),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    /** Só para team_logo em PNG; preenchido no espelho ou pelo backfill `assets:palette`. */
    palette: jsonb('palette').$type<AssetPalette>(),
    origin: assetOrigin('origin').notNull().default('provider'),
    /** Id do acervo (manifesto em config/assets/acervo/<id>.yaml) quando origin = acervo. */
    acervo: text('acervo'),
    /** Logo do acervo: SVG, PNG e WebP do mesmo escudo, quando o pacote traz (`assets:acervo`). */
    variants: jsonb('variants').$type<AssetVariants>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('asset_source_url_uq').on(t.sourceUrl)],
);

/**
 * Crédito de uma imagem de licença livre (Wikimedia Commons): autor, licença e página de origem, lidos da API
 * da Commons (`extmetadata`) na importação. Toda resposta que publica a imagem leva estes campos.
 */
export const assetCredit = core.table('asset_credit', {
  assetId: uuid('asset_id')
    .primaryKey()
    .references(() => asset.id, { onDelete: 'cascade' }),
  /** wikimedia-commons */
  source: text('source').notNull(),
  /** Título do arquivo na Commons (`File:…`). */
  title: text('title').notNull(),
  pageUrl: text('page_url').notNull(),
  /** Autor em texto (sem HTML) e o link dele, quando houver. */
  author: text('author'),
  authorUrl: text('author_url'),
  /** Nome curto da licença ("CC BY-SA 4.0", "Public domain") e o link do texto da licença. */
  license: text('license').notNull(),
  licenseUrl: text('license_url'),
  /**
   * Campo `Credit` da Commons, em texto: na prática a fonte do arquivo ("Own work", link do Flickr, legenda), não a
   * atribuição pedida pelo autor.
   */
  credit: text('credit'),
  /**
   * Atribuição pedida pelo autor (campo `Attribution` da Commons, em texto), quando houver: é a linha que a licença
   * manda exibir. Gravada na importação; os assets anteriores, pelo `assets:commons:atribuicao`.
   */
  attribution: text('attribution'),
  /**
   * Quando o `Attribution` foi conferido na Commons (com ou sem atribuição, ou arquivo que sumiu): o backfill
   * pula o que já conferiu, para que uma rodada com limite não fique presa nos mesmos arquivos.
   */
  attributionCheckedAt: timestamp('attribution_checked_at', { withTimezone: true }),
  attributionRequired: boolean('attribution_required').notNull().default(true),
  /** CC BY-SA: obras derivadas (recorte, edição) têm de sair com a mesma licença; só redimensionamos. */
  shareAlike: boolean('share_alike').notNull().default(false),
  /** Data da foto como a Commons informa (texto livre: "1988-07-10", "1990"). */
  dateTaken: text('date_taken'),
  originalWidth: integer('original_width'),
  originalHeight: integer('original_height'),
  retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Índice parcial de uma coluna que aponta para o acervo (#2026): soltar o vínculo de um ativo perdido
 * (`update ... where <coluna> = id`) e apagar um ativo (a FK confere quem aponta) varriam a tabela inteira.
 */
function assetRefIndex(name: string, column: AnyPgColumn) {
  return index(name)
    .on(column)
    .where(sql`${column} is not null`);
}

export const country = core.table('country', {
  /** ISO 3166-1 alpha-2, com extensões da api-sports (ex.: GB-ENG); "WORLD" para competições internacionais. */
  code: text('code').primaryKey(),
  name: i18n('name').notNull(),
  /** Código do COI/Panam (BRA, CHI, URU...) — usado no módulo multiesportivo. */
  iocCode: text('ioc_code'),
  confederation: text('confederation'),
  flagAssetId: uuid('flag_asset_id').references(() => asset.id),
  createdAt: createdAt(),
});

export const competition = core.table(
  'competition',
  {
    id: pkUuidV7(),
    sport: text('sport')
      .notNull()
      .references(() => sport.slug),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    labels: i18n('labels'),
    countryCode: text('country_code').references(() => country.code),
    type: competitionType('type').notNull(),
    /** 1 = cobertura máxima (live + IA), 2 = completa sem live prioritário, 3 = apenas espelho. */
    tier: smallint('tier').notNull().default(3),
    livePriority: text('live_priority').notNull().default('none'),
    /**
     * Prestígio editorial (0–10) somado à importância dos eventos: copas continentais e torneios de
     * seleções (config/competitions/<esporte>.yaml, campo `prestige`). docs/06 §3.
     */
    prestige: smallint('prestige').notNull().default(0),
    logoAssetId: uuid('logo_asset_id').references(() => asset.id),
    /** Logo do acervo customizado (assets:acervo); vale no lugar do logo_asset_id com ASSETS_CUSTOM_LOGOS=on. */
    customLogoAssetId: uuid('custom_logo_asset_id').references(() => asset.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('competition_sport_slug_uq').on(t.sport, t.slug),
    index('competition_tier_idx').on(t.tier),
    assetRefIndex('competition_logo_asset_idx', t.logoAssetId),
    assetRefIndex('competition_custom_logo_asset_idx', t.customLogoAssetId),
  ],
);

export const season = core.table(
  'season',
  {
    id: pkUuidV7(),
    competitionId: uuid('competition_id')
      .notNull()
      .references(() => competition.id),
    /** Rótulo do fornecedor: "2026" ou "2026/27". */
    label: text('label').notNull(),
    year: integer('year').notNull(),
    startDate: date('start_date'),
    endDate: date('end_date'),
    current: boolean('current').notNull().default(false),
    /** Flags de cobertura informadas pelo provedor (eventos, escalações, estatísticas...). */
    coverage: jsonb('coverage'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('season_competition_year_uq').on(t.competitionId, t.year)],
);

export const stage = core.table(
  'stage',
  {
    id: pkUuidV7(),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    /** regular, group, round_of_16, quarter_final, semi_final, final, race_weekend... */
    kind: text('kind').notNull(),
    name: i18n('name').notNull(),
    /** Rótulo original do fornecedor (ex.: "Regular Season - 30"). */
    providerLabel: text('provider_label'),
    order: integer('order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('stage_season_label_uq').on(t.seasonId, t.providerLabel)],
);

/**
 * Nome curado do estádio, vindo da base semântica (`stadium` do time em data/knowledge) e gravado
 * pela reconciliação do seed (`pnpm db:seed:semantic`). O nome cru do fornecedor continua em
 * `venue.name` (a ingestão só escreve lá); quem exibe usa `venueDisplay` para dar prioridade a este.
 */
export interface VenueCuration {
  /** Nome atual/canônico (ex.: "Nubank Parque"). */
  name: string;
  city: string | null;
  nicknames: string[];
  /** Nomes anteriores; `until` é o último dia (ISO) em que o nome valeu. */
  former_names: { name: string; until: string }[];
  /** Perfis da base semântica que descrevem este estádio (estádio compartilhado = mais de um). */
  team_slugs: string[];
  /** Como a linha foi ligada: ID do estádio na api-sports (`api_sports_venue_id`) ou nome + cidade. */
  matched_by: 'provider_id' | 'name';
}

export const venue = core.table(
  'venue',
  {
    id: pkUuidV7(),
    /** Nome como o fornecedor manda (pode estar desatualizado após venda de naming rights). */
    name: text('name').notNull(),
    city: text('city'),
    countryCode: text('country_code').references(() => country.code),
    capacity: integer('capacity'),
    surface: text('surface'),
    imageAssetId: uuid('image_asset_id').references(() => asset.id),
    /**
     * Data do jogo (início) em que `name` foi visto. O bloco `venue` de `/teams` não tem data e
     * fica para trás após uma troca de nome; o nome do jogo mais recente vence (null = só `/teams`).
     */
    nameSeenAt: timestamp('name_seen_at', { withTimezone: true }),
    /** Nome curado da base semântica; null = sem curadoria (vale o do fornecedor). */
    curated: jsonb('curated').$type<VenueCuration>(),
    /** Nomes anteriores derivados dos jogos do fornecedor (`pnpm --filter @galaxie/ingestor names:derive`). */
    providerFormerNames: jsonb('provider_former_names').$type<ProviderFormerName[]>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [assetRefIndex('venue_image_asset_idx', t.imageAssetId)],
);

/**
 * Nome anterior derivado do histórico de jogos do fornecedor: cada jogo grava o nome do estádio/time
 * como estava no dia. `from`/`until` são a primeira e a última data (ISO) em que o nome apareceu.
 */
export interface ProviderFormerName {
  name: string;
  from: string;
  until: string;
}

/**
 * Nome e cidade para exibição: a curadoria da base semântica vence o fornecedor. Jogos anteriores
 * a uma troca de nome também usam o nome atual (os antigos ficam em `curated.former_names`).
 */
export function venueDisplay(v: { name: string; city: string | null; curated?: VenueCuration | null }): {
  name: string;
  city: string | null;
} {
  return { name: v.curated?.name ?? v.name, city: v.curated?.city ?? v.city };
}

export interface FormerName {
  name: string;
  /** Primeiro dia (ISO) em que o nome valeu; null quando a fonte não diz (curadoria). */
  from: string | null;
  until: string;
  origin: 'curated' | 'provider';
  /**
   * `high` = curadoria editorial; `low` = derivado dos jogos do fornecedor. Os derivados são pistas
   * (busca, casamento de nomes), não fato confirmado: casa provisória (Camp Nou × Lluís Companys) e
   * nome de torneio (Atlanta Stadium na Copa) passam pelas regras. Nunca viram o nome atual.
   */
  confidence: 'high' | 'low';
}

/** Nome anterior derivado do fornecedor no formato da API (sempre `origin: provider`, `confidence: low`). */
export function providerFormerName(f: ProviderFormerName): FormerName {
  return { name: f.name, from: f.from, until: f.until, origin: 'provider', confidence: 'low' };
}

/**
 * Nomes anteriores do estádio: os da curadoria (base semântica) primeiro e, depois, os derivados do
 * fornecedor que a curadoria não cobre (mesmo nome atual ou já listado = a curadoria vence). Cada
 * grupo vai do mais recente ao mais antigo.
 */
export function venueFormerNames(v: {
  name: string;
  curated?: VenueCuration | null;
  providerFormerNames?: ProviderFormerName[] | null;
}): FormerName[] {
  const current = venueDisplay({ ...v, city: null }).name;
  const curated: FormerName[] = (v.curated?.former_names ?? []).map((f) => ({
    name: f.name,
    from: null,
    until: f.until,
    origin: 'curated',
    confidence: 'high',
  }));
  // nome atual, apelidos e nomes anteriores da curadoria cobrem as grafias do fornecedor
  const taken = [current, ...(v.curated?.nicknames ?? []), ...curated.map((f) => f.name)];
  const provider: FormerName[] = (v.providerFormerNames ?? [])
    .filter((f) => !taken.some((t) => sameName(t, f.name, v.curated?.city)))
    .map(providerFormerName);
  const recentFirst = (a: FormerName, b: FormerName) => b.until.localeCompare(a.until);
  return [...curated.sort(recentFirst), ...provider.sort(recentFirst)];
}

/** Rótulos de um item do Wikidata nos idiomas da base (só os que existem). */
export type WikidataLabels = Partial<Record<'pt' | 'es' | 'en', string>>;

/** Vitórias, derrotas e empates do lutador; null = o fornecedor não informa. */
export interface FighterRecord {
  wins: number | null;
  losses: number | null;
  draws: number | null;
  ko_wins: number | null;
  ko_losses: number | null;
  submission_wins: number | null;
  submission_losses: number | null;
}

export interface FighterFacts {
  nickname?: string;
  gender?: string;
  height_cm?: number;
  weight_kg?: number;
  reach_cm?: number;
  stance?: string;
  category?: string;
  gym?: string;
  record?: FighterRecord;
}

/**
 * Fatos da biografia do piloto de F1, cada bloco com a fonte: a família vem do F1DB (`driver_family_relationship`:
 * `relation` é o que o parente é do piloto, `PARENT` = pai ou mãe); o resto, do Wikidata, só com o QID casado de
 * forma estrita (mesma data de nascimento e o id do piloto ou o nome).
 */
export interface ParticipantBioFacts {
  /** Lutador de MMA: ficha e cartel do fornecedor (#2734). */
  fighter?: FighterFacts;
  family?: { relation: string; f1db_id: string; name: string; gender: 'male' | 'female' | null }[];
  wikidata?: {
    qid: string;
    /** Como o QID foi casado: id de piloto (P3684/P8140) ou nome, sempre com a data de nascimento. */
    matched_by: 'driver_id' | 'name';
    death_place?: { qid: string; labels: WikidataLabels; country: string | null } | null;
    death_cause?: { qid: string; labels: WikidataLabels }[];
    death_manner?: { qid: string; labels: WikidataLabels }[];
    nicknames?: { text: string; lang: string }[];
    /** Vitórias fora da F1 (P1346 nas edições): 500 Milhas de Indianápolis e 24 Horas de Le Mans. */
    wins?: { race: 'indy500' | 'le_mans_24h'; year: number; qid: string }[];
    checked_at: string;
  };
}

export const participant = core.table(
  'participant',
  {
    id: pkUuidV7(),
    sport: text('sport')
      .notNull()
      .references(() => sport.slug),
    kind: participantKind('kind').notNull(),
    name: text('name').notNull(),
    shortName: text('short_name'),
    code: text('code'),
    countryCode: text('country_code').references(() => country.code),
    founded: integer('founded'),
    homeVenueId: uuid('home_venue_id').references(() => venue.id),
    logoAssetId: uuid('logo_asset_id').references(() => asset.id),
    /** Escudo do acervo customizado (assets:acervo); vale no lugar do logo_asset_id com ASSETS_CUSTOM_LOGOS=on. */
    customLogoAssetId: uuid('custom_logo_asset_id').references(() => asset.id),
    /** Nomes anteriores derivados dos jogos do fornecedor (`names:derive`); null = sem troca aceita. */
    providerFormerNames: jsonb('provider_former_names').$type<ProviderFormerName[]>(),
    /** Atleta individual (piloto de F1): nascimento e número permanente, da fonte que os traz (F1DB). */
    birthDate: date('birth_date'),
    birthPlace: text('birth_place'),
    birthCountryCode: text('birth_country_code').references(() => country.code),
    /** Número permanente (F1 desde 2014); o número de cada temporada sai das sessões. */
    number: smallint('number'),
    /** Piloto de F1: nome completo de registro e data da morte (F1DB). */
    fullName: text('full_name'),
    deathDate: date('death_date'),
    /** Piloto de F1: família no automobilismo (F1DB) e os fatos do Wikidata com casamento estrito (`f1:biografia`). */
    bioFacts: jsonb('bio_facts').$type<ParticipantBioFacts>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('participant_sport_country_idx').on(t.sport, t.countryCode),
    index('participant_name_idx').on(t.name),
    assetRefIndex('participant_logo_asset_idx', t.logoAssetId),
    assetRefIndex('participant_custom_logo_asset_idx', t.customLogoAssetId),
  ],
);

/**
 * Fotos de um participante (piloto, construtor) vindas do acervo de fotos (`assets:commons`): retrato, ação
 * e carro por temporada. Só aparecem na API com o crédito (`asset_credit`); o logo do participante não muda.
 */
export const participantPhoto = core.table(
  'participant_photo',
  {
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participant.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    /** portrait | action | car */
    role: text('role').notNull(),
    /** Temporada da foto (carro do construtor num ano; ação do piloto); null = sem ano. */
    seasonYear: smallint('season_year'),
    /** Ordem na galeria (0 = principal). */
    rank: smallint('rank').notNull().default(0),
    /** Quem escolheu: rules (só regras) | gemini (regras + ranqueamento) | manual (curadoria). */
    selectedBy: text('selected_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.participantId, t.assetId, t.role] }),
    index('participant_photo_role_idx').on(t.participantId, t.role, t.seasonYear),
  ],
);

export const person = core.table(
  'person',
  {
    id: pkUuidV7(),
    name: text('name').notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    birthDate: date('birth_date'),
    nationality: text('nationality'),
    heightCm: integer('height_cm'),
    weightKg: integer('weight_kg'),
    /** Local e país de nascimento (`players`: birth.place / birth.country). */
    birthPlace: text('birth_place'),
    birthCountry: text('birth_country'),
    photoAssetId: uuid('photo_asset_id').references(() => asset.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Busca global de pessoas (GET /v1/search): trigram sobre nome, primeiro nome e sobrenome. A expressão é
    // imutável (sem concat_ws, que é STABLE) e tem de ser idêntica à do pré-filtro em
    // apps/api/src/search/match.ts (personSearchMatchSql), senão o planner não usa o índice.
    index('person_search_trgm_idx').using(
      'gin',
      sql`(coalesce(${t.name}, '') || ' ' || coalesce(${t.firstName}, '') || ' ' || coalesce(${t.lastName}, '')) gin_trgm_ops`,
    ),
    assetRefIndex('person_photo_asset_idx', t.photoAssetId),
  ],
);

export const roster = core.table(
  'roster',
  {
    /**
     * Chave própria (#2104): a natural tem `season_id` nulo (elenco atual), então não serve de PK. Sem PK a tabela
     * não entra em replicação lógica nem aceita UPDATE/DELETE numa publicação. Entrou em 4 passos (0315–0318) para
     * não reescrever a tabela com a escrita parada.
     */
    id: pkUuidV7(),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participant.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    seasonId: uuid('season_id').references(() => season.id),
    /** player | coach | staff */
    role: text('role').notNull(),
    number: integer('number'),
    position: text('position'),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
  },
  (t) => [
    // NULLS NOT DISTINCT: o elenco atual (season_id nulo) também é único por participante/pessoa/papel,
    // o que permite upsert idempotente de players/squads e coachs.
    unique('roster_uq').on(t.participantId, t.personId, t.role, t.seasonId).nullsNotDistinct(),
    index('roster_person_idx').on(t.personId),
  ],
);

/**
 * Estatísticas de uma pessoa por time e temporada de competição (`players?league&season`). As colunas são
 * os números mais usados; `stats` guarda o bloco `statistics[]` inteiro do fornecedor (chutes, passes,
 * desarmes, duelos, dribles, faltas, pênaltis, substituições).
 */
export const personSeasonStat = core.table(
  'person_season_stat',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participant.id),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    position: text('position'),
    number: integer('number'),
    captain: boolean('captain'),
    appearances: integer('appearances'),
    lineups: integer('lineups'),
    minutes: integer('minutes'),
    rating: numeric('rating', { precision: 4, scale: 2 }),
    goals: integer('goals'),
    assists: integer('assists'),
    conceded: integer('conceded'),
    saves: integer('saves'),
    yellowCards: integer('yellow_cards'),
    redCards: integer('red_cards'),
    stats: jsonb('stats').$type<Record<string, unknown>>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.participantId, t.seasonId] }),
    index('person_season_stat_season_idx').on(t.seasonId),
    // estatísticas do elenco de um time (people/queries.ts); índice criado sem travar (migration 0060)
    index('person_season_stat_participant_idx').on(t.participantId),
  ],
);

/** Transferências de uma pessoa (`transfers?team`/`transfers?player`). Times fora da base ficam nulos. */
export const personTransfer = core.table(
  'person_transfer',
  {
    id: pkUuidV7(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    date: date('date'),
    /** Como veio do fornecedor: "Loan", "Free", "€ 2.5M", "N/A"... */
    type: text('type'),
    fromParticipantId: uuid('from_participant_id').references(() => participant.id),
    toParticipantId: uuid('to_participant_id').references(() => participant.id),
    /** Nomes como vieram, para quando o time não está na base. */
    fromName: text('from_name'),
    toName: text('to_name'),
  },
  (t) => [
    unique('person_transfer_uq')
      .on(t.personId, t.date, t.fromParticipantId, t.toParticipantId, t.type)
      .nullsNotDistinct(),
    // vai e vem do mercado (#832): chegadas e saídas de um time no período
    index('person_transfer_to_date_idx').on(t.toParticipantId, t.date),
    index('person_transfer_from_date_idx').on(t.fromParticipantId, t.date),
  ],
);

/** Títulos de uma pessoa (`trophies?players`). `season` nulo é a linha-resumo do fornecedor. */
export const personTrophy = core.table(
  'person_trophy',
  {
    id: pkUuidV7(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    league: text('league').notNull(),
    country: text('country'),
    season: text('season'),
    /** "Winner", "2nd Place"... */
    place: text('place'),
  },
  (t) => [
    unique('person_trophy_uq').on(t.personId, t.league, t.country, t.season, t.place).nullsNotDistinct(),
  ],
);

/**
 * Campeões por edição de uma competição (ex.: cada Copa Libertadores), importados do Wikidata
 * (P1346 "vencedor" da edição, `services/ingestor` CLI `titulos:wikidata`). Uma linha por edição ×
 * vencedor × competição nossa. `participant_id` só é preenchido quando o QID do vencedor está ligado
 * com segurança ao nosso time (`core.provider_map`, provider `wikidata`); sem ele a linha fica guardada
 * para auditoria, mas não conta. A contagem usada num jogo é a das edições decididas antes da partida.
 */
export const competitionTitle = core.table(
  'competition_title',
  {
    id: pkUuidV7(),
    competitionId: uuid('competition_id')
      .notNull()
      .references(() => competition.id),
    participantId: uuid('participant_id').references(() => participant.id),
    /** Ano da edição (o da temporada no nosso core: "2020–21" → 2020). */
    seasonYear: smallint('season_year').notNull(),
    /** Rótulo da edição para exibição ("2021", "2020–21"). */
    seasonLabel: text('season_label').notNull(),
    /** Data em que o título foi decidido (final da edição). */
    decidedOn: date('decided_on').notNull(),
    /** Fonte: QID da edição no Wikidata (proveniência). */
    editionQid: text('edition_qid').notNull(),
    /** QID do vencedor no Wikidata. */
    winnerQid: text('winner_qid').notNull(),
    /**
     * Nome do vencedor no Wikidata (rótulo em pt, es ou en): o que a galeria de campeões mostra quando ele
     * não tem time no catálogo (`participant_id` null, ex.: clube extinto).
     */
    winnerName: text('winner_name'),
    /** QID da competição no Wikidata. */
    competitionQid: text('competition_qid').notNull(),
    /** `wikidata` (P1346 da edição) ou `curated` (correção de edição com erro na fonte, ver `source_ref`). */
    source: text('source').notNull().default('wikidata'),
    /** Referência da correção curada (URL da lista oficial de campeões); null para `wikidata`. */
    sourceRef: text('source_ref'),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('competition_title_uq').on(t.competitionId, t.editionQid, t.winnerQid),
    index('competition_title_team_idx').on(t.participantId, t.competitionId, t.decidedOn),
  ],
);

/**
 * Cobertura dos títulos importados por competição (CLI `titulos:wikidata`): até que ano a lista de campeões
 * está completa, sem lacunas (ano sem edição, edição recusada pelas checagens). A contagem só vale para
 * partidas cuja temporada anterior está dentro de `complete_through`.
 */
export const competitionTitleCoverage = core.table('competition_title_coverage', {
  competitionId: uuid('competition_id')
    .primaryKey()
    .references(() => competition.id),
  competitionQid: text('competition_qid').notNull(),
  firstYear: smallint('first_year'),
  latestYear: smallint('latest_year'),
  /** Último ano com a lista completa desde `first_year` (null = nenhum). */
  completeThrough: smallint('complete_through'),
  /** Lacunas e edições recusadas: `[{ year, reason, edition_qid? }]`. */
  issues: jsonb('issues')
    .$type<{ year: number; reason: string; editionQid?: string }[]>()
    .notNull()
    .default([]),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Afastamentos de uma pessoa (`sidelined?players`): lesões, suspensões, doenças. */
export const personSidelined = core.table(
  'person_sidelined',
  {
    id: pkUuidV7(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    type: text('type').notNull(),
    startDate: date('start_date'),
    endDate: date('end_date'),
  },
  (t) => [unique('person_sidelined_uq').on(t.personId, t.type, t.startDate).nullsNotDistinct()],
);

// ─── evento canônico ─────────────────────────────────────────────────────────────────────────────

export type EventScore = {
  home: number | null;
  away: number | null;
  halftime?: { home: number | null; away: number | null };
  extratime?: { home: number | null; away: number | null } | null;
  penalty?: { home: number | null; away: number | null } | null;
  aggregate?: { home: number; away: number } | null;
  /** Parciais por período (quartos, sets, tempos, entradas) nos esportes além do futebol. */
  periods?: Record<string, { home: number | null; away: number | null }> | null;
  /** Detalhe do placar por lado (AFL: goals/behinds; beisebol: hits/errors). */
  breakdown?: { home: Record<string, number | null>; away: Record<string, number | null> } | null;
};

export type EventClock = { minute: number | null; extra: number | null; period: string | null };

/**
 * Componentes do score de importância (docs/06 §3), gravados junto com `importance`.
 * `flags` = sinais decisivos que entraram na conta; `stake_flags` = os vindos da tabela (motor de regras),
 * calculados pelo recálculo periódico e preservados pelo upsert da normalização.
 */
export type EventImportanceBreakdown = {
  tier: number;
  phase: number;
  derby: number;
  decisive: number;
  prestige: number;
  /** Perna do confronto de ida e volta (1 = ida, 2 = volta); null em jogo único ou pontos corridos. */
  leg: 1 | 2 | null;
  flags: string[];
  stake_flags: string[];
};

/** Fonte citada por um jogo provisório (comunicado oficial, página de ingressos...). */
export type EventProvisionalSource = { name: string; url: string; checkedAt: string | null };

/**
 * Jogo provisório (`config/fixtures/provisional.yaml`): anunciado oficialmente e ainda não publicado pelo
 * fornecedor. Continua gravado depois da junção com o oficial (`mergedAt`), como registro e para a CLI não
 * recriar o jogo; quem diz se o evento ainda é provisório é `core.event.is_provisional`.
 */
export type EventProvisional = {
  /** Chave estável da curadoria (única entre os eventos). */
  key: string;
  /** curated (YAML revisado por gente) | agent (proposto por agente, depois de revisado). */
  origin: 'curated' | 'agent';
  /** Quem anunciou data e local (ex.: "Conmebol"). */
  announcedBy: string | null;
  /** `false`: só a data é oficial; `starts_at` guarda o meio-dia no fuso do local. */
  timeConfirmed: boolean;
  sources: EventProvisionalSource[];
  /** Observação editorial livre, por idioma. */
  note: Record<string, string> | null;
  /** Quando o fornecedor publicou o jogo e o evento virou oficial (ISO 8601). */
  mergedAt?: string | null;
  /** Provedor e ID do jogo oficial que assumiu o evento. */
  mergedProvider?: string | null;
  mergedProviderEventId?: string | null;
};

export type GoalWatchSide = 'home' | 'away';

/** Gol que saiu da timeline e ainda não virou lance (ver `retracted-goals.ts` no core-writer). */
export type GoalWatchPending = {
  /** Instante da resposta em que o gol saiu. */
  since: string;
  goal: {
    minute: number | null;
    extra: number | null;
    type: string;
    detail: string | null;
    participantId: string | null;
    personId: string | null;
    assistPersonId: string | null;
    data: Record<string, unknown> | null;
  };
};

/** Memória da inferência de gol anulado entre uma resposta e outra do fornecedor. */
export type GoalWatch = {
  /** Quanto do placar de cada lado ainda pode ser retirado. */
  peak: Record<GoalWatchSide, number>;
  pending: GoalWatchPending[];
  /** VARs do fornecedor que já dispensaram um lance. */
  usedVars: { participantId: string | null; minute: number | null }[];
  /** Relógio mais adiantado já visto (`rank`: fase do jogo). */
  clock: { rank: number; minute: number | null; at: string } | null;
};

/**
 * Entidade primária do produto: existe mesmo que ninguém a transmita.
 * Ver docs/04-modelo-de-dados.md §3 (máquina de estados e last-known-good).
 */
export const event = core.table(
  'event',
  {
    id: pkUuidV7(),
    sport: text('sport')
      .notNull()
      .references(() => sport.slug),
    competitionId: uuid('competition_id').references(() => competition.id),
    seasonId: uuid('season_id').references(() => season.id),
    stageId: uuid('stage_id').references(() => stage.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAtExpected: timestamp('ends_at_expected', { withTimezone: true }).notNull(),
    status: eventStatus('status').notNull().default('scheduled'),
    /** Código original do fornecedor (NS, 1H, HT, 2H, ET, P, FT, AET, PEN, PST...). */
    statusDetail: text('status_detail'),
    clock: jsonb('clock').$type<EventClock>(),
    score: jsonb('score').$type<EventScore>(),
    venueId: uuid('venue_id').references(() => venue.id),
    /** Última atualização válida recebida da fonte. */
    lastValidAt: timestamp('last_valid_at', { withTimezone: true }),
    /** true quando servimos last-known-good porque a fonte falhou. */
    isStale: boolean('is_stale').notNull().default(false),
    /** De onde veio o status atual: provider (dado do fornecedor) | temporal (inferido pelo horário). */
    statusSource: text('status_source').notNull().default('provider'),
    /** Provedor dono do estado atual (precedência entre provedores, docs/03 §8). */
    sourceProvider: text('source_provider'),
    importance: integer('importance').notNull().default(0),
    /** Componentes do score de importância (null em eventos gravados antes da revisão de 2026-10). */
    importanceBreakdown: jsonb('importance_breakdown').$type<EventImportanceBreakdown>(),
    /** Clássico detectado pelos participantes (semantic.derby); some se o clássico sair da base. */
    derbyId: uuid('derby_id').references((): AnyPgColumn => derby.id, { onDelete: 'set null' }),
    /** Jogo anunciado que o fornecedor ainda não publicou; vira `false` na junção com o oficial. */
    isProvisional: boolean('is_provisional').notNull().default(false),
    /** Dados da curadoria do jogo provisório (fica depois da junção, com `mergedAt`). */
    provisional: jsonb('provisional').$type<EventProvisional>(),
    /**
     * Memória interna da inferência de gol anulado: nunca sai em resposta nenhuma. Gravada sem tocar em `updated_at`
     * e fora da lista de colunas do trigger do change feed.
     */
    goalWatch: jsonb('goal_watch').$type<GoalWatch>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('event_starts_at_idx').on(t.startsAt),
    index('event_status_idx').on(t.status),
    index('event_competition_starts_idx').on(t.competitionId, t.startsAt),
    index('event_sport_starts_idx').on(t.sport, t.startsAt),
    uniqueIndex('event_provisional_key_uq').on(sql`(${t.provisional}->>'key')`),
    index('event_provisional_idx')
      .on(t.competitionId, t.seasonId)
      .where(sql`${t.isProvisional}`),
    // jogos de uma temporada e de uma fase (times, contexto, chaveamento); criados sem travar (migration 0060)
    index('event_season_idx').on(t.seasonId),
    index('event_stage_idx').on(t.stageId),
    // jogos de um local, na página dele (#119); criado sem travar
    index('event_venue_starts_idx').on(t.venueId, t.startsAt),
    // jogo novo desde a última conta do resumo da home (`exploreRefreshReason`), sem varrer a tabela (migration 0190)
    index('event_created_at_idx').on(t.createdAt),
    // só os jogos ainda abertos (alguns milhares de 1,7 milhão): o relógio dos eventos (`advanceEventClock`) e o
    // "em andamento" (`IN_PLAY`) leem por `starts_at` sem passar pelos encerrados (migration 0190)
    index('event_open_starts_idx')
      .on(t.startsAt)
      .where(sql`${t.status} in ('scheduled', 'starting', 'live', 'break', 'suspended')`),
  ],
);

export const eventParticipant = core.table(
  'event_participant',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participant.id),
    /** home | away | lane | grid | corner_red | corner_blue */
    side: text('side').notNull(),
    position: integer('position'),
    result: jsonb('result'),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.participantId] }),
    index('event_participant_participant_idx').on(t.participantId),
  ],
);

export const eventStateLog = core.table(
  'event_state_log',
  {
    id: pkUuidV7(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    fromStatus: eventStatus('from_status'),
    toStatus: eventStatus('to_status').notNull(),
    /** provider | temporal | temporal_fallback | correction | editorial */
    reason: text('reason').notNull(),
    payload: jsonb('payload'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('event_state_log_event_idx').on(t.eventId, t.occurredAt)],
);

/**
 * Correção manual de um evento que a reingestão do fornecedor não desfaz (#1372). Só acréscimo: desfazer é uma linha
 * nova com `revokes` apontando a desfeita. Vale a correção mais recente de cada campo que ninguém desfez; o writer a
 * aplica por cima do que vem do fornecedor e anota em `provider_value`/`diverged_at` quando o fornecedor discorda.
 * Campos: `status` (valor = o status, ex.: "cancelled") e `score` (valor = { home, away }).
 */
export const eventOverride = core.table(
  'event_override',
  {
    id: pkUuidV7(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    field: text('field').notNull(),
    /** O valor imposto; null numa linha que só desfaz outra. */
    value: jsonb('value'),
    /** Linha que esta desfaz (a correção volta a não valer). */
    revokes: uuid('revokes'),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** O que o fornecedor mandou da última vez que discordou da correção (para revisão). */
    providerValue: jsonb('provider_value'),
    divergedAt: timestamp('diverged_at', { withTimezone: true }),
  },
  (t) => [
    index('event_override_event_idx').on(t.eventId, t.createdAt),
    // uma correção só se desfaz uma vez
    uniqueIndex('event_override_revokes_uq')
      .on(t.revokes)
      .where(sql`${t.revokes} is not null`),
    check('event_override_field_ck', sql`${t.field} in ('status', 'score')`),
    check('event_override_value_ck', sql`(${t.revokes} is null) = (${t.value} is not null)`),
  ],
);

export const eventIncident = core.table(
  'event_incident',
  {
    id: pkUuidV7(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    minute: integer('minute'),
    extra: integer('extra'),
    /** goal | card | subst | var | period | penalty | ... */
    type: text('type').notNull(),
    detail: text('detail'),
    participantId: uuid('participant_id').references(() => participant.id),
    personId: uuid('person_id').references(() => person.id),
    assistPersonId: uuid('assist_person_id').references(() => person.id),
    /** Posição estável na timeline do fornecedor, para upsert idempotente. */
    sequence: integer('sequence').notNull(),
    data: jsonb('data'),
  },
  (t) => [
    uniqueIndex('event_incident_seq_uq').on(t.eventId, t.sequence),
    // perfil do jogador: os times em que ele marcou, levou cartão ou foi substituído
    index('event_incident_person_idx').on(t.personId),
    // FKs: apagar ou fundir time/pessoa não varre a maior tabela do core (migration 0060)
    index('event_incident_participant_idx').on(t.participantId),
    index('event_incident_assist_person_idx')
      .on(t.assistPersonId)
      .where(sql`${t.assistPersonId} is not null`),
    // lances de VAR com o `detail` junto: a métrica de veredito desconhecido lê só o índice (index-only scan), sem ir
    // ao heap frio de ~10 mi de linhas (#1250). Substituiu o event_incident_var_idx da 0156 (sai na 0312, #2100).
    index('event_incident_var_detail_idx')
      .on(t.eventId, t.detail)
      .where(sql`${t.type} = 'var'`),
  ],
);

export const standing = core.table(
  'standing',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    group: text('group').notNull().default(''),
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participant.id),
    rank: integer('rank').notNull(),
    points: integer('points').notNull(),
    played: integer('played').notNull().default(0),
    won: integer('won').notNull().default(0),
    drawn: integer('drawn').notNull().default(0),
    lost: integer('lost').notNull().default(0),
    /** Das vitórias/derrotas, quantas foram na prorrogação ou nos pênaltis (hóquei); null nos outros esportes. */
    otWon: integer('ot_won'),
    otLost: integer('ot_lost'),
    goalsFor: integer('goals_for').notNull().default(0),
    goalsAgainst: integer('goals_against').notNull().default(0),
    form: text('form'),
    description: text('description'),
    /**
     * F1, piloto: a inscrição dele na temporada, do F1DB (`{ number, teams: [{ constructor, name }] }`): o número e o
     * nome de época da equipe valem também nos anos cujas corridas vieram de outra fonte (a api-sports manda o número
     * e o nome de hoje). Null nos outros esportes.
     */
    entry: jsonb('entry'),
    /** provider | computed (calculada localmente a partir dos resultados) */
    source: text('source').notNull().default('provider'),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.seasonId, t.group, t.participantId] }),
    // campanha de um time nas tabelas (teams.ts)
    index('standing_participant_idx').on(t.participantId),
  ],
);

/**
 * Estatísticas de um time numa temporada de competição (#893): o agregado do fornecedor (api-sports
 * `teams/statistics`) no nosso formato. As colunas são os totais; `stats` traz casa e fora, gols por faixa de
 * minuto, sequências, maiores placares, pênaltis, formações e cartões (`TeamSeasonStatsDetail` em
 * `@galaxie/providers`). Uma resposta mais antiga que `observed_at` nunca sobrescreve a linha.
 */
export const teamSeasonStat = core.table(
  'team_season_stat',
  {
    participantId: uuid('participant_id')
      .notNull()
      .references(() => participant.id),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    played: integer('played'),
    won: integer('won'),
    drawn: integer('drawn'),
    lost: integer('lost'),
    goalsFor: integer('goals_for'),
    goalsAgainst: integer('goals_against'),
    cleanSheets: integer('clean_sheets'),
    failedToScore: integer('failed_to_score'),
    /** Resultados na temporada (W/D/L), do mais recente ao mais antigo. */
    form: text('form'),
    stats: jsonb('stats').$type<Record<string, unknown>>().notNull(),
    /** Quando o fornecedor entregou estes números (coleta do raw). */
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.participantId, t.seasonId] }),
    index('team_season_stat_season_idx').on(t.seasonId),
  ],
);

// ─── mapeamento de provedores ────────────────────────────────────────────────────────────────────

/** Liga nossos IDs aos IDs de cada provedor (api-sports, sportmonks, provedor do cliente...). */
export const providerMap = core.table(
  'provider_map',
  {
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    provider: text('provider').notNull(),
    sport: text('sport').notNull(),
    providerId: text('provider_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.sport, t.entityType, t.providerId] }),
    index('provider_map_entity_idx').on(t.entityType, t.entityId),
  ],
);

// ─── específicos do futebol ──────────────────────────────────────────────────────────────────────

/** Espelho fiel da partida da api-sports v3 ligado ao evento canônico; detalhe completo em JSONB. */
export const footballFixture = core.table(
  'football_fixture',
  {
    eventId: uuid('event_id')
      .primaryKey()
      .references(() => event.id, { onDelete: 'cascade' }),
    providerFixtureId: integer('provider_fixture_id').notNull(),
    round: text('round'),
    referee: text('referee'),
    /** Objeto `fixture`/`league`/`teams`/`goals`/`score` do fornecedor. */
    summary: jsonb('summary').notNull(),
    /** Eventos, escalações, estatísticas e jogadores (de fixtures?id ou ids). */
    detail: jsonb('detail'),
    detailFetchedAt: timestamp('detail_fetched_at', { withTimezone: true }),
    /**
     * IDs do fornecedor de quem está em `detail.players` e dos técnicos de `detail.lineups`, mantidos por trigger
     * (migration 0061): o perfil da pessoa filtra as partidas por eles antes de abrir o `detail`. Nulo = linha
     * ainda não preenchida (o job fixture-people preenche as antigas); a consulta trata como "pode ter".
     */
    playerPids: integer('player_pids').array(),
    coachPids: integer('coach_pids').array(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('football_fixture_provider_uq').on(t.providerFixtureId)],
);

// ─── demais esportes ─────────────────────────────────────────────────────────────────────────────

/**
 * Espelho genérico do jogo/corrida/luta da api-sports nos 11 esportes além do futebol (issue #25),
 * ligado ao evento canônico: o item do fornecedor em `summary` (games, races, fights) e as partes
 * vindas de endpoints auxiliares (F1 `rankings/races`/`startinggrid`, MMA `fights/results`) em `detail`.
 */
export const sportEventDetail = core.table(
  'sport_event_detail',
  {
    eventId: uuid('event_id')
      .primaryKey()
      .references(() => event.id, { onDelete: 'cascade' }),
    sport: text('sport')
      .notNull()
      .references(() => sport.slug),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    /** game | race | fight */
    kind: text('kind').notNull(),
    summary: jsonb('summary').notNull(),
    detail: jsonb('detail'),
    detailFetchedAt: timestamp('detail_fetched_at', { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('sport_event_detail_provider_uq').on(t.provider, t.sport, t.providerEventId)],
);

// ─── derivados para leitura ──────────────────────────────────────────────────────────────────────

/**
 * Resumo da home "Explorar" pré-calculado (#596) pelo job `explore-summary` do ingestor (`@galaxie/explore`), que a
 * API lê numa consulta só. Uma linha por esporte e mercado: `('*','*')` traz a versão do formato e a janela,
 * `(esporte,'*')` os números do esporte, `('*',país)` a liga principal e os clubes em destaque, `(esporte,país)` os
 * jogos, o destaque e os anunciados do país naquele esporte (só os pares com algum jogo). O job reescreve tudo numa
 * transação; `generated_at` é o mesmo em todas as linhas.
 */
export const exploreSummary = core.table(
  'explore_summary',
  {
    /** Slug do esporte, ou `*` na linha que vale para todos. */
    sport: text('sport').notNull(),
    /** Código do país (mercado), ou `*` na linha sem país. */
    market: text('market').notNull(),
    data: jsonb('data').notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.sport, t.market] })],
);
