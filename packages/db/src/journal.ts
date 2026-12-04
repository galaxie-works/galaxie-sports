/**
 * Ordem das migrations no `drizzle/meta/_journal.json`. O migrator do Drizzle só aplica a migration cujo
 * `when` (folderMillis) é maior que o `created_at` da última aplicada: uma migration renumerada no merge que
 * ficou com `when` menor que o da anterior é pulada em silêncio na produção (no CI, com banco vazio, passa).
 * E mudar o `when` de uma migration já aplicada faz o migrator rodá-la de novo.
 */

export interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

export interface Journal {
  entries: JournalEntry[];
}

/**
 * Problemas do journal, vazio se estiver em ordem: `idx` sequencial, `when` estritamente crescente e, com o
 * journal da base (o `main` em que o PR entra), as migrations dela intactas e na mesma posição.
 */
export function journalProblems(head: Journal, base?: Journal): string[] {
  const problems: string[] = [];
  head.entries.forEach((e, i) => {
    if (e.idx !== i) problems.push(`${e.tag}: idx ${e.idx} na posição ${i} (esperado ${i})`);
    const prev = head.entries[i - 1];
    if (prev && !(e.when > prev.when))
      problems.push(
        `${e.tag}: when ${e.when} não é maior que o de ${prev.tag} (${prev.when}); ` +
          'o migrator pularia esta migration num banco que já tem a anterior. ' +
          `Corrija com when > ${prev.when} no journal (ex.: o horário atual em ms) ou regere a migration`,
      );
  });
  base?.entries.forEach((b, i) => {
    const e = head.entries[i];
    if (!e) problems.push(`${b.tag}: migration da base sumiu do journal`);
    else if (e.tag !== b.tag || e.when !== b.when)
      problems.push(
        `posição ${i}: a base tem ${b.tag} (when ${b.when}) e este journal tem ${e.tag} (when ${e.when}); ` +
          'migration já aplicada não muda (renumere só as novas, depois das da base)',
      );
  });
  return problems;
}

export interface SnapshotRef {
  id: string;
  prevId: string;
}

/**
 * Migrations do journal que nunca tiveram snapshot: a 0191 (só `CREATE EXTENSION pg_trgm`) foi escrita à mão e
 * a 0192 aponta direto para a 0190. Não crescer esta lista: migration nova sai do `drizzle-kit generate`.
 */
export const MIGRATIONS_WITHOUT_SNAPSHOT: ReadonlySet<string> = new Set(['0191_extensao_pg_trgm']);

/**
 * Problemas dos snapshots (`meta/<número>_snapshot.json`), vazio se estiverem inteiros: cada migration do journal
 * tem o seu, e cada um aponta (`prevId`) para o da migration anterior. Pega a renumeração que apagou um snapshot
 * antigo: o `drizzle-kit generate` dá ao arquivo o número do `idx` (ex.: 0169) e grava por cima do snapshot que
 * já existe com esse número, e quem renomeia o arquivo depois leva o antigo junto.
 */
export function snapshotProblems(
  head: Journal,
  readSnapshot: (prefix: string) => SnapshotRef | undefined,
): string[] {
  const problems: string[] = [];
  let prev: { tag: string; snap: SnapshotRef } | undefined;
  for (const e of head.entries) {
    if (MIGRATIONS_WITHOUT_SNAPSHOT.has(e.tag)) continue;
    const prefix = e.tag.slice(0, e.tag.indexOf('_'));
    const snap = readSnapshot(prefix);
    if (!snap) {
      problems.push(
        `${e.tag}: falta meta/${prefix}_snapshot.json; reponha o arquivo pelo histórico do git ` +
          `(ao renumerar, o drizzle-kit grava o snapshot novo por cima do que já tem o mesmo número)`,
      );
      prev = undefined;
      continue;
    }
    if (prev && snap.prevId !== prev.snap.id)
      problems.push(
        `${e.tag}: meta/${prefix}_snapshot.json aponta para ${snap.prevId}, mas o snapshot de ${prev.tag} ` +
          `é ${prev.snap.id}; algum snapshot foi sobrescrito ou trocado`,
      );
    prev = { tag: e.tag, snap };
  }
  return problems;
}
