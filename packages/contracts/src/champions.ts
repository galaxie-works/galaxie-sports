import * as z from 'zod';
import { CompetitionParams, ParticipantRef } from './catalog.js';
import { AssetUrl, LocaleQuery } from './common.js';

// ─── galeria de campeões (`/v1/competitions/{id}/champions`, issue #831) ───────────────────────────

export const ChampionsParams = CompetitionParams;

export const ChampionsQuery = LocaleQuery.extend({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .meta({ description: 'How many editions, most recent first (1–200; default: all).' }),
  runner_up: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional()
    .meta({
      description:
        "Includes the runner-up of each edition (`true`). Taken from the season's final (knockout) or " +
        'second place in the single table (league format) when the season is in our database and the ' +
        'champion matches it; otherwise, null.',
    }),
});
export type ChampionsQuery = z.input<typeof ChampionsQuery>;

export const ChampionEdition = z
  .object({
    season_year: z.number().int().meta({ description: 'Season year ("2020–21" → 2020).' }),
    season_label: z.string().meta({ description: 'Edition label ("2021", "2020–21").', example: '2023' }),
    decided_on: z.string().meta({ description: 'Date (YYYY-MM-DD) the title was decided.' }),
    champion: ParticipantRef.nullable().meta({
      description: 'Champion; null when the winner is not in our team catalog (e.g. a defunct club).',
    }),
    champion_name: z.string().meta({
      description: "Champion name: the catalog team's name or, with no team, the Wikidata name.",
      example: 'Palmeiras',
    }),
    runner_up: ParticipantRef.nullable().meta({
      description: 'Runner-up (only with `runner_up=true`); null when it cannot be determined.',
    }),
  })
  .meta({ id: 'ChampionEdition' });

export const ChampionRankingRow = z
  .object({
    rank: z.number().int().meta({ description: 'Rank (ties share the rank).' }),
    name: z
      .string()
      .meta({ description: "Champion name: the catalog team's name or, with no team, the Wikidata name." }),
    participant: ParticipantRef.nullable().meta({
      description: 'Catalog team; null for a champion with no team in the catalog (e.g. a defunct club).',
    }),
    titles: z.number().int(),
    seasons: z.array(z.string()).meta({ description: 'Editions won, most recent first.' }),
  })
  .meta({ id: 'ChampionRankingRow' });

export const CompetitionChampions = z
  .object({
    competition: z.object({
      id: z.uuid(),
      slug: z.string(),
      sport: z.string(),
      name: z.string(),
      logo: AssetUrl,
    }),
    editions: z.array(ChampionEdition).meta({ description: 'Most recent first, cut by `limit`.' }),
    total_editions: z.number().int().meta({ description: 'Known editions before the `limit` cut.' }),
    unlisted_champions: z
      .number()
      .int()
      .meta({
        description:
          'Editions (of all, not only those within `limit`) whose champion is not in our team catalog. A ' +
          'club with two Wikidata items (former name, predecessor) may appear twice in the ranking.',
      }),
    ranking: z.array(ChampionRankingRow).meta({
      description:
        'Who has the most titles (all editions, not only those within `limit`): most titles, then most ' +
        'recent title, then name. Empty when the list of champions is not complete (`ranking_complete`). ' +
        'A champion outside the team catalog (defunct club) appears at its actual rank under its ' +
        'Wikidata name, with `participant` null.',
    }),
    ranking_complete: z.boolean().meta({
      description:
        'The list of champions has no gaps from the first known edition to the last, so the title count ' +
        'is reliable.',
    }),
    coverage: z
      .object({
        first_year: z.number().int().nullable(),
        complete_through: z.number().int().nullable(),
      })
      .nullable()
      .meta({
        description: 'Period covered without gaps; null when the competition has no list of champions.',
      }),
  })
  .meta({ id: 'CompetitionChampions' });
export type CompetitionChampions = z.infer<typeof CompetitionChampions>;
