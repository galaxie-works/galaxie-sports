import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * App da Comunidade (#1029): o app das Comunidades do cliente, hospedado pela Galaxie com a marca dele. O servidor do
 * cliente configura o site (subdomínio, marca, URL de login) e, a cada login, troca os tokens `gft_` da Conta por um
 * código de uso único e manda o torcedor para `https://<site>/entrar?code=…`. O token nunca passa pela URL.
 */

/**
 * `return_to` seguro (#1806): um caminho do app, com uma barra só no começo, sem espaço, barra invertida, segmento
 * `.`/`..` nem `%2e`/`%2f`/`%5c`. O navegador normaliza `/.//x` e `/a/..//x` para `//x`, que sai do app.
 */
export function isCommunityAppPath(value: string): boolean {
  if (!/^\/(?!\/)[^\s\\]*$/.test(value)) return false;
  if (/%(?:2e|2f|5c)/i.test(value)) return false;
  const path = value.split(/[?#]/, 1)[0] ?? '';
  return !path.split('/').some((seg) => seg === '.' || seg === '..');
}

/**
 * Página de login do cliente: https; http só no `localhost`/`*.localhost` do desenvolvimento (#1808). Igual à
 * restrição `app_site_login_url_ck` do banco.
 */
export function isLoginUrl(value: string): boolean {
  return (
    value.startsWith('https://') || /^http:\/\/([a-z0-9-]+\.)*localhost(:[0-9]{1,5})?([/?#]|$)/.test(value)
  );
}

export const COMMUNITY_APP_LOCALES = ['pt-BR', 'es', 'en'] as const;

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'use a cor em hexadecimal, como #0B5FFF');

export const CommunityAppSiteBody = z
  .strictObject({
    slug: z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'use de 3 a 40 letras minúsculas, dígitos e hífen')
      .meta({
        description: 'App subdomain: `<slug>.community.galaxiesports.com`.',
        example: 'meuclube',
      }),
    brand_name: z.string().trim().min(1).max(60).meta({ example: 'Meu Clube' }),
    logo_url: z
      .url({ protocol: /^https$/ })
      .max(500)
      .nullable()
      .default(null),
    primary_color: hex.meta({ example: '#0B5FFF' }),
    accent_color: hex.nullable().default(null),
    login_url: z
      .url({ protocol: /^https?$/ })
      .max(500)
      .refine(isLoginUrl, { message: 'must be https (http only for localhost)' })
      .meta({
        description:
          'Your login page. The app sends signed-out fans here with `return_to` (the app path); after login, ' +
          'your server requests a code and redirects the fan to the app. Must be https; http is accepted only ' +
          'for `localhost` and `*.localhost` (development).',
      }),
    publishable_key: z
      .string()
      .max(200)
      .nullable()
      .default(null)
      .meta({
        description:
          'Your live publishable key, with no widget and with the app origin (`url`) in its allowed origins. The ' +
          "fan's browser reads the API with it. Without it, the app shows only the sign-in page.",
      }),
    shop_widget_id: z.uuid().nullable().default(null).meta({
      description:
        'Shopping widget (`shop_the_game`) saved in the Builder, for the app Shopping tab (`shopping` module).',
    }),
    default_locale: z.enum(COMMUNITY_APP_LOCALES).default('pt-BR'),
    enabled: z.boolean().default(true),
  })
  .meta({ id: 'CommunityAppSiteBody' });
export type CommunityAppSiteBody = z.infer<typeof CommunityAppSiteBody>;

export const CommunityAppSite = z
  .object({
    slug: z.string(),
    url: z.string().meta({ description: 'App address on its Galaxie subdomain.' }),
    brand_name: z.string(),
    logo_url: z.string().nullable(),
    primary_color: z.string(),
    accent_color: z.string().nullable(),
    login_url: z.string(),
    publishable_key: z.string().nullable(),
    shop_widget_id: z.string().nullable(),
    default_locale: z.enum(COMMUNITY_APP_LOCALES),
    enabled: z.boolean(),
    updated_at: z.string(),
  })
  .meta({ id: 'CommunityAppSite' });
export type CommunityAppSite = z.infer<typeof CommunityAppSite>;

export const CommunityAppSiteResponse = z
  .object({ data: CommunityAppSite.nullable() })
  .meta({ id: 'CommunityAppSiteResponse' });
export type CommunityAppSiteResponse = z.infer<typeof CommunityAppSiteResponse>;

export const CommunityAppHandoffBody = z
  .strictObject({
    tokens: z
      .array(z.string().startsWith('gft_').max(2048))
      .min(1)
      .max(8)
      .meta({
        description:
          'The Account `gft_` tokens, one per Profile (from `POST /v1/fans/tokens`). With more than one, the app ' +
          'asks which Profile to use. Profiles under 13 cannot enter the app.',
      }),
    return_to: z
      .string()
      .max(500)
      .refine(isCommunityAppPath, 'use um caminho do app, começando com /')
      .optional()
      .meta({ description: 'App path to open after sign-in (the `return_to` the app sent).' }),
  })
  .meta({ id: 'CommunityAppHandoffBody' });
export type CommunityAppHandoffBody = z.infer<typeof CommunityAppHandoffBody>;

export const CommunityAppHandoff = z
  .object({
    code: z.string().meta({ description: 'Single-use code (`gch_…`).' }),
    expires_at: z.string().meta({ description: 'The code is valid for 60 seconds.' }),
    url: z.string().meta({ description: 'Where to redirect the fan (Galaxie subdomain).' }),
    profiles: z
      .number()
      .int()
      .meta({ description: 'Profiles that can enter (under-13 Profiles are left out).' }),
  })
  .meta({ id: 'CommunityAppHandoff' });

export const CommunityAppHandoffResponse = z
  .object({ data: CommunityAppHandoff })
  .meta({ id: 'CommunityAppHandoffResponse' });
export type CommunityAppHandoffResponse = z.infer<typeof CommunityAppHandoffResponse>;

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });
const TAG = 'Communities';
const secret = [{ galaxieKey: [] }];
const errors = {
  '401': problem('Missing or invalid key; use the secret key'),
  '403': problem('Module not in plan (MODULE_NOT_IN_PLAN)'),
};

/** Paths do App da Comunidade para o documento OpenAPI. */
export const communityAppPaths: ZodOpenApiPathsObject = {
  '/v1/community-app/site': {
    get: {
      summary: 'Get the Community App site',
      description: 'Secret key, `communities` module. `data` is null until the site is configured.',
      tags: [TAG],
      security: secret,
      responses: { '200': { description: 'Site', content: json(CommunityAppSiteResponse) }, ...errors },
    },
    put: {
      summary: 'Configure the Community App site',
      description:
        'Live secret key (test keys get 403 LIVE_KEY_REQUIRED), `communities` module. Saves the subdomain, ' +
        'branding and your login page. The app is served ' +
        'only at `<slug>.community.galaxiesports.com`.',
      tags: [TAG],
      security: secret,
      requestBody: { content: json(CommunityAppSiteBody) },
      responses: {
        '200': { description: 'Site saved', content: json(CommunityAppSiteResponse) },
        '400': problem('Invalid field, or a publishable key the app cannot use'),
        '409': problem('Subdomain already taken'),
        ...errors,
      },
    },
  },
  '/v1/community-app/handoffs': {
    post: {
      summary: 'Send a fan to the Community App',
      description:
        'Secret key, `communities` module, from your server. Exchanges the Account `gft_` tokens for a single-use ' +
        'code (60 s). Redirect the fan to `url`.',
      tags: [TAG],
      security: secret,
      requestBody: { content: json(CommunityAppHandoffBody) },
      responses: {
        '201': { description: 'Code issued', content: json(CommunityAppHandoffResponse) },
        '400': problem('Invalid token, token from another Account, or no Profile aged 13 or over'),
        '409': problem('Community App site not configured or disabled'),
        ...errors,
      },
    },
  },
};
