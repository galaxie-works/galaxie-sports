import 'zod-openapi';
import * as z from 'zod';
import { CompetitionSummary, SeasonRef } from './catalog.js';
import { LocaleQuery } from './common.js';

// ─── estatísticas do time na temporada (#893) ────────────────────────────────────────────────────

export const TeamStatisticsQuery = LocaleQuery.extend({
  competition: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .meta({
      description:
        'Competition UUID or slug. Without it, the competition of the requested season (or the most ' +
        'recent one) in which the team played most.',
    }),
  season: z.coerce.number().int().min(1900).max(2100).optional().meta({
    description:
      'Season year. Without it, the most recent one with statistics (for the competition, if given).',
    example: 2026,
  }),
});
export type TeamStatisticsQuery = z.input<typeof TeamStatisticsQuery>;

const count = z.number().int().nullable();

const HomeAwayTotal = z
  .object({ home: count, away: count, total: count })
  .meta({ id: 'HomeAwayTotal', description: 'Home, away and total (null: the data was not provided).' });

const HomeAwayAverage = z
  .object({ home: z.number().nullable(), away: z.number().nullable(), total: z.number().nullable() })
  .meta({ id: 'HomeAwayAverage', description: 'Average per match at home, away and in total.' });

const MinuteRange = z
  .object({
    from: z.number().int().nullable().meta({ description: 'Starting minute (null: minute not reported).' }),
    to: z.number().int().nullable(),
    count: z.number().int(),
  })
  .meta({
    id: 'MinuteRange',
    description: 'How many in a match minute range. Ranges with none are left out.',
  });

const GoalLine = z
  .object({ line: z.number(), over: count, under: count })
  .meta({ id: 'GoalLine', description: 'Matches over and under the goal line (0.5, 1.5, 2.5...).' });

const ScoreLine = z.object({ for: z.number().int(), against: z.number().int() }).meta({
  id: 'ScoreLine',
  description: "Score from the team's point of view: its goals and the opponent's.",
});

const HomeAway = <T extends z.ZodType>(t: T) => z.object({ home: t.nullable(), away: t.nullable() });

export const TeamSeasonStatistics = z
  .object({
    competition: CompetitionSummary.pick({ id: true, slug: true, name: true, logo: true }),
    season: SeasonRef,
    form: z.string().nullable().meta({
      description: 'Season results (W win, D draw, L loss), most recent first.',
      example: 'WWDLW',
    }),
    record: z
      .object({ played: HomeAwayTotal, won: HomeAwayTotal, drawn: HomeAwayTotal, lost: HomeAwayTotal })
      .meta({ description: 'Matches, wins, draws and losses.' }),
    goals: z.object({
      scored: HomeAwayTotal,
      conceded: HomeAwayTotal,
      scored_average: HomeAwayAverage,
      conceded_average: HomeAwayAverage,
      scored_by_minute: z.array(MinuteRange),
      conceded_by_minute: z.array(MinuteRange),
      scored_lines: z
        .array(GoalLine)
        .meta({ description: 'Matches over and under each line of goals scored.' }),
      conceded_lines: z.array(GoalLine),
    }),
    clean_sheets: HomeAwayTotal.meta({ description: 'Matches without conceding.' }),
    failed_to_score: HomeAwayTotal.meta({ description: 'Matches without scoring.' }),
    streaks: z
      .object({ wins: count, draws: count, losses: count })
      .meta({ description: 'Longest streaks of the season.' }),
    biggest: z.object({
      win: HomeAway(ScoreLine).meta({ description: 'Biggest win at home and away.' }),
      loss: HomeAway(ScoreLine).meta({ description: 'Biggest loss at home and away.' }),
      scored: HomeAway(z.number().int()).meta({ description: 'Most goals scored in a match.' }),
      conceded: HomeAway(z.number().int()).meta({ description: 'Most goals conceded in a match.' }),
    }),
    penalties: z.object({ scored: count, missed: count, total: count }),
    formations: z
      .array(z.object({ formation: z.string().meta({ example: '4-2-3-1' }), played: z.number().int() }))
      .meta({ description: 'Formations used, from most to least used.' }),
    cards: z.object({
      yellow: count.meta({ description: 'Yellow cards in the season (sum of the minute ranges).' }),
      red: count,
      yellow_by_minute: z.array(MinuteRange),
      red_by_minute: z.array(MinuteRange),
    }),
    statistics: z
      .array(
        z.object({
          code: z.string().meta({ description: 'Same codes as the match statistics.', example: 'points' }),
          label: z.string(),
          total: z.number(),
          average: z.number().nullable().meta({ description: 'Per game.' }),
        }),
      )
      .optional()
      .meta({
        description:
          'Season totals outside football (NBA and AFL); absent elsewhere. Outside football, `goals` carries ' +
          "the sport's score (points, runs, sets) and blocks the sport does not have come null or empty.",
      }),
    updated_at: z
      .string()
      .meta({ description: 'When these figures were received from the source (ISO 8601, UTC).' }),
  })
  .meta({ id: 'TeamSeasonStatistics' });
export type TeamSeasonStatistics = z.infer<typeof TeamSeasonStatistics>;

export const TeamStatistics = z
  .object({
    team_id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    data: TeamSeasonStatistics.nullable().meta({
      description:
        'Statistics for the chosen competition and season; null when there are none (the sport does ' +
        'not have this data yet or the season was not collected).',
    }),
    available: z
      .array(
        z.object({
          competition: CompetitionSummary.pick({ id: true, slug: true, name: true, logo: true }),
          season: SeasonRef,
        }),
      )
      .meta({
        description: 'All competitions and seasons with team statistics, most recent first (for selectors).',
      }),
  })
  .meta({ id: 'TeamStatistics' });
export type TeamStatistics = z.infer<typeof TeamStatistics>;
