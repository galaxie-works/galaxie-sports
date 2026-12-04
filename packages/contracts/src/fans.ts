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
            'A equipe pediu comprovação de idade depois de uma denúncia (#1376): até esta data a conta segue igual; ' +
            'sem comprovação (estimativa ou documento) feita depois do pedido, a faixa congela como de menor. ' +
            'null = nada pedido, ou já comprovado.',
        }),
      country: z.string(),
      locale: z.string(),
      favorite_team_id: z.uuid().nullable(),
      favorite_person_id: z.uuid().nullable().meta({ description: 'Piloto ou lutador do coração (#1286).' }),
      time_zone: z
        .string()
        .nullable()
        .meta({ description: 'Fuso IANA do torcedor; null usa o do programa.' }),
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
          description: '**Obsoleto** (#1632): acompanha `points_delta`; use ele.',
        }),
        points_after: z.number().int(),
        balance_after: z.number().int().meta({
          deprecated: true,
          description: '**Obsoleto** (#1632): acompanha `points_after`; use ele.',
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

/** Recursos que o responsável autoriza um a um no fluxo da Galaxie (#1108). */
export const GUARDIAN_FEATURES = ['read', 'predict', 'earnPoints', 'ranking'] as const;
export const GUARDIAN_REQUEST_STATUSES = ['pending', 'granted', 'denied', 'expired'] as const;

/** `POST /v1/fans/me/guardian-consent` (#1108): o adolescente pede a autorização do responsável. */
export const GuardianConsentRequestBody = z
  .strictObject({
    guardianEmail: z.string().trim().min(6).max(254).meta({
      description: 'E-mail do responsável legal. Nunca é gravado em claro.',
      example: 'mae@exemplo.com',
    }),
    minorVoice: z
      .strictObject({
        wants: z.enum(['yes', 'unsure']).meta({ description: 'O adolescente quer participar.' }),
        note: z.string().trim().max(500).nullable().optional(),
      })
      .optional()
      .meta({
        description:
          'O que o adolescente diz, com as próprias palavras. Obrigatório onde a ficha do país pede para ouvir o ' +
          'menor (Colômbia e demais da América Latina); fica só na prova.',
      }),
  })
  .meta({ id: 'GuardianConsentRequestBody' });
export type GuardianConsentRequestBody = z.infer<typeof GuardianConsentRequestBody>;

const GuardianRequestItem = z.object({
  request_id: z.uuid(),
  status: z.enum(GUARDIAN_REQUEST_STATUSES).meta({
    description:
      '`pending` até o responsável decidir; `granted` = autorizado; `denied` = negado (novo pedido só depois de ' +
      '30 dias); `expired` = o link venceu (7 dias) ou foi trocado por um pedido mais novo.',
  }),
  expires_at: z.iso.datetime(),
  decided_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
});

export const GuardianConsentRequestResponse = z
  .object({ data: GuardianRequestItem })
  .meta({ id: 'GuardianConsentRequestResponse' });
export type GuardianConsentRequestResponse = z.infer<typeof GuardianConsentRequestResponse>;

export const GuardianConsentLatest = z
  .object({ data: GuardianRequestItem.nullable() })
  .meta({ id: 'GuardianConsentLatest' });
export type GuardianConsentLatest = z.infer<typeof GuardianConsentLatest>;

const GuardianToken = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .meta({
    description: 'Segredo do link enviado ao responsável (vai no fragmento da URL, nunca no caminho).',
  });

/** `POST /v1/guardian-consent/view` (#1108): a página do responsável lê o pedido. */
export const GuardianConsentViewBody = z
  .strictObject({ token: GuardianToken })
  .meta({ id: 'GuardianConsentViewBody' });
export type GuardianConsentViewBody = z.infer<typeof GuardianConsentViewBody>;

export const GuardianConsentView = z
  .object({
    data: z.object({
      client: z.string().meta({ description: 'Nome do cliente que pede.' }),
      country: z.string().length(2),
      locale: z.string(),
      method: z.enum(['self_declared', 'estimated']).meta({
        description:
          'Como o responsável confirma a maioridade: declaração, ou estimativa facial onde a ficha do país pede.',
      }),
      verification: z.enum(['not_needed', 'required', 'done', 'unavailable']).meta({
        description:
          'Estimativa de idade do responsável onde `method` é `estimated`: `required` (falta fazer), `done` ' +
          '(aprovada, já pode autorizar), `unavailable` (o cliente não tem o módulo `age_verification` ou o ' +
          'provedor não está configurado: só dá para negar). `not_needed` onde basta a declaração.',
      }),
      features: z.array(z.enum(GUARDIAN_FEATURES)),
      text_version: z.string(),
      expires_at: z.iso.datetime(),
      status: z.enum(['pending', 'granted']).meta({
        description:
          '`pending`: falta decidir. `granted`: o responsável já autorizou e a autorização vale; o mesmo link ' +
          'serve para revogar (#1112), sem prazo.',
      }),
      granted: z
        .object({ at: z.iso.datetime(), features: z.array(z.enum(GUARDIAN_FEATURES)) })
        .nullable()
        .meta({ description: 'A autorização em vigor, quando `status` é `granted`.' }),
    }),
  })
  .meta({ id: 'GuardianConsentView' });
export type GuardianConsentView = z.infer<typeof GuardianConsentView>;

/** `POST /v1/guardian-consent/verify` (#1108): abre a estimativa de idade do responsável. */
export const GuardianConsentVerifyBody = z
  .strictObject({
    token: GuardianToken,
    consent: AgeVerificationStartBody.shape.consent.meta({
      description:
        'Consentimento biométrico do responsável, colhido pela página antes de abrir a estimativa.',
    }),
  })
  .meta({ id: 'GuardianConsentVerifyBody' });
export type GuardianConsentVerifyBody = z.infer<typeof GuardianConsentVerifyBody>;

export const GuardianConsentVerifyStart = z
  .object({
    data: z.object({
      url: z.url().meta({ description: 'Tela do provedor; ao terminar, o responsável volta à página.' }),
      expires_at: z.iso.datetime(),
    }),
  })
  .meta({ id: 'GuardianConsentVerifyStart' });
export type GuardianConsentVerifyStart = z.infer<typeof GuardianConsentVerifyStart>;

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
          text_version: z.string().meta({ description: 'Versão do texto que o responsável leu.' }),
          features: z.array(z.enum(GUARDIAN_FEATURES)),
          method: z.enum(['self_declared', 'estimated']).meta({
            description:
              'Como a maioridade do responsável foi confirmada: declaração ou estimativa de idade.',
          }),
          method_provider: z.string().nullable(),
          age_confirmed_at: z.iso.datetime().nullable().meta({
            description:
              'Quando a estimativa aprovou a maioridade do responsável (só onde `method` é `estimated`).',
          }),
          minor_voice: z
            .object({ wants: z.enum(['yes', 'unsure']), note: z.string().nullable() })
            .nullable()
            .meta({ description: 'O que o adolescente disse, onde a ficha do país pede para ouvi-lo.' }),
          requested_at: z.iso.datetime(),
          granted_at: z.iso.datetime(),
          revoked: z.object({ at: z.iso.datetime(), by: z.enum(['guardian', 'client', 'fan']) }).nullable(),
          active: z.boolean().meta({
            description:
              'Se é a autorização em vigor no Perfil. Revogada, substituída ou derrubada pela troca de país: `false`.',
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
        description: 'Declara ser o responsável legal e maior de idade (obrigatório para autorizar).',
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
      summary: 'Pede a autorização do responsável',
      description:
        'Fluxo hospedado da Galaxie (#1108), para quem não tem o próprio. O adolescente informa o e-mail do ' +
        'responsável; a Galaxie manda um link de uso único (7 dias) e guarda só um HMAC do e-mail. Quem tem fluxo ' +
        'próprio continua mandando `guardian.status` no token. Um pedido aberto por Perfil: o novo invalida o ' +
        'anterior.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(GuardianConsentRequestBody) },
      responses: {
        '201': {
          description: 'Pedido aberto e e-mail enviado',
          content: json(GuardianConsentRequestResponse),
        },
        '400': problem('Campo inválido, e-mail inválido ou falta a manifestação do menor (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido ou vencido (INVALID_KEY)'),
        '403': problem('A faixa não precisa ou não pode pedir autorização (FAN_AGE_RESTRICTED)'),
        '409': problem('Já autorizado, ou negado há menos de 30 dias (CONFLICT)'),
        '429': problem('Limite de pedidos do Perfil, do contato ou do cliente (RATE_LIMITED)'),
        '503': problem('E-mail ou chave do contato não configurados (DEGRADED)'),
      },
    },
    get: {
      summary: 'Último pedido de autorização do torcedor',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'OK (`data` null sem pedido)', content: json(GuardianConsentLatest) },
        '401': problem('Token ausente, inválido ou vencido (INVALID_KEY)'),
      },
    },
    delete: {
      summary: 'O torcedor revoga a autorização do responsável',
      description:
        'Revoga a autorização dada pelo fluxo da Galaxie (#1112). Só tira acesso: o Perfil volta a pedir a ' +
        'autorização onde a ficha do país exige. A revogação fica registrada como prova.',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'Revogada', content: json(GuardianConsentRevoked) },
        '401': problem('Token ausente, inválido ou vencido (INVALID_KEY)'),
        '404': problem('Sem autorização da Galaxie em vigor (NOT_FOUND)'),
      },
    },
  },
  '/v1/guardian-consent/view': {
    post: {
      summary: 'Página do responsável: lê o pedido',
      description:
        'Sem chave: o segredo do link é a autorização. Link desconhecido, usado ou vencido dá 404, sem dizer qual.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentViewBody) },
      responses: {
        '200': { description: 'OK', content: json(GuardianConsentView) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '404': problem('Link inválido, já usado ou vencido (NOT_FOUND)'),
        '429': problem('Limite por IP (RATE_LIMITED)'),
      },
    },
  },
  '/v1/guardian-consent/verify': {
    post: {
      summary: 'Página do responsável: abre a estimativa de idade',
      description:
        'Onde a ficha do país pede estimativa de idade do responsável (Brasil). Cobrada do cliente no módulo ' +
        '`age_verification`, como as outras verificações; até 3 por pedido. A decisão chega pelo webhook do ' +
        'provedor e libera a autorização no mesmo link. Nada de imagem ou documento fica guardado.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentVerifyBody) },
      responses: {
        '201': { description: 'Estimativa aberta', content: json(GuardianConsentVerifyStart) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '403': problem('Cliente sem o módulo `age_verification` (MODULE_NOT_IN_PLAN)'),
        '404': problem('Link inválido, já usado ou vencido (NOT_FOUND)'),
        '409': problem('Este pedido não precisa de estimativa, ou ela já foi aprovada (CONFLICT)'),
        '429': problem('Limite por IP ou de estimativas do pedido (RATE_LIMITED)'),
        '503': problem('Provedor não configurado ou fora do ar (DEGRADED)'),
      },
    },
  },
  '/v1/fans/{externalAccountId}/profiles/{externalProfileId}/guardian-consent': {
    get: {
      summary: 'Prova da autorização do responsável (servidor do cliente)',
      description:
        'Chave secreta. As autorizações dadas pelo fluxo da Galaxie (#1108) com a versão do texto, os recursos, ' +
        'como a maioridade do responsável foi confirmada e a revogação, e as negativas (#1112). Para atender o ' +
        'titular, o responsável ou a autoridade. Nunca traz o e-mail do responsável.',
      tags: [TAG],
      security: [{ galaxieKey: [] }],
      requestParams: { path: FanProfileParams },
      responses: {
        '200': { description: 'OK', content: json(GuardianConsentProof) },
        '401': problem('Chave ausente, inválida ou publicável (INVALID_KEY)'),
        '404': problem('Perfil não encontrado (NOT_FOUND)'),
      },
    },
  },
  '/v1/guardian-consent/revoke': {
    post: {
      summary: 'Página do responsável: revoga a autorização',
      description:
        'O mesmo link do e-mail, enquanto a autorização vale (#1112). O Perfil volta a precisar da autorização e ' +
        'perde o que ela liberava em segundos. A revogação fica registrada como prova.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentRevokeBody) },
      responses: {
        '200': { description: 'Revogada', content: json(GuardianConsentRevoked) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '404': problem('Link inválido ou autorização que já não vale (NOT_FOUND)'),
        '429': problem('Limite por IP (RATE_LIMITED)'),
      },
    },
  },
  '/v1/guardian-consent/decide': {
    post: {
      summary: 'Página do responsável: autoriza ou nega',
      description:
        'Autorizar exige declarar ser o responsável legal e maior de idade, marcar ao menos `read` e confirmar a ' +
        'versão do texto mostrado. Onde a ficha pede estimativa de idade do responsável, a autorização passa por ela.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentDecideBody) },
      responses: {
        '200': { description: 'Decisão gravada', content: json(GuardianConsentDecision) },
        '400': problem('Campo inválido, sem declaração ou sem `read` (INVALID_PARAMS)'),
        '404': problem('Link inválido, já usado ou vencido (NOT_FOUND)'),
        '409': problem('O texto mudou, ou falta a estimativa de idade do responsável (CONFLICT)'),
        '429': problem('Limite por IP (RATE_LIMITED)'),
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
