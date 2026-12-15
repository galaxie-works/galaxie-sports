import 'zod-openapi';
import * as z from 'zod';
import { CompetitionSummary } from './catalog.js';
import { AssetUrl, LocaleQuery } from './common.js';

// ─── navegação por país (docs/05 §3.1.1, docs/09 §2.1) ───────────────────────────────────────────

/** Escopo de uma competição na página do país. */
/** `regional` = estaduais e copas regionais do país (Carioca, Copa do Nordeste), depois das nacionais. */
export const COMPETITION_SCOPES = [
  'domestic',
  'continental_clubs',
  'national_teams',
  'world_clubs',
  'regional',
] as const;
export type CompetitionScope = (typeof COMPETITION_SCOPES)[number];

export const CountryParams = z.object({
  code: z
    .string()
    .regex(/^[A-Za-z]{2}(-[A-Za-z]{3})?$/, 'country code (ISO2 or an extension such as GB-ENG)')
    .transform((v) => v.toUpperCase())
    .meta({ description: 'Country code (ISO2 or an extended code, e.g. GB-ENG).', example: 'BR' }),
});

export const ConfederationRef = z
  .object({
    code: z.string().meta({ example: 'CONMEBOL' }),
    name: z.string().meta({ example: 'CONMEBOL (América do Sul)' }),
  })
  .meta({ id: 'ConfederationRef' });
export type ConfederationRef = z.infer<typeof ConfederationRef>;

export const CountryDetail = z
  .object({
    code: z.string().meta({ example: 'BR' }),
    name: z.string().meta({ example: 'Brasil' }),
    ioc_code: z.string().nullable().meta({ example: 'BRA' }),
    flag: AssetUrl,
    confederation: ConfederationRef.nullable(),
    in_navigation: z.boolean().meta({
      description:
        'The country is in the navigation: it has a top-division national league in the active catalog ' +
        '(tier 1–2).',
    }),
  })
  .meta({ id: 'CountryDetail' });
export type CountryDetail = z.infer<typeof CountryDetail>;

export const CountryCompetitionsQuery = LocaleQuery.extend({
  sport: z
    .string()
    .max(40)
    .optional()
    .meta({ description: 'A single sport (default: all).', example: 'football' }),
  max_tier: z.coerce
    .number()
    .int()
    .min(1)
    .max(3)
    .default(2)
    .meta({
      description:
        'Maximum tier of domestic competitions (default 2 = catalog; 3 includes all mirrored ' +
        'competitions). International competitions in scope are always listed.',
    }),
});
export type CountryCompetitionsQuery = z.input<typeof CountryCompetitionsQuery>;

export const CountryCompetition = CompetitionSummary.extend({
  scope: z.enum(COMPETITION_SCOPES),
  confederations: z.array(z.string()).meta({
    description: 'Participating confederations (FIFA = global); empty for domestic competitions.',
    example: ['CONMEBOL'],
  }),
}).meta({ id: 'CountryCompetition' });
export type CountryCompetition = z.infer<typeof CountryCompetition>;

export const CountryCompetitions = z
  .object({
    country: CountryDetail,
    sports: z.array(
      z.object({
        sport: z.object({
          slug: z.string().meta({ example: 'football' }),
          name: z.string().meta({ example: 'Futebol' }),
        }),
        groups: z.array(
          z.object({
            scope: z.enum(COMPETITION_SCOPES),
            label: z.string().meta({ example: 'Copas continentais de clubes' }),
            competitions: z.array(CountryCompetition),
          }),
        ),
      }),
    ),
  })
  .meta({ id: 'CountryCompetitions' });
export type CountryCompetitions = z.infer<typeof CountryCompetitions>;

export const NavigationSport = z
  .object({
    slug: z.string().meta({ example: 'football' }),
    name: z.string().meta({ example: 'Futebol' }),
    competitions: z.number().int().meta({ description: 'Competitions in the catalog (all tiers).' }),
    events: z.number().int().meta({ description: 'Synced events.' }),
    has_data: z.boolean().meta({ description: 'There are competitions or events in the database.' }),
    mirror: z
      .string()
      .nullable()
      .meta({ description: 'Deprecated: always null.', deprecated: true, example: null }),
  })
  .meta({ id: 'NavigationSport' });
export type NavigationSport = z.infer<typeof NavigationSport>;

export const NavigationCountry = z
  .object({
    code: z.string().meta({ example: 'BR' }),
    name: z.string().meta({ example: 'Brasil' }),
    flag: AssetUrl,
    confederation: ConfederationRef,
  })
  .meta({ id: 'NavigationCountry' });
export type NavigationCountry = z.infer<typeof NavigationCountry>;

export const Navigation = z
  .object({
    sports: z.array(NavigationSport),
    countries: z.array(NavigationCountry).meta({
      description:
        'Countries with a top-division national league in the active catalog (tier 1–2), by ' +
        'confederation and, within it, by the weight of the main league (tier and editorial order of ' +
        'divisions), then by name.',
    }),
    confederations: z
      .array(ConfederationRef.extend({ countries: z.array(z.string()).meta({ example: ['BR', 'AR'] }) }))
      .meta({ description: 'Menu sections: navigation countries grouped by confederation.' }),
  })
  .meta({ id: 'Navigation' });
export type Navigation = z.infer<typeof Navigation>;
