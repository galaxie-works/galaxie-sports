import * as z from 'zod';
import type { ZodOpenApiOperationObject, ZodOpenApiResponsesObject } from 'zod-openapi';
import { Problem } from './common.js';

/** Blocos reutilizados pelas operações do OpenAPI (respostas de erro, headers e GET padrão). */

const problemContent = { 'application/problem+json': { schema: Problem } };

/**
 * Respostas de erro de uma operação. Toda rota autenticada (401) também responde pelo estado do tenant (plataforma
 * comercial F3, docs/05 §6): 401 com `TENANT_PENDING_REVIEW`, `TENANT_REJECTED`, `TRIAL_EXPIRED` ou `TENANT_CANCELLED`,
 * e 402 `SUBSCRIPTION_SUSPENDED`; por isso o 402 entra junto com o 401.
 */
export const errorResponses = (
  ...statuses: (400 | 401 | 403 | 404 | 429 | 503)[]
): ZodOpenApiResponsesObject => {
  const descriptions = {
    400: 'Invalid parameter (INVALID_PARAMS)',
    401:
      'Missing or invalid key (INVALID_KEY), or account without access due to its status ' +
      '(TENANT_PENDING_REVIEW, TENANT_REJECTED, TRIAL_EXPIRED with upgrade_url, TENANT_CANCELLED)',
    402: 'Subscription suspended (SUBSCRIPTION_SUSPENDED, with upgrade_url)',
    403: 'Resource not in your plan (MODULE_NOT_IN_PLAN / MARKET_NOT_IN_PLAN / COMPETITION_NOT_IN_PLAN)',
    404: 'Entity not found (NOT_FOUND)',
    429: 'Account rate limit reached (RATE_LIMITED) or daily quota exhausted (QUOTA_EXCEEDED)',
    503: 'Service degraded (DEGRADED) or under maintenance (MAINTENANCE)',
  } as const;
  const all: (keyof typeof descriptions)[] = statuses.includes(401) ? [...statuses, 402] : [...statuses];
  return Object.fromEntries(
    all
      .sort((a, b) => a - b)
      .map((s) => [String(s), { description: descriptions[s], content: problemContent }]),
  );
};

const okHeaders = z.object({
  etag: z.string().meta({ description: 'Validator for If-None-Match (304).' }),
  'cache-control': z.string().meta({ description: 'TTL per resource type.' }),
  'x-ratelimit-limit': z.string().meta({ description: 'Requests per window (per route).' }),
  'x-ratelimit-remaining': z.string(),
  'x-ratelimit-reset': z.string().meta({ description: 'Seconds until the window resets.' }),
  'x-galaxie-quota-limit': z
    .string()
    .optional()
    .meta({ description: "Your plan's daily production quota (absent = no quota or test key)." }),
  'x-galaxie-quota-remaining': z
    .string()
    .optional()
    .meta({ description: 'Requests remaining in the UTC day.' }),
  'x-galaxie-quota-warning': z
    .string()
    .optional()
    .meta({ description: 'Present from 80% of the quota: how much has been used (e.g. `85%`).' }),
});

const acceptLanguage = z.object({
  'accept-language': z.string().optional().meta({ description: 'Used when `?locale` is not provided.' }),
});

export function getOp(
  summary: string,
  tag: string,
  schema: z.ZodType,
  params: Pick<ZodOpenApiOperationObject, 'requestParams'>['requestParams'],
  errors: (400 | 401 | 403 | 404 | 429 | 503)[] = [400, 401, 403, 429],
): ZodOpenApiOperationObject {
  return {
    summary,
    tags: [tag],
    requestParams: { ...params, header: acceptLanguage },
    responses: {
      '200': { description: 'OK', headers: okHeaders, content: { 'application/json': { schema } } },
      '304': { description: 'Not modified (If-None-Match)' },
      ...errorResponses(...errors),
    },
  };
}
