import 'zod-openapi';
import * as z from 'zod';
import { TeamColors } from './colors.js';
import {
  AssetUrl,
  CountryRef,
  LocaleQuery,
  PaginationQuery,
  ProviderName,
  TeamDisplayName,
} from './common.js';
import { EventContextSummary } from './event-context.js';
import { Photo } from './racing.js';
import { EventBroadcasts } from './where-to-watch.js';

/** Estados canônicos do evento (docs/04 §3). */
export const EVENT_STATUSES = [
  'scheduled',
  'starting',
  'live',
  'break',
  'finished',
  'postponed',
  'cancelled',
  'suspended',
  'abandoned',
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** Momentum temporal (docs/04 §3.2), calculado no fuso do cliente. */
export const MOMENTUM_VALUES = [
  'D-3+',
  'D-2',
  'D-1',
  'today',
  'T-60',
  'T-30',
  'T-10',
  'starting',
  'live',
] as const;

/** Contexto competitivo do card (docs/06 §4.1). */
export const COMPETITION_CONTEXTS = [
  'regular',
  'derby',
  'playoff',
  'knockout',
  'semifinal',
  'final',
  'title',
  'lead',
  'relegation',
] as const;

export const PARTICIPANT_KINDS = [
  'club',
  'national_team',
  'athlete',
  'driver',
  'constructor',
  'fighter',
] as const;

const SidePair = z.object({ home: z.number().int().nullable(), away: z.number().int().nullable() });

const GoalsBehinds = z.object({
  goals: z.number().int().nullable().meta({ description: 'Goals (6 points each).' }),
  behinds: z.number().int().nullable().meta({ description: 'Behinds (1 point each).' }),
});

/** Placar da AFL por lado: gols e behinds (pontos = 6 × gols + behinds; escrito "12.14 (86)"). */
export const SideGoalsBehinds = z.object({ home: GoalsBehinds, away: GoalsBehinds }).meta({
  id: 'SideGoalsBehinds',
  example: { home: { goals: 12, behinds: 14 }, away: { goals: 9, behinds: 10 } },
});
export type SideGoalsBehinds = z.infer<typeof SideGoalsBehinds>;

const HitsErrors = z.object({
  hits: z.number().int().nullable().meta({ description: 'Hits (H).' }),
  errors: z.number().int().nullable().meta({ description: 'Fielding errors (E).' }),
});

/** Beisebol: rebatidas e erros de cada time (o R/H/E do placar; R são as corridas, `home`/`away`). */
export const SideHitsErrors = z.object({ home: HitsErrors, away: HitsErrors }).meta({
  id: 'SideHitsErrors',
  example: { home: { hits: 9, errors: 1 }, away: { hits: 6, errors: 0 } },
});
export type SideHitsErrors = z.infer<typeof SideHitsErrors>;

/** Parcial de um período do jogo (set, quarto, tempo, período, entrada). */
export const ScorePeriod = SidePair.extend({
  code: z.string().meta({
    description:
      'Period: volleyball sets `s1`–`s5`; quarters `q1`–`q4`; halves `h1`/`h2`; hockey periods ' +
      '`p1`–`p3`; baseball innings `i1`–`i9` and `extra`; overtime `ot`/`ot2`; shootout `so`.',
    example: 's1',
  }),
  goals_behinds: SideGoalsBehinds.optional().meta({
    description:
      "Australian football (AFL): each team's goals and behinds in the quarter. Absent for other " +
      'sports.',
  }),
}).meta({ id: 'ScorePeriod' });
export type ScorePeriod = z.infer<typeof ScorePeriod>;

// ─── times (resumo) ──────────────────────────────────────────────────────────────────────────────

export const TeamSummary = z
  .object({
    id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    kind: z.enum(PARTICIPANT_KINDS),
    name: TeamDisplayName,
    provider_name: ProviderName,
    short_name: z.string().nullable(),
    code: z.string().nullable().meta({ example: 'PAL' }),
    country: z.string().nullable().meta({ description: 'Country code.', example: 'BR' }),
    logo: AssetUrl,
    nicknames: z
      .array(z.string())
      .meta({ description: 'Nicknames from the semantic database (empty if the team has no profile).' }),
  })
  .meta({ id: 'TeamSummary' });
export type TeamSummary = z.infer<typeof TeamSummary>;

// ─── evento canônico ─────────────────────────────────────────────────────────────────────────────

export const FanTag = z
  .object({
    code: z.string().meta({
      description:
        'Code of the originating stake (the most relevant one, when several produce the same tag).',
      example: 'in_title_race',
    }),
    priority: z
      .number()
      .int()
      .meta({ description: 'Relevance: lower = more important (title < relegation < …).', example: 15 }),
    text: z.record(z.string(), z.string()).meta({
      description:
        "Short label (up to ~30 characters), from the fan's point of view, in the response locale.",
      example: { 'pt-BR': 'Na briga pelo título' },
    }),
  })
  .meta({
    id: 'FanTag',
    description: 'Fan tag derived from the stakes through a fixed mapping.',
  });
export type FanTag = z.infer<typeof FanTag>;

export const FanCheer = z
  .object({
    text: z.string().meta({ example: 'Avanti, Palestra!' }),
    source_url: z.url().optional().meta({
      description:
        "First source consulted for the team's semantic profile (the whole profile, not just the chant).",
    }),
  })
  .meta({
    id: 'FanCheer',
    description: 'Short fan chant, from the semantic database. Never anthem or song lyrics.',
  });
export type FanCheer = z.infer<typeof FanCheer>;

/** Resultado de um participante em evento de vários participantes (F1: sessão de treino, classificação ou corrida). */
export const ParticipantResult = z
  .object({
    time: z
      .string()
      .nullable()
      .meta({ description: 'Total time (winner) or reference lap.', example: '1:31:44.742' }),
    gap: z
      .string()
      .nullable()
      .meta({ description: 'Gap to the leader, as sent by the source.', example: '+22.457' }),
    laps: z.number().int().nullable().meta({ example: 57 }),
    grid: z.number().int().nullable().meta({ description: 'Grid position.', example: 1 }),
    pits: z.number().int().nullable().meta({ description: 'Pit stops.', example: 2 }),
    team: z
      .object({ id: z.uuid().nullable(), name: z.string(), logo: AssetUrl })
      .nullable()
      .meta({ description: "Driver's team in the session (constructor); `id` is the team's participant." }),
    pit_stops: z
      .array(
        z.object({
          stop: z.number().int().nullable().meta({ description: 'Stop number (1 = first).' }),
          lap: z.number().int().nullable(),
          time: z.string().nullable().meta({ description: 'Pit lane time, in seconds.', example: '22.565' }),
        }),
      )
      .optional()
      .meta({ description: 'Pit stops of the race, in order; absent when not collected.' }),
    best_lap: z
      .object({
        rank: z.number().int().nullable().meta({ description: 'Rank of the lap in the race (1 = fastest).' }),
        lap: z.number().int().nullable(),
        time: z.string().nullable().meta({ example: '1:25.637' }),
        avg_speed: z.number().nullable().meta({ description: 'Average speed, in km/h.', example: 222.002 }),
      })
      .optional()
      .meta({ description: "Driver's best lap of the race; absent when not collected." }),
  })
  .meta({ id: 'ParticipantResult' });
export type ParticipantResult = z.infer<typeof ParticipantResult>;

export const EVENT_SESSION_TYPES = ['practice', 'qualifying', 'sprint_qualifying', 'sprint', 'race'] as const;

/** Sessão de um fim de semana de corrida (F1): o Grande Prêmio é a fase (`stage`), a sessão é o evento. */
export const EventSession = z
  .object({
    type: z.enum(EVENT_SESSION_TYPES),
    number: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Practice 1/2/3 or Q1/Q2/Q3; null for a single session.' }),
    name: z.string().meta({ description: 'Session name in the response locale.', example: 'Corrida' }),
    laps: z.number().int().nullable().meta({ example: 57 }),
    distance: z.string().nullable().meta({ example: '308.5 Kms' }),
    fastest_lap: z
      .object({ participant_id: z.uuid().nullable(), time: z.string().nullable() })
      .nullable()
      .meta({ description: 'Fastest lap of the session (driver and time).' }),
  })
  .meta({ id: 'EventSession' });
export type EventSession = z.infer<typeof EventSession>;

export const EventParticipant = z
  .object({
    side: z.string().meta({ example: 'home' }),
    id: z.uuid(),
    name: TeamDisplayName,
    provider_name: ProviderName,
    short_name: z.string().nullable(),
    logo: AssetUrl,
    nickname: z.string().nullable().meta({ description: 'First nickname from the semantic database.' }),
    colors: TeamColors.nullable().optional().meta({
      description: 'Crest colors (same `colors` as the team); null until the crest has been processed.',
    }),
    winner: z.boolean().nullable().meta({ description: 'Match winner, once finished.' }),
    fan_tags: z.array(FanTag).meta({
      description: 'Up to 3 fan tags, by relevance, for club-personalized cards (empty without stakes).',
      example: [
        { code: 'in_title_race', priority: 15, text: { 'pt-BR': 'Na briga pelo título' } },
        {
          code: 'can_qualify_for_libertadores_group_stage',
          priority: 43,
          text: { 'pt-BR': 'De olho na Libertadores' },
        },
      ],
    }),
    cheer: FanCheer.nullable()
      .optional()
      .meta({ description: 'Short fan chant in the response market; null if there is none.' }),
    position: z.number().int().nullable().optional().meta({
      description:
        'Final position in multi-participant events (`grid` side, e.g. F1); absent in home × away.',
      example: 1,
    }),
    result: ParticipantResult.nullable().optional(),
    photo: Photo.nullable()
      .optional()
      .meta({
        description:
          'Racing (F1, `grid` side): driver portrait from the freely licensed collection, with its ' +
          'credit (the same as `/v1/teams/{id}/photos`); null when there is no portrait. Absent in home ' +
          '× away.',
      }),
  })
  .meta({ id: 'EventParticipant' });
export type EventParticipant = z.infer<typeof EventParticipant>;

export const EventStake = z
  .object({
    team: z.enum(['home', 'away', 'both']),
    team_id: z.uuid().nullable().meta({
      description: 'Participant the stake refers to (`participants[].id`); null when `team` is `both`.',
    }),
    code: z.string().meta({ example: 'needs_win_by_2' }),
    text: z.record(z.string(), z.string()).meta({
      description: 'Fixed label in the response locale.',
      example: { 'pt-BR': 'Avança com empate' },
    }),
    phase: z.enum(['pre_match', 'result']).meta({
      description:
        '`pre_match`: what is (or was) at stake, with the table as it stood before the match. ' +
        '`result`: what the score changed (finished league match: position, zone, clinched outcomes ' +
        'and distance to the zones).',
      example: 'pre_match',
    }),
    salient: z.boolean().meta({
      description:
        "Is among the team's up to 3 most relevant codes in this phase (salience). Always `true` without " +
        '`?stakes=all`.',
      example: true,
    }),
    titles: z
      .object({
        won: z
          .number()
          .int()
          .meta({ description: 'Competition titles decided before the match.', example: 3 }),
        seasons: z
          .array(z.string())
          .meta({ description: 'Editions won, in order.', example: ['1999', '2020', '2021'] }),
        source: z.enum(['wikidata']).meta({
          description: 'Champions per edition from Wikidata, with documented curated corrections.',
        }),
      })
      .optional()
      .meta({
        description:
          'Only for `seeks_title_{n}` ("Chasing a fourth title"): the team\'s previous titles in that ' +
          'competition. Absent for other codes.',
      }),
  })
  .meta({ id: 'EventStake', description: 'Rules engine code.' });
export type EventStake = z.infer<typeof EventStake>;

export const EventReferee = z
  .object({
    name: z.string().meta({ example: 'Wilton Pereira Sampaio' }),
    country: z.string().nullable().meta({
      description: 'Country as written by the source (suffix ", Country"); null without a suffix.',
      example: 'Brazil',
    }),
  })
  .meta({ id: 'EventReferee', description: 'Match referee.' });
export type EventReferee = z.infer<typeof EventReferee>;

export const EventCompetitionRef = z
  .object({
    id: z.uuid(),
    slug: z.string().meta({ example: 'conmebol-libertadores' }),
    name: z.string().meta({ example: 'Libertadores' }),
    nickname: z.string().nullable().meta({ example: 'Glória Eterna' }),
    logo: AssetUrl,
    country: CountryRef.extend({ flag: AssetUrl })
      .nullable()
      .optional()
      .meta({
        description:
          'Competition country, with its flag (so "Liga Leumit" and "First NL" show where they are ' +
          'from). `WORLD` for international competitions (no flag); null when the catalog has no ' +
          'country. Absent from blocks that do not include the country.',
        example: { code: 'BR', name: 'Brasil', flag: 'https://assets.galaxiesports.com/flags/br.svg' },
      }),
  })
  .meta({ id: 'EventCompetitionRef' });

export const EventSeason = z
  .object({
    year: z.number().int().meta({
      description:
        'Season key used by `/v1/competitions/{id}/seasons/{season}/…` (standings, bracket, leaders).',
      example: 2026,
    }),
    label: z.string().meta({ description: 'Season label as the competition writes it.', example: '2026/27' }),
    current: z.boolean().meta({ description: "True while this is the competition's current season." }),
  })
  .meta({ id: 'EventSeason' });

export const EventStage = z
  .object({
    kind: z.string().meta({ example: 'semi_final' }),
    leg: z
      .number()
      .int()
      .nullable()
      .meta({ description: '1 = first leg, 2 = second leg; null for a single match.' }),
    name: z.string().nullable().meta({ example: 'Semifinal · Volta' }),
  })
  .meta({ id: 'EventStage' });

/** Sinais de jogo decisivo que entram no score de importância (docs/06 §3). */
export const IMPORTANCE_FLAGS = ['title', 'relegation', 'elimination', 'qualification'] as const;

export const ImportanceBreakdown = z
  .object({
    tier: z.number().int().meta({ description: 'Competition tier: 40 / 25 / 10 (5 if unknown).' }),
    phase: z.number().int().meta({
      description: 'Round (final 30 … round 4, plus up to 6 in the final stretch); first leg × 0.75.',
    }),
    derby: z.number().int().meta({ description: 'Derby: 6 × intensity (1–5).' }),
    decisive: z.number().int().meta({
      description: 'Decider: title 15, relegation 10, elimination 8, qualification 6 (cap 20).',
    }),
    prestige: z
      .number()
      .int()
      .meta({ description: 'Competition prestige (0–10): continental cups and national teams.' }),
    flags: z
      .array(z.enum(IMPORTANCE_FLAGS))
      .meta({ description: 'Decisive signals considered (knockout and table).', example: ['elimination'] }),
  })
  .meta({
    id: 'ImportanceBreakdown',
    description: 'Components of `importance` (the sum, clamped to 0–100, is the global score).',
  });
export type ImportanceBreakdown = z.infer<typeof ImportanceBreakdown>;

/** Por que o jogo interessa mais a um mercado (docs/06 §3.2). */
export const RELEVANCE_REASONS = [
  'team_from_market',
  'domestic_competition',
  'continental_competition',
  'decides_final_opponent',
  'decides_third_place_opponent',
  'market_audience',
] as const;
export type RelevanceReasonCode = (typeof RELEVANCE_REASONS)[number];

export const RelevanceReason = z
  .object({
    code: z.enum(RELEVANCE_REASONS),
    points: z
      .number()
      .int()
      .min(0)
      .max(40)
      .meta({
        description:
          "Points for this reason alone. The sum of a country's reasons may exceed the cap of 10; " +
          'audience is added separately.',
        example: 5,
      }),
    text: z.string().meta({
      description: 'Reason in the requested language (pt-BR, en, es).',
      example: 'Define o adversário de Estudiantes L.P. na final',
    }),
    participant: z
      .object({ id: z.uuid(), name: z.string() })
      .nullable()
      .meta({
        description:
          'Team mentioned in the reason (`decides_*_opponent`): the one from the other semifinal. null ' +
          'otherwise.',
      }),
  })
  .meta({
    id: 'RelevanceReason',
    description:
      '`team_from_market` +10; `domestic_competition` / `continental_competition` +5; ' +
      '`decides_final_opponent` / `decides_third_place_opponent` +5 (semifinal: the other semifinal has ' +
      "a team from the country); `market_audience` 0–40, the competition's audience in the country " +
      '(national league, big European leagues).',
  });
export type RelevanceReason = z.infer<typeof RelevanceReason>;

export const EventRelevance = z
  .object({
    market: z.string().meta({ description: 'Country (ISO 3166-1 alpha-2).', example: 'BR' }),
    score: z.number().int().min(0).max(100).meta({ description: '`importance` + `bonus`, capped at 100.' }),
    bonus: z
      .number()
      .int()
      .min(0)
      .max(50)
      .meta({
        description:
          '+10 participant from the country; +5 domestic competition or continental competition of the ' +
          'confederation; +5 semifinal that sets the opponent of a team from the country (cap 10); plus ' +
          "the competition's audience in the country (0–40).",
      }),
    reasons: z.array(z.enum(RELEVANCE_REASONS)).meta({ description: 'Reason codes (see `details`).' }),
    details: z.array(RelevanceReason).meta({
      description: 'The same reasons, with points and localized text, in the order of `reasons`.',
    }),
  })
  .meta({
    id: 'EventRelevance',
    description: "Relevance per market, computed at request time from `market` (or your plan's market).",
  });
export type EventRelevance = z.infer<typeof EventRelevance>;

export const EventProvisional = z
  .object({
    announced_by: z.string().nullable().meta({
      description: 'Who announced the date and venue (organizer, federation).',
      example: 'Conmebol',
    }),
    time_confirmed: z.boolean().meta({
      description:
        "false: only the date is official. `starts_at` carries noon in the venue's time zone (same day " +
        'across the Americas) and `status_detail` is `TBD`; display "time to be confirmed".',
    }),
    sources: z
      .array(z.object({ name: z.string(), url: z.string(), checked_at: z.string().nullable() }))
      .meta({ description: 'Sources checked by our editors (official source first).' }),
    note: z.string().nullable().meta({
      description: 'Editorial note in the requested language (e.g. single-match regulations).',
      example: 'Jogo único; empate leva à prorrogação de 30 minutos e, depois, aos pênaltis.',
    }),
  })
  .meta({
    id: 'EventProvisional',
    description:
      'Officially announced match not yet published by the data source. Once it is published, the same ' +
      'event (same `id`) becomes official and this field becomes null.',
  });
export type EventProvisional = z.infer<typeof EventProvisional>;

/** Segmento da luta no card de MMA: card principal, preliminares e preliminares iniciais. */
export const FIGHT_CARD_SEGMENTS = ['main_card', 'prelims', 'early_prelims'] as const;
/** Método da vitória no MMA (`other` = valor novo do fornecedor, ver `method_name`). */
export const FIGHT_METHODS = [
  'ko',
  'submission',
  'decision_unanimous',
  'decision_split',
  'decision_majority',
  'disqualification',
  'draw',
  'no_contest',
  'other',
] as const;

export const EventFight = z
  .object({
    card: z
      .object({
        id: z.uuid().meta({ description: 'Stage (of type `fight_card`) that groups the fight night.' }),
        name: z.string().meta({ example: 'UFC 300: Pereira vs. Hill' }),
      })
      .nullable(),
    segment: z.enum(FIGHT_CARD_SEGMENTS).meta({
      description:
        '`main_card` (main card), `prelims` (preliminaries) or `early_prelims` (early preliminaries).',
    }),
    main_event: z
      .boolean()
      .meta({ description: 'Main event of the night (the fight the card is named after).' }),
    weight_class: z
      .object({
        code: z.string().meta({ example: "Women's Strawweight" }),
        name: z.string().meta({ example: 'Peso-palha feminino' }),
      })
      .nullable(),
    result: z
      .object({
        method: z.enum(FIGHT_METHODS),
        method_name: z.string().meta({ example: 'Nocaute' }),
        detail: z.string().nullable().meta({ description: 'Strike or submission.', example: 'Punches' }),
        round: z.number().int().nullable(),
        time: z
          .string()
          .nullable()
          .meta({ description: 'Time in the round when it ended.', example: '3:29' }),
        scorecards: z
          .array(z.string())
          .meta({ description: "Judges' scorecards (decisions).", example: ['29-28'] }),
      })
      .nullable()
      .meta({ description: 'Outcome; null before the fight or until the outcome arrives from the source.' }),
  })
  .meta({ id: 'EventFight', description: 'MMA fight: card, segment, weight class and outcome.' });
export type EventFight = z.infer<typeof EventFight>;

export const Event = z
  .object({
    id: z.uuid(),
    sport: z.string().meta({ example: 'football' }),
    competition: EventCompetitionRef.nullable(),
    season: EventSeason.nullable()
      .optional()
      .meta({
        description:
          'Season of the competition this event belongs to, so a past match opens the standings of its own ' +
          'season instead of `current`. Null when the catalog has no season for the event.',
      }),
    stage: EventStage.nullable(),
    starts_at: z.string().meta({ description: 'ISO 8601 in the requested time zone (`tz`).' }),
    status: z.enum(EVENT_STATUSES),
    status_detail: z.string().nullable().meta({ description: 'Source status code (1H, HT, FT...).' }),
    clock: z
      .object({
        minute: z.number().int().nullable(),
        extra: z.number().int().nullable(),
        period: z.string().nullable(),
      })
      .nullable(),
    momentum: z.enum(MOMENTUM_VALUES).nullable(),
    importance: z.number().int().min(0).max(100),
    importance_breakdown: ImportanceBreakdown.nullable().meta({
      description: 'Components of the global score; null for events not yet recalculated.',
    }),
    relevance: EventRelevance.nullable().meta({ description: 'null without a market (`market`).' }),
    relevance_by_market: z
      .array(EventRelevance)
      .nullable()
      .meta({
        description:
          "Relevance in all active markets (the platform's markets plus your plan's markets), from " +
          'highest to lowest score. Only in the detail endpoint (`GET /v1/events/{id}`); null in lists.',
      }),
    participants: z.array(EventParticipant),
    session: EventSession.nullable()
      .optional()
      .meta({ description: 'Session of the race weekend (F1); absent for other sports.' }),
    score: SidePair.extend({
      halftime: SidePair.nullable(),
      extratime: SidePair.nullable(),
      penalty: SidePair.nullable(),
      aggregate: SidePair.nullable().meta({ description: 'Aggregate of the tie (second leg).' }),
      periods: z
        .array(ScorePeriod)
        .nullable()
        .meta({
          description:
            "Period scores in match order, for sports other than football. In volleyball, the score's " +
            '`home`/`away` are sets won and each item in `periods` carries the points of one set. null ' +
            'without period scores (and in football).',
          example: [
            { code: 's1', home: 25, away: 21 },
            { code: 's2', home: 23, away: 25 },
          ],
        }),
      goals_behinds: SideGoalsBehinds.optional().meta({
        description:
          'Australian football (AFL): goals and behinds of the final score (`home`/`away` are points). ' +
          'In the AFL, `periods` carries the points of each quarter (`q1`–`q4`), not the running score. ' +
          'Absent for other sports.',
      }),
      hits_errors: SideHitsErrors.optional().meta({
        description:
          "Baseball: each team's hits (H) and errors (E), which together with runs (`home`/`away`) " +
          'make up the R/H/E line. Absent for other sports.',
      }),
    }),
    venue: z
      .object({
        id: z.uuid(),
        name: z.string(),
        city: z.string().nullable(),
        timezone: z
          .string()
          .nullable()
          .meta({
            description:
              'IANA time zone of the venue, when known (country and city of the venue or, with no ' +
              'country, of the home team). For display only: API timestamps do not depend on it.',
            example: 'America/Sao_Paulo',
          }),
      })
      .nullable()
      .meta({
        description: 'Stadium/venue: name, city and time zone.',
        example: {
          id: '01a15fba-ec17-7000-8000-000000000001',
          name: 'Allianz Parque',
          city: 'São Paulo',
          timezone: 'America/Sao_Paulo',
        },
      }),
    referee: EventReferee.nullable().meta({
      description: 'Main referee, when the source reports it (football). null when not assigned.',
    }),
    derby: z
      .object({ slug: z.string(), name: z.string(), intensity: z.number().int().min(1).max(5) })
      .nullable(),
    competition_context: z.array(z.enum(COMPETITION_CONTEXTS)),
    stakes: z.array(EventStake).meta({
      description:
        'Up to 3 codes per team and phase (the most relevant; `?stakes=all` returns the full list). ' +
        'Finished league match: what was at stake (`phase: pre_match`) and what the result changed ' +
        '(`phase: result`). Empty without regulations and for finished knockout matches.',
    }),
    data_freshness: z.object({ last_valid_at: z.string().nullable(), is_stale: z.boolean() }),
    provisional: EventProvisional.nullable().meta({
      description:
        'Filled only for provisional matches (announced and not yet published by the data source).',
    }),
    context: EventContextSummary.optional(),
    broadcasts: EventBroadcasts.optional().meta({
      description:
        'Where to watch in the market: only in `GET /v1/events` and `GET /v1/events/live` with ' +
        '`include=broadcasts` (requires the ' +
        '`where_to_watch` module and a market).',
    }),
    fight: EventFight.nullable().optional().meta({
      description: 'MMA only (`sport: mma`): card, segment, weight class and fight outcome.',
    }),
  })
  .meta({ id: 'Event', description: 'Canonical event.' });
export type Event = z.infer<typeof Event>;

// ─── consultas ───────────────────────────────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Dia AAAA-MM-DD que existe no calendário. A regex só confere o formato e `Date.UTC` (como o
 * `Date.parse` do V8) normaliza 2026-02-31 para 3 de março: a data montada precisa voltar igual ao texto.
 */
export const isCalendarDate = (v: string): boolean => {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d); // Date.UTC trataria 0000–0099 como 1900–1999
  return date.toISOString().slice(0, 10) === v;
};
const isDateOrInstant = (v: string) =>
  isCalendarDate(v) ||
  (/^\d{4}-\d{2}-\d{2}T/.test(v) && isCalendarDate(v.slice(0, 10)) && !Number.isNaN(Date.parse(v)));

const statusList = z
  .string()
  .max(200)
  .transform((v, ctx) => {
    const items = [
      ...new Set(
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    for (const s of items) {
      if (!(EVENT_STATUSES as readonly string[]).includes(s)) {
        ctx.addIssue({ code: 'custom', message: `unknown status: ${s}` });
        return z.NEVER;
      }
    }
    return items as EventStatus[];
  })
  .meta({ description: 'Comma-separated list.', example: 'scheduled,live' });

/** Lista de stakes: só os salientes (padrão) ou todos os códigos do motor. */
export const StakesParam = z
  .enum(['salient', 'all'])
  .default('salient')
  .meta({
    description:
      '`salient` (default): up to 3 codes per team and phase, the most relevant. `all`: every code from ' +
      'the rules engine, with `salient` marking the chosen ones.',
    example: 'all',
  });

/** Mercado da relevância (ISO 3166-1 alfa-2, qualquer caixa). Sem ele vale o único mercado do plano. */
export const MarketParam = z
  .string()
  .regex(/^[A-Za-z]{2}$/, 'use the 2-letter ISO country code')
  .transform((v) => v.toUpperCase())
  .meta({ description: 'Market (ISO2 country) for relevance: `relevance` on the event.', example: 'BR' });

/** Blocos opcionais por evento em `/v1/events` (`include=`). */
export const EVENTS_INCLUDES = ['broadcasts'] as const;
export type EventsInclude = (typeof EVENTS_INCLUDES)[number];

/** `include=` das listas de eventos: valores separados por vírgula, desconhecido → 400. */
const IncludeParam = z
  .string()
  .max(60)
  .transform((v, c) => {
    const parts = [
      ...new Set(
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    const bad = parts.filter((p) => !(EVENTS_INCLUDES as readonly string[]).includes(p));
    if (bad.length) {
      c.addIssue({ code: 'custom', message: `unknown include: ${bad.join(', ')}` });
      return z.NEVER;
    }
    return parts as EventsInclude[];
  })
  .optional()
  .meta({
    description:
      'Extra blocks per event, comma-separated. `broadcasts`: where to watch in the market (`market` or ' +
      "your plan's market), with the channel logos; requires the `where_to_watch` module.",
    example: 'broadcasts',
  });

export const EventsQuery = LocaleQuery.extend(PaginationQuery.shape).extend({
  date: z
    .string()
    .regex(DATE_RE, 'use YYYY-MM-DD')
    .refine(isCalendarDate, 'date does not exist')
    .optional()
    .meta({
      description: 'Calendar day in the `tz` time zone (takes precedence over from/to).',
      example: '2026-10-21',
    }),
  from: z
    .string()
    .refine(isDateOrInstant, 'use YYYY-MM-DD or ISO 8601')
    .optional()
    .meta({ description: 'Start (day in the `tz` time zone or ISO 8601 instant). Default: today.' }),
  to: z
    .string()
    .refine(isDateOrInstant, 'use YYYY-MM-DD or ISO 8601')
    .optional()
    .meta({ description: 'Inclusive end (day in the `tz` time zone or ISO 8601 instant).' }),
  sport: z.string().max(40).optional().meta({ example: 'football' }),
  competition: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .meta({ description: 'Competition UUID or slug.', example: 'brasileirao-serie-a' }),
  team: z.uuid().optional().meta({ description: 'Participant (team/athlete).' }),
  venue: z.uuid().optional().meta({ description: 'Stadium, circuit or arena where the event takes place.' }),
  country: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({ description: 'Country of the competition or of a participant.', example: 'BR' }),
  status: statusList.optional(),
  importance_min: z.coerce.number().int().min(0).max(100).optional(),
  market: MarketParam.optional(),
  relevance_min: z.coerce
    .number()
    .int()
    .min(0)
    .max(100)
    .optional()
    .meta({ description: "Minimum relevance in the market (requires `market` or your plan's market)." }),
  order: z
    .enum(['starts_at', 'importance', 'relevance'])
    .default('starts_at')
    .meta({
      description:
        '`starts_at` (ascending), `importance` or `relevance` (descending, then by time; `relevance` ' +
        'requires a market).',
    }),
  stakes: StakesParam,
  include: IncludeParam,
});
export type EventsQuery = z.input<typeof EventsQuery>;

export const LiveEventsQuery = LocaleQuery.extend({
  sport: z.string().max(40).optional(),
  competition: z.string().min(1).max(120).optional().meta({ description: 'Competition UUID or slug.' }),
  country: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional()
    .meta({
      description: 'Country of the competition or of a participant (as in `/v1/events`).',
      example: 'BR',
    }),
  market: MarketParam.optional(),
  stakes: StakesParam,
  include: IncludeParam,
});
export type LiveEventsQuery = z.input<typeof LiveEventsQuery>;

/** Detalhe do evento: locale/fuso, o mercado da relevância e a lista de stakes. */
export const EventQuery = LocaleQuery.extend({ market: MarketParam.optional(), stakes: StakesParam });
export type EventQuery = z.input<typeof EventQuery>;

export const EventParams = z.object({
  id: z.uuid().meta({ description: 'Event ID.' }),
});

export const H2hQuery = LocaleQuery.extend({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

// ─── timeline, escalações, estatísticas, h2h ─────────────────────────────────────────────────────

export const PersonRef = z
  .object({
    id: z.uuid().nullable().meta({ description: 'null when the person is not in the database yet.' }),
    name: z.string(),
    photo: AssetUrl.optional(),
  })
  .meta({ id: 'PersonRef' });

const TeamSideRef = z.object({
  id: z.uuid().nullable(),
  name: z.string().nullable(),
  side: z.string().nullable(),
  logo: AssetUrl,
});

// ─── minuto a minuto (timeline) ──────────────────────────────────────────────────────────────────

/** Períodos do relógio de jogo (futebol). */
export const MATCH_PERIODS = [
  'first_half',
  'second_half',
  'extra_time_first',
  'extra_time_second',
  'penalty_shootout',
] as const;
export type MatchPeriod = (typeof MATCH_PERIODS)[number];

/** Tipo canônico do lance, mais fino que o `type` do fornecedor. */
export const TIMELINE_KINDS = [
  'goal',
  'own_goal',
  'penalty_goal',
  'penalty_missed',
  'yellow_card',
  'second_yellow',
  'red_card',
  'substitution',
  'var',
  'shootout_scored',
  'shootout_missed',
  // futebol americano, hóquei (`goal`, `penalty`) e AFL (`goal`, `behind`), #2704
  'touchdown',
  'field_goal',
  'safety',
  'behind',
  'penalty',
  'other',
] as const;
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

/**
 * Veredito canônico do VAR (#641), a partir do `detail` da api-sports. Levantado no espelho de dev (raw de
 * `/fixtures` e `core.event_incident`): todo `detail` de `Var` já visto tem um valor aqui. `other` cobre texto novo
 * ou ausente (a métrica `galaxie_var_unknown_details` avisa quando aparece um).
 */
export const VAR_OUTCOMES = [
  'goal_cancelled',
  'goal_disallowed_offside',
  'goal_disallowed_foul',
  'goal_disallowed_handball',
  'goal_confirmed',
  'goal_under_review',
  'penalty_awarded',
  'penalty_confirmed',
  'penalty_cancelled',
  'card_upgrade',
  'card_upgrade_confirmed',
  'card_upgrade_cancelled',
  'card_reviewed',
  'red_card_confirmed',
  'red_card_cancelled',
  'decision_changed',
  'other',
] as const;
export type VarOutcome = (typeof VAR_OUTCOMES)[number];

/** `detail` da api-sports (em minúsculas, sem espaços nas pontas) → veredito canônico. */
export const VAR_DETAILS: Readonly<Record<string, Exclude<VarOutcome, 'other'>>> = {
  'goal cancelled': 'goal_cancelled',
  'goal disallowed': 'goal_cancelled',
  'goal disallowed - video review': 'goal_cancelled',
  'goal disallowed - offside': 'goal_disallowed_offside',
  'goal disallowed - foul': 'goal_disallowed_foul',
  'goal disallowed - handball': 'goal_disallowed_handball',
  'goal confirmed': 'goal_confirmed',
  'goal under review - offside': 'goal_under_review',
  'penalty awarded': 'penalty_awarded',
  'penalty confirmed': 'penalty_confirmed',
  'penalty cancelled': 'penalty_cancelled',
  'card upgrade': 'card_upgrade',
  'card upgrade confirmed': 'card_upgrade_confirmed',
  'card upgrade cancelled': 'card_upgrade_cancelled',
  'card reviewed': 'card_reviewed',
  'red card confirmed': 'red_card_confirmed',
  'red card cancelled': 'red_card_cancelled',
  'original decision changed': 'decision_changed',
};

export function varOutcomeOf(detail: string | null | undefined): VarOutcome {
  return VAR_DETAILS[(detail ?? '').trim().toLowerCase()] ?? 'other';
}

/**
 * VAR que anula gol, pelo texto do fornecedor. É a mesma regra do trigger da migration 0127
 * (`^goal (cancel+ed|disallowed)\y`), do diff do Live Poller e do core-writer. Vale por prefixo, para um texto novo
 * ("Goal Disallowed - ...") já derrubar o gol antes de ganhar veredito próprio em `VAR_DETAILS`.
 */
export const GOAL_CANCELLING_VAR_DETAIL = /^goal (cancel+ed|disallowed)\b/i;

export function isGoalCancellingVarDetail(detail: string | null | undefined): boolean {
  return GOAL_CANCELLING_VAR_DETAIL.test((detail ?? '').trim());
}

/** Vereditos que anulam um gol (o gol que ficou na lista não soma no placar parcial). */
export const GOAL_CANCELLING_VAR_OUTCOMES: ReadonlySet<VarOutcome> = new Set([
  'goal_cancelled',
  'goal_disallowed_offside',
  'goal_disallowed_foul',
  'goal_disallowed_handball',
]);

/** Marcos do jogo (início, intervalo, 2º tempo, prorrogação, pênaltis, fim). */
export const TIMELINE_MARKERS = [
  'kickoff',
  'halftime',
  'second_half',
  'end_of_regulation',
  'extra_time',
  'penalty_shootout',
  'full_time',
] as const;
export type TimelineMarkerKind = (typeof TIMELINE_MARKERS)[number];

export const TIMELINE_FLAGS = ['decisive', 'opener', 'equalizer', 'go_ahead'] as const;
export type TimelineFlag = (typeof TIMELINE_FLAGS)[number];

/** De onde veio o instante UTC de um lance ou marco. */
export const OCCURRED_AT_SOURCES = ['provider', 'clock', 'observed'] as const;
export type OccurredAtSource = (typeof OCCURRED_AT_SOURCES)[number];

export const MatchClock = z
  .object({
    period: z.enum(MATCH_PERIODS).nullable(),
    minute: z.number().int().nullable().meta({ description: 'Match clock minute (1–120).' }),
    extra_minute: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Added time (45+2 → minute 45, extra_minute 2).' }),
    display: z.string().nullable().meta({ example: "45+2'" }),
  })
  .meta({
    id: 'MatchClock',
    description:
      'Match clock, independent of time zone: period, minute and added time. A penalty shootout has no ' +
      'minute.',
  });
export type MatchClock = z.infer<typeof MatchClock>;

const OccurredAt = {
  occurred_at: z.string().nullable().meta({
    description: 'Instant in UTC (RFC 3339, `Z` suffix), to the minute. null when it cannot be derived.',
    example: '2026-10-22T01:53:00Z',
  }),
  occurred_at_source: z
    .enum(OCCURRED_AT_SOURCES)
    .nullable()
    .meta({
      description:
        '`provider`: instant reported by the source (start of the period); `clock`: start of the period ' +
        '+ match clock; `observed`: first observation by Galaxie (upper bound). null without an instant.',
    }),
};

export const TimelinePerson = PersonRef.extend({
  number: z.number().int().nullable().meta({ description: 'Shirt number (from the lineup).' }),
  position: z.string().nullable().meta({ description: 'G, D, M or F (from the lineup).', example: 'F' }),
}).meta({ id: 'TimelinePerson' });
export type TimelinePerson = z.infer<typeof TimelinePerson>;

const ScorePair = z.object({ home: z.number().int(), away: z.number().int() });

export const TimelineIncident = z
  .object({
    sequence: z.number().int(),
    minute: z.number().int().nullable(),
    extra: z.number().int().nullable(),
    type: z.string().meta({
      description:
        'goal, own_goal, penalty_missed, card, subst, var, other. Outside football, the same as `kind`.',
    }),
    detail: z.string().nullable().meta({ example: 'Yellow Card' }),
    comments: z.string().nullable(),
    team: TeamSideRef.nullable().meta({
      description:
        "Team of the play as sent by the source. For an own goal it may be the player's team or the team " +
        'that benefited; the side credited with the goal is in `scoring_team`.',
    }),
    player: TimelinePerson.nullable().meta({
      description:
        'Player who made the play. For a substitution, the player going off (prefer ' +
        '`player_out`/`player_in`).',
    }),
    assist: TimelinePerson.nullable().meta({
      description: 'Assist. For a substitution, the player coming on.',
    }),
    assists: z.array(TimelinePerson).optional().meta({
      description: 'All assists, when there is more than one (hockey); the first is also in `assist`.',
    }),
    kind: z.enum(TIMELINE_KINDS),
    game_period: z
      .string()
      .nullable()
      .optional()
      .meta({
        description:
          'Period of the play outside football, with the codes of `score.periods` (`q1`, `p2`, `ot`). ' +
          '`minute` counts within the period; in American football it is null and `clock.display` has the ' +
          'time remaining. Absent in football.',
        example: 'q2',
      }),
    clock: MatchClock,
    ...OccurredAt,
    weight: z
      .number()
      .int()
      .min(0)
      .max(100)
      .meta({
        description:
          'Weight of the moment: decisive 100 > penalty 80 > red card 70 > VAR that overturns or ' +
          'confirms a goal, penalty or red card 65 > goal 60 > VAR in progress or decision changed 50 > ' +
          'shootout kick and red card confirmed by VAR 45 > other VAR (card reviewed, upgrade rejected, ' +
          'unknown) 40 > yellow card 30 > substitution 10.',
      }),
    key_moment: z.boolean().meta({ description: 'Key moment (`weight` ≥ 60).' }),
    flags: z.array(z.enum(TIMELINE_FLAGS)).meta({
      description:
        '`opener` (first goal), `go_ahead` (puts the `scoring_team` ahead), `equalizer` (levels the ' +
        'score), `decisive` (winning goal or the kick that decides the shootout; only once the match is ' +
        'over). A disallowed goal (`disallowed`) gets none.',
    }),
    score_after: ScorePair.nullable().meta({
      description: 'Score after the goal (in a penalty shootout, the shootout score).',
    }),
    scoring_team: TeamSideRef.nullable().meta({
      description:
        'Team credited with the goal (for an own goal, the team that benefited; in a shootout, the team ' +
        'that scored). Null outside goals, for a disallowed goal, or when the side is unknown.',
    }),
    var_outcome: z
      .enum(VAR_OUTCOMES)
      .nullable()
      .meta({
        description:
          "Canonical VAR verdict (only on `var` plays; null otherwise). `detail` keeps the source's " +
          'text. `goal_cancelled` groups "Goal cancelled", "Goal Disallowed" and "Goal Disallowed - ' +
          'video review"; `decision_changed` is "Original decision changed"; `other`, new or missing ' +
          'text. The list may grow: treat unknown values as `other`.',
        example: 'goal_disallowed_offside',
      }),
    disallowed: z.boolean().meta({
      description:
        "Goal disallowed by VAR that remains in the source's list: it does not count toward " +
        '`score_after` and gets no flags (the VAR play that disallowed it is in `cancelled_by`). false ' +
        'for other plays.',
    }),
    cancelled_by: z
      .number()
      .int()
      .nullable()
      .meta({
        description:
          'Disallowed goal: `sequence` of the VAR play that disallowed it (`Goal cancelled`, `Goal ' +
          'Disallowed - ...`). Null for other plays.',
      }),
    narration: z
      .string()
      .nullable()
      .meta({
        description:
          'Ready-made sentence for the play in the requested language (`locale`/`Accept-Language`: pt, ' +
          'es or en), built only from what the play carries (type, player, assist, team, score, VAR). No ' +
          'AI. Null when there is nothing to say.',
        example: 'Palmeiras marca! Estêvão abre o placar. Palmeiras 1 x 0 Fluminense.',
      }),
    player_in: TimelinePerson.nullable().meta({ description: 'Substitution: player coming on.' }),
    player_out: TimelinePerson.nullable().meta({ description: 'Substitution: player going off.' }),
  })
  .meta({ id: 'TimelineIncident' });
export type TimelineIncident = z.infer<typeof TimelineIncident>;

export const TimelineMarker = z
  .object({ kind: z.enum(TIMELINE_MARKERS), clock: MatchClock, ...OccurredAt })
  .meta({
    id: 'TimelineMarker',
    description: 'Match milestone, derived from the status and the status log.',
  });
export type TimelineMarker = z.infer<typeof TimelineMarker>;

export const ShootoutKick = z
  .object({
    order: z.number().int().meta({ description: 'Order of the kick in the shootout (1 = first).' }),
    round: z.number().int().meta({ description: "Team's kick number (1–5, then sudden death)." }),
    sequence: z.number().int().meta({ description: '`sequence` of the play in `incidents`.' }),
    team: TeamSideRef.nullable(),
    player: TimelinePerson.nullable(),
    scored: z.boolean(),
    score_after: ScorePair,
    decisive: z.boolean().meta({ description: 'The kick that decided the shootout (finished match).' }),
  })
  .meta({ id: 'ShootoutKick' });
export type ShootoutKick = z.infer<typeof ShootoutKick>;

export const PenaltyShootout = z
  .object({
    first_kicker: TeamSideRef.nullable().meta({ description: 'Team that kicked first.' }),
    score: ScorePair,
    winner_side: z.enum(['home', 'away']).nullable(),
    kicks: z.array(ShootoutKick),
  })
  .meta({ id: 'PenaltyShootout', description: 'Penalty shootout, kick by kick.' });
export type PenaltyShootout = z.infer<typeof PenaltyShootout>;

export const EventTimeline = z
  .object({
    event_id: z.uuid(),
    status: z.enum(EVENT_STATUSES),
    status_detail: z.string().nullable(),
    live: z.boolean().meta({ description: 'In progress (includes "starting", half-time and interrupted).' }),
    clock: MatchClock.nullable().meta({ description: 'Current match clock (null before kickoff).' }),
    score: z.object({ home: z.number().int().nullable(), away: z.number().int().nullable() }),
    incidents: z.array(TimelineIncident).meta({
      description:
        'In match order (source `sequence`, ascending). For "newest first", reverse on the client.',
    }),
    markers: z.array(TimelineMarker),
    shootout: PenaltyShootout.nullable(),
    venue_timezone: z.string().nullable().meta({
      description: 'IANA time zone of the venue, when known. For display only: instants are always in UTC.',
      example: 'America/Sao_Paulo',
    }),
    data_freshness: z.object({
      last_valid_at: z.string().nullable().meta({ description: 'Last valid read from the source (UTC).' }),
      is_stale: z.boolean(),
    }),
    generated_at: z.string().meta({ description: 'When the response was built (UTC).' }),
  })
  .meta({
    id: 'EventTimeline',
    description:
      'Minute by minute: plays weighted as key moments, match milestones and the penalty shootout. ' +
      'Instants in UTC; the match clock comes in separate fields.',
  });
export type EventTimeline = z.infer<typeof EventTimeline>;

const LineupPlayer = z.object({
  person: PersonRef,
  number: z.number().int().nullable(),
  position: z.string().nullable().meta({ example: 'M' }),
  grid: z.string().nullable().meta({ example: '4:2' }),
});

export const EventLineups = z
  .object({
    event_id: z.uuid(),
    available: z.boolean().meta({ description: 'false when the detail has not been synced yet.' }),
    lineups: z.array(
      z.object({
        team: TeamSideRef,
        formation: z.string().nullable().meta({ example: '4-2-3-1' }),
        coach: PersonRef.nullable(),
        start_xi: z.array(LineupPlayer),
        substitutes: z.array(LineupPlayer),
      }),
    ),
  })
  .meta({ id: 'EventLineups' });
export type EventLineups = z.infer<typeof EventLineups>;

/** Códigos estáveis das estatísticas de time (docs/05 §3.2; iguais a `TEAM_STATISTIC_CODES` de @galaxie/providers). */
export const TEAM_STATISTIC_CODES = [
  'possession_pct',
  'shots_total',
  'shots_on_goal',
  'shots_off_goal',
  'shots_blocked',
  'shots_inside_box',
  'shots_outside_box',
  'xg',
  'goals_prevented',
  'passes_total',
  'passes_accurate',
  'pass_accuracy_pct',
  'corners',
  'free_kicks',
  'fouls',
  'offsides',
  'yellow_cards',
  'red_cards',
  'saves',
  // basquete (box score somado dos jogadores, #2705)
  'points',
  'field_goals_made',
  'field_goals_attempted',
  'field_goal_pct',
  'three_pointers_made',
  'three_pointers_attempted',
  'three_point_pct',
  'free_throws_made',
  'free_throws_attempted',
  'free_throw_pct',
  'rebounds_offensive',
  'rebounds_defensive',
  'rebounds_total',
  'assists',
  'steals',
  'blocks',
  'turnovers',
  // linha de time da NBA, futebol americano, AFL e MMA (#2704); tempos em segundos
  'fast_break_points',
  'points_in_paint',
  'second_chance_points',
  'points_off_turnovers',
  'biggest_lead',
  'longest_run',
  'first_downs',
  'third_downs_made',
  'third_downs_attempted',
  'fourth_downs_made',
  'fourth_downs_attempted',
  'plays_total',
  'yards_total',
  'passing_yards',
  'pass_completions',
  'pass_attempts',
  'rushing_yards',
  'rushing_attempts',
  'red_zone_made',
  'red_zone_attempted',
  'penalties',
  'penalty_yards',
  'interceptions',
  'fumbles_recovered',
  'sacks',
  'possession_time',
  'goals',
  'behinds',
  'disposals',
  'kicks',
  'handballs',
  'marks',
  'tackles',
  'hitouts',
  'clearances',
  'strikes_total',
  'strikes_head',
  'strikes_body',
  'strikes_legs',
  'strikes_power',
  'takedowns_landed',
  'takedowns_attempted',
  'submission_attempts',
  'knockdowns',
  'control_time',
] as const;
export type TeamStatisticCode = (typeof TEAM_STATISTIC_CODES)[number];

export const TeamStatistic = z
  .object({
    type: z.string().meta({
      description:
        'Raw `type` from the source ("Ball Possession", "Shots insidebox"…). For derived stats, ' +
        'repeats the `code`.',
      example: 'Ball Possession',
    }),
    value: z
      .union([z.number(), z.string(), z.null()])
      .meta({ description: 'Value as sent by the source.', example: '54%' }),
    code: z.enum(TEAM_STATISTIC_CODES).nullable().meta({
      description: 'Stable code (null for source types not mapped yet).',
      example: 'possession_pct',
    }),
    label: z.string().meta({
      description: 'Label in the response locale; without a code, the `type` itself.',
      example: 'Posse de bola',
    }),
    numeric: z
      .number()
      .nullable()
      .meta({
        description:
          'Numeric value ("54%" → 54, "0.64" → 0.64); null when there is no number. Times ' +
          '(`possession_time`, `control_time`) are in seconds.',
        example: 54,
      }),
    source: z.enum(['provider', 'derived']).meta({
      description:
        '`provider`: from the source; `derived`: computed by Galaxie (e.g. `pass_accuracy_pct` = ' +
        'completed ÷ total, when the source does not send "Passes %").',
    }),
  })
  .meta({ id: 'TeamStatistic' });
export type TeamStatistic = z.infer<typeof TeamStatistic>;

export const EventStats = z
  .object({
    event_id: z.uuid(),
    available: z.boolean(),
    teams: z.array(
      z.object({
        team: TeamSideRef,
        statistics: z.array(TeamStatistic),
      }),
    ),
    players: z.array(
      z.object({
        team: TeamSideRef,
        players: z.array(
          z.object({
            person: PersonRef,
            statistics: z.record(z.string(), z.unknown()).meta({ description: 'Match statistics.' }),
          }),
        ),
      }),
    ),
  })
  .meta({ id: 'EventStats' });
export type EventStats = z.infer<typeof EventStats>;

export const EventFightCard = z
  .object({
    card: z.object({
      id: z.uuid(),
      name: z.string().meta({ example: 'UFC 300: Pereira vs. Hill' }),
      starts_at: z
        .string()
        .meta({ description: 'First fight of the night (ISO 8601 in the `tz` time zone).' }),
      ends_at: z.string().meta({ description: 'Last fight of the night (ISO 8601 in the `tz` time zone).' }),
    }),
    fights: z.array(Event).meta({
      description:
        'All fights on the card: main event first, then the main card, the prelims and the early prelims ' +
        '(each with `fight.segment`). Includes cancelled fights.',
    }),
  })
  .meta({ id: 'EventFightCard', description: 'MMA card (the fight night) of a fight.' });
export type EventFightCard = z.infer<typeof EventFightCard>;

export const HeadToHead = z
  .object({
    event_id: z.uuid(),
    participants: z.array(
      z.object({
        id: z.uuid(),
        name: TeamDisplayName,
        provider_name: ProviderName,
        logo: AssetUrl,
        colors: TeamColors.nullable().optional(),
      }),
    ),
    summary: z.object({
      scope: z.literal('database').meta({
        description:
          'Scope: only the meetings in the Galaxie database (usually the last few years). This is not ' +
          'the overall history; that comes in `all_time` when the pair is a derby with a curated record.',
      }),
      since: z.number().int().nullable().meta({
        description: 'Year of the oldest meeting in scope; null without meetings.',
        example: 2013,
      }),
      played: z.number().int(),
      draws: z.number().int(),
      teams: z.array(z.object({ id: z.uuid(), wins: z.number().int(), goals: z.number().int() })),
    }),
    all_time: z
      .object({
        derby: z
          .object({ slug: z.string(), name: z.string() })
          .nullable()
          .meta({ description: 'Derby the record comes from; null when the pair is not a derby.' }),
        matches: z.number().int(),
        draws: z.number().int(),
        teams: z.array(
          z.object({
            id: z.uuid(),
            wins: z.number().int(),
            goals: z
              .number()
              .int()
              .nullable()
              .meta({ description: 'null when the source does not publish goals.' }),
          }),
        ),
        basis: z.enum(['all', 'official']).meta({
          description: '`all` = all matches (including friendlies); `official` = official matches only.',
        }),
        as_of: z.iso.date().meta({ description: 'Reference date for the figures.' }),
        sources: z.array(z.string()),
        review_status: z.enum(['draft', 'reviewed', 'approved']),
      })
      .nullable()
      .meta({
        description:
          "Curated overall head-to-head record (semantic database) of the pair: the derby's `all_time` " +
          '(`/v1/derbies/{slug}`) or that of a relevant matchup that is not a derby. Teams by ' +
          'participant; null without a reliable record.',
      }),
    events: z.array(Event).meta({
      description: 'Finished meetings, most recent first. Includes the event itself once it has finished.',
    }),
  })
  .meta({ id: 'HeadToHead' });
export type HeadToHead = z.infer<typeof HeadToHead>;
