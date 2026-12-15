import 'zod-openapi';
import * as z from 'zod';
import { COMPETITION_TYPES } from './catalog.js';
import { TeamColors } from './colors.js';
import { AssetUrl, LocaleQuery, ProviderName, TeamDisplayName } from './common.js';
import { Event, isCalendarDate, MarketParam } from './events.js';
import { ConfederationRef } from './navigation.js';

// ─── resumo da home "Explorar" (docs/05 §3.1.2) ──────────────────────────────────────────────────

/** Janela de "próximos jogos" do resumo, em dias a partir de agora. */
export const EXPLORE_WINDOW_DAYS = 7;

export const ExploreSummaryQuery = LocaleQuery;
export type ExploreSummaryQuery = z.input<typeof ExploreSummaryQuery>;

export const ExploreCompetition = z
  .object({
    id: z.uuid(),
    slug: z.string().meta({ example: 'brasileirao-serie-a' }),
    sport: z.string().meta({ example: 'football' }),
    name: z
      .string()
      .meta({ description: 'Localized name (or the official one).', example: 'Brasileirão Série A' }),
    type: z.enum(COMPETITION_TYPES),
    tier: z.number().int().min(1).max(3),
    logo: AssetUrl,
  })
  .meta({ id: 'ExploreCompetition' });
export type ExploreCompetition = z.infer<typeof ExploreCompetition>;

export const ExploreTeam = z
  .object({
    id: z.uuid(),
    name: TeamDisplayName,
    provider_name: ProviderName,
    short_name: z.string().nullable(),
    logo: AssetUrl,
    colors: TeamColors.nullable().meta({ description: 'Crest colors; null until processed.' }),
  })
  .meta({ id: 'ExploreTeam' });
export type ExploreTeam = z.infer<typeof ExploreTeam>;

const Upcoming = z
  .number()
  .int()
  .meta({
    description: `Matches starting in the next ${EXPLORE_WINDOW_DAYS} days (excluding postponed and cancelled).`,
    example: 42,
  });
const Live = z
  .number()
  .int()
  .meta({ description: 'Matches in progress now (same rule as /v1/events/live).' });

export const ExploreSport = z
  .object({
    slug: z.string().meta({ example: 'football' }),
    name: z.string().meta({ example: 'Futebol' }),
    competitions: z
      .number()
      .int()
      .meta({ description: 'Competitions in the catalog (tier 1–2).', example: 76 }),
    participants: z.number().int().meta({
      description: 'Participants in the database: teams, national teams, drivers, constructors or fighters.',
      example: 9094,
    }),
    upcoming: Upcoming,
    live: Live,
    top_competitions: z.array(ExploreCompetition).meta({
      description:
        'Up to 4 featured catalog competitions: with matches in the last 12 months, lowest tier, ' +
        'highest prestige.',
    }),
  })
  .meta({ id: 'ExploreSport' });
export type ExploreSport = z.infer<typeof ExploreSport>;

export const ExploreCountry = z
  .object({
    code: z.string().meta({ example: 'BR' }),
    name: z.string().meta({ example: 'Brasil' }),
    flag: AssetUrl,
    confederation: ConfederationRef,
    competitions: z.number().int().meta({
      description: 'Domestic competitions in the catalog (tier 1–2), across all sports.',
      example: 14,
    }),
    main_competition: ExploreCompetition.nullable().meta({
      description:
        "Main league in the country's main sport (football unless configured otherwise, e.g. American " +
        'football in the USA; football again when the catalog has no league of that sport): the national ' +
        'league with the lowest tier and, within it, the top division (the first featured league for the ' +
        'country, in division order).',
    }),
    top_teams: z.array(ExploreTeam).meta({
      description:
        'Up to 5 clubs from the country in the sport of `main_competition`, by importance: those in the semantic database first, ' +
        'then by the summed importance of their matches in the last 12 months.',
    }),
    upcoming: Upcoming,
    live: Live,
    highlight: Event.nullable().meta({
      description:
        `Next match with the highest relevance in the country's market (\`relevance.market\` = country code), ` +
        `in the next ${EXPLORE_WINDOW_DAYS} days; ties go to the earliest.`,
    }),
    announced: z.array(Event).meta({
      description:
        'Up to 2 matches officially announced and not yet published by the data source (`provisional` ' +
        'filled) involving the country, in the next 90 days, earliest first; without the `highlight`.',
    }),
  })
  .meta({ id: 'ExploreCountry' });
export type ExploreCountry = z.infer<typeof ExploreCountry>;

export const ExploreSummary = z
  .object({
    generated_at: z.string().meta({ description: 'When the summary was built (UTC).' }),
    window: z
      .object({
        from: z.string().meta({ description: 'Start (ISO 8601, UTC).' }),
        to: z.string().meta({ description: 'Exclusive end (ISO 8601, UTC).' }),
      })
      .meta({ description: `Window for \`upcoming\` (${EXPLORE_WINDOW_DAYS} days).` }),
    sports: z.array(ExploreSport).meta({ description: 'Navigation sports, in menu order.' }),
    countries: z.array(ExploreCountry).meta({
      description:
        'Countries with a top-division national league in the active catalog (tier 1–2), in menu order: ' +
        'by confederation, by the weight of the main league (tier and editorial order), matches in the ' +
        'next 7 days, and name.',
    }),
    confederations: z
      .array(ConfederationRef.extend({ countries: z.array(z.string()).meta({ example: ['BR', 'AR'] }) }))
      .meta({ description: 'Navigation countries grouped by confederation (as in /v1/navigation).' }),
  })
  .meta({ id: 'ExploreSummary' });
export type ExploreSummary = z.infer<typeof ExploreSummary>;

// ─── agenda dos próximos dias (os jogos que o resumo conta) ─────────────────────────────────────

export const ExploreAgendaQuery = LocaleQuery.extend({
  sport: z.string().max(40).optional().meta({ example: 'football' }),
  country: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({
      description: 'Country of the competition or of a participant (as in `/v1/events?country=`).',
      example: 'BR',
    }),
  competition: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .meta({ description: 'Competition slug or UUID.', example: 'brasileirao-serie-a' }),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD')
    .refine(isCalendarDate, 'date does not exist')
    .optional()
    .meta({
      description:
        'Calendar day in the `tz` time zone whose matches come in `data`. Default: the first day in ' +
        'the window with matches.',
      example: '2026-10-25',
    }),
  market: MarketParam.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .default(60)
    .meta({ description: 'Matches per page (1–200).' }),
  cursor: z.string().max(64).optional().meta({ description: 'Opaque cursor returned in `next_cursor`.' }),
});
export type ExploreAgendaQuery = z.input<typeof ExploreAgendaQuery>;

const FacetCount = z
  .number()
  .int()
  .meta({ description: 'Matches in the window with this value and the other filters.' });

export const ExploreAgenda = z
  .object({
    generated_at: z.string().meta({ description: 'When the schedule was built (UTC).' }),
    window: z
      .object({
        from: z.string().meta({ description: 'Start (ISO 8601, UTC): now.' }),
        to: z.string().meta({ description: 'Exclusive end (ISO 8601, UTC).' }),
      })
      .meta({
        description: `The same window as the summary (\`/v1/explore/summary\`): ${EXPLORE_WINDOW_DAYS} days.`,
      }),
    total: z
      .number()
      .int()
      .meta({
        description:
          'Matches in the window with the filters. Without filters, it is the sum of `upcoming` across ' +
          "the summary's sports (same query).",
        example: 2413,
      }),
    days: z
      .array(z.object({ date: z.string().meta({ example: '2026-10-25' }), count: z.number().int() }))
      .meta({
        description: 'Every day in the window in the `tz` time zone, with the count (zero included).',
      }),
    day: z
      .string()
      .nullable()
      .meta({ description: 'The day of the matches in `data`; null when there is no match in the window.' }),
    facets: z
      .object({
        sports: z.array(z.object({ slug: z.string(), count: FacetCount })),
        countries: z.array(z.object({ code: z.string(), count: FacetCount })).meta({
          description: 'Navigation countries (the same as in the summary).',
        }),
        competitions: z.array(
          z.object({
            id: z.uuid(),
            slug: z.string(),
            sport: z.string(),
            name: z.string(),
            count: FacetCount,
          }),
        ),
      })
      .meta({ description: 'Counts for the filters: each one with the other filters applied.' }),
    highlights: z.array(Event).meta({
      description:
        'Up to 6 matches in the window (with the filters) with the highest relevance in the market ' +
        '(`market`), with the score.',
    }),
    data: z.array(Event).meta({ description: 'Matches on day `day`, by time.' }),
    next_cursor: z.string().nullable(),
  })
  .meta({ id: 'ExploreAgenda' });
export type ExploreAgenda = z.infer<typeof ExploreAgenda>;
