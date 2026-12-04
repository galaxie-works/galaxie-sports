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
  .meta({ description: 'País do torcedor, ISO 3166-1 alfa-2.', example: 'BR' });

const Locale = z
  .string()
  .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
  .meta({ description: 'Idioma (BCP 47 curto).', example: 'pt-BR' });

const Nickname = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .refine(
    (s) => ![...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127),
    'sem caracteres de controle',
  )
  .meta({ description: 'Apelido mostrado aos outros torcedores.', example: 'Tricolor_77' });

const HttpsUrl = z
  .url()
  .max(500)
  .refine((s) => s.startsWith('https://'), 'só https')
  .meta({ description: 'Avatar em https.' });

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
      description: 'Id da Conta no seu sistema (o Titular). Nunca e-mail ou documento.',
      example: 'acc_8f2c1d',
    }),
    externalProfileId: ExternalId.meta({
      description: 'Id do Perfil no seu sistema. Uma Conta pode ter vários Perfis.',
      example: 'prof_3a9b',
    }),
    nickname: Nickname,
    avatarUrl: HttpsUrl.optional(),
    ageBand: z.enum(FAN_TOKEN_AGE_BANDS).meta({
      description:
        'Faixa etária do Perfil, informada pela sua plataforma (nunca a data de nascimento). `under13` recebe ' +
        'token, mas toda rota social responde 403; de `13` a `16_17` lê e palpita, não escreve nem resgata; ' +
        '`18plus` tudo, conforme a ficha do país. `13_17` (faixa antiga) ainda é aceito e vale como `13`.',
    }),
    ageAssurance: z
      .strictObject({
        method: z.enum(FAN_AGE_ASSURANCE_METHODS).meta({
          description: '`self` = declarada; `estimated` = estimativa de idade; `verified` = verificação.',
        }),
        at: z
          .union([z.iso.date(), z.iso.datetime({ offset: true })])
          // comprovação no futuro não existe (um dia de folga para fuso e relógio)
          .refine((v) => Date.parse(v) <= Date.now() + 86_400_000, 'data no futuro')
          .meta({ description: 'Quando a idade foi comprovada (ISO 8601).', example: '2026-11-01' }),
        provider: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(/^[\w .:-]+$/, 'use só letras, números, espaço e . _ : -')
          // `galaxie:` é o prefixo da verificação feita pela Galaxie (#1109): o cliente não se passa por ela
          .refine((v) => !v.toLowerCase().startsWith('galaxie:'), 'prefixo reservado: galaxie:')
          .optional()
          .meta({ description: 'Quem estimou ou verificou. Nunca o documento nem a foto.' }),
      })
      .optional()
      .meta({ description: 'Como a idade foi comprovada. Sem o bloco, vale `self`.' }),
    guardian: z
      .strictObject({
        status: z.enum(FAN_GUARDIAN_STATUSES),
        consentId: ExternalId.optional().meta({
          description:
            'Id da autorização guardada no Galaxie. Sem ele, a prova da autorização fica com você (contrato).',
        }),
        linkedAccount: z
          .boolean()
          .optional()
          .meta({ description: 'A conta do menor está vinculada à do responsável no seu sistema.' }),
      })
      .optional()
      .meta({ description: 'Autorização do responsável legal. Sem o bloco, `none`.' }),
    country: Country,
    locale: Locale,
    holderAdult: z.enum(['yes', 'no', 'unknown']).default('unknown').meta({
      description:
        'O Titular da Conta é adulto? Sem `yes`, o Prêmio de um Perfil desta Conta fica pendente com você.',
    }),
    surface: z.enum(['web', 'store_app']).default('web').meta({
      description: '`store_app` = app de loja (Apple ou Google), onde bloquear torcedor é obrigatório.',
    }),
    favoriteTeamId: z.uuid().optional().meta({ description: 'Time do coração (id do Galaxie).' }),
    favoritePersonId: z
      .uuid()
      .optional()
      .meta({ description: 'Piloto ou lutador do coração (id do Galaxie do participante).' }),
    timeZone: FanTimeZone.optional().meta({
      description:
        'Fuso IANA do torcedor (ex.: `America/Mexico_City`). Sem ele, a hora local e o dia da semana das Conquistas ' +
        'usam o fuso do programa do país; com ele, o do torcedor (aproximação: o fuso de agora vale para jogos antigos).',
    }),
  })
  .meta({ id: 'FanTokenBody' });
export type FanTokenBody = z.infer<typeof FanTokenBody>;

export const FanTokenResponse = z
  .object({
    data: z.object({
      token: z.string().meta({
        description:
          'Vai em `Authorization: Bearer` nas rotas do torcedor. Não guarde: peça outro ao vencer.',
        example: 'gft_eyJ2IjoxLCJraWQiOi….Zm9v',
      }),
      expires_at: z.iso.datetime(),
      expires_in: z.number().int().meta({ example: 900 }),
      profile_id: z.uuid().meta({ description: 'Id do Perfil no Galaxie.' }),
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
            'Foto na moderação de imagem: `pending` (em análise), `visible` (liberada) ou `held` (fora do ar até a ' +
            'equipe decidir). Só o próprio torcedor vê a foto que não está `visible`. null = sem foto.',
        }),
      age_band: z.enum(FAN_AGE_BANDS_COARSE),
      age_band_detail: z
        .enum(FAN_AGE_BANDS_DETAIL)
        .nullable()
        .meta({ description: 'Faixa fina; null em Perfil gravado antes dela, só com a faixa larga.' }),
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
          'O que falta para o Perfil usar os recursos sociais no país dele: `blocked`, `needs_guardian`, ' +
          '`needs_verification`, `read_only` ou `can_write`.',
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
            'Proteções do padrão para menores de 18 (#1107), com o texto no idioma do torcedor; vazio para adulto.',
        }),
      capabilities: z.array(z.enum(['read', 'predict', 'write', 'redeem'])).meta({
        description:
          'O que a faixa permite, para o widget esconder o que o Perfil não pode usar. `redeem` é **obsoleto** (#1632): ' +
          'o resgate de Saldo saiu do produto e a API não devolve mais esse valor.',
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
          .meta({ description: 'País do programa (Pontos e Ranking são por cliente e país).' }),
        points: z.number().int().meta({ description: 'Pontos: só sobem; definem Nível e Ranking.' }),
        balance: z.number().int().meta({
          deprecated: true,
          description:
            '**Obsoleto** (#1632): o resgate saiu do produto e o Saldo só repete os Pontos. Use `points`; o campo sai numa versão futura.',
        }),
        level: z
          .object({
            level: z.number().int().positive(),
            min_points: z.number().int().nonnegative(),
            next_min_points: z.number().int().positive().nullable(),
          })
          .meta({
            description:
              'Nível pelo maior total de Pontos já alcançado (o estorno não tira Nível) e o mínimo do próximo ' +
              '(null no último).',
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
    description: 'País do programa. Padrão: o país do Perfil.',
    example: 'BR',
  }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.uuid().optional().meta({ description: 'Cursor: `next_before` da página anterior.' }),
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
    next_before: z.uuid().nullable().meta({ description: 'Cursor da próxima página; null na última.' }),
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
const TAG = 'Torcedor';
const fanAuth = [{ galaxieFanToken: [] }];

/** `POST /v1/fans/me/age-verification` (#1109): abre a verificação de idade feita pela Galaxie. */
export const AgeVerificationStartBody = z
  .strictObject({
    returnUrl: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .meta({ description: 'Para onde o torcedor volta ao terminar (https).' }),
    consent: z
      .strictObject({
        givenAt: z.iso
          .datetime({ offset: true })
          .refine((v) => Date.parse(v) <= Date.now() + 300_000, 'data no futuro')
          .meta({ description: 'Quando o torcedor aceitou o uso do rosto para estimar a idade.' }),
        textVersion: z
          .string()
          .trim()
          .min(1)
          .max(32)
          .regex(/^[\w.-]+$/)
          .meta({ description: 'Versão do texto de consentimento mostrado.', example: 'v1' }),
      })
      .meta({ description: 'Consentimento biométrico colhido pelo widget antes de abrir a verificação.' }),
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
      '`pending` até o fim; `approved` = adulto comprovado; `review` = em revisão manual do provedor; ' +
      '`declined`, `abandoned` e `expired` não comprovam nada.',
  }),
  method: z
    .enum(['estimated', 'verified'])
    .nullable()
    .meta({ description: '`estimated` pelo rosto; `verified` com documento. Só quando aprovada.' }),
  decided_at: z.string().nullable(),
  created_at: z.string(),
});

export const AgeVerificationStart = z
  .object({
    data: AgeVerificationItem.extend({
      url: z.url().meta({ description: 'Tela do provedor: abra num iframe ou redirecione o torcedor.' }),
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
        .object({
          at: z.iso.datetime(),
          features: z.array(z.enum(GUARDIAN_FEATURES)),
          authorized_features: z.array(z.enum(GUARDIAN_FEATURES)).meta({
            description:
              'O que o responsável autorizou no texto aceito. O painel liga e desliga só dentro disso; um recurso ' +
              'novo pede uma autorização nova.',
          }),
          daily_minutes: z.number().int().nullable().meta({
            description: 'Limite de uso por dia escolhido no painel (#1111), em minutos; null = sem limite.',
          }),
        })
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

/** `POST /v1/guardian-consent/settings` (#1111): o responsável ajusta recursos e limite diário no painel. */
export const GuardianConsentSettingsBody = z
  .strictObject({
    token: GuardianToken,
    features: z.array(z.enum(GUARDIAN_FEATURES)).min(1).max(GUARDIAN_FEATURES.length),
    dailyMinutes: z
      .union([z.literal(30), z.literal(60), z.literal(120), z.literal(180), z.literal(240), z.null()])
      .meta({
        description: 'Limite de uso por dia em minutos (30, 60, 120, 180 ou 240); null = sem limite.',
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
                'Os ajustes do responsável (#1111), do mais antigo ao mais novo: o primeiro é o da autorização ' +
                '(limite padrão), os seguintes vêm do painel. O último é o que vale.',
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
  '/v1/guardian-consent/settings': {
    post: {
      summary: 'Painel do responsável: ajusta recursos e limite diário',
      description:
        'O mesmo link do e-mail, enquanto a autorização vale (#1111). `read` fica sempre; os outros recursos ligam e ' +
        'desligam, e o limite diário vem com 2 horas. Vale em até 1 minuto em todos os módulos. Cada ajuste fica ' +
        'registrado junto da prova.',
      tags: [TAG],
      requestBody: { content: json(GuardianConsentSettingsBody) },
      responses: {
        '200': { description: 'Ajuste gravado', content: json(GuardianConsentSettings) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '404': problem('Link inválido ou autorização que já não vale (NOT_FOUND)'),
        '429': problem('Limite por IP (RATE_LIMITED)'),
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
      summary: 'Abre a verificação de idade',
      description:
        'Módulo `age_verification` (#1109), cobrado por verificação. A Galaxie estima a idade pelo rosto, com ' +
        'prova de vida, e pede o documento só na zona de dúvida. Devolve a URL da tela do provedor; a decisão ' +
        'chega depois e vira a comprovação do Perfil (`age_assurance`). Nada de imagem, documento ou data de ' +
        'nascimento fica guardado. `under13` recebe 403.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(AgeVerificationStartBody) },
      responses: {
        '201': { description: 'Verificação aberta', content: json(AgeVerificationStart) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido ou vencido (INVALID_KEY)'),
        '403': problem(
          'Módulo fora do plano (MODULE_NOT_IN_PLAN) ou faixa sem permissão (FAN_AGE_RESTRICTED)',
        ),
        '429': problem('Limite de verificações do dia (RATE_LIMITED)'),
        '503': problem('Provedor não configurado ou fora do ar (DEGRADED)'),
      },
    },
    get: {
      summary: 'Última verificação de idade do torcedor',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'OK (`data` null sem verificação)', content: json(AgeVerificationLatest) },
        '401': problem('Token ausente, inválido ou vencido (INVALID_KEY)'),
        '403': problem('Módulo fora do plano (MODULE_NOT_IN_PLAN)'),
      },
    },
  },
  '/v1/fans/tokens': {
    post: {
      summary: 'Token do torcedor',
      description:
        'Chamado pelo seu servidor, com a chave secreta. Cria ou atualiza a Conta e o Perfil e devolve um token de ' +
        '15 minutos para o widget ou app. Exige um módulo de engajamento no plano. A chave publicável nunca emite ' +
        'token. Campos fora da lista são recusados (400).',
      tags: [TAG],
      requestBody: { content: json(FanTokenBody) },
      responses: {
        '201': { description: 'Token emitido', content: json(FanTokenResponse) },
        '400': problem('Campo inválido ou desconhecido (INVALID_PARAMS)'),
        '401': problem('Chave ausente ou inválida (INVALID_KEY)'),
        '403': problem('Nenhum módulo de engajamento no plano (MODULE_NOT_IN_PLAN) ou chave publicável'),
        '429': problem('Limite do tenant atingido (RATE_LIMITED)'),
        '503': problem('Tokens do torcedor não configurados (DEGRADED)'),
      },
    },
  },
  '/v1/fans/me': {
    get: {
      summary: 'Perfil do torcedor do token',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'OK', content: json(FanMe) },
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '429': problem('Limite atingido (RATE_LIMITED)'),
      },
    },
    patch: {
      summary: 'Muda a visibilidade e o time do coração',
      description:
        'Apelido e avatar vêm do seu servidor, no pedido do token. `under13` recebe 403 (FAN_AGE_RESTRICTED); menor de 18 que tenta abrir a visibilidade também (`age_gate.reason = adult_only`), e o pedido inteiro é recusado.',
      tags: [TAG],
      security: fanAuth,
      requestBody: { content: json(FanMePatchBody) },
      responses: {
        '200': { description: 'OK', content: json(FanMe) },
        '400': problem('Campo inválido (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido ou vencido (INVALID_KEY)'),
        '403': problem('Faixa etária sem permissão (FAN_AGE_RESTRICTED)'),
        '429': problem('Limite atingido (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/me/wallet': {
    get: {
      summary: 'Carteira de pontos do torcedor',
      description:
        'Pontos e Saldo do Perfil do token, um item por país de programa. Pontos vêm de palpites, conquistas, ' +
        'presença, enquetes e trivia; compra nunca dá pontos. `under13` recebe 403 (FAN_AGE_RESTRICTED).',
      tags: [TAG],
      security: fanAuth,
      responses: {
        '200': { description: 'OK', content: json(FanWallet) },
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária sem permissão (FAN_AGE_RESTRICTED)'),
        '429': problem('Limite atingido (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/me/wallet/ledger': {
    get: {
      summary: 'Extrato de pontos do torcedor',
      description:
        'Lançamentos do programa, do mais novo para o mais antigo, com o valor depois de cada um. Estornos ' +
        '(`revert`) apontam o lançamento estornado. `redeem` só aparece em resgate antigo: o resgate saiu do produto (#1632).',
      tags: [TAG],
      security: fanAuth,
      requestParams: { query: FanLedgerQuery },
      responses: {
        '200': { description: 'OK', content: json(FanLedger) },
        '400': problem('Parâmetro inválido (INVALID_PARAMS)'),
        '401': problem('Token ausente, inválido, vencido ou de Perfil excluído (INVALID_KEY)'),
        '403': problem('Faixa etária sem permissão (FAN_AGE_RESTRICTED)'),
        '429': problem('Limite atingido (RATE_LIMITED)'),
      },
    },
  },
  '/v1/fans/{externalAccountId}/profiles/{externalProfileId}': {
    delete: {
      summary: 'Exclui o Perfil do torcedor',
      description:
        'Chamado pelo seu servidor, com a chave secreta, quando o torcedor pede a exclusão. Anonimiza o Perfil, ' +
        'invalida os tokens dele na hora e grava a exclusão para repetir depois de um restore. Repetir a chamada ' +
        'responde 204 de novo.',
      tags: [TAG],
      requestParams: { path: FanProfileParams },
      responses: {
        '204': { description: 'Excluído (ou já não existia)' },
        '401': problem('Chave ausente ou inválida (INVALID_KEY)'),
        '403': problem('Nenhum módulo de engajamento no plano (MODULE_NOT_IN_PLAN) ou chave publicável'),
        '429': problem('Limite do tenant atingido (RATE_LIMITED)'),
      },
    },
  },
};
