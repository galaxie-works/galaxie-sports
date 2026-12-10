import 'zod-openapi';
import * as z from 'zod';
import { COMPETITION_CONTEXTS } from './events.js';
import { AssetUrl, LocaleQuery } from './common.js';
import { MOMENTUM_VALUES } from './events.js';

/*
 * Contratos da camada semântica (docs/06 §5, issues #43 e #45): clássicos, cartão de identidade do time,
 * rivais, glossário por mercado e copy contextual.
 */

/** Status editorial da base semântica (data/knowledge/SCHEMA.md). */
export const REVIEW_STATUSES = ['draft', 'reviewed', 'approved'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Filtro de status editorial mínimo (o servidor nunca aceita menos que o seu piso configurado). */
export const ReviewQuery = LocaleQuery.extend({
  min_review_status: z
    .enum(REVIEW_STATUSES)
    .optional()
    .meta({
      description:
        "Minimum editorial status accepted (draft < reviewed < approved). Can only raise the server's " +
        'minimum (default approved); never lower it.',
      example: 'approved',
    }),
});
export type ReviewQuery = z.input<typeof ReviewQuery>;

const ReviewStatusField = z
  .enum(REVIEW_STATUSES)
  .meta({ description: 'Editorial status of the item (draft, reviewed, approved).' });

const TeamKey = z
  .string()
  .min(1)
  .max(120)
  .meta({ description: 'Participant UUID or semantic profile slug.', example: 'palmeiras' });

// ─── referências ─────────────────────────────────────────────────────────────────────────────────

export const SemanticTeamRef = z
  .object({
    slug: z.string().meta({ example: 'palmeiras' }),
    participant_id: z
      .uuid()
      .nullable()
      .meta({ description: 'Participant ID once the profile has been linked to a team.' }),
    name: z.string().meta({ description: 'Localized name (or the short one).', example: 'Palmeiras' }),
    country: z.string().meta({ example: 'BR' }),
    kind: z.enum(['club', 'national_team']),
  })
  .meta({ id: 'SemanticTeamRef' });
export type SemanticTeamRef = z.infer<typeof SemanticTeamRef>;

export const DerbyRef = z
  .object({
    slug: z.string().meta({ example: 'choque-rei' }),
    name: z.string().meta({ example: 'Choque-Rei' }),
    intensity: z.number().int().min(1).max(5),
  })
  .meta({ id: 'DerbyRef' });

// ─── clássicos ───────────────────────────────────────────────────────────────────────────────────

export const DERBY_SCOPES = ['city', 'state', 'national', 'continental', 'international'] as const;

export const DerbySummary = z
  .object({
    slug: z.string().meta({ example: 'choque-rei' }),
    name: z.string().meta({ description: 'Localized name.', example: 'Choque-Rei' }),
    aliases: z.array(z.string()).meta({ example: ['San-Pal'] }),
    scope: z.enum(DERBY_SCOPES),
    intensity: z
      .number()
      .int()
      .min(1)
      .max(5)
      .meta({ description: "1–5 (5 = the country's biggest rivalry)." }),
    teams: z.array(SemanticTeamRef).length(2),
    review_status: ReviewStatusField,
  })
  .meta({ id: 'DerbySummary' });
export type DerbySummary = z.infer<typeof DerbySummary>;

export const DerbiesQuery = ReviewQuery.extend({
  country: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({ description: 'Country of one of the teams (ISO2; England = GB-ENG).', example: 'BR' }),
  team: TeamKey.optional(),
});
export type DerbiesQuery = z.input<typeof DerbiesQuery>;

export const DerbySideScore = z.object({
  slug: z.string(),
  participant_id: z.uuid(),
  name: z.string(),
  score: z.number().int(),
});

export const DerbyMatch = z
  .object({
    event_id: z.uuid(),
    starts_at: z.string().meta({ description: 'ISO 8601 in the requested time zone (`tz`).' }),
    competition: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }).nullable(),
    home: DerbySideScore,
    away: DerbySideScore,
    winner: z.string().nullable().meta({ description: 'Winner slug; null = draw.' }),
    penalties: z
      .object({ home: z.number().int(), away: z.number().int() })
      .nullable()
      .meta({ description: 'Penalty shootout (does not change the result in the head-to-head record).' }),
  })
  .meta({ id: 'DerbyMatch' });
export type DerbyMatch = z.infer<typeof DerbyMatch>;

export const DerbyRetrospect = z
  .object({
    available: z
      .boolean()
      .meta({ description: 'false when the two teams are not yet linked to participants in our database.' }),
    source: z.literal('core').meta({ description: 'Computed from finished events in our database.' }),
    scope: z.literal('database').meta({
      description:
        'Scope: only matches in the Galaxie database (usually the last few years). This is not the ' +
        'overall head-to-head history; that comes in `all_time`.',
    }),
    since: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Year of the first match in scope; null without matches.', example: 2013 }),
    matches: z.number().int(),
    draws: z.number().int(),
    teams: z.array(
      z.object({
        slug: z.string(),
        wins: z.number().int(),
        goals: z.number().int(),
      }),
    ),
    biggest_wins: z
      .array(DerbyMatch)
      .meta({ description: 'Up to 3 biggest wins (largest margin; tiebreak: more goals, most recent).' }),
    last_5: z.array(DerbyMatch).meta({ description: 'Last 5 meetings, most recent first.' }),
    first_match_at: z.string().nullable(),
    last_match_at: z.string().nullable(),
  })
  .meta({ id: 'DerbyRetrospect' });
export type DerbyRetrospect = z.infer<typeof DerbyRetrospect>;

export const DerbyAllTime = z
  .object({
    matches: z.number().int().meta({ example: 126 }),
    draws: z.number().int().meta({ example: 20 }),
    teams: z.array(
      z.object({
        slug: z.string(),
        wins: z.number().int(),
        goals: z
          .number()
          .int()
          .nullable()
          .meta({ description: 'null when the source does not publish goals.' }),
      }),
    ),
    basis: z.enum(['all', 'official']).meta({
      description: '`all` = all matches (including friendlies); `official` = official matches only.',
    }),
    as_of: z.iso
      .date()
      .meta({ description: 'Reference date for the figures (last match counted by the source).' }),
    sources: z.array(z.string()).min(1),
    review_status: ReviewStatusField,
  })
  .meta({
    id: 'DerbyAllTime',
    description:
      'Overall head-to-head record, curated from public sources and reviewed in the semantic database. ' +
      "Not computed from the database's matches: for that, see `retrospect`.",
  });
export type DerbyAllTime = z.infer<typeof DerbyAllTime>;

export const DerbyUpcomingEvent = z
  .object({
    event_id: z.uuid(),
    starts_at: z.string(),
    status: z.string(),
    competition: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }).nullable(),
    participants: z.array(
      z.object({ side: z.string(), id: z.uuid(), name: z.string(), slug: z.string().nullable() }),
    ),
  })
  .meta({ id: 'DerbyUpcomingEvent' });

/** Locale dos textos livres servidos (docs/06 §3.3). */
const TextLocaleField = z.string().meta({
  description:
    'Locale the free texts came from (identity, mascot, fans, colors; origin and trivia for derbies): ' +
    'the requested one, the language (es-AR → es), or the database original when no translation has ' +
    'been published for the market yet.',
  example: 'es',
});

export const Derby = DerbySummary.extend({
  labels: z.record(z.string(), z.string()).meta({ description: 'Name per market.' }),
  first_match: z.iso.date().nullable(),
  origin: z.string().nullable(),
  trivia: z.array(z.string()),
  text_locale: TextLocaleField,
  sources: z.array(z.string()),
  next_event: DerbyUpcomingEvent.nullable(),
  all_time: DerbyAllTime.nullable().meta({
    description:
      'Curated overall record; null when there is no reliable figure or it is below the requested ' +
      'status.',
  }),
  retrospect: DerbyRetrospect,
}).meta({ id: 'Derby' });
export type Derby = z.infer<typeof Derby>;

export const DerbyParams = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug inválido')
    .max(80)
    .meta({ example: 'choque-rei' }),
});

export const UpcomingDerbiesQuery = ReviewQuery.extend({
  days: z.coerce.number().int().min(1).max(30).default(7).meta({ description: 'Window in days (1–30).' }),
  country: DerbiesQuery.shape.country,
});
export type UpcomingDerbiesQuery = z.input<typeof UpcomingDerbiesQuery>;

export const UpcomingDerby = DerbyUpcomingEvent.extend({ derby: DerbySummary }).meta({
  id: 'UpcomingDerby',
});
export type UpcomingDerby = z.infer<typeof UpcomingDerby>;

// ─── times ───────────────────────────────────────────────────────────────────────────────────────

/** Times na camada semântica aceitam UUID do participante ou slug do perfil. */
export const SemanticTeamParams = z.object({ id: TeamKey });

export const TeamRival = z
  .object({
    team: SemanticTeamRef,
    derby: DerbyRef.nullable(),
    intensity: z.number().int().min(1).max(5).nullable(),
    mutual: z.boolean().meta({ description: 'Both teams list each other as rivals.' }),
  })
  .meta({ id: 'TeamRival' });
export type TeamRival = z.infer<typeof TeamRival>;

export const TeamSemantic = z
  .object({
    slug: z.string().meta({ example: 'palmeiras' }),
    participant_id: z.uuid().nullable(),
    kind: z.enum(['club', 'national_team']),
    country: z.string().meta({ example: 'BR' }),
    name: z.string().meta({ description: 'Localized name.', example: 'Palmeiras' }),
    official_name: z.string(),
    short_name: z.string(),
    abbreviation: z.string().nullable(),
    logo: AssetUrl,
    city: z.string().nullable(),
    region: z.string().nullable(),
    founded: z.string().nullable(),
    colors: z.array(z.string()),
    nicknames: z
      .array(z.string())
      .meta({ description: 'Preferred nicknames in the market first.', example: ['Verdão'] }),
    mascot: z.string().nullable(),
    fans: z.object({ demonym: z.string().nullable(), group_nicknames: z.array(z.string()) }),
    rallying_cries: z.array(z.string()).meta({ example: ['Avanti, Palestra!'] }),
    stadium: z
      .object({
        name: z.string(),
        nicknames: z.array(z.string()),
        former_names: z
          .array(z.object({ name: z.string(), until: z.iso.date() }))
          .meta({ example: [{ name: 'Allianz Parque', until: '2026-05-03' }] }),
        city: z.string().nullable(),
      })
      .nullable(),
    rivals: z.array(TeamRival),
    identity: z.array(z.string()),
    text_locale: TextLocaleField,
    copy_hints: z
      .object({
        locale: z.string().nullable().meta({ description: 'Locale the tips came from (with fallback).' }),
        cheer: z.array(z.string()),
        nicknames: z.array(z.string()),
      })
      .meta({ description: 'Microcopy suggestions for the requested market (fan tone, never offensive).' }),
    world_cup_titles: z.number().int().nullable(),
    sources: z.array(z.string()),
    review_status: ReviewStatusField,
  })
  .meta({ id: 'TeamSemantic' });
export type TeamSemantic = z.infer<typeof TeamSemantic>;

export const TeamRivals = z
  .object({ team: SemanticTeamRef, data: z.array(TeamRival) })
  .meta({ id: 'TeamRivals' });
export type TeamRivals = z.infer<typeof TeamRivals>;

// ─── glossário ───────────────────────────────────────────────────────────────────────────────────

export const GLOSSARY_CATEGORIES = ['support', 'rivalry', 'fans', 'match', 'competition'] as const;
export const COPY_INTENTS = ['inform', 'anticipate', 'cheer', 'rivalry', 'urgency', 'decisive'] as const;

export const GlossaryQuery = ReviewQuery.extend({
  category: z.enum(GLOSSARY_CATEGORIES).optional(),
  region: z
    .string()
    .regex(/^[A-Za-z]{2}-[A-Za-z0-9]{1,3}$/)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({
      description:
        'ISO 3166-2 subdivision (e.g. BR-RS). Returns the nationwide terms plus the ones used in that region; without it, every term comes back.',
      example: 'BR-RS',
    }),
});
export type GlossaryQuery = z.input<typeof GlossaryQuery>;

export const GlossaryTerm = z
  .object({
    key: z.string().meta({ example: 'secar' }),
    term: z.string().meta({ example: 'secar' }),
    meaning: z.string(),
    example: z.string().nullable(),
    category: z.enum(GLOSSARY_CATEGORIES),
    copy_intents: z.array(z.enum(COPY_INTENTS)),
    requires: z
      .enum(['declared_rival', 'declared_affinity'])
      .nullable()
      .meta({ description: 'copy_permission restriction.' }),
    regions: z.array(z.string()).meta({
      description: 'ISO 3166-2 subdivisions where the term is used; empty when it is used nationwide.',
      example: ['BR-RS'],
    }),
    note: z.string().nullable(),
    sources: z.array(z.string()),
    review_status: ReviewStatusField,
  })
  .meta({ id: 'GlossaryTerm' });
export type GlossaryTerm = z.infer<typeof GlossaryTerm>;

export const Glossary = z
  .object({
    locale: z.string().meta({ description: 'Requested locale.', example: 'es-AR' }),
    source_locale: z.string().nullable().meta({
      description: 'Locale the terms came from (differs from the requested one when there was a fallback).',
    }),
    data: z.array(GlossaryTerm),
  })
  .meta({ id: 'Glossary' });
export type Glossary = z.infer<typeof Glossary>;

// ─── copy contextual ─────────────────────────────────────────────────────────────────────────────

export const AFFINITY_TYPES = ['heart', 'support', 'sympathy', 'rival', 'interest'] as const;
export const AFFINITY_SOURCES = ['explicit', 'inferred'] as const;

export const CopyQuery = ReviewQuery.extend({
  sport: z.string().max(40).default('football').meta({ example: 'football' }),
  intent: z.enum(COPY_INTENTS).meta({ example: 'cheer' }),
  tone: z.coerce
    .number()
    .int()
    .min(1)
    .max(4)
    .default(2)
    .meta({ description: '1 informative · 2 friendly · 3 fan · 4 high energy (requested ceiling).' }),
  affinity_type: z.enum(AFFINITY_TYPES).optional(),
  affinity_source: z
    .enum(AFFINITY_SOURCES)
    .optional()
    .meta({ description: 'explicit = declared by the user; inferred = deduced (informative copy only).' }),
  momentum: z.enum(MOMENTUM_VALUES).optional(),
  context: z.enum(COMPETITION_CONTEXTS).optional(),
  team: TeamKey.optional().meta({
    description: 'Team mentioned (UUID or slug): fills {team} and {nickname}.',
  }),
  rival: TeamKey.optional().meta({ description: 'Rival mentioned (UUID or slug): fills {rival}.' }),
  minutes: z.coerce.number().int().min(0).max(10_000).optional().meta({ description: 'Fills {minutes}.' }),
  variant: z
    .string()
    .max(80)
    .optional()
    .meta({ description: 'Opaque seed to vary between equivalent templates (never personal data).' }),
});
export type CopyQuery = z.input<typeof CopyQuery>;

export const CopyPermission = z
  .object({
    allowed_intents: z.array(z.enum(COPY_INTENTS)),
    max_tone: z.number().int().min(1).max(4),
    rule: z.string().meta({ description: 'Rule applied (pt-BR text).' }),
  })
  .meta({ id: 'CopyPermission' });

export const CopySuggestion = z
  .object({
    locale: z.string(),
    permission: CopyPermission,
    selection: z
      .object({
        key: z.string().meta({ example: 'pt-BR.cheer-3' }),
        template: z.string().meta({ example: 'Vai, {team}!' }),
        text: z
          .string()
          .nullable()
          .meta({ description: 'Ready-made text when `team`/`rival`/`minutes` cover the placeholders.' }),
        intent: z.enum(COPY_INTENTS).meta({ description: 'Intent used (may fall back to inform).' }),
        tone: z.number().int().min(1).max(4).meta({ description: 'Tone of the chosen template.' }),
        max_tone: z.number().int().min(1).max(4),
        downgraded: z.boolean().meta({ description: 'Intent or tone lowered by copy_permission.' }),
        confidence: z.enum(['HIGH', 'MEDIUM', 'EXPERIMENTAL']),
        review_status: ReviewStatusField,
      })
      .nullable()
      .meta({ description: 'null when no template in the market matches the request.' }),
  })
  .meta({ id: 'CopySuggestion' });
export type CopySuggestion = z.infer<typeof CopySuggestion>;
