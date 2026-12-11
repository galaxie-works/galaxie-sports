/**
 * Nomes de pessoas e times gravados com entidade HTML do fornecedor ("A. N&amp;apos;Guessan"): grava
 * decodificado (#2444, #2450). A ingestão já grava limpo; isto corrige o que veio antes e o que só chega
 * por feed de referência. Idempotente; não chama o fornecedor. Sem `--aplicar`, só conta e mostra exemplos.
 *   pnpm --filter @galaxie/ingestor names:decode [--aplicar]
 */
import { closeDb, createDb, decodeEntities, participant, person } from '@galaxie/db';
import { eq, or, sql } from 'drizzle-orm';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Defina DATABASE_URL (.env).');
const apply = process.argv.includes('--aplicar');

const decoded = (v: string | null) => (v == null ? v : decodeEntities(v));
const hasEntity = (col: unknown) => sql`${col} ~ '&#?[A-Za-z0-9]+;'`;

const db = createDb(url, { max: 2 });
try {
  const people = await db
    .select({ id: person.id, name: person.name, firstName: person.firstName, lastName: person.lastName })
    .from(person)
    .where(or(hasEntity(person.name), hasEntity(person.firstName), hasEntity(person.lastName)));
  const teams = await db
    .select({ id: participant.id, name: participant.name, shortName: participant.shortName })
    .from(participant)
    .where(or(hasEntity(participant.name), hasEntity(participant.shortName)));

  const personFixes = people
    .map((p) => ({
      ...p,
      next: { name: decodeEntities(p.name), firstName: decoded(p.firstName), lastName: decoded(p.lastName) },
    }))
    .filter(
      (p) => p.next.name !== p.name || p.next.firstName !== p.firstName || p.next.lastName !== p.lastName,
    );
  const teamFixes = teams
    .map((t) => ({ ...t, next: { name: decodeEntities(t.name), shortName: decoded(t.shortName) } }))
    .filter((t) => t.next.name !== t.name || t.next.shortName !== t.shortName);

  console.table({
    pessoas: { com_entidade: people.length, a_corrigir: personFixes.length },
    times: { com_entidade: teams.length, a_corrigir: teamFixes.length },
  });
  for (const p of personFixes.slice(0, 10)) console.log(`  pessoa ${p.id}: ${p.name} → ${p.next.name}`);
  for (const t of teamFixes.slice(0, 10)) console.log(`  time ${t.id}: ${t.name} → ${t.next.name}`);

  if (!apply) {
    console.log('\nNada gravado. Rode de novo com --aplicar para corrigir.');
  } else {
    for (const p of personFixes)
      await db
        .update(person)
        .set({ ...p.next, updatedAt: new Date() })
        .where(eq(person.id, p.id));
    for (const t of teamFixes)
      await db
        .update(participant)
        .set({ ...t.next, updatedAt: new Date() })
        .where(eq(participant.id, t.id));
    console.log(`\nCorrigidos: ${personFixes.length} pessoas, ${teamFixes.length} times.`);
  }
} finally {
  await closeDb(db);
}
