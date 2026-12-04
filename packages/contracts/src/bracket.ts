import 'zod-openapi';
import * as z from 'zod';
import { ParticipantRef, SeasonRef, StandingsParams } from './catalog.js';
import { EVENT_STATUSES } from './events.js';

// ─── chaveamento do mata-mata (#829) ─────────────────────────────────────────────────────────────

export const BracketParams = StandingsParams;

const ScorePair = z.object({ home: z.number().int().nullable(), away: z.number().int().nullable() });

export const BracketLeg = z
  .object({
    event_id: z.uuid(),
    leg: z
      .number()
      .int()
      .meta({ description: 'Order of the match within the tie (1 = first leg or game 1).' }),
    starts_at: z.string().meta({ description: 'ISO 8601 in the requested time zone (`tz`).' }),
    status: z.enum(EVENT_STATUSES),
    home_id: z.uuid().nullable().meta({ description: 'Who played at home in this match.' }),
    score: ScorePair,
    penalty: ScorePair.nullable().meta({
      description: 'Penalty shootout of the match, if any.',
    }),
  })
  .meta({ id: 'BracketLeg' });

export const BracketTie = z
  .object({
    id: z.string().meta({ description: 'Stable key of the tie (round + both participants).' }),
    home: ParticipantRef.nullable().meta({
      description: 'Who hosted the first match (home side of the first leg). Null until decided.',
    }),
    away: ParticipantRef.nullable(),
    format: z.enum(['single', 'two_legs', 'series']).meta({
      description:
        '`single`: one match; `two_legs`: home and away (aggregate score); `series`: best-of-N series ' +
        '(basketball, baseball, hockey and volleyball playoffs), decided by wins.',
    }),
    legs: z.array(BracketLeg),
    aggregate: ScorePair.nullable().meta({
      description:
        'Two legs: aggregate of the matches already started, from the point of view of `home`/`away`.',
    }),
    wins: ScorePair.nullable().meta({ description: 'Series: wins for each side.' }),
    penalties: ScorePair.nullable().meta({
      description:
        'Penalties that decided the tie (from the last match), from the point of view of `home`/`away`.',
    }),
    winner_id: z.uuid().nullable(),
    status: z.enum(['scheduled', 'in_progress', 'decided']),
  })
  .meta({ id: 'BracketTie' });

export const BracketRound = z
  .object({
    stage_id: z.uuid(),
    kind: z.string().meta({
      description:
        'Canonical round (`round_of_16`, `quarter_final`, `semi_final`, `third_place`, `final`, ' +
        '`playoff`, `knockout_round`…).',
      example: 'quarter_final',
    }),
    name: z
      .string()
      .meta({ description: 'Round name in the requested language.', example: 'Quartas de final' }),
    ties: z.array(BracketTie).meta({
      description:
        'Ties in bracket order: the winners of ties 1 and 2 meet in the next round, and so on (when ' +
        'the next round is already set); otherwise, by date.',
    }),
  })
  .meta({ id: 'BracketRound' });

export const Bracket = z
  .object({
    competition_id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    season: SeasonRef,
    rounds: z
      .array(BracketRound)
      .meta({ description: 'Knockout rounds in order, from the first round to the final.' }),
    updated_at: z.string().nullable().meta({ description: 'Last update of a match in the bracket.' }),
  })
  .meta({ id: 'Bracket', description: 'Knockout bracket of the season.' });
export type Bracket = z.infer<typeof Bracket>;
export type BracketTie = z.infer<typeof BracketTie>;
