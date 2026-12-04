import 'zod-openapi';
import * as z from 'zod';
import { ParticipantRef } from './catalog.js';
import { AssetUrl, LocaleQuery } from './common.js';
import { EVENT_STATUSES } from './events.js';

// ─── busca global (docs/05 §3.6) ─────────────────────────────────────────────────────────────────

// Pares acentuado → sem acento, nas duas caixas (a API usa os mesmos no `translate` do Postgres).
export const SEARCH_ACCENTED = 'áàâãäåāéèêëēíìîïīóòôõöøōúùûüūçñýÁÀÂÃÄÅĀÉÈÊËĒÍÌÎÏĪÓÒÔÕÖØŌÚÙÛÜŪÇÑÝ';
export const SEARCH_PLAIN = 'aaaaaaaeeeeeiiiiiooooooouuuuucnyAAAAAAAEEEEEIIIIIOOOOOOOUUUUUCNY';

/**
 * Texto como a busca compara: sem acento, em minúsculas e com os espaços normalizados ("  São
 * Paulo" → "sao paulo"). Clientes podem usar a mesma regra para filtrar listas locais.
 */
export function foldSearchText(value: string): string {
  let out = '';
  for (const ch of value) {
    const i = SEARCH_ACCENTED.indexOf(ch);
    out += i >= 0 ? SEARCH_PLAIN[i] : ch;
  }
  return out.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Tipos de resultado da busca, na ordem de exibição sugerida quando o placar empata. */
export const SEARCH_TYPES = ['team', 'competition', 'event', 'person', 'venue', 'country'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** Como o termo casou: nome inteiro, começo do nome (ou de uma palavra) ou trecho. */
export const SEARCH_MATCHES = ['exact', 'prefix', 'contains'] as const;
export type SearchMatch = (typeof SEARCH_MATCHES)[number];

const typeList = z
  .string()
  .max(120)
  .transform((v, ctx) => {
    const items = [
      ...new Set(
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    for (const s of items) {
      if (!(SEARCH_TYPES as readonly string[]).includes(s)) {
        ctx.addIssue({ code: 'custom', message: `tipo desconhecido: ${s}` });
        return z.NEVER;
      }
    }
    return items as SearchType[];
  })
  .meta({
    description: `Comma-separated types (default: all): ${SEARCH_TYPES.join(', ')}.`,
    example: 'team,competition',
  });

export const SearchQuery = LocaleQuery.extend({
  q: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .meta({
      description:
        'Search term (≥ 2 characters), ignoring case and accents: name, nickname, abbreviation or former ' +
        'name. A matchup ("Palmeiras x Corinthians", "vs", "-" with spaces) returns the matches between ' +
        'the two teams: live, upcoming (up to one year) and already played, plus one team for each side.',
      example: 'verdao',
    }),
  types: typeList.optional(),
  sport: z
    .string()
    .max(40)
    .optional()
    .meta({ description: 'Only teams, competitions and matches of this sport.' }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(20)
    .default(5)
    .meta({ description: 'Maximum results per type (1–20, default 5).' }),
});
export type SearchQuery = z.input<typeof SearchQuery>;

export const SearchResult = z
  .object({
    type: z.enum(SEARCH_TYPES),
    id: z.string().meta({
      description: 'Entity UUID; country code for `country` (e.g. `BR`).',
      example: '01a15fba-ec17-7d8b-90d7-47b3ccbe967e',
    }),
    slug: z.string().nullable().meta({ description: 'Competition slug; null for other types.' }),
    name: z.string().meta({ description: 'Display name, in the requested locale.', example: 'Palmeiras' }),
    matched: z.string().nullable().meta({
      description:
        'Nickname, abbreviation or former name that matched the term; null when it was the name itself.',
      example: 'Verdão',
    }),
    match: z.enum(SEARCH_MATCHES),
    sport: z.string().nullable().meta({ example: 'football' }),
    country: z.string().nullable().meta({ description: 'Country code of the entity.', example: 'BR' }),
    image: AssetUrl.meta({ description: 'Crest, logo, photo, stadium image or flag.' }),
    detail: z.string().nullable().meta({
      description: "Short context: team's country, person's current team, stadium's city, match competition…",
      example: 'Brasil',
    }),
    event: z
      .object({
        starts_at: z.iso.datetime({ offset: true }),
        status: z.enum(EVENT_STATUSES),
        live: z.boolean().meta({ description: 'In progress now (same rule as `/v1/events/live`).' }),
        provisional: z.boolean().meta({
          description: 'Provisional match: officially announced and not yet published by the data source.',
        }),
        competition: z.string().nullable(),
        participants: z.array(ParticipantRef),
      })
      .nullable()
      .meta({
        description:
          'Only in `event` results: live matches and those in the next 14 days for the teams found ' +
          '(provisional: 90 days).',
      }),
  })
  .meta({ id: 'SearchResult' });
export type SearchResult = z.infer<typeof SearchResult>;

export const SearchResponse = z
  .object({
    q: z.string().meta({ description: 'Term as searched (trimmed).' }),
    data: z.array(SearchResult).meta({
      description:
        'Results of all types in a single list, from best match to worst (exact, prefix, partial); on ' +
        "ties, the order of `types` and each type's relevance.",
    }),
  })
  .meta({ id: 'SearchResponse' });
export type SearchResponse = z.infer<typeof SearchResponse>;
