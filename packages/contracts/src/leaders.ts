import 'zod-openapi';
import * as z from 'zod';
import { AssetUrl, LocaleQuery } from './common.js';
import { ParticipantRef, SeasonRef } from './catalog.js';

// ─── artilharia e líderes do campeonato (#828) ───────────────────────────────────────────────────

export const LEADER_CATEGORIES = ['goals', 'assists', 'cards'] as const;
export type LeaderCategory = (typeof LEADER_CATEGORIES)[number];

export const LeadersQuery = LocaleQuery.extend({
  category: z
    .enum(LEADER_CATEGORIES)
    .default('goals')
    .meta({
      description:
        '`goals` = top scorers; `assists` = assists; `cards` = cards (yellow + red; at the same rank, ' +
        'more reds come first).',
      example: 'goals',
    }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .meta({
      description:
        'Down to which rank (1–50). Anyone tied with the last one is also included, so the list can ' +
        'exceed `limit`; the cap is 50 rows without splitting a rank (only rank 1, if it alone exceeds ' +
        '50, is cut at 50).',
    }),
});
export type LeadersQuery = z.input<typeof LeadersQuery>;

export const LeaderRow = z
  .object({
    rank: z
      .number()
      .int()
      .meta({ description: 'Rank; players tied on value share the same rank (1, 2, 2, 4).' }),
    person: z.object({
      id: z.uuid(),
      name: z.string(),
      photo: AssetUrl,
    }),
    team: ParticipantRef.nullable().meta({
      description:
        'Team the player played most for in the competition (players who changed clubs mid-season have ' +
        'both summed). Ties in matches and minutes have a stable tiebreak.',
    }),
    value: z.number().int().meta({ description: 'The category figure (goals, assists or cards).' }),
    appearances: z.number().int(),
    minutes: z.number().int(),
    goals: z.number().int(),
    assists: z.number().int(),
    yellow_cards: z.number().int(),
    red_cards: z.number().int().meta({ description: 'Red cards: straight reds plus second yellows.' }),
  })
  .meta({ id: 'LeaderRow' });
export type LeaderRow = z.infer<typeof LeaderRow>;

export const CompetitionLeaders = z
  .object({
    competition_id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    season: SeasonRef,
    category: z.enum(LEADER_CATEGORIES),
    data: z.array(LeaderRow).meta({
      description:
        'Highest first. At the same rank: for cards, more reds first; then fewer matches and fewer ' +
        'minutes. Only players with a value greater than zero.',
    }),
    updated_at: z.string().nullable().meta({
      description: 'Last update of the season figures (ISO 8601 in the requested time zone, `tz`).',
    }),
  })
  .meta({ id: 'CompetitionLeaders' });
export type CompetitionLeaders = z.infer<typeof CompetitionLeaders>;
