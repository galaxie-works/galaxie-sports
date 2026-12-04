import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { CompetitionParams } from './catalog.js';
import { getOp } from './openapi-ops.js';
import { TeamParams } from './teams.js';
import { TransferList, TransfersQuery } from './transfers.js';

const TAG = 'Teams and people';
const e404 = [400, 401, 403, 404, 429] as (400 | 401 | 403 | 404 | 429)[];
const RULES =
  ' Transfers, most recent first, with the origin and destination clubs (a club outside the catalog ' +
  'comes with a null `id` and its name as written by the source). Cached for 1 hour.';

/** Vai e vem do mercado (#832) — módulo `core_data`. */
export function transferPaths(): ZodOpenApiPathsObject {
  return {
    '/v1/teams/{id}/transfers': {
      get: {
        ...getOp(
          'Team signings and departures',
          TAG,
          TransferList,
          { path: TeamParams, query: TransfersQuery },
          e404,
        ),
        description: 'Who joined and who left the team in the period.' + RULES,
      },
    },
    '/v1/competitions/{id}/transfers': {
      get: {
        ...getOp(
          "Signings and departures of a competition's teams",
          TAG,
          TransferList,
          { path: CompetitionParams, query: TransfersQuery },
          e404,
        ),
        description:
          "Transfers involving the teams of the competition's current season (or the most recent one). " +
          "`direction` is from the competition's point of view." +
          RULES,
      },
    },
  };
}
