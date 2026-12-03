import 'zod-openapi';
import * as z from 'zod';
import { TeamColors } from './colors.js';
import { AssetUrl, CountryRef, LocaleQuery } from './common.js';

// ─── fotos com crédito (acervo de licenças livres) ───────────────────────────────────────────────

export const PHOTO_ROLES = ['portrait', 'action', 'car', 'highlight_car'] as const;

export const PhotoCredit = z
  .object({
    source: z.literal('Wikimedia Commons'),
    title: z.string().meta({ example: 'File:Senna imola89.jpg' }),
    page_url: z.url().meta({ description: 'File page on Commons (author, license and history).' }),
    author: z.string().nullable().meta({ example: 'Gabriele' }),
    author_url: z.url().nullable(),
    license: z.string().meta({ example: 'CC BY 2.0' }),
    license_url: z.url().nullable(),
    credit: z.string().nullable().meta({ description: 'Credit line requested by the author, if any.' }),
    share_alike: z.boolean().meta({
      description: 'CC BY-SA: derivative works (crop, edit) must be released under the same license.',
    }),
    text: z.string().meta({
      description:
        'Attribution ready to display alongside the photo (required under CC BY and CC BY-SA licenses).',
      example: 'Foto: Gabriele / Wikimedia Commons · CC BY 2.0',
    }),
  })
  .meta({ id: 'PhotoCredit' });
export type PhotoCredit = z.infer<typeof PhotoCredit>;

export const Photo = z
  .object({
    url: AssetUrl,
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    role: z.enum(PHOTO_ROLES).meta({
      description:
        'portrait = portrait; action = racing or on the podium; car = the car; highlight_car = the ' +
        "driver's signature car (most defining season).",
    }),
    season: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Season of the photo (car of that year, driver in that year).' }),
    credit: PhotoCredit,
  })
  .meta({ id: 'Photo' });
export type Photo = z.infer<typeof Photo>;

export const TeamPhotosQuery = LocaleQuery.extend({
  role: z.enum(PHOTO_ROLES).optional(),
  season: z.coerce.number().int().min(1900).max(2100).optional(),
});
export type TeamPhotosQuery = z.input<typeof TeamPhotosQuery>;

export const TeamPhotos = z
  .object({
    photos: z.array(Photo).meta({ description: 'Portrait first; then action shots and cars, by season.' }),
  })
  .meta({ id: 'TeamPhotos' });
export type TeamPhotos = z.infer<typeof TeamPhotos>;

// ─── carreira na F1 (piloto ou construtor) ───────────────────────────────────────────────────────

const ParticipantLink = z.object({
  id: z.uuid(),
  name: z.string(),
  logo: AssetUrl,
  colors: TeamColors.nullable().optional().meta({
    description: 'Team crest colors (same `colors` as the team); null until the crest has been processed.',
  }),
});

const HexColor = z.string().regex(/^#[0-9a-f]{6}$/);

export const TeamLivery = z
  .object({
    primary: HexColor.meta({
      description:
        'Team identity color in that era (the official one on broadcasts or the dominant color of the ' +
        'car).',
      example: '#e4002b',
    }),
    secondary: HexColor.nullable().meta({ example: '#ffffff' }),
    gradient: z.string().meta({
      description: 'Ready-to-use CSS for backgrounds: `linear-gradient(9deg, #000 0%, <primary> 100%)`.',
      example: 'linear-gradient(9deg, #000 0%, #e4002b 100%)',
    }),
    source: z.url().meta({ description: 'Source used to curate that livery.' }),
  })
  .meta({
    id: 'TeamLivery',
    description:
      'Team livery for the season, curated per era in the semantic database (the 1988 McLaren is red ' +
      'and white; the 2024 one, papaya). Null when the era is not curated: use `colors` (from the ' +
      'crest).',
  });
export type TeamLivery = z.infer<typeof TeamLivery>;

const RaceRef = z.object({
  event_id: z.uuid(),
  name: z.string().meta({ example: 'Brazilian Grand Prix' }),
  date: z.string().meta({ description: 'ISO 8601 (UTC).' }),
  position: z.number().int().nullable(),
});

const SprintStats = z
  .object({
    races: z.number().int().meta({ description: 'Sprints contested.' }),
    points: z.number().meta({ description: 'Points scored in sprints.' }),
    wins: z.number().int(),
    podiums: z.number().int(),
    poles: z.number().int().meta({
      description: 'First in sprint qualifying (sprint shootout/sprint qualifying, from 2023 onward).',
    }),
    top10: z.number().int(),
  })
  .meta({ id: 'SprintStats' });

const BestWithCount = z
  .object({
    position: z.number().int(),
    count: z
      .number()
      .int()
      .meta({ description: 'How many times the participant finished in that position.' }),
  })
  .nullable();

const CareerTotals = z.object({
  seasons: z.number().int(),
  races: z.number().int().meta({ description: 'Races contested (starts, sprints excluded).' }),
  wins: z.number().int(),
  poles: z
    .number()
    .int()
    .meta({ description: 'First in Grand Prix qualifying (fastest in the qualifying session).' }),
  podiums: z.number().int(),
  fastest_laps: z.number().int(),
  points: z.number().int().meta({
    description: 'Championship points total (counting points, with the dropped scores of the era).',
  }),
  titles: z.number().int(),
  top10: z.number().int().meta({ description: 'Top-ten finishes in races.' }),
  dnfs: z.number().int().meta({ description: 'Retirements (DNF) in races; disqualifications do not count.' }),
  best_finish: BestWithCount.meta({ description: 'Best race finish and how many times ("1 (x8)").' }),
  best_grid: BestWithCount.meta({ description: 'Best grid position in a race and how many times.' }),
  sprint: SprintStats,
});

export const CareerSeason = z
  .object({
    year: z.number().int(),
    position: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Championship position (provisional while `final` is false).' }),
    final: z.boolean().meta({
      description: 'Season finished: the position is final. Only finished seasons count as titles.',
    }),
    points: z.number().int().nullable(),
    races: z.number().int(),
    wins: z.number().int(),
    poles: z.number().int(),
    podiums: z.number().int(),
    fastest_laps: z.number().int(),
    top10: z.number().int(),
    dnfs: z.number().int(),
    sprint: SprintStats,
    number: z
      .number()
      .int()
      .nullable()
      .meta({
        description:
          'Driver: car number in the season (the one used most in races; with no race, in other ' +
          'sessions; without it, the permanent number from 2014 onward).',
        example: 12,
      }),
    teams: z
      .array(
        ParticipantLink.extend({
          livery: TeamLivery.nullable()
            .optional()
            .meta({ description: "Driver: the team's livery that season (curated per era)." }),
        }),
      )
      .meta({
        description:
          'Driver: teams that year (main team first), with their period name (the F1DB entrant, e.g. ' +
          '"Daimler Benz AG" in 1954; the `id` is today\'s team). Constructor: drivers that year.',
      }),
    car: Photo.nullable().meta({
      description: "Photo of the season's car, when available in the collection.",
    }),
  })
  .meta({ id: 'CareerSeason' });
export type CareerSeason = z.infer<typeof CareerSeason>;

/** Relação no F1DB: o que o parente é do piloto (`PARENT` = pai ou mãe; `SIBLINGS_CHILD` = sobrinho ou sobrinha). */
export const DRIVER_RELATIONS = [
  'PARENT',
  'CHILD',
  'SIBLING',
  'HALF_SIBLING',
  'GRANDPARENT',
  'GRANDCHILD',
  'PARENTS_SIBLING',
  'SIBLINGS_CHILD',
  'PARENTS_SIBLINGS_CHILD',
  'GRANDPARENTS_SIBLING',
  'SIBLINGS_GRANDCHILD',
  'PARENT_IN_LAW',
  'CHILD_IN_LAW',
  'SIBLING_IN_LAW',
  'SIBLINGS_CHILD_IN_LAW',
] as const;

const DriverRelative = z.object({
  relation: z.string().meta({
    description: `The relative's relationship to the driver, per F1DB (${DRIVER_RELATIONS.join(', ')}).`,
    example: 'PARENT',
  }),
  gender: z.enum(['male', 'female']).nullable(),
  driver: z.object({
    id: z.uuid().nullable().meta({ description: 'The relative in `/v1/teams/{id}`.' }),
    f1db_id: z.string(),
    name: z.string(),
  }),
});

const DriverDeath = z
  .object({
    date: z.string().meta({ description: 'ISO 8601 (date), from F1DB.', example: '1994-05-01' }),
    age: z.number().int().nullable().meta({ example: 34 }),
    place: z
      .object({ name: z.string(), country: CountryRef.nullable() })
      .nullable()
      .meta({ description: 'Place (Wikidata P20), only when exactly one is recorded.' }),
    accident: z.boolean().meta({ description: 'Death in an accident (F1DB or Wikidata P1196/P509).' }),
    cause: z.string().nullable().meta({
      description:
        'Cause (Wikidata P509) in the requested language, other than an accident; null without a source.',
    }),
    race: z
      .object({
        event_id: z.uuid(),
        name: z.string().meta({ example: 'San Marino Grand Prix' }),
        date: z.string().meta({ description: 'ISO 8601 (UTC) of the race.' }),
        session: z.enum(['race', 'qualifying', 'practice', 'support_race']).meta({
          description: 'Where the accident happened: in the race, qualifying, practice or a support race.',
        }),
        circuit: z.string().nullable().meta({ example: 'Autodromo Enzo e Dino Ferrari' }),
        city: z.string().nullable().meta({ example: 'Imola' }),
      })
      .nullable()
      .meta({
        description:
          'The Grand Prix of the fatal accident, when F1DB flags the result ("Fatal accident"); death ' +
          'may have occurred days later.',
      }),
  })
  .meta({ id: 'DriverDeath' });

export const DriverProfile = z
  .object({
    first_name: z.string().meta({ example: 'Kimi' }),
    last_name: z.string().meta({ example: 'Antonelli' }),
    number: z
      .number()
      .int()
      .nullable()
      .meta({
        description:
          "Permanent number (F1 since 2014); before that, null (each season's number is in " +
          '`seasons[].number`).',
        example: 12,
      }),
    birth_date: z.string().nullable().meta({ description: 'ISO 8601 (date).', example: '2006-08-25' }),
    birth_place: z.string().nullable().meta({ example: 'Bologna' }),
    birth_country: CountryRef.nullable(),
    full_name: z
      .string()
      .nullable()
      .optional()
      .meta({ description: 'Full registered name (F1DB).', example: 'Ayrton Senna da Silva' }),
    nicknames: z
      .array(z.string())
      .optional()
      .meta({
        description: 'Nicknames (Wikidata P1449, QID strictly matched).',
        example: ['Magic Senna'],
      }),
    death: DriverDeath.nullable().optional(),
    family: z
      .array(DriverRelative)
      .optional()
      .meta({ description: 'Motorsport family (F1DB): father, son, brother, nephew...' }),
    other_wins: z
      .array(
        z.object({
          race: z.enum(['indy500', 'le_mans_24h']),
          year: z.number().int(),
          source: z.url().meta({ description: 'The edition on Wikidata.' }),
        }),
      )
      .optional()
      .meta({
        description: 'Wins outside F1: Indianapolis 500 and 24 Hours of Le Mans (Wikidata P1346).',
      }),
    sources: z
      .object({ f1db: z.url(), wikidata: z.url().nullable() })
      .optional()
      .meta({
        description:
          'Where the facts come from: F1DB and the Wikidata item (matched by date of birth and by driver ' +
          'ID or name).',
      }),
  })
  .meta({ id: 'DriverProfile' });
export type DriverProfile = z.infer<typeof DriverProfile>;

export const RaceCareer = z
  .object({
    participant_id: z.uuid(),
    kind: z.enum(['driver', 'constructor']),
    profile: DriverProfile.nullable().meta({
      description: 'Driver: name, number and birth. Constructor: null.',
    }),
    current_season: z
      .number()
      .int()
      .nullable()
      .meta({
        description:
          'Current season, when the participant raced in it (the "current season" block); null for those ' +
          "not on this year's grid.",
        example: 2026,
      }),
    competition: z
      .object({ id: z.uuid(), slug: z.string(), name: z.string() })
      .nullable()
      .meta({ description: "The championship (for linking each season's results)." }),
    totals: CareerTotals,
    titles: z
      .array(z.number().int())
      .meta({ description: 'Years of world titles.', example: [1988, 1990, 1991] }),
    best_finish: z.number().int().nullable(),
    first_race: RaceRef.nullable(),
    first_win: RaceRef.nullable(),
    last_race: RaceRef.nullable(),
    teams: z
      .array(ParticipantLink.extend({ from: z.number().int(), to: z.number().int() }))
      .meta({ description: 'Driver: career teams, in order. Constructor: empty.' }),
    teammates: z
      .array(ParticipantLink.extend({ races: z.number().int(), seasons: z.array(z.number().int()) }))
      .meta({ description: 'Teammates (driver), from most races together to fewest.' }),
    seasons: z.array(CareerSeason).meta({ description: 'Season by season, from most recent to first.' }),
    portrait: Photo.nullable(),
    highlight: z
      .object({ season: z.number().int(), car: Photo })
      .nullable()
      .meta({
        description:
          'Driver: signature car (the title season with the most wins or, without a title, the season ' +
          'with the most wins; curated in the collection). For the top of the page, with the portrait in ' +
          'front. Never CC BY-SA: the background crops the photo.',
      }),
  })
  .meta({ id: 'RaceCareer' });
export type RaceCareer = z.infer<typeof RaceCareer>;

// ─── lendas da F1 (o carrossel "Legendary") ──────────────────────────────────────────────────────

/** Por que o piloto é lenda: campeão mundial, entre os que mais venceram ou entre os que mais correram. */
export const LEGEND_CRITERIA = ['titles', 'wins', 'races'] as const;

export const RaceLegendsQuery = LocaleQuery.extend({
  limit: z.coerce.number().int().min(1).max(100).optional().meta({
    description: 'How many legends to return, in order (default: all).',
    example: 12,
  }),
});
export type RaceLegendsQuery = z.input<typeof RaceLegendsQuery>;

export const RaceLegend = z
  .object({
    id: z.uuid().meta({ description: 'The driver (`/v1/teams/{id}/career` has the full career).' }),
    name: z.string().meta({ example: 'Ayrton Senna' }),
    first_name: z.string().meta({ example: 'Ayrton' }),
    last_name: z.string().meta({ example: 'Senna' }),
    country: CountryRef.nullable().meta({ description: 'Nationality.' }),
    titles: z.array(z.number().int()).meta({
      description: 'Years of world titles (finished seasons only).',
      example: [1988, 1990, 1991],
    }),
    wins: z.number().int().meta({ example: 41 }),
    races: z.number().int().meta({ description: 'Grands Prix contested (sprints excluded).', example: 161 }),
    podiums: z.number().int().meta({ example: 80 }),
    seasons: z
      .object({ from: z.number().int(), to: z.number().int() })
      .meta({ description: 'First and last season with a race.', example: { from: 1984, to: 1994 } }),
    active: z.boolean().meta({ description: 'Raced in the current season (still on the grid).' }),
    criteria: z
      .array(z.enum(LEGEND_CRITERIA))
      .min(1)
      .meta({
        description:
          'Why they are included: `titles` = world champion; `wins` and `races` = among the top 20 in ' +
          'wins or Grands Prix.',
        example: ['titles', 'wins'],
      }),
    highlight: z
      .object({
        season: z.number().int().meta({ example: 1988 }),
        team: ParticipantLink.extend({
          constructor_name: z.string().meta({
            description:
              'Constructor name, without today\'s sponsor (the 1954 Mercedes is not "Mercedes-AMG ' +
              'Petronas"); without curation, the `name`.',
            example: 'McLaren',
          }),
          livery: TeamLivery.nullable().meta({ description: "The team's livery that season." }),
        }).nullable(),
        number: z.number().int().nullable().meta({ description: 'Car number that season.', example: 12 }),
        car: Photo.nullable().meta({
          description:
            "That season's car, for the card background. Never CC BY-SA: the background crops the " +
            'photo. Null when there is no compatible photo (use the team color and the number).',
        }),
      })
      .nullable()
      .meta({
        description:
          'Defining season: the one of the signature car in the collection or, without it, the title ' +
          'season with the most wins (without a title, the season with the most wins), preferably one ' +
          'with a photo of the car.',
      }),
    portrait: Photo.nullable(),
  })
  .meta({ id: 'RaceLegend' });
export type RaceLegend = z.infer<typeof RaceLegend>;

export const RaceLegends = z
  .object({
    data: z.array(RaceLegend).meta({
      description: 'By titles, then wins and Grands Prix contested.',
    }),
  })
  .meta({ id: 'RaceLegends' });
export type RaceLegends = z.infer<typeof RaceLegends>;
