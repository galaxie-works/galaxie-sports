import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/**
 * App da Comunidade (#1029): o app das Comunidades do cliente, hospedado pela Galaxie com a marca dele. O servidor do
 * cliente configura o site (subdomínio, marca, URL de login) e, a cada login, troca os tokens `gft_` da Conta por um
 * código de uso único e manda o torcedor para `https://<site>/entrar?code=…`. O token nunca passa pela URL.
 */

export const COMMUNITY_APP_LOCALES = ['pt-BR', 'es', 'en'] as const;

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'use a cor em hexadecimal, como #0B5FFF');

export const CommunityAppSiteBody = z
  .strictObject({
    slug: z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'use de 3 a 40 letras minúsculas, dígitos e hífen')
      .meta({
        description: 'Subdomínio do app: `<slug>.<domínio do App da Comunidade>`.',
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
      .url({ protocol: /^https$/ })
      .max(500)
      .meta({
        description:
          'Página de login do cliente. O app manda para cá quem não tem sessão, com `return_to` (o caminho do app); ' +
          'depois do login, o servidor do cliente pede o código e redireciona para o app.',
      }),
    publishable_key: z
      .string()
      .max(200)
      .nullable()
      .default(null)
      .meta({
        description:
          'Chave publicável de produção do cliente, sem widget, com a origem do app (`url`) na lista de origens. O ' +
          'navegador do torcedor usa esta chave para ler a API. Sem ela, o app só mostra a entrada.',
      }),
    shop_widget_id: z.uuid().nullable().default(null).meta({
      description:
        'Widget "Shopping" (`shop_the_game`) salvo no Builder, para a aba Shopping do app (módulo `shopping`).',
    }),
    default_locale: z.enum(COMMUNITY_APP_LOCALES).default('pt-BR'),
    enabled: z.boolean().default(true),
  })
  .meta({ id: 'CommunityAppSiteBody' });
export type CommunityAppSiteBody = z.infer<typeof CommunityAppSiteBody>;

export const CommunityAppSite = z
  .object({
    slug: z.string(),
    url: z.string().meta({ description: 'Endereço do app no subdomínio da Galaxie.' }),
    custom_host: z
      .string()
      .nullable()
      .meta({ description: 'Domínio do próprio cliente, ligado pela Galaxie.' }),
    custom_host_state: z.enum(['pending', 'active']).nullable(),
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
          'Os tokens `gft_` da Conta, um por Perfil (pedidos em `POST /v1/fans/tokens`). Com mais de um, o app ' +
          'pergunta qual Perfil usar. Perfil menor de 13 não entra no app.',
      }),
    return_to: z
      .string()
      .regex(/^\/(?!\/)[^\s]*$/, 'use um caminho do app, começando com /')
      .max(500)
      .optional()
      .meta({ description: 'Caminho do app para abrir depois da entrada (o `return_to` que o app mandou).' }),
  })
  .meta({ id: 'CommunityAppHandoffBody' });
export type CommunityAppHandoffBody = z.infer<typeof CommunityAppHandoffBody>;

export const CommunityAppHandoff = z
  .object({
    code: z.string().meta({ description: 'Código de uso único (`gch_…`).' }),
    expires_at: z.string().meta({ description: 'O código vale 60 segundos.' }),
    url: z.string().meta({ description: 'Para onde redirecionar o torcedor (subdomínio da Galaxie).' }),
    profiles: z.number().int().meta({ description: 'Perfis que entram (menores de 13 ficam de fora).' }),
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
const TAG = 'Comunidades';
const secret = [{ galaxieKey: [] }];
const errors = {
  '401': problem('Chave ausente ou inválida; use a chave secreta'),
  '403': problem('Módulo fora do plano (MODULE_NOT_IN_PLAN)'),
};

/** Paths do App da Comunidade para o documento OpenAPI. */
export const communityAppPaths: ZodOpenApiPathsObject = {
  '/v1/community-app/site': {
    get: {
      summary: 'Ler o site do App da Comunidade',
      description: 'Chave secreta, módulo `communities`. `data` é null enquanto o site não foi configurado.',
      tags: [TAG],
      security: secret,
      responses: { '200': { description: 'Site', content: json(CommunityAppSiteResponse) }, ...errors },
    },
    put: {
      summary: 'Configurar o site do App da Comunidade',
      description:
        'Chave secreta, módulo `communities`. Grava o subdomínio, a marca e a página de login do cliente. O domínio ' +
        'do próprio cliente é ligado pela Galaxie.',
      tags: [TAG],
      security: secret,
      requestBody: { content: json(CommunityAppSiteBody) },
      responses: {
        '200': { description: 'Site gravado', content: json(CommunityAppSiteResponse) },
        '400': problem('Campo inválido, ou chave publicável que não serve ao app'),
        '409': problem('Subdomínio em uso por outro cliente'),
        ...errors,
      },
    },
  },
  '/v1/community-app/handoffs': {
    post: {
      summary: 'Mandar o torcedor ao App da Comunidade',
      description:
        'Chave secreta, módulo `communities`, servidor do cliente. Troca os tokens `gft_` da Conta por um código de ' +
        'uso único (60 s). Redirecione o torcedor para `url` (ou `https://<seu domínio do app>/entrar?code=<code>`).',
      tags: [TAG],
      security: secret,
      requestBody: { content: json(CommunityAppHandoffBody) },
      responses: {
        '201': { description: 'Código emitido', content: json(CommunityAppHandoffResponse) },
        '400': problem('Token inválido, de outra Conta, ou nenhum Perfil com 13 anos ou mais'),
        '409': problem('Site do App da Comunidade não configurado ou desligado'),
        ...errors,
      },
    },
  },
};
