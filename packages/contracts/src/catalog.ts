import 'zod-openapi';
import * as z from 'zod';
import {
  AssetUrl,
  CountryRef,
  LocaleQuery,
  LogoCredit,
  LogoFormats,
  LogoSizes,
  LogoSource,
  PaginationQuery,
  ProviderName,
  TeamDisplayName,
} from './common.js';
import { Photo, TeamLivery } from './racing.js';

// ─── esportes ────────────────────────────────────────────────────────────────────────────────────

export const Sport = z
  .object({
    slug: z.string().meta({ example: 'football' }),
    name: z.string().meta({ example: 'Futebol' }),
    competitions: z.number().int().meta({ description: 'Competitions in the catalog.' }),
    mirror: z
      .string()
      .nullable()
      .meta({ description: 'Deprecated: always null.', deprecated: true, example: null }),
  })
  .meta({ id: 'Sport' });
export type Sport = z.infer<typeof Sport>;

// ─── países ──────────────────────────────────────────────────────────────────────────────────────

export const Country = z
  .object({
    code: z
      .string()
      .meta({ description: 'ISO 3166-1 alpha-2 (or an extension such as GB-ENG; WORLD).', example: 'BR' }),
    name: z.string().meta({ example: 'Brasil' }),
    ioc_code: z.string().nullable().meta({ example: 'BRA' }),
    confederation: z.string().nullable().meta({ example: 'CONMEBOL' }),
    flag: AssetUrl,
  })
  .meta({ id: 'Country' });
export type Country = z.infer<typeof Country>;

// ─── competições ─────────────────────────────────────────────────────────────────────────────────

export const SeasonRef = z
  .object({ year: z.number().int().meta({ example: 2026 }), label: z.string().meta({ example: '2026' }) })
  .meta({ id: 'SeasonRef' });

export const Season = z
  .object({
    year: z.number().int().meta({ example: 2026 }),
    label: z.string().meta({ example: '2025/26' }),
    start_date: z.iso.date().nullable(),
    end_date: z.iso.date().nullable(),
    current: z.boolean(),
    coverage: z.unknown().nullable().meta({ description: 'Coverage reported by the data source.' }),
  })
  .meta({ id: 'Season' });
export type Season = z.infer<typeof Season>;

export const COMPETITION_TYPES = ['league', 'cup', 'tournament', 'multisport'] as const;

export const CompetitionSummary = z
  .object({
    id: z.uuid(),
    slug: z.string().meta({ example: 'libertadores' }),
    sport: z.string().meta({ example: 'football' }),
    name: z.string().meta({ description: 'Localized name (or the official one).', example: 'Libertadores' }),
    official_name: z.string().meta({ example: 'CONMEBOL Libertadores' }),
    nicknames: z.array(z.string()).meta({ example: ['Glória Eterna', 'Liberta'] }),
    type: z.enum(COMPETITION_TYPES),
    tier: z.number().int().min(1).max(3).meta({ description: '1 = full coverage; 3 = mirror only.' }),
    country: CountryRef.nullable(),
    level: z
      .enum(['national', 'regional'])
      .nullable()
      .optional()
      .meta({
        description:
          'Level of a domestic competition: `national` (Série A to D, Copa do Brasil) or `regional` ' +
          '(state championships, Copa do Nordeste); null for international competitions. Absent from ' +
          'blocks that do not include the level.',
        example: 'national',
      }),
    order: z
      .number()
      .int()
      .nullable()
      .optional()
      .meta({
        description:
          'Editorial position of the domestic competition in the country, within its level (Série A 0, ' +
          'Copa do Brasil 1, Série B 2…; Paulista 0, Carioca 1… for regional ones); null when there is ' +
          'no position (ordered by tier and name).',
        example: 0,
      }),
    logo: AssetUrl,
    current_season: SeasonRef.nullable(),
  })
  .meta({ id: 'CompetitionSummary' });
export type CompetitionSummary = z.infer<typeof CompetitionSummary>;

export const Competition = CompetitionSummary.extend({
  logo_source: LogoSource,
  logo_formats: LogoFormats,
  logo_sizes: LogoSizes,
  logo_credit: LogoCredit.nullable().meta({
    description:
      'Logo credit when the logo comes from Wikimedia Commons (`logo_source` = `commons`); null ' +
      'otherwise.',
  }),
  trophy_nickname: z.string().nullable(),
  external_ids: z.record(z.string(), z.string()).meta({
    description: 'IDs at open data sources (Wikidata, F1DB, FEI), to match against your own data.',
    example: { wikidata: 'Q206813' },
  }),
  seasons: z.array(Season),
}).meta({ id: 'Competition' });
export type Competition = z.infer<typeof Competition>;

export const CompetitionsQuery = LocaleQuery.extend(PaginationQuery.shape).extend({
  sport: z.string().max(40).optional().meta({ example: 'football' }),
  country: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({ description: 'Country code.', example: 'BR' }),
  tier: z.coerce.number().int().min(1).max(3).optional(),
  q: z.string().trim().min(2).max(80).optional().meta({ description: 'Search by name, slug or nickname.' }),
});
export type CompetitionsQuery = z.input<typeof CompetitionsQuery>;

export const CompetitionParams = z.object({
  id: z.string().min(1).max(120).meta({ description: 'Competition UUID or slug.', example: 'libertadores' }),
});

export const StandingsParams = CompetitionParams.extend({
  season: z
    .string()
    .regex(/^(\d{4}|current)$/, 'use the year (e.g. 2026) or "current"')
    .meta({ description: 'Season year or `current`.', example: '2026' }),
});

// ─── tabelas ─────────────────────────────────────────────────────────────────────────────────────

export const ParticipantRef = z
  .object({
    id: z.uuid(),
    name: TeamDisplayName,
    provider_name: ProviderName,
    short_name: z.string().nullable(),
    logo: AssetUrl,
  })
  .meta({ id: 'ParticipantRef' });

export const StandingRow = z
  .object({
    rank: z.number().int(),
    participant: ParticipantRef,
    points: z.number().int(),
    played: z.number().int(),
    won: z.number().int(),
    drawn: z.number().int(),
    lost: z.number().int(),
    ot_won: z
      .number()
      .int()
      .nullable()
      .meta({
        description:
          'Of the wins (`won`), how many came in overtime or on penalties (hockey; in football, a ' +
          'shootout that awards a point, as in the Leagues Cup); null otherwise.',
      }),
    ot_lost: z
      .number()
      .int()
      .nullable()
      .meta({
        description:
          'Of the losses (`lost`), how many came in overtime or on penalties (hockey; in football, a ' +
          'shootout that awards a point, as in the Leagues Cup); null otherwise.',
      }),
    goals_for: z.number().int(),
    goals_against: z.number().int(),
    goal_diff: z.number().int(),
    bonus_points: z
      .number()
      .int()
      .nullable()
      .optional()
      .meta({
        description:
          'Rugby: bonus points (tries and narrow defeats) included in `points`, from the competition ' +
          'rules; null when the row does not add up. Absent where the rules have no bonus.',
        example: 7,
      }),
    form: z.string().nullable().meta({ example: 'WWDLW' }),
    description: z.string().nullable().meta({ example: 'Promotion - CONMEBOL Libertadores' }),
    photo: Photo.nullable()
      .optional()
      .meta({
        description:
          'Racing (F1): driver portrait from the freely licensed collection, with its credit (the same ' +
          'as `/v1/teams/{id}/photos`); null when there is no portrait. Absent for other sports.',
      }),
    season_team: z
      .object({
        id: z
          .uuid()
          .nullable()
          .meta({ description: 'The team in the catalog (`/v1/teams/{id}`), when linked.' }),
        name: z.string().meta({
          description: "Team name in that season (McLaren in 1988, not today's name).",
          example: 'McLaren',
        }),
        livery: TeamLivery.nullable(),
      })
      .nullable()
      .optional()
      .meta({
        description:
          'Racing (F1): the team for the season, with its period name and curated livery. In the ' +
          "drivers' championship, the team the driver raced most for that year; in the constructors' " +
          'championship, the team itself. Absent for other sports.',
      }),
    podiums: z
      .number()
      .int()
      .nullable()
      .optional()
      .meta({
        description:
          'Racing (F1): podiums in the season (Grands Prix only, sprints excluded). Absent for other ' +
          'sports.',
        example: 11,
      }),
  })
  .meta({ id: 'StandingRow' });

/** Papel da tabela na temporada, pelo regulamento da competição (config/rules, `tables:`). */
export const STANDINGS_TABLE_KINDS = ['phase', 'annual', 'relegation_average', 'other'] as const;
export const StandingsTableKind = z.enum(STANDINGS_TABLE_KINDS).meta({
  id: 'StandingsTableKind',
  description:
    '`phase`: main table of a phase (Apertura, Clausura, group stage, league format); `annual`: ' +
    'annual/aggregate table (sum of the phases); `relegation_average`: promedios (average points over ' +
    'several seasons, decides relegation); `other`: auxiliary table exposed as received from the ' +
    'source (e.g. quadrangulares).',
});

export const Standings = z
  .object({
    competition_id: z.uuid(),
    sport: z.string().meta({
      description: 'Sport of the competition, to choose the columns (wins, sets, point difference…).',
      example: 'football',
    }),
    season: SeasonRef,
    groups: z.array(
      z.object({
        name: z
          .string()
          .nullable()
          .meta({ description: 'Group as named by the source (null in a single-group league).' }),
        display_name: z
          .string()
          .nullable()
          .meta({
            description:
              "Display name of the table in the requested language: from the competition's regulations " +
              '(e.g. "Apertura · Zona A", "Tabla anual"); without regulations, the source\'s generic name ' +
              'translated ("Group A" → "Grupo A", "Championship Round" → "Disputa pelo título"). Null ' +
              "when the source's name is a proper name (e.g. the league's) and should be shown as is.",
            example: 'Apertura · Zona A',
          }),
        table: StandingsTableKind.nullable().meta({
          description:
            'Role of the table; null when there are no table regulations or the group is not recognized.',
        }),
        table_key: z.string().nullable().meta({
          description: 'Table key in the regulations (`apertura`, `clausura`, `annual`, `promedios`…).',
          example: 'apertura',
        }),
        current: z
          .boolean()
          .nullable()
          .meta({
            description:
              'Main table of the phase in progress (the last phase with a match played). Null when there ' +
              'are no table regulations.',
          }),
        division_of: z
          .string()
          .nullable()
          .optional()
          .meta({
            description:
              'For a division (MLB, NHL), the key of the table it belongs to (`table_key` of the league or ' +
              'conference, e.g. `east`); its `current` follows that table. Null or absent for any other group.',
            example: 'east',
          }),
        source: z.enum(['provider', 'computed']).nullable().meta({
          description: "Origin of the group's rows: from the source or computed from results.",
        }),
        rows: z.array(StandingRow),
      }),
    ),
    source: z.enum(['provider', 'computed']).nullable(),
    updated_at: z.string().nullable().meta({ description: 'ISO 8601 in the requested time zone (`tz`).' }),
  })
  .meta({ id: 'Standings' });
export type Standings = z.infer<typeof Standings>;

// ─── venues ──────────────────────────────────────────────────────────────────────────────────────

export const FormerName = z
  .object({
    name: z.string().meta({ example: 'Allianz Parque' }),
    from: z.iso
      .date()
      .nullable()
      .meta({ description: 'First known day; null when the source does not say.' }),
    until: z.iso
      .date()
      .meta({ description: 'Last day the name was in use (or seen).', example: '2026-05-03' }),
    origin: z.enum(['curated', 'provider']).meta({
      description:
        '`curated` = semantic database (editorial review, takes precedence over the source); ' +
        "`provider` = derived from the source's matches (the name each match carried on the day).",
    }),
    confidence: z.enum(['high', 'low']).meta({
      description:
        '`high` = editorially confirmed; `low` = derived from the source: a **hint** for search and ' +
        'name matching, not a confirmed fact (may be a temporary venue or a tournament name). To ' +
        'display to end users, use only `high`.',
      example: 'high',
    }),
  })
  .meta({
    id: 'FormerName',
    description:
      'Former name. Names of origin `provider` (confidence `low`) never replace the current name and ' +
      'should not be displayed as fact.',
  });
export type FormerName = z.infer<typeof FormerName>;

export const Venue = z
  .object({
    id: z.uuid(),
    name: z.string().meta({
      description:
        "Current name: the curated one (semantic database) when available, otherwise the source's. " +
        'Matches played before a name change also use the current name.',
      example: 'Nubank Parque',
    }),
    city: z.string().nullable(),
    country: CountryRef.nullable(),
    capacity: z.number().int().nullable(),
    surface: z.string().nullable(),
    image: AssetUrl,
    provider_name: z.string().meta({
      description: 'Name as sent by the data source (may be out of date).',
      example: 'Allianz Parque',
    }),
    former_names: z.array(FormerName).meta({
      description:
        'Former names: curated ones (`confidence: high`) first, then source hints (`low`), each group ' +
        'from most recent to oldest.',
    }),
    home_teams: z.array(ParticipantRef).meta({
      description: "Teams that play their home matches here, limited to your plan's sports.",
    }),
  })
  .meta({ id: 'Venue' });
export type Venue = z.infer<typeof Venue>;

export const IdParams = z.object({ id: z.uuid() });
