import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { Problem } from './common.js';

/** Autoatendimento do tenant: `/v1/account/*` (docs/05 §1.2). */

const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .meta({ example: '2026-10-21' });
const Instant = z.string().meta({ description: 'ISO 8601 (UTC).', example: '2026-10-21T12:00:00.000Z' });

export const AccountKey = z
  .object({
    id: z.string(),
    prefix: z
      .string()
      .meta({ description: 'Public part of the key (12 hex characters).', example: '3f9a0c1b2d4e' }),
    env: z.enum(['live', 'test']),
    label: z.string().nullable(),
    scopes: z
      .array(z.string())
      .nullable()
      .meta({ description: "null = inherits all of the account's modules." }),
    createdAt: Instant,
    expiresAt: Instant.nullable(),
    revokedAt: Instant.nullable(),
    lastUsedAt: Instant.nullable().meta({ description: 'Updated at most every 5 minutes.' }),
    status: z.enum(['active', 'expiring', 'expired', 'revoked']),
  })
  .meta({ id: 'AccountKey', description: 'Key metadata (never the secret).' });

export const Account = z
  .object({
    tenant: z.object({
      id: z.string(),
      slug: z.string(),
      name: z.string(),
      plan: z.string().meta({ example: 'fan_experience' }),
      modules: z.array(z.string()).meta({ description: 'Modules included in your plan.' }),
      markets: z.array(z.string()).meta({ description: 'ISO2 countries; empty = all.' }),
      sports: z.array(z.string()).meta({ description: 'Sports; empty = all.' }),
      rateLimitPerMinute: z.number().int(),
      dailyRequestQuota: z.number().int().nullable(),
      coverage: z
        .object({
          packages: z.array(z.string()).meta({ description: 'Pacotes de cobertura somados ao plano.' }),
          countries: z
            .array(z.string())
            .meta({ description: 'Países de liga escolhidos (ISO2 ou extensão, como GB-ENG).' }),
          competitions: z
            .array(z.string())
            .meta({ description: 'Ligas por contrato, `<esporte>/<slug da competição>`.' }),
        })
        .nullable()
        .meta({
          description:
            'Competições que a chave alcança. null = todas (o plano cobre tudo ou a cobertura não foi definida). ' +
            'Fora dela, listas vêm filtradas e rotas de item respondem 403 COMPETITION_NOT_IN_PLAN.',
        }),
    }),
    key: AccountKey.extend({
      effectiveModules: z.array(z.string()).meta({ description: "Your plan's modules ∩ the key's scopes." }),
    }),
  })
  .meta({ id: 'Account' });

export const RotateKeyBody = z
  .object({
    graceSeconds: z.number().int().min(0).max(604_800).default(86_400).meta({
      description: 'How long the current key stays valid (0 = revoke now; max 7 days).',
    }),
  })
  .meta({ id: 'RotateKeyBody' });

export const RotatedKey = z
  .object({
    key: z.object({
      id: z.string(),
      prefix: z.string(),
      key: z.string().meta({ description: 'Full key, shown only once.' }),
      notice: z.string(),
    }),
    previous: AccountKey,
  })
  .meta({ id: 'RotatedKey' });

export const UsageRangeQuery = z.object({
  from: Day.optional().meta({ description: 'Start day (UTC, inclusive). Default: 6 days before `to`.' }),
  to: Day.optional().meta({
    description: 'End day (UTC, inclusive). Default: today. Maximum range: 92 days.',
  }),
});

export const UsageReport = z
  .object({
    from: Day,
    to: Day,
    dailyRequestQuota: z.number().int().nullable(),
    total: z.number().int(),
    days: z.array(
      z.object({
        day: Day,
        total: z.number().int(),
        routes: z.array(
          z.object({
            route: z.string().meta({ example: 'GET /v1/competitions/:id' }),
            requests: z.number().int(),
          }),
        ),
      }),
    ),
  })
  .meta({
    id: 'UsageReport',
    description: 'Requests per day and route (counters lag by up to ~1 s).',
  });

const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: Problem } },
});
const common = {
  '401': problem('Missing or invalid key (INVALID_KEY)'),
  '429': problem('Account rate limit reached (RATE_LIMITED)'),
};
const json = (schema: z.ZodType) => ({ 'application/json': { schema } });

/** Paths do autoatendimento para o documento OpenAPI. */
export const accountPaths: ZodOpenApiPathsObject = {
  '/v1/account': {
    get: {
      summary: 'Plan, modules, limits and the key in use',
      tags: ['Account'],
      responses: { '200': { description: 'OK', content: json(Account) }, ...common },
    },
  },
  '/v1/account/keys': {
    get: {
      summary: 'Account keys (metadata, no secrets)',
      tags: ['Account'],
      responses: {
        '200': { description: 'OK', content: json(z.object({ data: z.array(AccountKey) })) },
        ...common,
      },
    },
  },
  '/v1/account/keys/rotate': {
    post: {
      summary: 'Rotate the key used in the request',
      description:
        'Creates a new key (same label, scopes, environment and expiry) and keeps the current one valid ' +
        'for `graceSeconds`. The new key is returned only in this response. A key that has already been ' +
        'rotated (still in its grace period) cannot be rotated again, and rotation respects the limit of ' +
        '5 valid keys per environment (keys in their grace period count; with `graceSeconds: 0` the old ' +
        'key does not).',
      tags: ['Account'],
      requestBody: { content: json(RotateKeyBody) },
      responses: {
        '201': { description: 'Key created', content: json(RotatedKey) },
        '400': problem('Invalid parameter (INVALID_PARAMS)'),
        '409': problem('Key already rotated or valid key limit reached (CONFLICT)'),
        ...common,
      },
    },
  },
  '/v1/account/usage': {
    get: {
      summary: 'Usage per day and route',
      tags: ['Account'],
      requestParams: { query: UsageRangeQuery },
      responses: {
        '200': { description: 'OK', content: json(UsageReport) },
        '400': problem('Invalid parameter (INVALID_PARAMS)'),
        ...common,
      },
    },
  },
};
