import 'zod-openapi';
import * as z from 'zod';
import { CompetitionSummary, FormerName, ParticipantRef, SeasonRef } from './catalog.js';
import {
  AssetUrl,
  CountryRef,
  LocaleQuery,
  LogoCredit,
  LogoFormats,
  LogoSizes,
  LogoSource,
  PaginationQuery,
} from './common.js';
import { TeamColors } from './colors.js';
import { Event, EventsQuery, TeamSummary } from './events.js';

// ─── times ───────────────────────────────────────────────────────────────────────────────────────

export const TeamsQuery = LocaleQuery.extend(PaginationQuery.shape).extend({
  q: z.string().trim().min(2).max(80).optional().meta({ description: 'Search by name, code or nickname.' }),
  sport: z.string().max(40).optional().meta({ example: 'football' }),
  country: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({ example: 'BR' }),
  competition: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .meta({ description: 'UUID or slug: teams with matches in the competition.' }),
});
export type TeamsQuery = z.input<typeof TeamsQuery>;

export const TeamParams = z.object({ id: z.uuid().meta({ description: 'Participant ID.' }) });

export { TeamColors, teamGradient } from './colors.js';

const FighterProfile = z.object({
  nickname: z.string().nullable(),
  gender: z.string().nullable().meta({ example: 'M' }),
  birth_date: z.string().nullable().meta({ description: 'ISO 8601 date.' }),
  height_cm: z.number().int().nullable(),
  weight_kg: z.number().int().nullable(),
  reach_cm: z.number().int().nullable(),
  stance: z.string().nullable().meta({ example: 'Orthodox' }),
  category: z.string().nullable().meta({ description: 'Weight class.', example: 'Bantamweight' }),
  gym: z.string().nullable(),
  record: z
    .object({
      wins: z.number().int().nullable(),
      losses: z.number().int().nullable(),
      draws: z.number().int().nullable(),
      ko_wins: z.number().int().nullable(),
      ko_losses: z.number().int().nullable(),
      submission_wins: z.number().int().nullable(),
      submission_losses: z.number().int().nullable(),
    })
    .nullable()
    .meta({ description: 'Career record by method; null when the source does not have it.' }),
});
export type FighterProfile = z.infer<typeof FighterProfile>;

export const Team = TeamSummary.extend({
  logo_source: LogoSource,
  logo_formats: LogoFormats,
  logo_sizes: LogoSizes,
  // cópia sem o id do componente: o Team também aparece em contexto de entrada, e o mesmo id nos dois contextos
  // faria o gerador separar LogoCredit em LogoCredit e LogoCreditOutput (quebra para as rotas que já o usam)
  logo_credit: z
    .object(LogoCredit.shape)
    .nullable()
    .meta({
      description:
        'Logo credit when the logo comes from Wikimedia Commons (`logo_source` = `commons`, e.g. ' +
        'historical F1 constructors); null otherwise.',
    }),
  country_ref: CountryRef.nullable(),
  founded: z.number().int().nullable(),
  venue: z
    .object({ id: z.uuid(), name: z.string(), city: z.string().nullable(), image: AssetUrl })
    .nullable(),
  colors: TeamColors.nullable().meta({
    description: 'null when the crest has not been processed yet or is not a decodable PNG.',
  }),
  external_ids: z.record(z.string(), z.string()).meta({
    description: 'IDs at open data sources (Wikidata, F1DB, FEI), to match against your own data.',
    example: { wikidata: 'Q80964' },
  }),
  former_names: z.array(FormerName).meta({
    description:
      'Former team names derived from the source\'s matches (e.g. "Dinamo Moscow" → "Dynamo"; `origin: ' +
      'provider`, `confidence: low`): hints for search and name matching, not confirmed facts. Case ' +
      'and accent variations do not count, and names from the semantic database take precedence.',
  }),
  fighter: FighterProfile.optional().meta({
    description: 'MMA fighter profile; absent in other participants.',
  }),
}).meta({ id: 'Team' });
export type Team = z.infer<typeof Team>;

export const TeamStanding = z
  .object({
    competition: CompetitionSummary.pick({ id: true, slug: true, name: true, logo: true }),
    season: SeasonRef,
    group: z.string().nullable(),
    group_display_name: z
      .string()
      .nullable()
      .optional()
      .meta({
        description:
          'Table name in the requested language, from the regulations (e.g. "Clausura · Zona A") or, ' +
          'without them, the source\'s generic name translated ("Grupo A"). With several tables in the ' +
          'season (phase, annual, promedios), the position is that of the phase in progress.',
      }),
    rank: z.number().int(),
    points: z.number().int(),
    played: z.number().int(),
    won: z.number().int(),
    drawn: z.number().int(),
    lost: z.number().int(),
    goal_diff: z.number().int(),
    form: z.string().nullable(),
    description: z.string().nullable(),
  })
  .meta({ id: 'TeamStanding' });

export const FORM_RESULTS = ['W', 'D', 'L'] as const;

/** Situação da campanha do time numa temporada de competição. */
export const CAMPAIGN_STATUSES = [
  'champion',
  'runner_up',
  'third_place',
  'in_progress',
  'eliminated',
  'league',
  'finished_league',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

const LocalizedText = z.record(z.string(), z.string());

export const TeamCampaign = z
  .object({
    status: z.enum(CAMPAIGN_STATUSES).meta({
      description:
        '`champion` (won the final or finished first in a completed league), `runner_up`, `third_place`, ' +
        '`in_progress` (still competing: `stage_kind` is the current stage), `eliminated` (`stage_kind` ' +
        'is the stage of elimination), `league` (league format in progress) and `finished_league` ' +
        '(completed league).',
      example: 'in_progress',
    }),
    stage_kind: z.string().nullable().meta({
      description: 'Stage type: the current one, or the one in which the campaign was decided.',
      example: 'final',
    }),
    label: LocalizedText.meta({
      description: 'Short label in the response locale (badge).',
      example: { 'pt-BR': 'Na final' },
    }),
    detail: LocalizedText.nullable().meta({
      description: 'Decisive tie (opponent and score) or position and points, in the response locale.',
      example: { 'pt-BR': 'Eliminou Fluminense nas semifinais (2–2 no agregado, 5–3 nos pênaltis)' },
    }),
    rank: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Position in the stage table (or 3/4 in the third-place match).' }),
    points: z.number().int().nullable(),
    opponent: ParticipantRef.nullable().meta({
      description: 'Opponent in the decisive tie, the last one won, or the one in progress.',
    }),
    decided_by_event_id: z.uuid().nullable().meta({
      description: 'Last finished match of the tie that decided (or qualified); null if still in progress.',
    }),
    ongoing: z
      .boolean()
      .meta({ description: 'The campaign is still in progress (`in_progress` or `league`).' }),
  })
  .meta({ id: 'TeamCampaign' });
export type TeamCampaign = z.infer<typeof TeamCampaign>;

export const TeamCompetition = z
  .object({
    competition: CompetitionSummary.pick({ id: true, slug: true, name: true, logo: true }),
    season: SeasonRef,
    group: z.string().nullable().meta({ description: "Team's group/table, when the stage has a table." }),
    campaign: TeamCampaign,
  })
  .meta({ id: 'TeamCompetition' });
export type TeamCompetition = z.infer<typeof TeamCompetition>;

/** Ano de temporada (`core.season.year`): o início da temporada, também nas que cruzam anos (2025/26 → 2025). */
const SeasonYear = z.coerce.number().int().min(1900).max(2100);

export const TeamOverviewQuery = LocaleQuery.extend({
  season: SeasonYear.optional().meta({
    description:
      'Season year (`season.year`: 2025 also selects the 2025/26 seasons). Without it, the current (or ' +
      'most recent) season of each competition. Years with data are in `seasons`.',
    example: 2025,
  }),
});
export type TeamOverviewQuery = z.input<typeof TeamOverviewQuery>;

export const TeamSeason = z
  .object({
    year: z.number().int().meta({ example: 2025 }),
    labels: z.array(z.string()).meta({
      description:
        'Labels of the competitions\' seasons in that year, as written by the source ("2025", ' +
        '"2025/26").',
      example: ['2025'],
    }),
    events: z.number().int().meta({ description: "Team matches in that year's seasons.", example: 76 }),
    has_incidents: z
      .boolean()
      .meta({ description: 'Some match in the season has plays (goals, cards, substitutions).' }),
    current: z.boolean().meta({
      description:
        "Team's current season (the most recent one marked as current): the only one with `next_event` " +
        'and `live_event`.',
    }),
  })
  .meta({ id: 'TeamSeason' });
export type TeamSeason = z.infer<typeof TeamSeason>;

export const TeamOverview = z
  .object({
    team: Team,
    season: z.number().int().nullable().meta({
      description:
        'Year requested in `?season` (null: the current or most recent season of each competition).',
    }),
    seasons: z.array(TeamSeason).meta({
      description: 'Season years with team matches, most recent first (for the selector).',
    }),
    standings: z.array(TeamStanding).meta({
      description:
        "Position in the current (or most recent) seasons of the team's competitions; with `season`, " +
        "in that year's seasons.",
    }),
    competitions: z.array(TeamCompetition).meta({
      description:
        'Campaign in each competition (current or most recent season, including cups without a table), ' +
        "in-progress ones first, then most recent. With `season`, each competition's campaign that year " +
        '(champion, runner-up, eliminated or final position).',
    }),
    form: z
      .array(
        z.object({
          event_id: z.uuid(),
          result: z.enum(FORM_RESULTS),
          score: z.string().meta({ example: '2-1' }),
        }),
      )
      .meta({
        description: 'Last 5 results, most recent first (with `season`, the last ones of that year).',
      }),
    last_events: z
      .array(Event)
      .meta({ description: 'Latest finished matches (with `season`, from that year).' }),
    live_event: Event.nullable().meta({ description: 'null when `season` is not the current season.' }),
    next_event: Event.nullable().meta({ description: 'null when `season` is not the current season.' }),
  })
  .meta({ id: 'TeamOverview' });
export type TeamOverview = z.infer<typeof TeamOverview>;

export const TeamEventsQuery = EventsQuery.omit({ team: true, include: true });
export type TeamEventsQuery = z.input<typeof TeamEventsQuery>;

export const SquadQuery = LocaleQuery.extend({
  season: SeasonYear.optional().meta({
    description:
      "Season year: that year's registered players plus anyone who played for the team (lineups), with " +
      'appearances and goals. The current season also includes the current squad. Without it, only the ' +
      'current squad, without figures.',
  }),
});
export type SquadQuery = z.input<typeof SquadQuery>;

const SquadMemberStats = z
  .object({
    appearances: z.number().int().meta({ description: 'Matches played (minutes > 0).' }),
    starts: z.number().int().meta({ description: 'Matches started.' }),
    minutes: z.number().int(),
    goals: z.number().int(),
    assists: z.number().int(),
  })
  .meta({
    id: 'SquadMemberStats',
    description:
      'Season figures for the team, summed from per-match statistics. For coaches, `appearances` are the ' +
      'matches on the bench (lineups) and the rest is 0.',
  });

const SquadMember = z.object({
  person: z.object({
    id: z.uuid(),
    name: z.string(),
    photo: AssetUrl,
    nationality: z.string().nullable(),
    nationality_ref: CountryRef.nullable().meta({
      description: 'Nationality country in the catalog (ISO code for the flag), when recognized.',
    }),
    birth_date: z.iso.date().nullable(),
    age: z.number().int().nullable(),
  }),
  number: z.number().int().nullable(),
  position: z
    .string()
    .nullable()
    .meta({
      description:
        'Goalkeeper, Defender, Midfielder or Attacker (without a registration, the position used most in ' +
        'lineups).',
    }),
  stats: SquadMemberStats.nullable().meta({
    description: 'null without `season` or without a match with statistics.',
  }),
});
export type SquadMember = z.infer<typeof SquadMember>;

export const Squad = z
  .object({
    team_id: z.uuid(),
    season: z.number().int().nullable(),
    players: z.array(SquadMember),
    coaches: z.array(SquadMember),
    staff: z.array(SquadMember),
  })
  .meta({ id: 'Squad' });
export type Squad = z.infer<typeof Squad>;

// ─── pessoas ─────────────────────────────────────────────────────────────────────────────────────

export const Person = z
  .object({
    id: z.uuid(),
    name: z.string(),
    first_name: z.string().nullable(),
    last_name: z.string().nullable(),
    birth_date: z.iso.date().nullable(),
    birth_place: z.string().nullable().meta({ description: 'City of birth.', example: 'São Paulo' }),
    birth_country: z.string().nullable().meta({ description: 'Country of birth.', example: 'Brazil' }),
    age: z.number().int().nullable(),
    nationality: z.string().nullable(),
    height_cm: z.number().int().nullable(),
    weight_kg: z.number().int().nullable(),
    photo: AssetUrl,
    teams: z.array(
      z.object({
        team: ParticipantRef,
        role: z.string().meta({ example: 'player' }),
        number: z.number().int().nullable(),
        position: z.string().nullable(),
        season: z.number().int().nullable().meta({ description: 'null = current squad.' }),
      }),
    ),
    external_ids: z.record(z.string(), z.string()).meta({
      description: 'IDs at open data sources (Wikidata, F1DB, FEI), to match against your own data.',
    }),
  })
  .meta({ id: 'Person' });
export type Person = z.infer<typeof Person>;

// ─── perfil da pessoa ────────────────────────────────────────────────────────────────────────────

export const PersonOverviewQuery = LocaleQuery.extend({
  season: SeasonYear.optional().meta({
    description:
      'Season year for statistics and matches. Without it, the most recent one with matches. Years with ' +
      'data are in `seasons`.',
    example: 2025,
  }),
});
export type PersonOverviewQuery = z.input<typeof PersonOverviewQuery>;

const PersonNumbers = z.object({
  appearances: z.number().int().meta({ description: 'Matches played.' }),
  starts: z.number().int().meta({ description: 'Matches started.' }),
  minutes: z.number().int(),
  goals: z.number().int(),
  assists: z.number().int(),
  yellow_cards: z.number().int(),
  red_cards: z.number().int(),
  rating: z
    .number()
    .nullable()
    .meta({ description: 'Average source rating in rated matches (0 to 10).', example: 7.12 }),
});

export const PersonSeasonStats = PersonNumbers.extend({
  competition: CompetitionSummary.pick({ id: true, slug: true, name: true, logo: true }),
  season: SeasonRef,
  team: ParticipantRef,
  source: z.enum(['provider', 'matches']).meta({
    description:
      "`provider`: the source's season total (covers matches without detail); `matches`: the sum of " +
      'per-match statistics, when the source does not have the season yet.',
  }),
  statistics: z
    .record(z.string(), z.number())
    .optional()
    .meta({
      description:
        'Season totals outside football, with the codes of the match statistics (`points`, ' +
        '`passing_yards`...); absent in football. The fixed fields above are football figures: in other ' +
        'sports, read only `appearances` and `minutes`, and only when greater than zero.',
      example: { points: 1640, assists: 412 },
    }),
}).meta({ id: 'PersonSeasonStats' });
export type PersonSeasonStats = z.infer<typeof PersonSeasonStats>;

const TransferTeam = z.object({
  id: z.uuid().nullable().meta({ description: 'null when the club is not in the catalog.' }),
  name: z.string(),
  logo: AssetUrl,
});

export const PersonMatch = z
  .object({
    event: Event,
    team_id: z.uuid().nullable().meta({ description: 'Team played for.' }),
    started: z.boolean(),
    minutes: z.number().int().nullable(),
    rating: z.number().nullable(),
    goals: z.number().int(),
    assists: z.number().int(),
    yellow_cards: z.number().int(),
    red_cards: z.number().int(),
  })
  .meta({ id: 'PersonMatch' });
export type PersonMatch = z.infer<typeof PersonMatch>;

export const PersonOverview = z
  .object({
    person: Person,
    nationality_ref: CountryRef.nullable().meta({
      description: 'Nationality country in the catalog (ISO code for the flag), when recognized.',
    }),
    role: z.string().nullable().meta({ description: 'player | coach | staff (the most recent role).' }),
    position: z.string().nullable().meta({ description: 'Goalkeeper, Defender, Midfielder or Attacker.' }),
    number: z.number().int().nullable(),
    current_team: ParticipantRef.extend({
      colors: TeamColors.nullable().meta({ description: 'Team crest colors (for the header).' }),
    })
      .nullable()
      .meta({ description: 'Current squad or, without one, the team of the most recent match.' }),
    season: z.number().int().nullable().meta({
      description: 'Year of the statistics and matches (the requested one or the most recent with matches).',
    }),
    seasons: z
      .array(
        z.object({
          year: z.number().int(),
          appearances: z.number().int(),
          goals: z.number().int(),
        }),
      )
      .meta({ description: 'Years with matches or registration, most recent first (for the selector).' }),
    totals: PersonNumbers.nullable().meta({
      description: 'Season total across all competitions (null without matches that year).',
    }),
    stats: z.array(PersonSeasonStats).meta({
      description: 'Season figures per competition, summed from per-match statistics.',
    }),
    career: z
      .array(
        z.object({
          team: ParticipantRef,
          from: z.number().int().meta({ example: 2022 }),
          to: z.number().int().meta({ example: 2026 }),
          seasons: z.array(z.number().int()),
          appearances: z.number().int(),
          goals: z.number().int(),
          current: z.boolean().meta({ description: "Is in the team's current squad." }),
        }),
      )
      .meta({ description: 'Club spells (registrations and matches), most recent first.' }),
    transfers: z
      .array(
        z.object({
          date: z.iso.date().nullable(),
          type: z.string().nullable().meta({ example: 'Loan' }),
          from: TransferTeam,
          to: TransferTeam,
        }),
      )
      .meta({ description: 'Transfers, most recent first.' }),
    trophies: z
      .array(
        z.object({
          league: z.string().meta({ example: 'Copa Libertadores' }),
          country: z.string().nullable().meta({ example: 'World' }),
          season: z.string().meta({ example: '2021' }),
          place: z.string().nullable().meta({ description: 'As written by the source.', example: 'Winner' }),
        }),
      )
      .meta({
        description: 'Titles and placings per season, most recent first.',
      }),
    sidelined: z
      .array(
        z.object({
          type: z.string().meta({ example: 'Hamstring Injury' }),
          start: z.iso.date().nullable(),
          end: z.iso.date().nullable(),
        }),
      )
      .meta({ description: 'Most recent absences (injuries, suspensions), up to 10.' }),
    media: z
      .array(
        z.object({
          kind: z.enum(['photo']),
          url: z.url(),
          mirrored: z.boolean().meta({
            description: 'Served from our storage (media mirror); false = original URL, not copied yet.',
          }),
        }),
      )
      .meta({ description: 'Images of the person in the media mirror (currently, the photo).' }),
    recent_matches: z.array(PersonMatch).meta({
      description: 'Latest matches of the season in which they played (up to 10), most recent first.',
    }),
  })
  .meta({ id: 'PersonOverview' });
export type PersonOverview = z.infer<typeof PersonOverview>;
