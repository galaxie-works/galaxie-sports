/**
 * Empate que só o sorteio desfaz (#1187). O regulamento termina em `drawing_of_lots`, e o motor, sem o resultado do
 * sorteio, põe os empatados na ordem do id (determinística) e marca `unresolvedTieWith`. Quem sorteia é a
 * organizadora, fora do jogo, e o resultado só aparece na tabela do fornecedor. Então, para cada bloco de empatados,
 * vale a ordem do fornecedor, se ela é do mesmo grupo e do mesmo número de jogos (senão é de outro momento da
 * temporada e não diz nada sobre este empate). As posições e as zonas continuam onde estavam: só os times trocam de
 * lugar dentro do bloco.
 *
 * A ordem vem só do fornecedor, nunca da nossa tabela já gravada: o recálculo da última rodada grava a ordem do id
 * antes do sorteio, e o core-writer não volta a escrever a linha do fornecedor num grupo calculado. Por isso a fonte é
 * a última resposta de /standings no raw (futebol) e, sem ela, a linha `provider` que ainda estiver no core.
 */
import { and, desc, eq, inArray } from 'drizzle-orm';
import { requestHash } from '@galaxie/apisports-client';
import { apiResponse, providerMap, season, standing, type Database } from '@galaxie/db';
import type { StandingRow, StandingsTable } from '@galaxie/rules';

export interface CurrentStandingRow {
  group: string;
  participantId: string;
  rank: number;
  played: number | null;
}

/** As tabelas com os empates de sorteio na ordem do fornecedor, quando ela é deste mesmo momento. */
export function settleLotsByCurrent(
  tables: readonly StandingsTable[],
  current: readonly CurrentStandingRow[],
): StandingsTable[] {
  const byKey = new Map(current.map((c) => [`${c.group}\u0000${c.participantId}`, c]));
  return tables.map((t) => {
    if (!t.rows.some((r) => r.unresolvedTieWith.length)) return t;
    const rows = [...t.rows];
    for (let i = 0; i < rows.length;) {
      const tied = new Set([rows[i]!.teamId, ...rows[i]!.unresolvedTieWith]);
      let end = i + 1;
      while (end < rows.length && tied.has(rows[end]!.teamId)) end++;
      if (end - i > 1 && end - i === tied.size) {
        const block = rows.slice(i, end);
        const ranks = block.map((r) => {
          const c = byKey.get(`${t.group}\u0000${r.teamId}`);
          return c && c.played === r.played ? c.rank : null;
        });
        if (ranks.every((x) => x !== null) && new Set(ranks).size === ranks.length) {
          const order = block
            .map((row, k) => ({ row, rank: ranks[k]! }))
            .sort((a, b) => a.rank - b.rank)
            .map((x) => x.row);
          // o lugar (posição, zona e o critério que o separou do vizinho de cima) fica; o time é que muda
          order.forEach((row, k): void => {
            const slot = block[k]!;
            rows[i + k] = {
              ...row,
              rank: slot.rank,
              zone: slot.zone,
              decidedBy: slot.decidedBy,
            } as StandingRow;
          });
        }
      }
      i = end;
    }
    return { ...t, rows };
  });
}

interface RawStandingRow {
  rank?: number;
  group?: string | null;
  team?: { id?: number | string | null } | null;
  all?: { played?: number | null } | null;
}

/** As posições do fornecedor da temporada: a última /standings do raw (futebol) e, para o resto, a linha `provider` do core. */
export async function providerStandingOrder(db: Database, seasonId: string): Promise<CurrentStandingRow[]> {
  const out = new Map<string, CurrentStandingRow>();
  const core = await db
    .select({
      group: standing.group,
      participantId: standing.participantId,
      rank: standing.rank,
      played: standing.played,
    })
    .from(standing)
    .where(and(eq(standing.seasonId, seasonId), eq(standing.source, 'provider')));
  for (const r of core) out.set(`${r.group}\u0000${r.participantId}`, r);

  const [league] = await db
    .select({ id: providerMap.providerId, year: season.year })
    .from(season)
    .innerJoin(
      providerMap,
      and(
        eq(providerMap.entityId, season.competitionId),
        eq(providerMap.entityType, 'competition'),
        eq(providerMap.provider, 'api-sports'),
        eq(providerMap.sport, 'football'),
      ),
    )
    .where(eq(season.id, seasonId))
    .limit(1);
  if (!league) return [...out.values()];
  const [last] = await db
    .select({ body: apiResponse.body })
    .from(apiResponse)
    .where(
      and(
        eq(apiResponse.provider, 'api-sports'),
        eq(apiResponse.sport, 'football'),
        eq(apiResponse.endpoint, '/standings'),
        // pelo hash da requisição (índice api_response_lookup_idx), sem varrer o raw
        eq(
          apiResponse.requestHash,
          requestHash('api-sports', 'football', '/standings', { league: league.id, season: league.year }),
        ),
        eq(apiResponse.statusCode, 200),
      ),
    )
    // corpo igual ao anterior não vira linha nova: a última linha da requisição é a resposta mais nova
    .orderBy(desc(apiResponse.fetchedAt))
    .limit(1);
  const rows = rawStandingRows(last?.body);
  if (!rows.length) return [...out.values()];
  const teamIds = [...new Set(rows.map((r) => String(r.team!.id)))];
  const teams = await db
    .select({ external: providerMap.providerId, id: providerMap.entityId })
    .from(providerMap)
    .where(
      and(
        eq(providerMap.entityType, 'participant'),
        eq(providerMap.provider, 'api-sports'),
        eq(providerMap.sport, 'football'),
        inArray(providerMap.providerId, teamIds),
      ),
    );
  const ours = new Map(teams.map((t) => [t.external, t.id]));
  for (const r of rows) {
    const participantId = ours.get(String(r.team!.id));
    if (!participantId) continue;
    const group = r.group ?? '';
    out.set(`${group}\u0000${participantId}`, {
      group,
      participantId,
      rank: r.rank!,
      played: r.all?.played ?? 0,
    });
  }
  return [...out.values()];
}

/** As linhas de uma resposta de /standings da api-football (`response[].league.standings[][]`). */
export function rawStandingRows(body: unknown): RawStandingRow[] {
  const response = (body as { response?: unknown } | null | undefined)?.response;
  if (!Array.isArray(response)) return [];
  return response.flatMap((item) => {
    const groups = (item as { league?: { standings?: unknown } } | null)?.league?.standings;
    if (!Array.isArray(groups)) return [];
    return groups.flatMap((g) =>
      Array.isArray(g)
        ? (g as RawStandingRow[]).filter((r) => r?.team?.id != null && typeof r.rank === 'number')
        : [],
    );
  });
}
