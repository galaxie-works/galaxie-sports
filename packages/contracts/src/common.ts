import 'zod-openapi';
import * as z from 'zod';

/** Versão estável da API canônica. */
export const API_VERSION = 'v1' as const;

/**
 * Locales suportados pela API (docs/05 §1): os 8 mercados com conteúdo próprio, o `es` neutro e `en` — nomes, fases e
 * rótulos fixos em inglês; texto livre (gritos, fatos) sai no idioma do clube; o cenário e o resumo de IA
 * também são gerados em inglês.
 */
export const SUPPORTED_LOCALES = [
  'pt-BR',
  'es-AR',
  'es-MX',
  'es-CO',
  'es-CL',
  'es-PE',
  'es-UY',
  'es-EC',
  // espanhol neutro (tú), sem mercado: quem pede `es` sem país (#2881)
  'es',
  'en',
] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/**
 * Locale usado quando o cliente não informa `?locale` nem `Accept-Language` compatível e nem a chave nem o tenant têm
 * idioma padrão próprio (#1445).
 */
export const DEFAULT_LOCALE: SupportedLocale = 'pt-BR';

export function isSupportedLocale(value: string): value is SupportedLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Códigos de erro (docs/05 §6). */
export const ERROR_CODES = [
  'INVALID_PARAMS',
  'INVALID_KEY',
  // estado do tenant (plataforma comercial F3, doc 02 §Máquina de estados): a chave existe e é válida, mas o tenant não
  // tem acesso agora; `TRIAL_EXPIRED` e `SUBSCRIPTION_SUSPENDED` trazem `upgrade_url`
  /** Cadastro ainda em provisionamento ou na fila de revisão da equipe (401). */
  'TENANT_PENDING_REVIEW',
  /** Cadastro recusado pela equipe (401). */
  'TENANT_REJECTED',
  /** O trial acabou sem contratação (401, com `upgrade_url`). */
  'TRIAL_EXPIRED',
  /** Assinatura suspensa por falta de pagamento ou pela equipe (402, com `upgrade_url`). */
  'SUBSCRIPTION_SUSPENDED',
  /** Conta cancelada: os dados ficam guardados pelo prazo de retenção, as chaves não autenticam (401). */
  'TENANT_CANCELLED',
  'MODULE_NOT_IN_PLAN',
  'MARKET_NOT_IN_PLAN',
  'COMPETITION_NOT_IN_PLAN',
  /** Chave publicável usada de uma origem fora de `allowed_origins` (ou sem Origin/Referer). */
  'ORIGIN_NOT_ALLOWED',
  /** Chave publicável em rota que ela não alcança (escrita, conta, admin, SSE, espelho). */
  'PUBLISHABLE_KEY_NOT_ALLOWED',
  /** Chave secreta de teste numa escrita de configuração que vale em produção (lista de canais, IDs externos, chat). */
  'LIVE_KEY_REQUIRED',
  'NOT_FOUND',
  /** A faixa etária do Perfil do torcedor não permite a ação (ex.: `13_17` escrevendo, `under13` em rota social). */
  'FAN_AGE_RESTRICTED',
  'CONFLICT',
  'RATE_LIMITED',
  /** Cota diária do plano passou de 110% (volta na virada do dia UTC). */
  'QUOTA_EXCEEDED',
  'DEGRADED',
  /** Stack em atualização (deploy ou reinício): resposta do serviço de manutenção, não da API. */
  'MAINTENANCE',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Motivos de recusa do portão de idade (#1106), na ordem em que ele confere. */
export const AGE_GATE_DENIAL_REASONS = [
  'no_policy',
  'under_min_age',
  'adult_only',
  'frozen',
  'guardian_consent',
  'guardian_link',
  'age_assurance',
  'not_in_country',
  'daily_limit',
] as const;
/** O que o cliente pode fazer para liberar: comprovar a idade, pedir a autorização ou vincular a conta. */
export const AGE_GATE_NEXT_STEPS = ['verify_age', 'guardian_consent', 'guardian_link'] as const;

/** Erro no formato RFC 9457 (`application/problem+json`). */
export const Problem = z
  .object({
    type: z.string().meta({ example: 'https://docs.galaxiesports.com/errors/invalid-key' }),
    title: z.string().meta({ example: 'Missing or invalid API key' }),
    status: z.number().int(),
    code: z.enum(ERROR_CODES),
    detail: z.string().optional(),
    instance: z.string().optional(),
    /** Detalhes de validação (INVALID_PARAMS). */
    errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    /** Recusa do portão de idade (FAN_AGE_RESTRICTED, #1106): o motivo e o que o cliente pode fazer para liberar. */
    age_gate: z
      .object({
        reason: z.enum(AGE_GATE_DENIAL_REASONS),
        next: z.enum(AGE_GATE_NEXT_STEPS).optional(),
      })
      .optional(),
    /** MODULE_NOT_IN_PLAN: onde o cliente contrata o módulo que falta (plataforma comercial, #1137). */
    upgrade_url: z.string().meta({ example: 'https://example.com/console/plans?module=odds' }).optional(),
  })
  .meta({ id: 'Problem', description: 'RFC 9457 error (application/problem+json)' });
export type Problem = z.infer<typeof Problem>;

/**
 * Fusos já aceitos neste processo. Criar um Intl.DateTimeFormat custa caro e roda em toda requisição com `tz`
 * (no pico, ~8% da CPU da API na lista ao vivo, #1832). Só os válidos entram (o IANA tem uns 600 nomes), com
 * teto para a memória não crescer.
 */
const validTimeZones = new Set<string>();
const VALID_TIME_ZONES_MAX = 2_000;

/**
 * Nome IANA aceito pelo Intl. Offsets fixos (`+01`, `+0100`, `-03:00`) ficam de fora: não são nomes IANA e o Intl
 * aceita milhares de grafias deles. A API guarda um formatador por fuso, e cada um retém memória do ICU.
 */
const isTimeZone = (tz: string) => {
  if (validTimeZones.has(tz)) return true;
  if (/^[+-]/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    return false;
  }
  if (validTimeZones.size < VALID_TIME_ZONES_MAX) validTimeZones.add(tz);
  return true;
};

/** Parâmetros aceitos por todas as rotas /v1. */
export const LocaleQuery = z.object({
  locale: z
    .enum(SUPPORTED_LOCALES)
    .optional()
    .meta({ description: 'Response locale (takes precedence over Accept-Language).', example: 'es-AR' }),
  tz: z.string().refine(isTimeZone, 'invalid IANA time zone').optional().meta({
    description: 'IANA time zone for dates/times in the response (default UTC).',
    example: 'America/Sao_Paulo',
  }),
});
export type LocaleQuery = z.infer<typeof LocaleQuery>;

export const PaginationQuery = z.object({
  cursor: z.string().max(512).optional().meta({ description: 'Opaque cursor returned in `next_cursor`.' }),
  limit: z.coerce.number().int().min(1).max(200).default(50).meta({ description: 'Items per page (1–200).' }),
});

/** Lista paginada por cursor: `{ data, next_cursor }`. */
export const page = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    next_cursor: z.string().nullable().meta({ description: 'null when there are no more pages.' }),
  });

/** Lista completa (sem paginação). */
export const list = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item) });

export const AssetUrl = z
  .url()
  .nullable()
  .meta({ description: 'URL in our storage when the asset has been mirrored; otherwise, the original URL.' });

export const LogoSource = z
  .enum(['provider', 'acervo', 'commons'])
  .nullable()
  .meta({
    id: 'LogoSource',
    description:
      'Where the `logo` comes from: `provider` = the data source; `acervo` = custom collection of ' +
      'high-resolution logos (enabled by our team); `commons` = freely licensed file from Wikimedia ' +
      'Commons, when the data source has no logo (credit in `logo_credit`). null when there is no logo.',
  });
export type LogoSource = z.infer<typeof LogoSource>;

export const LogoFormats = z
  .object({
    svg: z.url().nullable().meta({ description: 'Vector (static SVG, no script).' }),
    png: z.url().nullable().meta({ description: 'The largest PNG of the crest, with transparency.' }),
    webp: z.url().nullable().meta({ description: 'The largest WebP of the crest, with transparency.' }),
  })
  .nullable()
  .meta({
    id: 'LogoFormats',
    description:
      'The same crest in SVG, PNG and WebP, when the `logo` comes from the collection (`logo_source` = ' +
      '`acervo`). Each missing format is null; the whole object is null for data source and Commons ' +
      'logos, which have a single format (the one in `logo`).',
    example: {
      svg: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.52ee37d4a3a9.svg',
      png: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.8915da654980.png',
      webp: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.2ca1ab29158a.webp',
    },
  });
export type LogoFormats = z.infer<typeof LogoFormats>;

const SizedLogo = z
  .object({
    png: z.url().nullable().meta({ description: 'Square PNG, with transparency.' }),
    webp: z.url().nullable().meta({ description: 'Square WebP, with transparency.' }),
  })
  .meta({ id: 'SizedLogo' });

export const LogoSizes = z
  .object({
    '64': SizedLogo.nullable(),
    '128': SizedLogo.nullable(),
    '256': SizedLogo.nullable(),
    '512': SizedLogo.nullable(),
  })
  .nullable()
  .meta({
    id: 'LogoSizes',
    description:
      'The collection crest in PNG and WebP at the fixed sizes 64, 128, 256 and 512 px (square, the ' +
      'logo fitted without cropping, with transparent padding). Every size really has the advertised ' +
      'side: 512 is the `png`/`webp` from `logo_formats` when it is already 512×512, otherwise a file ' +
      'generated at that size; an original crest smaller than a size is not upscaled and that size is ' +
      'null. A missing size is null; the whole object is null outside the collection (`logo_source` ' +
      'other than `acervo`).',
    example: {
      '64': {
        png: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.1f0c55e3b2a1.png',
        webp: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.7d2e90ab4c11.webp',
      },
      '128': null,
      '256': null,
      '512': {
        png: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.8915da654980.png',
        webp: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.2ca1ab29158a.webp',
      },
    },
  });
export type LogoSizes = z.infer<typeof LogoSizes>;

/** Crédito de um logo vindo da Wikimedia Commons (arquivo de licença livre): plataformas e competições. */
export const LogoCredit = z
  .object({
    source: z.literal('Wikimedia Commons'),
    title: z.string().meta({ example: 'File:Logo de exemplo.svg' }),
    page_url: z.url().meta({ description: 'File page on Commons (author, license and history).' }),
    author: z.string().nullable(),
    license: z.string().meta({ example: 'Public domain' }),
    license_url: z.url().nullable(),
    attribution_required: z.boolean().meta({
      description:
        'The license requires credit alongside the logo (CC BY, CC BY-SA); public domain does not.',
    }),
    attribution: z
      .string()
      .nullable()
      .meta({
        description:
          'Attribution requested by the author (Commons `Attribution` field, without HTML), when the ' +
          'file asks for it: this is the line the license requires you to display, and `text` already ' +
          'uses it. null when there is none.',
        example: 'Fulano / Exemplo FC',
      }),
    text: z.string().meta({
      description:
        "Attribution ready to display (or for the logo's `title`, when it is not required): with " +
        '`attribution`, "Logo: <attribution> · <license>"; without it, author, Wikimedia Commons and ' +
        'license.',
      example: 'Logo: Wikimedia Commons · Public domain',
    }),
  })
  .meta({ id: 'LogoCredit' });
export type LogoCredit = z.infer<typeof LogoCredit>;

export const CountryRef = z
  .object({ code: z.string().meta({ example: 'BR' }), name: z.string().meta({ example: 'Brasil' }) })
  .meta({ id: 'CountryRef' });

/** Nome de exibição de um time no idioma da resposta (mesma regra em todas as rotas). */
export const TeamDisplayName = z.string().meta({
  description:
    'Display name in the response language: the semantic database label (or the curated short name) ' +
    "when the team has a profile; otherwise the data source's name, with accents fixed from a fixed " +
    'list in Portuguese- and Spanish-speaking countries.',
  example: 'São Paulo',
});

/** Nome do time como o fornecedor manda, sem a curadoria nem o corretor de acentos. */
export const ProviderName = z
  .string()
  .optional()
  .meta({ description: 'Team name as sent by the data source (not curated).', example: 'Sao Paulo' });
