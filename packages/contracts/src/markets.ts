import 'zod-openapi';
import * as z from 'zod';
import { LocaleQuery } from './common.js';
import { ParticipantRef } from './catalog.js';

// ─── palpite do jogo (/v1/events/{id}/predictions) ───────────────────────────────────────────────

export const GoalsLine = z
  .object({
    side: z.enum(['over', 'under']).meta({ description: '`over` = more than; `under` = less than.' }),
    line: z.number().meta({ example: 2.5 }),
  })
  .meta({ id: 'GoalsLine' });

export const PREDICTION_COMPARISON_KEYS = [
  'form',
  'attack',
  'defense',
  'poisson',
  'h2h',
  'goals',
  'total',
] as const;
export type PredictionComparisonKey = (typeof PREDICTION_COMPARISON_KEYS)[number];

export const PredictionRecentForm = z
  .object({
    form: z.number().nullable().meta({ description: 'Points won in the last 5 matches (0–100).' }),
    attack: z.number().nullable().meta({ description: 'Attacking strength in the last 5 matches (0–100).' }),
    defense: z.number().nullable().meta({ description: 'Defensive strength in the last 5 matches (0–100).' }),
    goals_for: z.number().nullable(),
    goals_against: z.number().nullable(),
    goals_for_average: z.number().nullable(),
    goals_against_average: z.number().nullable(),
  })
  .meta({ id: 'PredictionRecentForm' });

export const Prediction = z
  .object({
    winner: z
      .object({
        side: z.enum(['home', 'away']),
        participant_id: z.uuid(),
        win_or_draw: z.boolean().meta({ description: '`true` = the prediction is "win or draw".' }),
      })
      .nullable()
      .meta({ description: 'Who the prediction favors; `null` when it favors no one.' }),
    probabilities: z
      .object({
        home: z.number().nullable(),
        draw: z.number().nullable(),
        away: z.number().nullable(),
      })
      .meta({ description: 'Chance of each outcome, in percentage points (0–100).' }),
    goals: z.object({
      total: GoalsLine.nullable().meta({ description: 'Goal line for the match.' }),
      home: GoalsLine.nullable(),
      away: GoalsLine.nullable(),
    }),
    comparison: z
      .array(
        z.object({
          key: z.enum(PREDICTION_COMPARISON_KEYS).meta({
            description:
              '`form` = form; `attack` / `defense` = attack and defense; `poisson` = Poisson ' +
              'distribution; `h2h` = head to head; `goals` = goals; `total` = sum of everything.',
          }),
          home: z.number().nullable(),
          away: z.number().nullable(),
        }),
      )
      .meta({
        description: 'Comparison of the two teams, in percentage points (0–100), in the fixed key order.',
      }),
    recent_form: z.object({ home: PredictionRecentForm.nullable(), away: PredictionRecentForm.nullable() }),
  })
  .meta({ id: 'Prediction' });
export type Prediction = z.infer<typeof Prediction>;

export const EventPredictions = z
  .object({
    event_id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    home: ParticipantRef.nullable(),
    away: ParticipantRef.nullable(),
    prediction: Prediction.nullable().meta({
      description:
        'Statistical prediction for the match; `null` until available (published up to 2 days before the ' +
        'match).',
    }),
    updated_at: z.string().nullable().meta({
      description: 'When the prediction was last updated (ISO 8601 in the requested time zone, `tz`).',
    }),
  })
  .meta({ id: 'EventPredictions' });
export type EventPredictions = z.infer<typeof EventPredictions>;

// ─── odds do jogo (/v1/events/{id}/odds) ─────────────────────────────────────────────────────────

export const ODDS_MARKET_KEYS = [
  'match_winner',
  'double_chance',
  'draw_no_bet',
  'both_teams_score',
  'goals_over_under',
  'first_half_winner',
  'second_half_winner',
  'exact_score',
  'asian_handicap',
  'handicap_result',
  'goals_over_under_first_half',
  'home_total_goals',
  'away_total_goals',
] as const;
export type OddsMarketKey = (typeof ODDS_MARKET_KEYS)[number];

const isMarket = (s: string): s is OddsMarketKey => (ODDS_MARKET_KEYS as readonly string[]).includes(s);

export const OddsQuery = LocaleQuery.extend({
  market: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const list = (Array.isArray(v) ? v : [v])
        .flatMap((s) => s.split(','))
        .map((s) => s.trim())
        .filter(Boolean);
      const bad = list.filter((s) => !isMarket(s));
      if (bad.length) {
        ctx.addIssue({ code: 'custom', message: `mercado(s) inválido(s): ${bad.join(', ')}` });
        return z.NEVER;
      }
      return [...new Set(list)] as OddsMarketKey[];
    })
    .meta({
      description: `Only these markets, comma-separated (default: all): ${ODDS_MARKET_KEYS.map((k) => `\`${k}\``).join(', ')}.`,
      example: 'match_winner,goals_over_under',
    }),
});
export type OddsQuery = z.input<typeof OddsQuery>;

const SelectionKey = z.string().meta({
  description:
    '`home`, `draw`, `away`, `home_draw`, `home_away`, `draw_away`, `over`, `under`, `yes`, `no` or ' +
    'the score (`2:1`).',
  example: 'home',
});

export const OddsConsensusSelection = z
  .object({
    key: SelectionKey,
    line: z.number().nullable().meta({ description: 'Line (goals, handicap), when the market has one.' }),
    average: z.number().meta({ description: 'Average decimal odds across bookmakers.' }),
    best: z.number().meta({ description: 'Highest decimal odds across bookmakers.' }),
    bookmakers: z.number().int().meta({ description: 'How many bookmakers offer the selection.' }),
  })
  .meta({ id: 'OddsConsensusSelection' });

export const EventOdds = z
  .object({
    event_id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    home: ParticipantRef.nullable(),
    away: ParticipantRef.nullable(),
    markets: z
      .array(z.object({ key: z.enum(ODDS_MARKET_KEYS), selections: z.array(OddsConsensusSelection) }))
      .meta({
        description:
          'Consensus for each market across bookmakers: average odds, highest odds and number of ' +
          'bookmakers.',
      }),
    bookmakers: z
      .number()
      .int()
      .meta({
        description:
          'How many bookmakers have odds for the match (in the requested markets). Bookmakers are not ' +
          'identified: only the consensus is returned.',
      }),
    updated_at: z.string().nullable().meta({
      description: 'Last odds update (ISO 8601 in the requested time zone, `tz`).',
    }),
  })
  .meta({ id: 'EventOdds' });
export type EventOdds = z.infer<typeof EventOdds>;
