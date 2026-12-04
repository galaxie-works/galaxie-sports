import 'zod-openapi';
import * as z from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { AssetUrl, LocaleQuery } from './common.js';
import { EventParams } from './events.js';
import { getOp } from './openapi-ops.js';
import { TeamParams } from './teams.js';

// ─── desfalques: lesionados e suspensos (issue #830) ─────────────────────────────────────────────

/** Por que o jogador está fora: lesão, suspensão (cartões), doença ou outro motivo (pessoal, opção técnica). */
export const SIDELINED_CATEGORIES = ['injury', 'suspension', 'illness', 'other'] as const;
export type SidelinedCategory = (typeof SIDELINED_CATEGORIES)[number];

/** `out` = fora do jogo; `doubtful` = dúvida (o fornecedor escreve "Questionable"). */
export const SIDELINED_STATUSES = ['out', 'doubtful'] as const;
export type SidelinedStatus = (typeof SIDELINED_STATUSES)[number];

/**
 * De onde veio o desfalque: `match` = a lista do fornecedor para aquele jogo (`injuries`); `history` = o histórico
 * de afastamentos do jogador (`sidelined`) ainda em aberto na data.
 */
export const SIDELINED_SOURCES = ['match', 'history'] as const;

const SidelinedTeamRef = z
  .object({
    id: z.uuid().nullable().meta({ description: 'null when the team is not in the database yet.' }),
    name: z.string().nullable(),
    side: z.enum(['home', 'away']).nullable().meta({ description: 'Side in the match (event route only).' }),
    logo: AssetUrl,
  })
  .meta({ id: 'SidelinedTeamRef' });

export const SidelinedPlayer = z
  .object({
    person: z.object({
      id: z.uuid().nullable().meta({ description: 'null when the player is not in the database yet.' }),
      name: z.string().meta({ example: 'Gabriel Barbosa' }),
      photo: AssetUrl,
    }),
    position: z
      .string()
      .nullable()
      .meta({ description: 'Position in the current squad.', example: 'Attacker' }),
    number: z.number().int().nullable().meta({ description: 'Shirt number in the current squad.' }),
    status: z.enum(SIDELINED_STATUSES),
    category: z.enum(SIDELINED_CATEGORIES),
    reason: z
      .string()
      .nullable()
      .meta({ description: 'Reason as written by the source.', example: 'Hamstring Injury' }),
    reason_label: z.string().nullable().meta({
      description:
        'Reason in the requested locale (the most common ones translated; the rest, the category).',
      example: 'Lesão na coxa (posterior)',
    }),
    since: z.iso.date().nullable().meta({ description: 'Start of the absence, when known.' }),
    until: z.iso
      .date()
      .nullable()
      .meta({ description: 'Expected return (end of the absence), when the source reports it.' }),
    source: z.enum(SIDELINED_SOURCES),
  })
  .meta({ id: 'SidelinedPlayer' });
export type SidelinedPlayer = z.infer<typeof SidelinedPlayer>;

export const EventSidelined = z
  .object({
    event_id: z.uuid(),
    available: z.boolean().meta({
      description:
        'false when there is no source list for the match and no open absence in either squad (absences ' +
        'unknown, not "no absences").',
    }),
    teams: z.array(
      z.object({
        team: SidelinedTeamRef,
        available: z.boolean().meta({
          description:
            'false when there is no source list for the match and no open absence in this team: an empty ' +
            '`players` here means unknown, not "no absences".',
        }),
        players: z.array(SidelinedPlayer),
      }),
    ),
  })
  .meta({ id: 'EventSidelined' });
export type EventSidelined = z.infer<typeof EventSidelined>;

export const TeamSidelined = z
  .object({
    team: SidelinedTeamRef,
    as_of: z.iso.date().meta({ description: 'Reference date (today, UTC).' }),
    available: z.boolean().meta({
      description:
        'false when there is no source list for the next match and no open absence in the squad ' +
        '(absences unknown, not "no absences").',
    }),
    next_event_id: z
      .uuid()
      .nullable()
      .meta({ description: "The team's next match within the next 10 days, whose list is also included." }),
    players: z.array(SidelinedPlayer),
  })
  .meta({ id: 'TeamSidelined' });
export type TeamSidelined = z.infer<typeof TeamSidelined>;

export const SidelinedQuery = LocaleQuery;
export type SidelinedQuery = z.input<typeof SidelinedQuery>;

const RULES =
  ' Out first, then doubtful; within each group, by expected return (furthest first). `until` null = no ' +
  'expected return. Football only for now.';

/** Rotas de desfalques (módulo `core_data`). */
export function sidelinedPaths(): ZodOpenApiPathsObject {
  const e404 = [400, 401, 403, 404, 429] as (400 | 401 | 403 | 404 | 429)[];
  return {
    '/v1/events/{id}/sidelined': {
      get: {
        ...getOp(
          'Match absences: injured, suspended and doubtful players for each team',
          'Events',
          EventSidelined,
          { path: EventParams, query: SidelinedQuery },
          e404,
        ),
        description:
          "The source's injury list for the match (synced daily) and, until it is published, open absences " +
          'of current squad players on the match date.' +
          RULES,
      },
    },
    '/v1/teams/{id}/sidelined': {
      get: {
        ...getOp(
          'Current team absences',
          'Teams and people',
          TeamSidelined,
          { path: TeamParams, query: SidelinedQuery },
          e404,
        ),
        description:
          "Open absences today of current squad players, plus the source's list for the team's next " +
          'match (within 10 days).' +
          RULES,
      },
    },
  };
}
