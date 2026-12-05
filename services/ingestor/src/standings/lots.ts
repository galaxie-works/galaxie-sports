/**
 * Empate que só o sorteio desfaz (#1187). O regulamento termina em `drawing_of_lots`, e o motor, sem o resultado do
 * sorteio, põe os empatados na ordem do id (determinística) e marca `unresolvedTieWith`. Quem sorteia é a
 * organizadora, fora do jogo: a ordem certa só existe na tabela já publicada (a do fornecedor, que traz o sorteio, ou
 * a nossa de um recálculo anterior, que já a seguiu). Então, para cada bloco de empatados, vale a ordem da linha
 * gravada, se ela é do mesmo grupo e do mesmo número de jogos (senão é de outro momento da temporada e não diz nada
 * sobre este empate). As posições e as zonas continuam onde estavam: só os times trocam de lugar dentro do bloco.
 */
import type { StandingRow, StandingsTable } from '@galaxie/rules';

/** Linha já gravada em core.standing (do fornecedor ou de recálculo anterior). */
export interface CurrentStandingRow {
  group: string;
  participantId: string;
  rank: number;
  played: number | null;
}

/** As tabelas com os empates de sorteio na ordem da tabela gravada, quando ela é deste mesmo momento. */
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
