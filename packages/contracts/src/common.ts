import 'zod-openapi';
import * as z from 'zod';

/** Versão estável da API canônica. */
export const API_VERSION = 'v1' as const;

/**
 * Locales suportados pela API (docs/05 §1): os 8 mercados com conteúdo próprio e `en` — nomes, fases e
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
  /** Chave publicável usada de uma origem fora de `allowed_origins` (ou sem Origin/Referer). */
  'ORIGIN_NOT_ALLOWED',
  /** Chave publicável em rota que ela não alcança (escrita, conta, admin, SSE, espelho). */
  'PUBLISHABLE_KEY_NOT_ALLOWED',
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
  .meta({ id: 'Problem', description: 'Erro RFC 9457 (application/problem+json)' });
export type Problem = z.infer<typeof Problem>;

/**
 * Nome IANA aceito pelo Intl. Offsets fixos (`+01`, `+0100`, `-03:00`) ficam de fora: não são nomes IANA e o Intl
 * aceita milhares de grafias deles. A API guarda um formatador por fuso, e cada um retém memória do ICU.
 */
const isTimeZone = (tz: string) => {
  if (/^[+-]/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Parâmetros aceitos por todas as rotas /v1. */
export const LocaleQuery = z.object({
  locale: z
    .enum(SUPPORTED_LOCALES)
    .optional()
    .meta({ description: 'Locale da resposta (tem precedência sobre Accept-Language).', example: 'es-AR' }),
  tz: z.string().refine(isTimeZone, 'fuso horário IANA inválido').optional().meta({
    description: 'Fuso IANA para datas/horas da resposta (padrão UTC).',
    example: 'America/Sao_Paulo',
  }),
});
export type LocaleQuery = z.infer<typeof LocaleQuery>;

export const PaginationQuery = z.object({
  cursor: z.string().max(512).optional().meta({ description: 'Cursor opaco devolvido em `next_cursor`.' }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(200)
    .default(50)
    .meta({ description: 'Itens por página (1–200).' }),
});

/** Lista paginada por cursor: `{ data, next_cursor }`. */
export const page = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    next_cursor: z.string().nullable().meta({ description: 'null quando não há mais páginas.' }),
  });

/** Lista completa (sem paginação). */
export const list = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item) });

export const AssetUrl = z
  .url()
  .nullable()
  .meta({ description: 'URL no nosso storage quando o asset já foi espelhado; senão, a URL de origem.' });

export const LogoSource = z.enum(['provider', 'acervo', 'commons']).nullable().meta({
  id: 'LogoSource',
  description:
    'De onde vem o `logo`: `provider` = o fornecedor de dados; `acervo` = acervo customizado de logos em alta (ligado pela operação); `commons` = arquivo de licença livre da Wikimedia Commons, quando o fornecedor não tem logo (crédito em `logo_credit`). null quando não há logo.',
});
export type LogoSource = z.infer<typeof LogoSource>;

export const LogoFormats = z
  .object({
    svg: z.url().nullable().meta({ description: 'Vetor (SVG estático, sem script).' }),
    png: z.url().nullable().meta({ description: 'O maior PNG do escudo, com transparência.' }),
    webp: z.url().nullable().meta({ description: 'O maior WebP do escudo, com transparência.' }),
  })
  .nullable()
  .meta({
    id: 'LogoFormats',
    description:
      'O mesmo escudo em SVG, PNG e WebP, quando o `logo` vem do acervo (`logo_source` = `acervo`). Cada formato ausente vem null; null inteiro nos logos do fornecedor e da Commons, que têm um formato só (o de `logo`).',
    example: {
      svg: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.52ee37d4a3a9.svg',
      png: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.8915da654980.png',
      webp: 'https://assets.galaxiesports.com/acervo/football/teams/01a15fc2-0000-7000-8000-000000000000.2ca1ab29158a.webp',
    },
  });
export type LogoFormats = z.infer<typeof LogoFormats>;

const SizedLogo = z
  .object({
    png: z.url().nullable().meta({ description: 'PNG quadrado, com transparência.' }),
    webp: z.url().nullable().meta({ description: 'WebP quadrado, com transparência.' }),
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
      'O escudo do acervo em PNG e WebP nos tamanhos fixos 64, 128, 256 e 512 px (quadrado, o logo encaixado sem corte, sobra transparente). Todo tamanho tem de fato o lado anunciado: o 512 é o `png`/`webp` de `logo_formats` quando ele já tem 512×512, senão um arquivo gerado nesse tamanho; escudo original menor que um tamanho não é ampliado e esse tamanho vem null. Tamanho ausente vem null; null inteiro fora do acervo (`logo_source` diferente de `acervo`).',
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
    page_url: z.url().meta({ description: 'Página do arquivo na Commons (autor, licença e histórico).' }),
    author: z.string().nullable(),
    license: z.string().meta({ example: 'Public domain' }),
    license_url: z.url().nullable(),
    attribution_required: z.boolean().meta({
      description: 'A licença exige o crédito junto do logo (CC BY, CC BY-SA); domínio público não exige.',
    }),
    attribution: z
      .string()
      .nullable()
      .meta({
        description:
          'Atribuição pedida pelo autor (campo `Attribution` da Commons, sem HTML), quando o arquivo pede: é a linha ' +
          'que a licença manda exibir, e o `text` já a usa. null quando não há.',
        example: 'Fulano / Exemplo FC',
      }),
    text: z.string().meta({
      description:
        'Atribuição pronta para exibir (ou para o `title` do logo, quando não é exigida): com `attribution`, ' +
        '"Logo: <attribution> · <licença>"; sem ela, autor, Wikimedia Commons e licença.',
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
    'Nome de exibição no idioma da resposta: o rótulo da base semântica (ou o nome curto curado) quando o time tem perfil; senão o nome do fornecedor, com os acentos corrigidos por uma lista fixa nos países de língua portuguesa e espanhola.',
  example: 'São Paulo',
});

/** Nome do time como o fornecedor manda, sem a curadoria nem o corretor de acentos. */
export const ProviderName = z
  .string()
  .optional()
  .meta({ description: 'Nome do time como o fornecedor manda (sem curadoria).', example: 'Sao Paulo' });
