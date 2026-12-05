import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * Identidade do torcedor (#937, docs/05 §9): o servidor do cliente pede um token curto (`gft_`) com a chave
 * secreta e o entrega ao widget ou app. Só ids do cliente (pseudônimos), Apelido, avatar, faixa etária, país e
 * idioma. Campos fora da lista são recusados: nunca e-mail, documento, telefone, senha ou data de nascimento.
 */

/** Faixas do token (#1105). `13_17` é a faixa larga de antes: ainda aceita, vale como `13` (a mais restritiva). */
export const FAN_TOKEN_AGE_BANDS = ['under13', '13', '14_15', '16_17', '18plus', '13_17'] as const;
/** Faixa larga (a que as rotas e os widgets de hoje leem). */
export const FAN_AGE_BANDS_COARSE = ['under13', '13_17', '18plus'] as const;
export const FAN_AGE_BANDS_DETAIL = ['under13', '13', '14_15', '16_17', '18plus'] as const;
export const FAN_AGE_ASSURANCE_METHODS = ['self', 'estimated', 'verified'] as const;
export const FAN_GUARDIAN_STATUSES = ['none', 'pending', 'granted', 'revoked'] as const;
export const FAN_AGE_STATUSES = [
  'blocked',
  'needs_guardian',
  'needs_verification',
  'read_only',
  'can_write',
] as const;

const ExternalId = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[\w.:@|-]+$/, 'use só letras, números e . _ : @ | -');

const Country = z
  .string()
  .regex(/^[A-Za-z]{2}$/)
  .transform((s) => s.toUpperCase())
  .meta({ description: "Fan's country, ISO 3166-1 alpha-2.", example: 'BR' });

const Locale = z
  .string()
  .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
  .meta({ description: 'Language (short BCP 47).', example: 'pt-BR' });

const Nickname = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .refine(
    (s) => ![...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127),
    'sem caracteres de controle',
  )
  .meta({ description: 'Nickname shown to other fans.', example: 'Tricolor_77' });

const HttpsUrl = z
  .url()
  .max(500)
  .refine((s) => s.startsWith('https://'), 'só https')
  .meta({ description: 'Avatar over https.' });

/** Fuso IANA que o runtime conhece (o banco confere o formato; `UTC` vale). */
const FanTimeZone = z
  .string()
  .max(64)
  .regex(/^[A-Za-z]+(\/[A-Za-z0-9_+-]+){0,2}$/)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'fuso IANA desconhecido')
  .meta({ example: 'America/Sao_Paulo' });

/** Corpo de `POST /v1/fans/tokens`. Estrito: campo desconhecido é 400. */
export const FanTokenBody = z
  .strictObject({
    externalAccountId: ExternalId.meta({
      description: 'Account ID in your system (the account holder). Never an email or ID document.',
      example: 'acc_8f2c1d',
    }),
    externalProfileId: ExternalId.meta({
      description: 'Profile ID in your system. An account can have several Profiles.',
      example: 'prof_3a9b',
    }),
    nickname: Nickname,
    avatarUrl: HttpsUrl.optional(),
    ageBand: z.enum(FAN_TOKEN_AGE_BANDS).meta({
      description:
        'Age band of the Profile, reported by your platform (never the date of birth). `under13` gets a ' +
        'token, but every social route returns 403; `13` to `16_17` can read and make predictions, but ' +
        'cannot write or redeem; `18plus` can do everything, subject to the country policy. `13_17` ' +
        '(legacy band) is still accepted and counts as `13`.',
    }),
    ageAssurance: z
      .strictObject({
        method: z.enum(FAN_AGE_ASSURANCE_METHODS).meta({
          description: '`self` = self-declared; `estimated` = age estimation; `verified` = verification.',
        }),
        at: z
          .union([z.iso.date(), z.iso.datetime({ offset: true })])
          // comprovação no futuro não existe (um dia de folga para fuso e relógio)
          .refine((v) => Date.parse(v) <= Date.now() + 86_400_000, 'data no futuro')
          .meta({ description: 'When the age was proven (ISO 8601).', example: '2026-11-01' }),
        provider: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(/^[\w .:-]+$/, 'use só letras, números, espaço e . _ : -')
          // `galaxie:` é o prefixo da verificação feita pela Galaxie (#1109): o cliente não se passa por ela
          .refine((v) => !v.toLowerCase().startsWith('galaxie:'), 'prefixo reservado: galaxie:')
          .optional()
          .meta({ description: 'Who estimated or verified it. Never the ID document or the photo.' }),
      })
      .optional()
      .meta({ description: 'How the age was proven. Without this block, `self` applies.' }),
    guardian: z
      .strictObject({
        status: z.enum(FAN_GUARDIAN_STATUSES),
        consentId: ExternalId.optional().meta({
          description:
            'ID of the consent record stored with Galaxie. Without it, you keep the proof of consent ' +
            '(per your contract).',
        }),
        linkedAccount: z
          .boolean()
          .optional()
          .meta({ description: "The minor's account is linked to the guardian's account in your system." }),
      })
      .optional()
      .meta({ description: 'Consent from the legal guardian. Without this block, `none`.' }),
    country: Country,
    locale: Locale,
    holderAdult: z
      .enum(['yes', 'no', 'unknown'])
      .default('unknown')
      .meta({
        description:
          'Is the account holder an adult? Without `yes`, a Prize for a Profile on this account stays ' +
          'pending with you.',
      }),
    surface: z.enum(['web', 'store_app']).default('web').meta({
      description: '`store_app` = app-store app (Apple or Google), where blocking fans is mandatory.',
    }),
    favoriteTeamId: z.uuid().optional().meta({ description: 'Favorite team (Galaxie ID).' }),
    favoritePersonId: z
      .uuid()
      .optional()
      .meta({ description: 'Favorite driver or fighter (Galaxie ID of the participant).' }),
    timeZone: FanTimeZone.optional().meta({
      description:
        "The fan's IANA time zone (e.g. `America/Mexico_City`). Without it, the local time and weekday of " +
        "Achievements use the program country's time zone; with it, the fan's (approximation: the current offset " +
        'also applies to past matches).',
    }),
  })
  .meta({ id: 'FanTokenBody' });
export type FanTokenBody = z.infer<typeof FanTokenBody>;

export const FanTokenResponse = z
  .object({
    data: z.object({
      token: z.string().meta({
        description:
          'Goes in `Authorization: Bearer` on the fan routes. Do not store it: request a new one when ' +
          'it expires.',
        example: 'gft_eyJ2IjoxLCJraWQiOi….Zm9v',
      }),
      expires_at: z.iso.datetime(),
      expires_in: z.number().int().meta({ example: 900 }),
      profile_id: z.uuid().meta({ description: 'Profile ID in Galaxie.' }),
    }),
  })
  .meta({ id: 'FanToken' });
export type FanTokenResponse = z.infer<typeof FanTokenResponse>;

const Visibility = z.enum(['public', 'private']);
export const FanVisibilityBody = z.strictObject({
  avatar: Visibility.optional(),
  favorite_team: Visibility.optional(),
  level: Visibility.optional(),
  badges: Visibility.optional(),
  frame: Visibility.optional().meta({
    description: "Profile frame for other fans. Missing = shown; a minor's Profile never shows it.",
  }),
  background: Visibility.optional().meta({ description: 'Public Profile background. Missing = shown.' }),
  title: Visibility.optional().meta({ description: 'Profile title. Missing = shown.' }),
  showcase: Visibility.optional().meta({ description: 'Public Profile showcase. Missing = shown.' }),
});

export const FanMe = z
  .object({
    data: z.object({
      profile_id: z.uuid(),
      nickname: z.string(),
      avatar_url: z.string().nullable(),
      avatar_status: z
        .enum(['pending', 'visible', 'held'])
        .nullable()
        .meta({
          description:
            'Photo in image moderation: `pending` (under review), `visible` (approved) or `held` (hidden ' +
            'until our team decides). Only the fan sees their own photo when it is not `visible`. null = ' +
            'no photo.',
        }),
      age_band: z.enum(FAN_AGE_BANDS_COARSE),
      age_band_detail: z.enum(FAN_AGE_BANDS_DETAIL).nullable().meta({
        description:
          'Fine-grained band; null for Profiles saved before it existed, with only the broad band.',
      }),
      age_assurance: z.object({
        method: z.enum(FAN_AGE_ASSURANCE_METHODS),
        at: z.string().nullable().meta({ description: 'ISO 8601.' }),
      }),
      guardian: z.object({
        status: z.enum(FAN_GUARDIAN_STATUSES),
        linked_account: z.boolean(),
      }),
      age_status: z.enum(FAN_AGE_STATUSES).meta({
        description:
          'What the Profile still needs to use social features in its country: `blocked`, ' +
          '`needs_guardian`, `needs_verification`, `read_only` or `can_write`.',
      }),
      age_proof_due_at: z.iso
        .datetime()
        .nullable()
        .meta({
          description:
            'Staff asked for proof of age after a report: until this date the account works as before; without ' +
            'proof (estimation or document) made after the request, the age band freezes as a minor. ' +
            'null = nothing requested, or already proven.',
        }),
      country: z.string(),
      locale: z.string(),
      favorite_team_id: z.uuid().nullable(),
      favorite_person_id: z.uuid().nullable().meta({ description: 'Favorite driver or fighter.' }),
      time_zone: z
        .string()
        .nullable()
        .meta({ description: "The fan's IANA time zone; null uses the program's." }),
      visibility: FanVisibilityBody,
      minor_protections: z
        .array(
          z.object({
            id: z.string(),
            title: z.string(),
            relaxed: z.string().nullable(),
            guardian_can_relax: z.boolean(),
          }),
        )
        .meta({
          description:
            "Default protections for under-18s, with text in the fan's language; empty for adults.",
        }),
      capabilities: z.array(z.enum(['read', 'predict', 'write', 'redeem'])).meta({
        description:
          'What the band allows, so the widget can hide what the Profile cannot use. `redeem` is **deprecated**: ' +
          'redemption was removed from the product and the API no longer returns this value.',
      }),
      holder_adult: z.enum(['yes', 'no', 'unknown']),
      daily_limit: z
        .object({
          minutes: z.number().int().positive().meta({
            description: 'Minutes of use per day the parent or guardian chose.',
          }),
          used_minutes: z
            .number()
            .int()
            .min(0)
            .nullable()
            .meta({
              description:
                'Minutes with activity so far today, in the time zone of the country rules. `null` when the count ' +
                'is temporarily unavailable (the limit is then not enforced).',
            }),
          reached: z.boolean().meta({
            description:
              'The limit is used up: until the next day only reading works, and other actions return 403 ' +
              '`FAN_AGE_RESTRICTED` with `age_gate.reason` `daily_limit`. `capabilities` already reflects it.',
          }),
        })
        .nullable()
        .meta({
          description:
            'Daily usage limit set by the parent or guardian from their panel. `null` when the Profile has none.',
        }),
    }),
  })
  .meta({ id: 'FanMe' });
export type FanMe = z.infer<typeof FanMe>;

/** Corpo de `PATCH /v1/fans/me`: o torcedor muda a visibilidade, o time e o piloto ou lutador do coração e o fuso. */
export const FanMePatchBody = z
  .strictObject({
    favoriteTeamId: z.uuid().nullable().optional(),
    favoritePersonId: z.uuid().nullable().optional(),
    timeZone: FanTimeZone.nullable().optional(),
    visibility: FanVisibilityBody.optional(),
  })
  .refine(
    (b) =>
      b.favoriteTeamId !== undefined ||
      b.favoritePersonId !== undefined ||
      b.timeZone !== undefined ||
      b.visibility !== undefined,
    'nada para mudar',
  )
  .meta({ id: 'FanMePatchBody' });
export type FanMePatchBody = z.infer<typeof FanMePatchBody>;

/** `GET /v1/fans/me/wallet`: Pontos e Saldo do Perfil, um item por país de programa (#938). */
export const FanWallet = z
  .object({
    data: z.array(
      z.object({
        program_country: z
          .string()
          .meta({ description: 'Program country (Points and Ranking are per client and country).' }),
        points: z
          .number()
          .int()
          .meta({ description: 'Points: only go up; they determine Level and Ranking.' }),
        balance: z.number().int().meta({
          deprecated: true,
          description:
            '**Deprecated**: redemption was removed from the product and the Balance only repeats the Points. Use `points`; the field will be removed in a future version.',
        }),
        level: z
          .object({
            level: z.number().int().positive(),
            min_points: z.number().int().nonnegative(),
            next_min_points: z.number().int().positive().nullable(),
          })
          .meta({
            description:
              'Level from the highest Points total ever reached (a reversal does not remove a Level) and ' +
              'the minimum for the next one (null at the top level).',
          }),
      }),
    ),
  })
  .meta({ id: 'FanWallet' });
export type FanWallet = z.infer<typeof FanWallet>;

export const FAN_LEDGER_REASONS = [
  'prediction',
  'achievement',
  'presence',
  'poll',
  'trivia',
  'adjustment',
  'redeem',
  'revert',
] as const;

/** Query de `GET /v1/fans/me/wallet/ledger`. */
export const FanLedgerQuery = z.object({
  country: Country.optional().meta({
    description: "Program country. Default: the Profile's country.",
    example: 'BR',
  }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.uuid().optional().meta({ description: 'Cursor: `next_before` from the previous page.' }),
});
export type FanLedgerQuery = z.infer<typeof FanLedgerQuery>;

export const FanLedger = z
  .object({
    data: z.array(
      z.object({
        id: z.uuid(),
        reason: z.enum(FAN_LEDGER_REASONS),
        points_delta: z.number().int(),
        balance_delta: z.number().int().meta({
          deprecated: true,
          description: '**Deprecated**: mirrors `points_delta`; use that field instead.',
        }),
        points_after: z.number().int(),
        balance_after: z.number().int().meta({
          deprecated: true,
          description: '**Deprecated**: mirrors `points_after`; use that field instead.',
        }),
        reverts_id: z.uuid().nullable(),
        note: z.string().nullable(),
        created_at: z.string().meta({ description: 'ISO 8601.' }),
      }),
    ),
    program_country: z.string(),
    next_before: z.uuid().nullable().meta({ description: 'Cursor for the next page; null on the last one.' }),
  })
  .meta({ id: 'FanLedger' });
export type FanLedger = z.infer<typeof FanLedger>;

export const FanProfileParams = z.object({
  externalAccountId: ExternalId,
  externalProfileId: ExternalId,
});

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Fan';
const fanAuth = [{ galaxieFanToken: [] }];

/** Consentimento biométrico colhido antes de abrir o caminho do rosto. */
const BiometricConsent = z.strictObject({
  givenAt: z.iso
    .datetime({ offset: true })
    .refine((v) => Date.parse(v) <= Date.now() + 300_000, 'data no futuro')
    .meta({ description: 'When the fan consented to the use of their face to estimate their age.' }),
  textVersion: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[\w.-]+$/)
    .meta({ description: 'Version of the consent text shown.', example: 'v1' }),
});

/** `POST /v1/fans/me/age-verification` (#1109): abre a verificação de idade feita pela Galaxie. */
export const AgeVerificationStartBody = z
  .strictObject({
    method: z
      .enum(['face', 'document'])
      .optional()
      .meta({
        description:
          '`face` (default): age estimate from the face, with an ID document when unsure; needs `consent`. ' +
          '`document`: ID document only, without face biometrics, for whoever refuses the face. Available when ' +
          '`methods` of `GET /v1/fans/me/age-verification` lists it.',
      }),
    returnUrl: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .meta({ description: 'Where the fan returns when finished (https).' }),
    consent: BiometricConsent.optional().meta({
      description:
        'Biometric consent collected by the widget before opening the verification. Required with `method` ' +
        '`face`; not sent with `document`.',
    }),
  })
  .refine((b) => b.method === 'document' || b.consent !== undefined, {
    message: 'consent é obrigatório no caminho do rosto',
    path: ['consent'],
  })
  .meta({ id: 'AgeVerificationStartBody' });
export type AgeVerificationStartBody = z.infer<typeof AgeVerificationStartBody>;

export const AGE_VERIFICATION_STATUSES = [
  'pending',
  'approved',
  'declined',
  'review',
  'abandoned',
  'expired',
] as const;

const AgeVerificationItem = z.object({
  verification_id: z.uuid(),
  status: z.enum(AGE_VERIFICATION_STATUSES).meta({
    description:
      '`pending` until the end; `approved` = proven adult; `review` = under manual review by the ' +
      'verification provider; `declined`, `abandoned` and `expired` prove nothing.',
  }),
  method: z
    .enum(['estimated', 'verified'])
    .nullable()
    .meta({ description: '`estimated` from the face; `verified` with an ID document. Only when approved.' }),
  decided_at: z.string().nullable(),
  created_at: z.string(),
});

export const AgeVerificationStart = z
  .object({
    data: AgeVerificationItem.extend({
      url: z
        .url()
        .meta({ description: 'Verification provider screen: open it in an iframe or redirect the fan.' }),
      expires_at: z.string(),
    }),
  })
  .meta({ id: 'AgeVerificationStart' });
export type AgeVerificationStart = z.infer<typeof AgeVerificationStart>;

export const AgeVerificationLatest = z
  .object({
    methods: z.array(z.enum(['face', 'document'])).meta({
      description:
        'Verification paths available now: `face` (estimate from the face) and `document` (ID document only, ' +
        "without face biometrics). Empty when verification is not configured or not available in the fan's country.",
    }),
    available_in_country: z.boolean().meta({
      description:
        "false when Galaxie age verification is off in the fan's country (United States and Canada for now): " +
        'check age in your own system and send the result in the token (`ageAssurance`).',
    }),
    client: z
      .object({
        name: z.string(),
        privacy_url: z.string().nullable(),
      })
      .meta({
        description:
          'Who offers the verification to the fan, for the notice: the client name and its privacy policy ' +
          '(https; null when the client has not set it, and the notice leaves out the rights item).',
      }),
    data: AgeVerificationItem.nullable(),
  })
  .meta({ id: 'AgeVerificationLatest' });
export type AgeVerificationLatest = z.infer<typeof AgeVerificationLatest>;

/** Recursos que o responsável autoriza um a um no fluxo da Galaxie (#1108). */
export const GUARDIAN_FEATURES = ['read', 'predict', 'earnPoints', 'ranking'] as const;
export const GUARDIAN_REQUEST_STATUSES = ['pending', 'granted', 'denied', 'expired'] as const;

/** `POST /v1/fans/me/guardian-consent` (#1108): o adolescente pede a autorização do responsável. */
export const GuardianConsentRequestBody = z
  .strictObject({
    guardianEmail: z.string().trim().min(6).max(254).meta({
      description: "The legal guardian's email. Never stored in plain text.",
      example: 'mae@exemplo.com',
    }),
    minorVoice: z
      .strictObject({
        wants: z.enum(['yes', 'unsure']).meta({ description: 'The teen wants to take part.' }),
        note: z.string().trim().max(500).nullable().optional(),
      })
      .optional()
      .meta({
        description:
          'What the teen says, in their own words. Required where the country policy asks to hear the minor ' +
          '(Colombia and the rest of Latin America); kept only in the proof.',
      }),
  })
  .meta({ id: 'GuardianConsentRequestBody' });
export type GuardianConsentRequestBody = z.infer<typeof GuardianConsentRequestBody>;

const GuardianRequestItem = z.object({
  request_id: z.uuid(),
  status: z.enum(GUARDIAN_REQUEST_STATUSES).meta({
    description:
      '`pending` until the guardian decides; `granted` = consent given; `denied` = refused (a new request only ' +
      'after 30 days); `expired` = the link expired (7 days) or was replaced by a newer request.',
  }),
  expires_at: z.iso.datetime(),
  decided_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
});

/** O último pedido (`GET`): além dos estados do pedido, `revoked` quando a autorização dele já não vale (#1909). */
const GuardianRequestLatestItem = GuardianRequestItem.extend({
  status: z.enum([...GUARDIAN_REQUEST_STATUSES, 'revoked']).meta({
    description:
      '`pending` until the guardian decides; `granted` = consent given and still in force; `denied` = refused (a ' +
      'new request only after 30 days); `expired` = the link expired (7 days) or was replaced by a newer request; ' +
      '`revoked` = consent was given but no longer applies (revoked by the guardian or the teen, dropped after a ' +
      "country change, or replaced by the client's own consent); a new request can be made right away.",
  }),
});

export const GuardianConsentRequestResponse = z
  .object({ data: GuardianRequestItem })
  .meta({ id: 'GuardianConsentRequestResponse' });
export type GuardianConsentRequestResponse = z.infer<typeof GuardianConsentRequestResponse>;

export const GuardianConsentLatest = z
  .object({ data: GuardianRequestLatestItem.nullable() })
  .meta({ id: 'GuardianConsentLatest' });
export type GuardianConsentLatest = z.infer<typeof GuardianConsentLatest>;

const GuardianToken = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .meta({
    description: 'Secret of the link sent to the guardian (goes in the URL fragment, never in the path).',
  });

/** `POST /v1/guardian-consent/view` (#1108): a página do responsável lê o pedido. */
export const GuardianConsentViewBody = z
  .strictObject({ token: GuardianToken })
  .meta({ id: 'GuardianConsentViewBody' });
export type GuardianConsentViewBody = z.infer<typeof GuardianConsentViewBody>;

export const GuardianConsentView = z
  .object({
    data: z.object({
      client: z.string().meta({ description: 'Name of the requesting client.' }),
      privacy_url: z.string().nullable().meta({
        description: "Client's privacy policy (https), cited in the age check notice; null when not set.",
      }),
      country: z.string().length(2),
      locale: z.string(),
      method: z.enum(['self_declared', 'estimated']).meta({
        description:
          'How the guardian confirms being an adult: declaration, or facial age estimation where the country policy requires it.',
      }),
      verification: z.enum(['not_needed', 'required', 'done', 'unavailable']).meta({
        description:
          "Guardian's age estimation where `method` is `estimated`: `required` (still to do), `done` " +
          '(approved, consent can now be given), `unavailable` (the client does not have the `age_verification` ' +
          'module, the provider is not configured, or `estimation.attempts_left` is 0: the request can only be ' +
          'refused). `not_needed` where the declaration is enough.',
      }),
      verification_methods: z.array(z.enum(['face', 'document'])).meta({
        description:
          'Paths for the age check while `verification` is `required`: `face` (estimate from the face) and ' +
          '`document` (ID document only, without face biometrics). Empty otherwise.',
      }),
      features: z.array(z.enum(GUARDIAN_FEATURES)),
      text_version: z.string(),
      expires_at: z.iso.datetime(),
      status: z.enum(['pending', 'granted']).meta({
        description:
          '`pending`: not decided yet. `granted`: the guardian has given consent and it is in force; the same ' +
          'link can be used to revoke it, with no deadline.',
      }),
      granted: z
        .object({
          at: z.iso.datetime(),
          features: z.array(z.enum(GUARDIAN_FEATURES)),
          authorized_features: z.array(z.enum(GUARDIAN_FEATURES)).meta({
            description:
              'What the parent or guardian authorized in the accepted text. The panel turns features on and off ' +
              'only within this; a new feature needs a new consent.',
          }),
          daily_minutes: z.number().int().nullable().meta({
            description: 'Daily usage limit chosen in the panel, in minutes; null = no limit.',
          }),
          summary: z
            .object({
              points: z
                .number()
                .int()
                .min(0)
                .meta({ description: 'Points across every program of the client.' }),
              achievements: z.number().int().min(0).meta({ description: 'Achievement steps earned.' }),
              predictions_7d: z
                .number()
                .int()
                .min(0)
                .meta({ description: 'Predictions made in the last 7 days.' }),
              reports_received_30d: z.number().int().min(0).meta({
                description: 'Reports other fans made against the teen or their content in the last 30 days.',
              }),
              reports_made_30d: z
                .number()
                .int()
                .min(0)
                .meta({ description: 'Reports the teen made in the last 30 days.' }),
              active_sanctions: z
                .number()
                .int()
                .min(0)
                .meta({
                  description:
                    'Moderation sanctions in force now (chat or community restrictions), including ones on the ' +
                    'whole account.',
                }),
              used_minutes_today: z
                .number()
                .int()
                .min(0)
                .nullable()
                .meta({
                  description:
                    'Minutes with activity today, counted against the daily limit. `null` without a daily limit or ' +
                    'when the count is temporarily unavailable.',
                }),
            })
            .meta({
              description:
                "Activity summary for the parent or guardian. Counts only: never message text, reporters' " +
                'identity or case content.',
            }),
        })
        .nullable()
        .meta({ description: 'The consent in force, when `status` is `granted`.' }),
      estimation: z
        .object({
          last: z
            .enum(['pending', 'review', 'approved', 'declined', 'abandoned', 'expired'])
            .nullable()
            .meta({
              description:
                'Outcome of the latest age estimation for this request: `pending` (no decision yet), `review` ' +
                '(the provider is checking an ID document), `approved` (the estimation finished but did not confirm ' +
                'the minimum age), `declined`, `abandoned` or `expired`. `null` before the first one. An earlier ' +
                'estimation still `pending` or in `review` takes precedence over a newer one already decided, since ' +
                'its decision can still arrive. `verification` `required` with `attempts_left` 0 means waiting for ' +
                'that decision: no new estimation can start.',
            }),
          attempts_left: z.number().int().min(0).meta({
            description: 'Estimations still allowed for this request. At 0 the request can only be refused.',
          }),
        })
        .nullable()
        .meta({
          description:
            'While the request still waits for an age estimation (method `estimated`, not yet granted or ' +
            'verified): how the estimation is going. `null` otherwise.',
        }),
    }),
  })
  .meta({ id: 'GuardianConsentView' });
export type GuardianConsentView = z.infer<typeof GuardianConsentView>;

/** `POST /v1/guardian-consent/verify` (#1108): abre a estimativa de idade do responsável. */
export const GuardianConsentVerifyBody = z
  .strictObject({
    token: GuardianToken,
    method: z
      .enum(['face', 'document'])
      .optional()
      .meta({
        description:
          '`face` (default): estimate from the face, needs `consent`. `document`: ID document only, without face ' +
          'biometrics. Available when `verification_methods` of the view lists it.',
      }),
    consent: BiometricConsent.optional().meta({
      description:
        "The guardian's biometric consent, collected by the page before starting the estimation. Required with " +
        '`method` `face`.',
    }),
  })
  .refine((b) => b.method === 'document' || b.consent !== undefined, {
    message: 'consent é obrigatório no caminho do rosto',
    path: ['consent'],
  })
  .meta({ id: 'GuardianConsentVerifyBody' });
export type GuardianConsentVerifyBody = z.infer<typeof GuardianConsentVerifyBody>;

export const GuardianConsentVerifyStart = z
  .object({
    data: z.object({
      url: z.url().meta({ description: "Provider's screen; when done, the guardian returns to the page." }),
      expires_at: z.iso.datetime(),
    }),
  })
  .meta({ id: 'GuardianConsentVerifyStart' });
export type GuardianConsentVerifyStart = z.infer<typeof GuardianConsentVerifyStart>;

/** `POST /v1/guardian-consent/settings` (#1111): o responsável ajusta recursos e limite diário no painel. */
export const GuardianConsentSettingsBody = z
  .strictObject({
    token: GuardianToken,
    features: z.array(z.enum(GUARDIAN_FEATURES)).min(1).max(GUARDIAN_FEATURES.length),
    dailyMinutes: z
      .union([z.literal(30), z.literal(60), z.literal(120), z.literal(180), z.literal(240), z.null()])
      .meta({
        description: 'Daily usage limit in minutes (30, 60, 120, 180 or 240); null = no limit.',
      }),
  })
  .meta({ id: 'GuardianConsentSettingsBody' });
export type GuardianConsentSettingsBody = z.infer<typeof GuardianConsentSettingsBody>;

export const GuardianConsentSettings = z
  .object({
    data: z.object({
      features: z.array(z.enum(GUARDIAN_FEATURES)),
      daily_minutes: z.number().int().nullable(),
    }),
  })
  .meta({ id: 'GuardianConsentSettings' });
export type GuardianConsentSettings = z.infer<typeof GuardianConsentSettings>;

/** `POST /v1/guardian-consent/revoke` (#1112): o responsável revoga, pelo link do e-mail. */
export const GuardianConsentRevokeBody = z
  .strictObject({ token: GuardianToken })
  .meta({ id: 'GuardianConsentRevokeBody' });
export type GuardianConsentRevokeBody = z.infer<typeof GuardianConsentRevokeBody>;

export const GuardianConsentRevoked = z
  .object({ data: z.object({ revoked: z.literal(true), revoked_at: z.iso.datetime() }) })
  .meta({ id: 'GuardianConsentRevoked' });
export type GuardianConsentRevoked = z.infer<typeof GuardianConsentRevoked>;

/** `GET /v1/fans/{externalAccountId}/profiles/{externalProfileId}/guardian-consent` (#1112): a prova, para o cliente. */
export const GuardianConsentProof = z
  .object({
    data: z.object({
      consents: z.array(
        z.object({
          consent_id: z.uuid(),
          request_id: z.uuid(),
          country: z.string().length(2),
          locale: z.string(),
          text_version: z.string().meta({ description: 'Version of the text the guardian read.' }),
          features: z.array(z.enum(GUARDIAN_FEATURES)),
          method: z.enum(['self_declared', 'estimated']).meta({
            description: 'How the guardian was confirmed to be an adult: declaration or age estimation.',
          }),
          method_provider: z.string().nullable(),
          age_confirmed_at: z.iso.datetime().nullable().meta({
            description:
              'When the estimation confirmed the guardian is an adult (only where `method` is `estimated`).',
          }),
          minor_voice: z
            .object({ wants: z.enum(['yes', 'unsure']), note: z.string().nullable() })
            .nullable()
            .meta({ description: 'What the teen said, where the country policy asks to hear them.' }),
          requested_at: z.iso.datetime(),
          granted_at: z.iso.datetime(),
          revoked: z.object({ at: z.iso.datetime(), by: z.enum(['guardian', 'client', 'fan']) }).nullable(),
          active: z.boolean().meta({
            description:
              'Whether this is the consent in force for the Profile. Revoked, replaced or voided by a country change: `false`.',
          }),
          settings: z
            .array(
              z.object({
                changed_at: z.iso.datetime(),
                features: z.array(z.enum(GUARDIAN_FEATURES)),
                daily_minutes: z.number().int().nullable(),
              }),
            )
            .meta({
              description:
                'The parent or guardian settings, oldest first: the first comes with the consent (default limit), ' +
                'the next ones come from the panel. The last one is in force.',
            }),
        }),
      ),
      denials: z.array(
        z.object({
          request_id: z.uuid(),
          country: z.string().length(2),
          requested_at: z.iso.datetime(),
          decided_at: z.iso.datetime().nullable(),
        }),
      ),
    }),
  })
  .meta({ id: 'GuardianConsentProof' });
export type GuardianConsentProof = z.infer<typeof GuardianConsentProof>;

/** `POST /v1/guardian-consent/decide` (#1108): o responsável autoriza ou nega. */
export const GuardianConsentDecideBody = z
  .strictObject({
    token: GuardianToken,
    decision: z.enum(['grant', 'deny']),
    features: z.array(z.enum(GUARDIAN_FEATURES)).max(GUARDIAN_FEATURES.length).default([]),
    declaration: z
      .strictObject({ legalGuardian: z.boolean(), adult: z.boolean() })
      .default({ legalGuardian: false, adult: false })
      .meta({
        description: 'Declares being the legal guardian and an adult (required to give consent).',
      }),
    textVersion: z.string().trim().min(1).max(64),
  })
  .meta({ id: 'GuardianConsentDecideBody' });
export type GuardianConsentDecideBody = z.infer<typeof GuardianConsentDecideBody>;

export const GuardianConsentDecision = z
  .object({ data: z.object({ decision: z.enum(['granted', 'denied']) }) })
  .meta({ id: 'GuardianConsentDecision' });
export type GuardianConsentDecision = z.infer<typeof GuardianConsentDecision>;

/** Paths da identidade do torcedor para o documento OpenAPI. */
export const fanPaths: ZodOpenApiPathsObject = {
  '/v1/fans/me/guardian-consent': {
    post: {
      summary: "Request the guardian's consent",
      description:
        "Galaxie's hosted flow, for clients without their own. The teen enters the guardian's email; Galaxie " +
        'sends a single-use link (7 days) and stores only an HMAC of the email. Clients with their own flow keep ' +
        'sending `guardian.status` in the token. One open request per Profile: a new one invalidates the ' +
        'previous one.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(GuardianConsentRequestBody) },
      responses: {
        '201': {
          description: 'Request opened and email sent',
          content: json(GuardianConsentRequestResponse),
        },
        '400': problem("Invalid field, invalid email or missing minor's statement (INVALID_PARAMS)"),
        '401': problem('Missing, invalid or expired token (INVALID_KEY)'),
        '403': problem('The age band does not need or cannot request consent (FAN_AGE_RESTRICTED)'),
        '409': problem('Already granted, or refused less than 30 days ago (CONFLICT)'),
        '429': problem('Request limit per Profile, contact or client reached (RATE_LIMITED)'),
        '503': problem('Email or contact key not configured (DEGRADED)'),
      },
    },
    get: {
      summary: "The fan's latest consent request",
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': {
          description: 'OK (`data` null when there is no request)',
          content: json(GuardianConsentLatest),
        },
        '401': problem('Missing, invalid or expired token (INVALID_KEY)'),
      },
    },
    delete: {
      summary: "The fan revokes the guardian's consent",
      description:
        "Revokes the consent given through Galaxie's flow. It only removes access: the Profile again needs " +
        'consent where the country policy requires it. The revocation is recorded as proof.',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'Revoked', content: json(GuardianConsentRevoked) },
        '401': problem('Missing, invalid or expired token (INVALID_KEY)'),
        '404': problem('No Galaxie consent in force (NOT_FOUND)'),
      },
    },
  },
  '/v1/guardian-consent/view': {
    post: {
      summary: 'Guardian page: read the request',
      description:
        'No key: the link secret is the authorization. An unknown, used or expired link returns 404, without saying which.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentViewBody) },
      responses: {
        '200': { description: 'OK', content: json(GuardianConsentView) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '404': problem('Invalid, already used or expired link (NOT_FOUND)'),
        '429': problem('Per-IP limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/guardian-consent/verify': {
    post: {
      summary: 'Guardian page: start the age estimation',
      description:
        "Where the country policy requires the guardian's age estimation (Brazil). Billed to the client under the " +
        '`age_verification` module, like the other verifications; up to 3 per request. The decision arrives through ' +
        "the provider's webhook and unlocks consent on the same link. No image or document is stored.",
      tags: [TAG],
      requestBody: { content: json(GuardianConsentVerifyBody) },
      responses: {
        '201': { description: 'Estimation started', content: json(GuardianConsentVerifyStart) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '403': problem('Client without the `age_verification` module (MODULE_NOT_IN_PLAN)'),
        '404': problem('Invalid, already used or expired link (NOT_FOUND)'),
        '409': problem(
          'This request does not need an estimation, it was already approved, or it has no attempts left (CONFLICT)',
        ),
        '429': problem('Per-IP limit reached (RATE_LIMITED)'),
        '503': problem('Provider not configured or unavailable (DEGRADED)'),
      },
    },
  },
  '/v1/fans/{externalAccountId}/profiles/{externalProfileId}/guardian-consent': {
    get: {
      summary: "Proof of the guardian's consent (client server)",
      description:
        "Secret key. The consents given through Galaxie's flow, with the text version, the features, how the " +
        'guardian was confirmed to be an adult and the revocation, plus the refusals. For answering the data ' +
        "subject, the guardian or the authorities. Never includes the guardian's email.",
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      requestParams: { path: FanProfileParams },
      responses: {
        '200': { description: 'OK', content: json(GuardianConsentProof) },
        '401': problem('Missing, invalid or publishable key (INVALID_KEY)'),
        '404': problem('Profile not found (NOT_FOUND)'),
      },
    },
  },
  '/v1/guardian-consent/settings': {
    post: {
      summary: 'Parent or guardian panel: adjust features and daily limit',
      description:
        'Uses the same link as the e-mail, while the consent is in force. `read` always stays on; the other features ' +
        'turn on and off, and the daily limit starts at 2 hours. Takes effect within 1 minute in every module. ' +
        'Each change is recorded with the consent proof.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentSettingsBody) },
      responses: {
        '200': { description: 'Settings saved', content: json(GuardianConsentSettings) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '404': problem('Invalid link or consent no longer in force (NOT_FOUND)'),
        '429': problem('Per-IP limit (RATE_LIMITED)'),
      },
    },
  },
  '/v1/guardian-consent/revoke': {
    post: {
      summary: 'Guardian page: revoke consent',
      description:
        'The same link from the email, while the consent is in force. The Profile needs consent again and ' +
        'loses what it unlocked within seconds. The revocation is recorded as proof.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentRevokeBody) },
      responses: {
        '200': { description: 'Revoked', content: json(GuardianConsentRevoked) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '404': problem('Invalid link or consent no longer in force (NOT_FOUND)'),
        '429': problem('Per-IP limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/guardian-consent/decide': {
    post: {
      summary: 'Guardian page: grant or refuse',
      description:
        'Granting requires declaring to be the legal guardian and an adult, ticking at least `read` and confirming ' +
        "the version of the text shown. Where the country policy requires the guardian's age estimation, consent " +
        'goes through it.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentDecideBody) },
      responses: {
        '200': { description: 'Decision recorded', content: json(GuardianConsentDecision) },
        '400': problem('Invalid field, missing declaration or missing `read` (INVALID_PARAMS)'),
        '404': problem('Invalid, already used or expired link (NOT_FOUND)'),
        '409': problem("The text changed, or the guardian's age estimation is missing (CONFLICT)"),
        '429': problem('Per-IP limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/me/age-verification': {
    post: {
      summary: 'Start an age verification',
      description:
        '`age_verification` module, billed per verification. Galaxie estimates age from the face, with a ' +
        'liveness check, and asks for an ID document only when the result is uncertain. Returns the URL ' +
        "of the verification screen; the decision arrives later and becomes the Profile's proof of age " +
        '(`age_assurance`). No image, document or date of birth is stored. `under13` gets 403.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(AgeVerificationStartBody) },
      responses: {
        '201': { description: 'Verification started', content: json(AgeVerificationStart) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token (INVALID_KEY)'),
        '403': problem(
          'Module not in your plan (MODULE_NOT_IN_PLAN) or age band not allowed (FAN_AGE_RESTRICTED)',
        ),
        '429': problem('Daily verification limit (RATE_LIMITED)'),
        '503': problem('Verification provider not configured or unavailable (DEGRADED)'),
      },
    },
    get: {
      summary: "Fan's latest age verification",
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': {
          description: 'OK (`data` null when there is no verification)',
          content: json(AgeVerificationLatest),
        },
        '401': problem('Missing, invalid or expired token (INVALID_KEY)'),
        '403': problem('Module not in your plan (MODULE_NOT_IN_PLAN)'),
      },
    },
  },
  '/v1/fans/tokens': {
    post: {
      summary: 'Fan token',
      description:
        'Called by your server, with the secret key. Creates or updates the account and the Profile and ' +
        'returns a 15-minute token for the widget or app. Requires an engagement module in your plan. ' +
        'The publishable key never issues tokens. Fields outside the list are rejected (400).',
      tags: [TAG],
      requestBody: { content: json(FanTokenBody) },
      responses: {
        '201': { description: 'Token issued', content: json(FanTokenResponse) },
        '400': problem('Invalid or unknown field (INVALID_PARAMS)'),
        '401': problem('Missing or invalid key (INVALID_KEY)'),
        '403': problem('No engagement module in your plan (MODULE_NOT_IN_PLAN) or publishable key'),
        '429': problem('Account rate limit reached (RATE_LIMITED)'),
        '503': problem('Fan tokens not configured (DEGRADED)'),
      },
    },
  },
  '/v1/fans/me': {
    get: {
      summary: 'Fan Profile of the token',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'OK', content: json(FanMe) },
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '429': problem('Rate limit reached (RATE_LIMITED)'),
      },
    },
    patch: {
      summary: 'Change visibility and favorite team',
      description:
        'Nickname and avatar come from your server, in the token request. `under13` gets 403 ' +
        '(FAN_AGE_RESTRICTED); so does an under-18 trying to make their profile public ' +
        '(`age_gate.reason = adult_only`), and the whole request is rejected.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(FanMePatchBody) },
      responses: {
        '200': { description: 'OK', content: json(FanMe) },
        '400': problem('Invalid field (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token (INVALID_KEY)'),
        '403': problem('Age band not allowed (FAN_AGE_RESTRICTED)'),
        '429': problem('Rate limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/me/wallet': {
    get: {
      summary: "Fan's points wallet",
      description:
        "Points and Balance of the token's Profile, one item per program country. Points come from " +
        'predictions, achievements, attendance, polls and trivia; purchases never award points. ' +
        '`under13` gets 403 (FAN_AGE_RESTRICTED).',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'OK', content: json(FanWallet) },
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band not allowed (FAN_AGE_RESTRICTED)'),
        '429': problem('Rate limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/me/wallet/ledger': {
    get: {
      summary: "Fan's points statement",
      description:
        'Program entries, newest first, with the value after each one. Reversals (`revert`) point to the ' +
        'reversed entry. `redeem` only appears in old redemptions: redemption was removed from the product.',
      tags: [TAG],
      security: fanAuth,
      requestParams: { query: FanLedgerQuery },
      responses: {
        '200': { description: 'OK', content: json(FanLedger) },
        '400': problem('Invalid parameter (INVALID_PARAMS)'),
        '401': problem('Missing, invalid or expired token, or token of a deleted Profile (INVALID_KEY)'),
        '403': problem('Age band not allowed (FAN_AGE_RESTRICTED)'),
        '429': problem('Rate limit reached (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/{externalAccountId}/profiles/{externalProfileId}': {
    delete: {
      summary: "Delete the fan's Profile",
      description:
        'Called by your server, with the secret key, when the fan requests deletion. Anonymizes the ' +
        'Profile, immediately invalidates its tokens and records the deletion so it is reapplied after a ' +
        'restore. Repeating the call returns 204 again.',
      tags: [TAG],
      requestParams: { path: FanProfileParams },
      responses: {
        '204': { description: 'Deleted (or did not exist)' },
        '401': problem('Missing or invalid key (INVALID_KEY)'),
        '403': problem('No engagement module in your plan (MODULE_NOT_IN_PLAN) or publishable key'),
        '429': problem('Account rate limit reached (RATE_LIMITED)'),
      },
    },
  },
};
