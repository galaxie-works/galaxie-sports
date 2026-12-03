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
      country: z.string(),
      locale: z.string(),
      favorite_team_id: z.uuid().nullable(),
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
        description: 'What the band allows, so the widget can hide what the Profile cannot use.',
      }),
      holder_adult: z.enum(['yes', 'no', 'unknown']),
    }),
  })
  .meta({ id: 'FanMe' });
export type FanMe = z.infer<typeof FanMe>;

/** Corpo de `PATCH /v1/fans/me`: o torcedor muda só a visibilidade e o time do coração. */
export const FanMePatchBody = z
  .strictObject({
    favoriteTeamId: z.uuid().nullable().optional(),
    visibility: FanVisibilityBody.optional(),
  })
  .refine((b) => b.favoriteTeamId !== undefined || b.visibility !== undefined, 'nada para mudar')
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
        balance: z
          .number()
          .int()
          .meta({ description: 'Balance: what can be spent on redemption (18+ only).' }),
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
        balance_delta: z.number().int(),
        points_after: z.number().int(),
        balance_after: z.number().int(),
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

/** `POST /v1/fans/me/age-verification` (#1109): abre a verificação de idade feita pela Galaxie. */
export const AgeVerificationStartBody = z
  .strictObject({
    returnUrl: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .meta({ description: 'Where the fan returns when finished (https).' }),
    consent: z
      .strictObject({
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
      })
      .meta({ description: 'Biometric consent collected by the widget before opening the verification.' }),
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
  .object({ data: AgeVerificationItem.nullable() })
  .meta({ id: 'AgeVerificationLatest' });
export type AgeVerificationLatest = z.infer<typeof AgeVerificationLatest>;

/** Paths da identidade do torcedor para o documento OpenAPI. */
export const fanPaths: ZodOpenApiPathsObject = {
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
        'reversed entry; redemption (`redeem`) only spends the Balance.',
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
