import 'zod-openapi';
import * as z from 'zod';
import { REVIEW_STATUSES } from './semantic.js';

/*
 * Perfil do piloto de F1 além da carreira: os traços calculados do F1DB (sem IA, para todo piloto) e o perfil
 * editorial com fonte por item (lendas e regulares), revisado na base semântica. Critérios em
 * docs/runbooks/f1-perfil-editorial.md.
 */

/** Nível do piloto: o que o perfil editorial traz (lenda = completo; regular = bio curta; básico = só os traços). */
export const DRIVER_TIERS = ['legend', 'regular', 'basic'] as const;

/** Rótulo sábado × domingo. */
export const QUALI_RACE_LABELS = ['qualifier', 'racer', 'balanced'] as const;

/** Mínimo de duelos com companheiros (no grid e na corrida) para o rótulo sábado × domingo. */
export const QUALI_RACE_MIN_DUELS = 20;
/** Diferença mínima entre as taxas de vitória no duelo de grid e no de corrida para o rótulo (10 pontos). */
export const QUALI_RACE_GAP = 0.1;
/** Largadas mínimas no circuito para entrar nas pistas preferidas. */
export const FAVORITE_MIN_RACES = 2;

const DriverRef = z.object({ id: z.uuid(), name: z.string() });

const TraitRace = z.object({
  event_id: z.uuid(),
  name: z.string().meta({ example: 'European Grand Prix' }),
  year: z.number().int(),
});

const Duel = z
  .object({
    won: z.number().int().meta({ description: 'Times ahead of the teammate.' }),
    lost: z.number().int(),
  })
  .meta({ id: 'TeammateDuel' });

export const CircuitStat = z
  .object({
    circuit: z.object({
      id: z.string().nullable().meta({ description: 'Circuit ID in F1DB.', example: 'monaco' }),
      venue_id: z.uuid().nullable().meta({ description: 'The circuit in `/v1/venues/{id}`.' }),
      name: z.string().meta({ example: 'Circuit de Monaco' }),
    }),
    races: z.number().int().meta({ description: 'Starts at the circuit.' }),
    wins: z.number().int(),
    poles: z.number().int(),
    podiums: z.number().int(),
    best_finish: z.number().int().nullable(),
    avg_finish: z
      .number()
      .nullable()
      .meta({
        description:
          'Average finishing position (only races where the driver took the chequered flag), one decimal ' +
          'place.',
      }),
  })
  .meta({ id: 'CircuitStat' });
export type CircuitStat = z.infer<typeof CircuitStat>;

const Streak = z
  .object({
    length: z.number().int(),
    from: TraitRace.nullable(),
    to: TraitRace.nullable(),
  })
  .meta({ id: 'RaceStreak', description: 'Longest streak of consecutive races (sprints excluded).' });

export const TeammateSeason = z
  .object({
    year: z.number().int(),
    teammate: DriverRef,
    team: z.object({ id: z.string(), name: z.string() }),
    races: z.number().int().meta({ description: 'Races together for the same team.' }),
    grid: Duel.meta({ description: 'Started ahead (both with a grid position).' }),
    race: Duel.meta({ description: 'Finished ahead (both took the chequered flag; retirements excluded).' }),
  })
  .meta({ id: 'TeammateSeason' });

export const DriverTraits = z
  .object({
    participant_id: z.uuid(),
    tier: z.enum(DRIVER_TIERS).meta({
      description:
        'legend = world champion or top 20 all time in wins or Grands Prix; regular = Grand Prix ' +
        'winner or 3 or more seasons; basic = everyone else.',
    }),
    circuits: z.object({
      criterion: z.object({
        order: z
          .array(z.enum(['wins', 'podiums', 'poles', 'avg_finish']))
          .meta({ description: 'Tiebreak order for favorite tracks.' }),
        min_races: z.number().int().meta({ description: 'Minimum starts at the circuit.' }),
      }),
      favorites: z.array(CircuitStat).meta({ description: 'The top 3 by the criterion.' }),
      all: z.array(CircuitStat).meta({ description: 'All circuits, ordered by the criterion.' }),
    }),
    qualifying_vs_race: z.object({
      races: z.number().int().meta({ description: 'Starts (Grands Prix), the basis for the rates.' }),
      poles: z.number().int(),
      pole_rate: z.number().meta({ description: 'Poles per start (0–1).' }),
      avg_grid: z.number().nullable().meta({ description: 'Average grid position.' }),
      avg_finish: z
        .number()
        .nullable()
        .meta({ description: 'Average finishing position (only with the chequered flag).' }),
      avg_positions_gained: z
        .number()
        .nullable()
        .meta({
          description:
            'Average positions gained (positive) or lost (negative) from start to finish (only races ' +
            'with both).',
        }),
      label: z
        .enum(QUALI_RACE_LABELS)
        .nullable()
        .meta({
          description: `Compared with teammates (same car): qualifier = wins the qualifying head-to-head ${QUALI_RACE_GAP * 100} percentage points or more above the race head-to-head; racer = the opposite; balanced = in between. null with fewer than ${QUALI_RACE_MIN_DUELS} head-to-heads of each.`,
        }),
      grid_duel_rate: z
        .number()
        .nullable()
        .meta({ description: 'Win rate in the qualifying head-to-head (0–1).' }),
      race_duel_rate: z.number().nullable().meta({ description: 'Win rate in the race head-to-head (0–1).' }),
    }),
    teammates: z.object({
      career: z.object({ grid: Duel, race: Duel }),
      by_teammate: z.array(
        z.object({
          teammate: DriverRef,
          seasons: z.array(z.number().int()),
          races: z.number().int(),
          grid: Duel,
          race: Duel,
        }),
      ),
      by_season: z.array(TeammateSeason).meta({ description: 'From the most recent season to the first.' }),
    }),
    consistency: z.object({
      races: z.number().int(),
      dnfs: z.number().int(),
      dnf_rate: z.number().meta({ description: 'Retirements per start (0–1).' }),
      points: z.number().meta({ description: 'Race points (sprints excluded).' }),
      points_per_start: z.number(),
      streaks: z.object({ wins: Streak, podiums: Streak, points: Streak }),
    }),
  })
  .meta({
    id: 'DriverTraits',
    description:
      'Traits computed from F1DB, without AI. Wet races are not flagged in F1DB: wet-weather ' +
      'performance is in the editorial profile (`/v1/teams/{id}/editorial`), with a source.',
  });
export type DriverTraits = z.infer<typeof DriverTraits>;

// ─── perfil editorial (base semântica) ───────────────────────────────────────────────────────────

export const DRIVING_STYLES = [
  'aggressive',
  'smooth',
  'calculating',
  'precise',
  'instinctive',
  'complete',
  'consistent',
] as const;
export const DRIVER_STRENGTHS = [
  'qualifying',
  'wet_weather',
  'overtaking',
  'defending',
  'starts',
  'tyre_management',
  'car_control',
  'race_intelligence',
  'consistency',
  'technical_feedback',
  'street_circuits',
  'high_speed',
] as const;

const Source = z.string().meta({
  description: 'Source of the item, as returned by the model (checked by the reviewer at approval).',
});
const ItemSource = Source.nullable().meta({
  description: 'Source of the item; null when the model gave none.',
});

export const DriverEditorial = z
  .object({
    participant_id: z.uuid(),
    slug: z.string().meta({ example: 'f1-ayrton-senna' }),
    locale: z.string(),
    text_locale: z.string().meta({ description: 'Language of the served text (pt-BR or es).' }),
    tier: z.enum(['legend', 'regular']),
    bio: z.object({ text: z.string(), sources: z.array(Source) }),
    style: z
      .object({ kind: z.enum(DRIVING_STYLES), text: z.string(), sources: z.array(Source) })
      .nullable()
      .meta({ description: 'Driving style (legends only).' }),
    strengths: z.array(z.object({ key: z.enum(DRIVER_STRENGTHS), text: z.string(), source: ItemSource })),
    moments: z.array(
      z.object({
        year: z
          .number()
          .int()
          .nullable()
          .meta({ description: "Year; null when the race is not in the driver's list." }),
        race: z.string(),
        event_id: z.uuid().nullable().meta({ description: 'The race in the database (`/v1/events/{id}`).' }),
        wet: z.boolean().meta({ description: "Wet race (according to the item's source)." }),
        text: z.string(),
        source: ItemSource,
      }),
    ),
    rivalries: z.array(
      z.object({
        driver: z.object({
          id: z.uuid().nullable(),
          f1db_id: z.string().nullable().meta({ description: 'null when the name did not match F1DB.' }),
          name: z.string(),
        }),
        text: z.string(),
        source: ItemSource,
      }),
    ),
    review_status: z.enum(REVIEW_STATUSES),
  })
  .meta({
    id: 'DriverEditorial',
    description:
      "Driver's editorial profile (bio, style, strengths, defining moments and rivalries), with the " +
      'source of each item. Served only after human review and approval.',
  });
export type DriverEditorial = z.infer<typeof DriverEditorial>;
