import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { RESPONSE_EXAMPLES } from './openapi-examples.js';
import { buildOpenApiDocument, openApiPaths } from './openapi.js';

/**
 * Operações que ainda não têm exemplo de resposta (#1629). A lista só encolhe: operação nova entra com
 * exemplo, e quem escreve um exemplo tira a operação daqui.
 */
const PENDING = new Set([
  'DELETE /v1/fans/me/guardian-consent',
  'DELETE /v1/posts/{postId}/like',
  'GET /mirror/{sport}/{endpoint}',
  'GET /v1/account',
  'GET /v1/account/keys',
  'GET /v1/account/usage',
  'GET /v1/achievements',
  'GET /v1/achievements/{achievementId}/earners',
  'GET /v1/campaigns',
  'GET /v1/campaigns/{campaignId}/regulation',
  'GET /v1/channel-list',
  'GET /v1/chat/config',
  'GET /v1/chat/guidelines',
  'GET /v1/chat/rooms/{fixtureId}',
  'GET /v1/chat/rooms/{fixtureId}/polls',
  'GET /v1/chat/rooms/{fixtureId}/sponsor',
  'GET /v1/chat/rooms/{fixtureId}/sponsor/me',
  'GET /v1/communities',
  'GET /v1/communities/{communityId}',
  'GET /v1/communities/{communityId}/games',
  'GET /v1/communities/{communityId}/polls',
  'GET /v1/communities/{communityId}/posts',
  'GET /v1/communities/{communityId}/terms/{version}',
  'GET /v1/competitions/{id}/champions',
  'GET /v1/competitions/{id}/context',
  'GET /v1/competitions/{id}/seasons/{season}/bracket',
  'GET /v1/competitions/{id}/seasons/{season}/leaders',
  'GET /v1/competitions/{id}/transfers',
  'GET /v1/copy',
  'GET /v1/countries/{code}',
  'GET /v1/countries/{code}/competitions',
  'GET /v1/derbies',
  'GET /v1/derbies/upcoming',
  'GET /v1/derbies/{slug}',
  'GET /v1/equestrian/athletes',
  'GET /v1/equestrian/athletes/{id}',
  'GET /v1/equestrian/championships/{key}',
  'GET /v1/equestrian/competitions',
  'GET /v1/equestrian/competitions/{id}',
  'GET /v1/equestrian/horses',
  'GET /v1/equestrian/horses/{id}',
  'GET /v1/equestrian/overview',
  'GET /v1/equestrian/rankings',
  'GET /v1/equestrian/results',
  'GET /v1/events/{eventId}/presence',
  'GET /v1/events/{id}/card',
  'GET /v1/events/{id}/context',
  'GET /v1/events/{id}/h2h',
  'GET /v1/events/{id}/odds',
  'GET /v1/events/{id}/predictions',
  'GET /v1/events/{id}/sidelined',
  'GET /v1/explore/agenda',
  'GET /v1/explore/summary',
  'GET /v1/fans/me',
  'GET /v1/fans/me/achievements',
  'GET /v1/fans/me/age-verification',
  'GET /v1/fans/me/blocks',
  'GET /v1/fans/me/cards',
  'GET /v1/fans/me/guardian-consent',
  'GET /v1/fans/me/prizes',
  'GET /v1/fans/me/sanctions',
  'GET /v1/fans/me/wallet',
  'GET /v1/fans/me/wallet/ledger',
  'GET /v1/fans/{externalAccountId}/profiles/{externalProfileId}/game',
  'GET /v1/fans/{externalAccountId}/profiles/{externalProfileId}/guardian-consent',
  'GET /v1/game/rankings/{period}',
  'GET /v1/glossary',
  'GET /v1/multisport/games',
  'GET /v1/multisport/games/{slug}',
  'GET /v1/multisport/games/{slug}/events/{id}',
  'GET /v1/multisport/games/{slug}/medals',
  'GET /v1/multisport/games/{slug}/nocs/{noc}/athletes',
  'GET /v1/multisport/games/{slug}/schedule',
  'GET /v1/multisport/games/{slug}/today/{noc}',
  'GET /v1/multisport/history/medals',
  'GET /v1/navigation',
  'GET /v1/people/{id}/overview',
  'GET /v1/platforms',
  'GET /v1/platforms/{id}/lineup',
  'GET /v1/polls/{pollId}',
  'GET /v1/posts/{postId}/comments',
  'GET /v1/predictions/open',
  'GET /v1/rankings/{period}',
  'GET /v1/rankings/{period}/me',
  'GET /v1/shop/{kind}/{id}',
  'GET /v1/sports/formula-1/legends',
  'GET /v1/teams/{id}/career',
  'GET /v1/teams/{id}/editorial',
  'GET /v1/teams/{id}/events',
  'GET /v1/teams/{id}/overview',
  'GET /v1/teams/{id}/photos',
  'GET /v1/teams/{id}/rivals',
  'GET /v1/teams/{id}/semantic',
  'GET /v1/teams/{id}/sidelined',
  'GET /v1/teams/{id}/statistics',
  'GET /v1/teams/{id}/traits',
  'GET /v1/teams/{id}/transfers',
  'GET /v1/venues/{id}',
  'GET /v1/widgets/{id}/channel-guide',
  'GET /v1/widgets/{id}/shop',
  'PATCH /v1/chat/rooms/{fixtureId}',
  'PATCH /v1/fans/me',
  'PATCH /v1/polls/{pollId}',
  'POST /v1/account/keys/rotate',
  'POST /v1/channel-list/confirm',
  'POST /v1/channel-list/reprocess',
  'POST /v1/chat/rooms/{fixtureId}/messages',
  'POST /v1/chat/rooms/{fixtureId}/reactions',
  'POST /v1/communities/{communityId}/join',
  'POST /v1/communities/{communityId}/posts',
  'POST /v1/fans/me/age-verification',
  'POST /v1/fans/me/guardian-consent',
  'POST /v1/fans/me/presence',
  'POST /v1/fans/me/sanctions/{sanctionId}/appeals',
  'POST /v1/fans/tokens',
  'POST /v1/guardian-consent/decide',
  'POST /v1/guardian-consent/revoke',
  'POST /v1/guardian-consent/verify',
  'POST /v1/guardian-consent/view',
  'POST /v1/moderation/reports',
  'POST /v1/polls',
  'POST /v1/polls/{pollId}/votes',
  'POST /v1/posts/{postId}/comments',
  'PUT /v1/channel-list',
  'PUT /v1/chat/config',
  'PUT /v1/posts/{postId}/like',
  'PUT /v1/predictions/{eventId}',
]);

const METHODS = ['get', 'put', 'post', 'patch', 'delete'] as const;

/** Schema Zod do corpo JSON da primeira resposta de sucesso de cada operação. */
function jsonResponses(): Map<string, z.ZodType> {
  const out = new Map<string, z.ZodType>();
  for (const [path, item] of Object.entries(openApiPaths())) {
    for (const method of METHODS) {
      const op = item[method];
      const status = (['200', '201', '202'] as const).find((s) => op?.responses?.[s]);
      const response = status ? op?.responses?.[status] : undefined;
      const schema =
        response && 'content' in response ? response.content?.['application/json']?.schema : undefined;
      if (schema) out.set(`${method.toUpperCase()} ${path}`, schema as z.ZodType);
    }
  }
  return out;
}

describe('exemplos de resposta do OpenAPI', () => {
  const responses = jsonResponses();

  it('cada exemplo aponta para uma operação publicada e bate com o schema da resposta', () => {
    for (const [key, example] of Object.entries(RESPONSE_EXAMPLES)) {
      const schema = responses.get(key);
      expect(schema, `${key} não é uma operação com corpo JSON`).toBeDefined();
      const parsed = schema!.safeParse(example);
      expect(parsed.success ? [] : parsed.error.issues, key).toEqual([]);
    }
  });

  it('toda operação com corpo JSON tem exemplo, salvo as pendentes', () => {
    const missing = [...responses.keys()].filter((k) => !(k in RESPONSE_EXAMPLES) && !PENDING.has(k));
    expect(missing, 'operação nova sem exemplo em openapi-examples.ts').toEqual([]);
    const stale = [...PENDING].filter((k) => k in RESPONSE_EXAMPLES || !responses.has(k));
    expect(stale, 'tire da lista PENDING as operações com exemplo ou que não existem mais').toEqual([]);
  });

  it('publica o exemplo no documento', () => {
    const doc = JSON.parse(JSON.stringify(buildOpenApiDocument()));
    const media = doc.paths['/v1/events/{id}'].get.responses['200'].content['application/json'];
    expect(media.example.id).toBe((RESPONSE_EXAMPLES['GET /v1/events/{id}'] as { id: string }).id);
  });
});
