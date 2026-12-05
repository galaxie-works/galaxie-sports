import * as z from 'zod';

/**
 * Escopos de uma competição na página de um país (docs/09 §2.1). `regional` = doméstica estadual ou de
 * região do país (estaduais, Copa do Nordeste), separada das nacionais (lista `regional` do escopo).
 */
export const COMPETITION_SCOPES = [
  'domestic',
  'continental_clubs',
  'national_teams',
  'world_clubs',
  'regional',
] as const;
export type CompetitionScope = (typeof COMPETITION_SCOPES)[number];

/** Escopos declarados em config/geo/competition-scope.yaml (o doméstico vem do país da competição). */
export const INTERNATIONAL_SCOPES = ['continental_clubs', 'national_teams', 'world_clubs'] as const;
export type InternationalScope = (typeof INTERNATIONAL_SCOPES)[number];

/** Código reservado às competições globais: todos os países participam. */
export const GLOBAL_CONFEDERATION = 'FIFA';

/** Código de país da api-sports: ISO2 ou extensão (GB-ENG). */
const CountryCode = z
  .string()
  .regex(/^[A-Z]{2}(-[A-Z]{3})?$/, 'código de país (ISO2 ou extensão como GB-ENG)');
const ConfederationCode = z.string().regex(/^[A-Z]{3,8}$/, 'código de confederação em maiúsculas');
const Slug = z.string().regex(/^[a-z0-9-]+$/, 'slug em minúsculas');

/** Texto i18n: `en` obrigatório; pt-BR e es são as traduções esperadas. */
export const I18nName = z
  .object({ en: z.string().min(1) })
  .catchall(z.string().min(1))
  .refine((v) => Object.keys(v).every((k) => /^[a-z]{2}(-[A-Z]{2})?$/.test(k)), 'chave de locale inválida');
export type I18nName = z.infer<typeof I18nName>;

export const MemberCountry = z.strictObject({
  code: CountryCode,
  ioc: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  name: I18nName,
  /**
   * Esporte da liga principal e dos clubes em destaque do país no Explorar (#1454); ausente, futebol. Tem de ser
   * um esporte do menu (`navigation.sports`).
   */
  main_sport: Slug.optional(),
});

export const Confederation = z.strictObject({
  code: ConfederationCode,
  name: I18nName,
  members: z.array(MemberCountry).min(1),
});

export const NavigationSport = z.strictObject({ slug: Slug, name: I18nName });

export const GeoFile = z.strictObject({
  schema_version: z.literal(1),
  /**
   * Esportes do menu. Os países da navegação não ficam aqui: vêm do catálogo no banco (os que têm liga nacional de
   * primeira divisão, @galaxie/explore).
   */
  navigation: z.strictObject({
    sports: z.array(NavigationSport).min(1),
  }),
  regions: z.record(z.string().regex(/^[A-Z-]+$/), ConfederationCode).default({}),
  /** Mercados ativos (ISO2): relevância por país (`relevance_by_market`) no detalhe do evento. */
  markets: z.array(CountryCode).default([]),
  /** Mercados do Onde Assistir (subconjunto de `markets`): os que têm emissoras e direitos pesquisados. */
  wtw_markets: z.array(CountryCode).default([]),
  /** América Latina e Caribe hispânico, na ordem de prioridade regional; todo país com `ioc`. */
  latam: z.array(CountryCode).default([]),
  /** Países em destaque na home do Explorar (subconjunto de `markets`). */
  featured_countries: z.array(CountryCode).default([]),
  /** Mercados com tabela própria de pacotes da Cosmos (subconjunto de `markets`); o primeiro é o padrão. */
  package_markets: z.array(CountryCode).default([]),
  /** Mercados da pesquisa de escalações nos portais (subconjunto de `markets`). */
  lineup_markets: z.array(CountryCode).default([]),
  /** Países do perfil do torcedor além dos mercados (ISO 3166-1 alfa-2, fora de `markets`). */
  fan_extra_countries: z.array(z.string().regex(/^[A-Z]{2}$/, 'ISO2')).default([]),
  confederations: z.array(Confederation).min(1),
});
export type GeoFile = z.output<typeof GeoFile>;

export const ScopeEntry = z
  .strictObject({
    slug: Slug,
    api_sports_id: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
    scope: z.enum(INTERNATIONAL_SCOPES),
    confederations: z.array(ConfederationCode).default([]),
    countries: z.array(CountryCode).default([]),
  })
  .refine((e) => e.confederations.length + e.countries.length > 0, {
    message: 'informe `confederations` e/ou `countries`',
  });
export type ScopeEntryInput = z.output<typeof ScopeEntry>;

export const ScopeFile = z.strictObject({
  schema_version: z.literal(1),
  sports: z.record(
    Slug,
    z.strictObject({
      competitions: z.array(ScopeEntry).default([]),
      excluded: z.array(Slug).default([]),
      /**
       * Domésticas nacionais em destaque: vêm primeiro no grupo do país, nesta ordem e antes do tier (as
       * divisões em ordem, depois as copas nacionais). A primeira de cada país é a liga principal.
       */
      featured: z.array(Slug).default([]),
      /**
       * Domésticas estaduais ou regionais (Carioca, Copa do Nordeste): grupo próprio na página do país,
       * depois das nacionais, nesta ordem (dentro do mesmo tier). As demais domésticas são nacionais.
       */
      regional: z.array(Slug).default([]),
    }),
  ),
});
export type ScopeFile = z.output<typeof ScopeFile>;

/** Teto dos pontos de audiência de uma competição num mercado (config/geo/market-audience.yaml). */
export const MAX_AUDIENCE = 40;

const AudiencePoints = z.number().int().min(0).max(MAX_AUDIENCE);
/** Pontos por competição, por esporte. */
const AudienceBySport = z.record(Slug, z.record(Slug, AudiencePoints));

export const AudienceFile = z.strictObject({
  schema_version: z.literal(1),
  /** Pontos em todos os mercados. */
  common: AudienceBySport.default({}),
  /** Pontos por mercado (ISO2); substituem os de `common` para a mesma competição. */
  markets: z.record(z.string().regex(/^[A-Z]{2}$/, 'mercado ISO2'), AudienceBySport).default({}),
  /**
   * Peso de cada mercado (0 a 1) na prioridade das buscas de vídeos relacionados (services/ai-agents). Mercado
   * ativo sem peso aqui usa o peso de reserva do agente.
   */
  market_weights: z
    .record(z.string().regex(/^[A-Z]{2}$/, 'mercado ISO2'), z.number().min(0).max(1))
    .optional(),
});
export type AudienceFile = z.output<typeof AudienceFile>;
