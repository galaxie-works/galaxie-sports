import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';
import { PublicFrameField, PublicTitleField } from './cosmetic-badge.js';

/**
 * Gamificação (#904): Palpite individual e Ranking único por cliente e país (#942). O relógio é o do servidor: o
 * Palpite fecha no `lock_at` (o horário do jogo) e o que chega depois é recusado. Durante o jogo a pontuação é
 * provisória (o widget calcula com o placar ao vivo); no fim vira definitiva e entra nos Pontos e no Ranking.
 */

const WinnerPick = z.enum(['home', 'draw', 'away']);

export const PredictionInput = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('exact_score'),
      home: z.number().int().min(0).max(999),
      away: z.number().int().min(0).max(999),
    }),
    z.strictObject({ kind: z.literal('winner'), pick: WinnerPick }),
    z.strictObject({
      kind: z.literal('quantity'),
      subject: z.string().min(1).max(40).meta({
        description: 'Subject of the quantity Prediction (`total_score`: total points in the match).',
      }),
      atLeast: z
        .number()
        .int()
        .min(1)
        .max(999)
        .meta({
          description:
            '"At least N". Must be greater than or equal to the sport\'s Floor (`floors` of the open ' +
            'Prediction).',
        }),
    }),
  ])
  .meta({ id: 'PredictionInput' });
export type PredictionInput = z.infer<typeof PredictionInput>;

export const PredictionsBody = z
  .strictObject({
    predictions: z
      .array(PredictionInput)
      .min(1)
      .max(10)
      .meta({
        description:
          'One Prediction per type (and per subject, for quantity). Sending again before the deadline ' +
          'replaces it.',
      }),
  })
  .meta({ id: 'PredictionsBody' });
export type PredictionsBody = z.infer<typeof PredictionsBody>;

export const PredictionEventParams = z.object({ eventId: z.uuid() });
export const PredictionOpenQuery = z.object({ event_id: z.uuid() });

export const PredictionView = z
  .object({
    kind: z.enum(['exact_score', 'winner', 'quantity']),
    value: PredictionInput,
    state: z.enum(['open', 'locked', 'final', 'void']).meta({
      description:
        '`open` accepts changes; `locked` the match has started; `final` Points are final; `void` ' +
        'match cancelled.',
    }),
    points: z.number().int().meta({ description: 'Provisional during the match; final in `final`.' }),
    full_hit: z.boolean().meta({ description: 'Perfect hit (exact score or exact total).' }),
  })
  .meta({ id: 'PredictionView' });
export type PredictionView = z.infer<typeof PredictionView>;

export const OpenPredictions = z
  .object({
    data: z.object({
      event_id: z.uuid(),
      sport: z.string(),
      lock_at: z.string().meta({ description: 'Prediction deadline (ISO 8601), by the server clock.' }),
      open: z.boolean(),
      kinds: z.array(z.enum(['exact_score', 'winner', 'quantity'])),
      winner_picks: z.array(z.enum(['home', 'draw', 'away'])).meta({
        description:
          'Valid options for the winner Prediction in this sport. No `draw` where games never end tied (basketball); there, an exact score with equal sides is refused too.',
      }),
      floors: z
        .record(z.string(), z.number().int())
        .meta({ description: 'Floor per subject for the quantity Prediction.' }),
      predictions: z.array(PredictionView),
      server_time: z.string(),
    }),
  })
  .meta({ id: 'OpenPredictions' });
export type OpenPredictions = z.infer<typeof OpenPredictions>;

export const SavedPredictions = z
  .object({ data: z.object({ event_id: z.uuid(), predictions: z.array(PredictionView) }) })
  .meta({ id: 'SavedPredictions' });
export type SavedPredictions = z.infer<typeof SavedPredictions>;

const PickemWeekKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .meta({
    description:
      "The week's Tuesday (`2026-12-08`), in the league's time zone. The week runs from Tuesday 00:00 to " +
      'the next Tuesday. Without it, the current week.',
  });

export const PickemParams = z.object({ competitionId: z.uuid() });
export const PickemQuery = z.object({ week: PickemWeekKey.optional() });
export const PickemStandingsQuery = z.object({
  week: PickemWeekKey.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const PickemTeam = z.object({ id: z.uuid(), name: z.string(), short_name: z.string().nullable() }).nullable();

const PickemWeekView = z.object({
  key: z.string(),
  starts_at: z.string().meta({ description: 'Week start (ISO 8601, inclusive).' }),
  ends_at: z.string().meta({ description: 'Week end (ISO 8601, exclusive).' }),
  previous: z.string(),
  next: z.string(),
});

export const PickemWeek = z
  .object({
    data: z.object({
      competition_id: z.uuid(),
      program_country: z.string(),
      time_zone: z.string().meta({
        description: "The league's time zone, where the week is counted (`America/New_York` for the NFL).",
      }),
      week: PickemWeekView,
      games: z.array(
        z.object({
          event_id: z.uuid(),
          starts_at: z.string(),
          lock_at: z.string().meta({ description: 'Pick deadline: the kickoff, by the server clock.' }),
          status: z.string(),
          open: z.boolean().meta({ description: 'The pick can still be made or changed.' }),
          home: PickemTeam,
          away: PickemTeam,
          score: z
            .object({ home: z.number().int().nullable(), away: z.number().int().nullable() })
            .nullable(),
          pick: WinnerPick.nullable().meta({ description: "The fan's winner pick (null = no pick yet)." }),
          result: WinnerPick.nullable().meta({ description: 'Winner once the game is final; null before.' }),
          is_tiebreak: z.boolean().meta({
            description:
              "The week's last game whose total breaks ties (a postponed, suspended or abandoned game is skipped).",
          }),
        }),
      ),
      tiebreak: z.object({
        event_id: z.uuid().nullable(),
        subject: z.literal('total_score'),
        floor: z.number().int().meta({ description: 'Lowest total accepted for the guess.' }),
        guess: z.number().int().nullable().meta({ description: "The fan's total guess (null = none)." }),
        total: z
          .number()
          .int()
          .nullable()
          .meta({ description: 'Final total of the last game; null before.' }),
      }),
      server_time: z.string(),
    }),
  })
  .meta({ id: 'PickemWeek' });
export type PickemWeek = z.infer<typeof PickemWeek>;

const PickemStandingView = z
  .object({
    position: z.number().int().positive(),
    profile_id: z.uuid(),
    nickname: z.string().nullable(),
    correct: z.number().int().meta({ description: 'Winners picked right in final games.' }),
    picks: z.number().int().meta({ description: 'Games picked this week.' }),
    tiebreak_guess: z.number().int().nullable(),
    tiebreak_distance: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Distance from the guess to the final total; null before the last game ends.' }),
    is_me: z.boolean(),
  })
  .meta({ id: 'PickemStanding' });

export const PickemStandings = z
  .object({
    data: z.object({
      competition_id: z.uuid(),
      program_country: z.string(),
      week: PickemWeekView,
      standings: z.array(PickemStandingView),
      me: PickemStandingView.nullable().meta({ description: "The fan's row, also when outside the list." }),
    }),
  })
  .meta({ id: 'PickemStandings' });
export type PickemStandings = z.infer<typeof PickemStandings>;

export const RankingParams = z.object({
  period: z
    .string()
    .regex(/^(\d{4}(-(0[1-9]|1[0-2]))?|current-month|current-year)$/)
    .meta({
      description:
        "Month (`2026-11`) or year (`2026`), in the program country's time zone; `current-month` and " +
        '`current-year` use the current period in that time zone.',
    }),
});
const LiveRankingField = z
  .enum(['true', 'false'])
  .optional()
  .meta({
    description:
      'With `true`, the current month or year also counts the provisional Points of Predictions for matches still ' +
      'in progress (live Ranking, refreshed during the match). It only applies to the current period; otherwise, ' +
      'and when the live Ranking is unavailable, the final Ranking comes back with `provisional: false`.',
  });
export const RankingQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  live: LiveRankingField,
});
export const MyRankingQuery = z.object({ live: LiveRankingField });
const ProvisionalField = z.boolean().meta({
  description:
    'true = live Ranking: includes provisional Points of matches in progress, which can still change until each ' +
    'match is closed. false = final Points only.',
});

export const RankingEntryView = z
  .object({
    position: z.number().int().positive(),
    profile_id: z.uuid(),
    nickname: z.string().nullable(),
    points: z.number().int(),
    full_hits: z.number().int(),
    frame: PublicFrameField,
    title: PublicTitleField,
    is_me: z
      .boolean()
      .optional()
      .meta({ description: "The row belongs to the token's fan (fan routes only)." }),
  })
  .meta({ id: 'RankingEntry' });

export const Ranking = z
  .object({
    data: z.object({
      period: z.string(),
      program_country: z.string(),
      provisional: ProvisionalField,
      entries: z.array(RankingEntryView),
    }),
  })
  .meta({ id: 'Ranking' });
export type Ranking = z.infer<typeof Ranking>;

export const MyRanking = z
  .object({
    data: z.object({
      period: z.string(),
      program_country: z.string(),
      position: z
        .number()
        .int()
        .positive()
        .nullable()
        .meta({ description: 'null = no Points in the period yet.' }),
      points: z.number().int(),
      full_hits: z.number().int(),
      provisional: ProvisionalField,
    }),
  })
  .meta({ id: 'MyRanking' });
export type MyRanking = z.infer<typeof MyRanking>;

const FanAchievementView = z.object({
  achievement_id: z.string(),
  season: z.string().meta({ description: '`all` (lifetime) or the season year.' }),
  count: z.number().int(),
  steps: z.number().int().meta({ description: 'Steps reached (0 to 5).' }),
  next_threshold: z
    .number()
    .int()
    .nullable()
    .meta({ description: 'How much is left to count for the next one.' }),
  rarity: z
    .number()
    .nullable()
    .meta({ description: "Share of the program's fans with the first Step (0 to 1)." }),
  ends_at: z.iso.datetime().nullable().meta({
    description:
      'When the program switches this Achievement off (30 days of notice). null = no end scheduled. Steps and Cards already earned stay.',
  }),
});

export const FanAchievements = z
  .object({
    data: z.object({
      program_country: z.string(),
      achievements: z.array(FanAchievementView),
    }),
  })
  .meta({ id: 'FanAchievements' });
export type FanAchievements = z.infer<typeof FanAchievements>;

const CardRarity = z
  .enum(['common', 'special', 'rare', 'historic', 'legendary'])
  .meta({ description: 'Card rarity in the Catalog: Common, Special, Rare, Historic or Legendary.' });

/** Arte de uma Carta (#1838): o PNG mestre e o WebP 3:4 em três larguras. Null enquanto a Carta não tem arte. */
export const CardArt = z
  .object({
    png: z.string().meta({ description: 'Master PNG (3:4).' }),
    webp_600: z.string().nullable().meta({ description: 'WebP 600×800.' }),
    webp_300: z.string().nullable().meta({ description: 'WebP 300×400.' }),
    webp_120: z.string().nullable().meta({ description: 'WebP 120×160.' }),
  })
  .meta({
    id: 'CardArt',
    description:
      "The Card's artwork, with no frame: draw the rarity frame on top. Null while the Card has no artwork " +
      '(show the rarity placeholder).',
  });
export type CardArt = z.infer<typeof CardArt>;

const FanCardView = z.object({
  card_key: z.string(),
  achievement_id: z.string(),
  season: z.string(),
  step: z.number().int(),
  granted_at: z.string(),
  rarity: CardRarity.nullable().optional().meta({
    description: 'Catalog rarity. Null on a Card for one of your own Achievements, outside the Collections.',
  }),
  collection_id: z
    .string()
    .nullable()
    .optional()
    .meta({ description: "The Card's Collection in the Catalog." }),
  art: CardArt.nullable().optional(),
});

export const FanCards = z
  .object({
    data: z.object({
      program_country: z.string(),
      cards: z.array(FanCardView),
    }),
  })
  .meta({ id: 'FanCards' });
export type FanCards = z.infer<typeof FanCards>;

const I18nText = z.object({
  pt: z.string().optional(),
  es: z.string().optional(),
  en: z.string().optional(),
});

const FanCollectionView = z.object({
  collection_id: z.string().meta({ description: 'Stable Collection ID in the Catalog (`afl.comebacks`).' }),
  sport: z.string().nullable().meta({ description: 'Null = a Collection shared by every sport.' }),
  name: I18nText,
  description: I18nText,
  unlock: z
    .object({ kind: z.enum(['frame', 'background', 'title']), id: z.string() })
    .meta({ description: 'The cosmetic that completing the Collection unlocks, once.' }),
  cards_total: z.number().int(),
  cards_owned: z.number().int(),
  completable: z.boolean().meta({
    description:
      'Every Achievement behind the Cards is on in the program. While one is off, the Collection does not ' +
      'complete until it comes back.',
  }),
  completed_at: z.string().nullable(),
  cards: z.array(
    z.object({
      card_key: z.string(),
      rarity: CardRarity,
      owned: z.boolean(),
      available: z.boolean().meta({
        description: 'False = the Achievement is off in the program: show the Card as a silhouette.',
      }),
      art: CardArt.nullable().optional(),
    }),
  ),
});

export const FanCollectionsQuery = z.object({
  sport: z.string().min(1).max(40).optional().meta({
    description: "Only the sport's Collections, plus the ones shared by every sport.",
  }),
});
export type FanCollectionsQuery = z.infer<typeof FanCollectionsQuery>;

export const FanCollections = z
  .object({
    data: z.object({
      program_country: z.string(),
      collections: z.array(FanCollectionView),
    }),
  })
  .meta({ id: 'FanCollections' });
export type FanCollections = z.infer<typeof FanCollections>;

const COSMETIC_KINDS = ['frame', 'background', 'title'] as const;
const CosmeticId = z.string().min(3).max(80);

const FanCosmeticView = z.object({
  id: z.string().meta({ description: 'Stable cosmetic ID (`frame.cageside`, `title.a_game_a_day`).' }),
  kind: z.enum(COSMETIC_KINDS).meta({ description: 'Avatar frame, Profile background or title.' }),
  name: I18nText,
  animated: z.boolean().meta({
    description:
      'Animated frame on the Profile. Chat, Ranking and `prefers-reduced-motion` show the static version.',
  }),
  unlock: z
    .object({
      kind: z.enum(['level', 'collection', 'achievement']),
      ref: z.string().meta({ description: 'The Level (as text), the Collection ID or the Achievement ID.' }),
      step: z
        .number()
        .int()
        .min(1)
        .max(5)
        .nullable()
        .meta({ description: 'Achievement Step; null for the others.' }),
    })
    .meta({ description: 'What unlocks it. Nothing is for sale.' }),
  owned: z.boolean(),
  equipped: z.boolean(),
});

const FanEquippedView = z
  .object({
    frame: z.string().nullable(),
    background: z.string().nullable(),
    title: z.string().nullable(),
  })
  .meta({ id: 'FanEquippedCosmetics' });

export const FanCosmeticsQuery = z.object({
  kind: z.enum(COSMETIC_KINDS).optional().meta({ description: 'Only one kind of cosmetic.' }),
});
export type FanCosmeticsQuery = z.infer<typeof FanCosmeticsQuery>;

export const FanCosmetics = z
  .object({
    data: z.object({
      program_country: z.string(),
      equipped: FanEquippedView,
      cosmetics: z.array(FanCosmeticView),
    }),
  })
  .meta({ id: 'FanCosmetics' });
export type FanCosmetics = z.infer<typeof FanCosmetics>;

export const FanEquipCosmeticsBody = z
  .object({
    frame: CosmeticId.nullable().optional(),
    background: CosmeticId.nullable().optional(),
    title: CosmeticId.nullable().optional(),
  })
  .refine(
    (b) => b.frame !== undefined || b.background !== undefined || b.title !== undefined,
    'nothing to change',
  )
  .meta({
    id: 'FanEquipCosmeticsBody',
    description: 'ID to equip, null to remove; a missing field stays as it is.',
  });
export type FanEquipCosmeticsBody = z.infer<typeof FanEquipCosmeticsBody>;

export const FanEquippedCosmetics = z
  .object({ data: z.object({ program_country: z.string(), equipped: FanEquippedView }) })
  .meta({ id: 'FanEquippedCosmeticsResponse' });
export type FanEquippedCosmetics = z.infer<typeof FanEquippedCosmetics>;

const SHOWCASE_REF = /^(achievement|collection):[a-z0-9_.]{3,80}$/;

const ShowcaseItemView = z.object({
  kind: z.enum(['achievement', 'collection']).meta({
    description:
      'An Achievement (its highest Step) or a completed Collection, which counts as a single piece.',
  }),
  id: z.string(),
  ref: z.string().meta({
    description: 'What to send in the `PUT` to arrange it (`achievement:<id>`, `collection:<id>`).',
  }),
  name: I18nText,
  step: z.number().int().min(1).max(5).nullable().meta({ description: 'Null for a Collection.' }),
  at: z.string().meta({ description: 'When the Step was reached or the Collection completed.' }),
});

const ShowcaseView = z
  .object({
    level: z.number().int().positive(),
    slots: z
      .number()
      .int()
      .min(3)
      .max(9)
      .meta({ description: 'Slots by Level: 3 at Level 1 up to 9 at Level 10.' }),
    custom: z.boolean().meta({
      description: 'Has the fan arranged it? If not, the slots take the most recent pieces.',
    }),
    items: z.array(ShowcaseItemView),
  })
  .meta({ id: 'FanShowcase' });

export const FanShowcase = z
  .object({ data: ShowcaseView.extend({ program_country: z.string() }) })
  .meta({ id: 'FanShowcaseResponse' });
export type FanShowcase = z.infer<typeof FanShowcase>;

export const FanShowcaseBody = z
  .object({
    showcase: z
      .array(z.string().regex(SHOWCASE_REF))
      .max(9)
      .nullable()
      .meta({
        description:
          "The pieces in drag order (`achievement:<id>` or `collection:<id>`), up to the Level's slots. " +
          'null goes back to filling itself with the most recent.',
      }),
  })
  .meta({ id: 'FanShowcaseBody' });
export type FanShowcaseBody = z.infer<typeof FanShowcaseBody>;

export const PublicProfileParams = z.object({ profileId: z.uuid() });

export const FanPublicProfile = z
  .object({
    data: z.object({
      profile_id: z.uuid(),
      nickname: z.string().nullable(),
      frame: z.string().nullable(),
      background: z.string().nullable(),
      title: PublicTitleField.unwrap(),
      showcase: ShowcaseView.extend({
        level: z.number().int().positive().nullable().meta({ description: 'Null when the Level is hidden.' }),
        slots: z
          .number()
          .int()
          .min(3)
          .max(9)
          .nullable()
          .meta({ description: 'Null when the Level is hidden.' }),
      })
        .meta({ id: 'FanPublicShowcase' })
        .nullable()
        .meta({ description: 'Null when the showcase is hidden.' }),
    }),
  })
  .meta({
    id: 'FanPublicProfile',
    description:
      "Public Profile with the equipped cosmetics. A hidden field, and everything on a minor's Profile, is null for others.",
  });
export type FanPublicProfile = z.infer<typeof FanPublicProfile>;

/** Nível do torcedor pelos Pontos (`game.level_def`, igual para todos os clientes). */
export const FanLevelView = z
  .object({
    level: z.number().int().positive(),
    min_points: z.number().int().nonnegative().meta({ description: 'Minimum Points of the current Level.' }),
    next_min_points: z
      .number()
      .int()
      .positive()
      .nullable()
      .meta({ description: 'Minimum of the next Level; null at the top level.' }),
  })
  .meta({ id: 'FanLevel' });

// ─── leitura pelo servidor do cliente (chave secreta, #913) ──────────────────────────────────────

const ExternalId = z.string().trim().min(1).max(200);
export const GameFanParams = z.object({ externalAccountId: ExternalId, externalProfileId: ExternalId });

const ProgramCountry = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .meta({ description: 'Program country (ISO 3166-1 alpha-2, uppercase).' });

export const GameRankingServerQuery = RankingQuery.extend({ country: ProgramCountry });

export const FanGameSummary = z
  .object({
    data: z.object({
      profile_id: z.uuid().meta({ description: 'Opaque Profile ID in Galaxie (the same as in webhooks).' }),
      program_country: z.string(),
      points: z.number().int().meta({ description: 'Points: only go up; they determine Level and Ranking.' }),
      level: FanLevelView,
      achievements: z.array(FanAchievementView),
      cards: z.array(FanCardView),
    }),
  })
  .meta({ id: 'FanGameSummary' });
export type FanGameSummary = z.infer<typeof FanGameSummary>;

export const AchievementEarnersParams = z.object({
  achievementId: z
    .string()
    .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/)
    .max(80),
});
export const AchievementEarnersQuery = z.object({
  season: z
    .string()
    .regex(/^(all|\d{4}(-\d{2,4})?)$/)
    .default('all'),
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

export const AchievementEarners = z
  .object({
    data: z.object({
      achievement_id: z.string(),
      season: z.string(),
      total: z.number().int().meta({ description: 'Program fans with the first Step.' }),
      earners: z
        .array(
          z.object({
            profile_id: z.uuid(),
            nickname: z.string().nullable(),
            avatar_url: z.string().nullable(),
            step: z.number().int().min(1).max(5),
            is_me: z.boolean().optional().meta({ description: "This is the token's fan." }),
          }),
        )
        .meta({
          description:
            'Some fans who have already earned it, at the highest Step. Only adults who made their ' +
            'Achievements visible on their Profile are shown.',
        }),
    }),
  })
  .meta({ id: 'AchievementEarners' });
export type AchievementEarners = z.infer<typeof AchievementEarners>;

export const AchievementCatalogQuery = z.object({
  /** Só as do esporte e as comuns a todos. Sem ele, o Catálogo inteiro do programa. */
  sport: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .max(40)
    .optional(),
});

const GameI18nView = z
  .object({ pt: z.string().optional(), es: z.string().optional(), en: z.string().optional() })
  .meta({ description: "Text per language (`pt`, `es`, `en`); the widget picks the reader's." });

export const AchievementCatalog = z
  .object({
    data: z.object({
      program_country: z.string(),
      achievements: z.array(
        z.object({
          id: z.string(),
          sport: z.string().nullable().meta({ description: 'null = common to all sports.' }),
          category: z.enum(['participation', 'hit', 'moment', 'consumption']),
          family: z.string().meta({ description: 'Shelf group (`loyalty`, `predictions`, `moments`...).' }),
          stepped: z.boolean().meta({ description: 'false = one-off moment Achievement (a single Step).' }),
          seasonal: z.boolean(),
          name: GameI18nView,
          description: GameI18nView,
          steps: z.array(
            z.object({
              step: z.number().int().min(1).max(5),
              threshold: z.number().int().positive(),
              card_key: z.string().nullable(),
            }),
          ),
          ends_at: z.iso.datetime().nullable().meta({
            description:
              'When the program switches this Achievement off (30 days of notice). null = no end scheduled. Steps and Cards already earned stay.',
          }),
        }),
      ),
    }),
  })
  .meta({ id: 'AchievementCatalog' });
export type AchievementCatalog = z.infer<typeof AchievementCatalog>;

// ─── Campanha e Prêmios (#941, #945) ───

const PrizeKind = z.enum(['physical', 'coupon', 'ticket', 'experience', 'badge']).meta({
  description: '`badge` is only a badge, with no value. The client delivers the other kinds.',
});
const PrizeTrigger = z.enum(['rank', 'level', 'achievement_step']);

const CampaignPrizeView = z.object({
  id: z.uuid(),
  kind: PrizeKind,
  name: GameI18nView,
  description: GameI18nView,
  unit_value: z.number().nonnegative().nullable().meta({
    description:
      "Reference value per unit, in the currency. null for a badge, or where the country's policy keeps the value only in the campaign rules.",
  }),
  trigger: PrizeTrigger,
  rank_from: z.number().int().positive().nullable(),
  rank_to: z.number().int().positive().nullable(),
  level: z.number().int().positive().nullable(),
  achievement_id: z.string().nullable(),
  step: z.number().int().min(1).max(5).nullable(),
  quantity: z
    .number()
    .int()
    .positive()
    .nullable()
    .meta({ description: 'Units, first come first served; `null` = unlimited.' }),
});

export const Campaigns = z
  .object({
    data: z.object({
      program_country: z.string().length(2),
      time_zone: z.string().meta({
        description:
          "Time zone of the program's country (IANA): the Campaign dates and the period are in it.",
      }),
      campaigns: z.array(
        z.object({
          id: z.uuid(),
          status: z.enum(['published', 'closed']),
          basis: z.enum(['ranking_month', 'ranking_year', 'achievements']),
          period: z.string().nullable().meta({ description: 'Month (`YYYY-MM`) or year of the Ranking.' }),
          starts_at: z.iso.datetime().nullable(),
          ends_at: z.iso.datetime().nullable(),
          title: GameI18nView,
          description: GameI18nView,
          currency: z.string().length(3),
          sponsor_id: z.uuid().nullable(),
          competition_id: z.uuid().nullable().meta({
            description:
              "League of a Ranking Campaign: its Ranking counts only Predictions on that league's games in the period. Null = the whole program Ranking.",
          }),
          prizes: z.array(CampaignPrizeView),
        }),
      ),
    }),
  })
  .meta({ id: 'Campaigns' });
export type Campaigns = z.infer<typeof Campaigns>;

export const CampaignParams = z.object({ campaignId: z.uuid() });
export const CampaignRegulationQuery = z.object({
  locale: z.enum(['pt', 'es', 'en']).default('pt'),
});

export const CampaignRegulation = z
  .object({
    data: z.object({
      campaign_id: z.uuid(),
      version: z.number().int().positive(),
      locale: z.enum(['pt', 'es', 'en']).meta({
        description: 'The language delivered (falls back to pt when the requested one is missing).',
      }),
      body: z.string(),
    }),
  })
  .meta({ id: 'CampaignRegulation' });
export type CampaignRegulation = z.infer<typeof CampaignRegulation>;

export const FanPrizes = z
  .object({
    data: z.object({
      program_country: z.string().length(2),
      prizes: z.array(
        z.object({
          award_id: z.uuid(),
          campaign_id: z.uuid(),
          campaign_title: GameI18nView,
          prize_id: z.uuid(),
          kind: PrizeKind,
          name: GameI18nView,
          status: z.enum(['awarded', 'pending_client', 'delivered']).meta({
            description:
              '`pending_client`: the account holder was not reported as an adult; the client resolves it.',
          }),
          position: z.number().int().positive().nullable(),
          awarded_at: z.iso.datetime(),
          code: z.string().nullable().meta({
            description:
              'Batch code (coupon, ticket). Only for 18+ Profiles, with the Prize awarded or delivered.',
          }),
        }),
      ),
    }),
  })
  .meta({ id: 'FanPrizes' });
export type FanPrizes = z.infer<typeof FanPrizes>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Gamification';
const fanAuth = [{ galaxieFanToken: [] }];
const common = {
  '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
  '403': problem('Gamification module off or age band not allowed (FAN_AGE_RESTRICTED)'),
  '429': problem('Rate limit reached (RATE_LIMITED)'),
};

const serverAuth = [{ galaxieKey: [] }];
const serverCommon = {
  '401': problem('Missing or invalid key, or not the secret key (INVALID_KEY)'),
  '403': problem('Gamification module off (MODULE_NOT_IN_PLAN)'),
  '429': problem('Rate limit reached (RATE_LIMITED)'),
};

export const gamePaths: ZodOpenApiPathsObject = {
  '/v1/fans/{externalAccountId}/profiles/{externalProfileId}/game': {
    get: {
      summary: "A fan's gamification (server)",
      description:
        'For your server, with the secret key: Points, Balance, Level, Achievements and Cards of a ' +
        "Profile by your system's IDs, in the Profile's program country. Use it for your own apps, " +
        'without the widgets. A Profile that does not exist (or was deleted) returns 404.',
      tags: [TAG],
      security: serverAuth,
      requestParams: { path: GameFanParams },
      responses: {
        '200': { description: 'OK', content: json(FanGameSummary) },
        '404': problem('Profile not found (NOT_FOUND)'),
        ...serverCommon,
      },
    },
  },
  '/v1/game/rankings/{period}': {
    get: {
      summary: 'Ranking for the period (server)',
      description:
        'The same Ranking the fan sees, for your server, with the secret key and the program country.',
      tags: [TAG],
      security: serverAuth,
      requestParams: { path: RankingParams, query: GameRankingServerQuery },
      responses: { '200': { description: 'OK', content: json(Ranking) }, ...serverCommon },
    },
  },
  '/v1/predictions/open': {
    get: {
      summary: 'Predictions for a match',
      description:
        "Deadline, accepted types, Floor for the quantity Prediction and the fan's Predictions for the " +
        'match, with provisional or final scoring.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { query: PredictionOpenQuery },
      responses: {
        '200': { description: 'OK', content: json(OpenPredictions) },
        '404': problem('Match not found or sport without Predictions (NOT_FOUND)'),
        ...common,
      },
    },
  },
  '/v1/predictions/{eventId}': {
    put: {
      summary: 'Make predictions',
      description:
        "Saves or replaces the fan's Predictions for the match until the deadline. Predicting is always " +
        'free and never depends on a purchase. After the deadline, rejected with 409.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PredictionEventParams },
      requestBody: { content: json(PredictionsBody) },
      responses: {
        '200': { description: 'Predictions saved', content: json(SavedPredictions) },
        '400': problem('Invalid Prediction, below the Floor, or subject without a Floor (INVALID_PARAMS)'),
        '404': problem('Match not found or sport without Predictions (NOT_FOUND)'),
        '409': problem('Deadline passed (CONFLICT)'),
        ...common,
      },
    },
  },
  '/v1/pickem/{competitionId}': {
    get: {
      summary: 'Weekly picks',
      description:
        "The league's games in the week (American football), with the fan's winner pick for each one and " +
        "the total guess for the week's last game, which breaks ties. Picks are regular Predictions: send " +
        'them with `PUT /v1/predictions/{eventId}` (`winner` per game, `quantity` with `total_score` on the ' +
        'last game). Points go to the monthly Ranking like any Prediction.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PickemParams, query: PickemQuery },
      responses: {
        '200': { description: 'OK', content: json(PickemWeek) },
        '400': problem('Invalid week: not a Tuesday (INVALID_PARAMS)'),
        '404': problem('Competition not found or without weekly picks (NOT_FOUND)'),
        ...common,
      },
    },
  },
  '/v1/pickem/{competitionId}/standings': {
    get: {
      summary: 'Weekly picks standings',
      description:
        'Fans of the same client and country ranked by winners picked right in the week. Tiebreak: the ' +
        "guess closest to the last game's total (no guess goes last); still tied, they share the position. " +
        'Never by chance.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PickemParams, query: PickemStandingsQuery },
      responses: {
        '200': { description: 'OK', content: json(PickemStandings) },
        '400': problem('Invalid week: not a Tuesday (INVALID_PARAMS)'),
        '404': problem('Competition not found or without weekly picks (NOT_FOUND)'),
        ...common,
      },
    },
  },
  '/v1/rankings/{period}': {
    get: {
      summary: 'Ranking for the period',
      description:
        "Your single Ranking in the fan's country, by final Points in the period. Tiebreak: more Perfect " +
        'hits, then who reached the total first. Never by chance. With `live=true`, the current period also counts ' +
        'the provisional Points of matches in progress (`provisional: true`); there, ties after Perfect hits have ' +
        'no fixed order until the matches close.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: RankingParams, query: RankingQuery },
      responses: { '200': { description: 'OK', content: json(Ranking) }, ...common },
    },
  },
  '/v1/fans/me/achievements': {
    get: {
      summary: 'My Achievements',
      description:
        "The fan's progress on each Achievement (lifetime and season), Steps reached and rarity. No " +
        'Achievement comes from a purchase.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(FanAchievements) }, ...common },
    },
  },
  '/v1/achievements': {
    get: {
      summary: 'Program Achievement catalog',
      description:
        "The Achievements that apply in the fan's program (client and country): name and description per " +
        "language, the shelf family and the Steps with each one's threshold and Card. Those you turned " +
        'off are not listed.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { query: AchievementCatalogQuery },
      responses: { '200': { description: 'OK', content: json(AchievementCatalog) }, ...common },
    },
  },
  '/v1/achievements/{achievementId}/earners': {
    get: {
      summary: 'Who has earned it',
      description:
        'Fans of the same client and country who have earned the Achievement. Shows only adults who made ' +
        'their Achievements visible; the total counts everyone.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: AchievementEarnersParams, query: AchievementEarnersQuery },
      responses: { '200': { description: 'OK', content: json(AchievementEarners) }, ...common },
    },
  },
  '/v1/fans/me/cards': {
    get: {
      summary: 'My Cards',
      description:
        'Cards earned, one guaranteed per Achievement Step. No draws, no purchases and no trading.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(FanCards) }, ...common },
    },
  },
  '/v1/fans/me/collections': {
    get: {
      summary: 'My Collections',
      description:
        "The Catalog's Card Collections with the Cards the fan holds. Completing a Collection unlocks a cosmetic " +
        '(frame, background or title) once; there is no trading or buying. A Card whose Achievement is off in the ' +
        'program comes with `available: false`, and its Collection does not complete.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { query: FanCollectionsQuery },
      responses: { '200': { description: 'OK', content: json(FanCollections) }, ...common },
    },
  },
  '/v1/fans/me/cosmetics': {
    get: {
      summary: 'My cosmetics',
      description:
        "The fan's locker: Catalog frames, backgrounds and titles, with what is unlocked, what unlocks each one " +
        '(Level, completed Collection or Achievement Step) and what is equipped. Everything is earned; nothing is for sale.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { query: FanCosmeticsQuery },
      responses: { '200': { description: 'OK', content: json(FanCosmetics) }, ...common },
    },
  },
  '/v1/fans/me/profile/cosmetics': {
    put: {
      summary: 'Equip cosmetics',
      description:
        'Equips a frame, a background and a title (one of each), or removes one with null. Only accepts an unlocked ' +
        "cosmetic of the field's kind. Changing is free.",
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(FanEquipCosmeticsBody) },
      responses: {
        '200': { description: 'Equipped cosmetics', content: json(FanEquippedCosmetics) },
        '400': problem('Invalid body (INVALID_PARAMS)'),
        '409': problem('Unknown cosmetic, of another kind or not unlocked yet (CONFLICT)'),
        ...common,
      },
    },
  },
  '/v1/fans/me/showcase': {
    get: {
      summary: 'My showcase',
      description:
        'The Profile showcase: 3 slots at Level 1 up to 9 at Level 10. Until the fan arranges it, the slots take the ' +
        'most recent Achievements and completed Collections. A completed Collection is a single piece: its Achievements do not show on their own.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(FanShowcase) }, ...common },
    },
  },
  '/v1/fans/me/profile/showcase': {
    put: {
      summary: 'Arrange the showcase',
      description:
        "Saves the drag order. Only accepts pieces the Profile holds, without repeats, up to the Level's slots. " +
        '`showcase: null` goes back to filling itself.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(FanShowcaseBody) },
      responses: {
        '200': { description: 'Showcase arranged', content: json(FanShowcase) },
        '400': problem('Invalid body (INVALID_PARAMS)'),
        '409': problem(
          "A piece the Profile does not hold, a repeat, or more than the Level's slots (CONFLICT)",
        ),
        ...common,
      },
    },
  },
  '/v1/fans/profiles/{profileId}': {
    get: {
      summary: 'Public Profile',
      description:
        'A fan Profile from the same client, with the frame, background, title and showcase, for the widgets. ' +
        "What the fan hid, and everything on a minor's Profile, comes back null for others; the fan sees everything.",
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: PublicProfileParams },
      responses: {
        '200': { description: 'OK', content: json(FanPublicProfile) },
        '404': problem('Profile does not exist for this client (NOT_FOUND)'),
        ...common,
      },
    },
  },
  '/v1/rankings/{period}/me': {
    get: {
      summary: 'My position in the Ranking',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: RankingParams, query: MyRankingQuery },
      responses: { '200': { description: 'OK', content: json(MyRanking) }, ...common },
    },
  },
  '/v1/campaigns': {
    get: {
      summary: 'Program Campaigns',
      description:
        "Published Campaigns (and those closed in the last 60 days) of the fan's program, with the Prizes. Always " +
        'free: no purchase, no entry fee and no draw.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(Campaigns) }, ...common },
    },
  },
  '/v1/campaigns/{campaignId}/regulation': {
    get: {
      summary: 'Campaign rules',
      description: 'The rules in force, in the requested language (falls back to pt when it is missing).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { path: CampaignParams, query: CampaignRegulationQuery },
      responses: {
        '200': { description: 'OK', content: json(CampaignRegulation) },
        '404': problem('Campaign not found (NOT_FOUND)'),
        ...common,
      },
    },
  },
  '/v1/fans/me/prizes': {
    get: {
      summary: 'My Prizes',
      description:
        "Prizes of the fan's account in the program. The Profile scores; the account holder receives. The batch " +
        'code only appears for 18+ Profiles.',
      tags: [TAG],
      security: fanAuth,
      responses: { '200': { description: 'OK', content: json(FanPrizes) }, ...common },
    },
  },
};
