import postgres from 'postgres';

export interface UnvalidatedConstraint {
  table: string;
  name: string;
  kind: 'check' | 'foreign key';
}

/**
 * CHECKs e FKs que ficaram `NOT VALID` no banco. Uma migration que valida em `DO … EXCEPTION` (0293) não derruba o
 * deploy quando há linha antiga fora da regra, e o `RAISE WARNING` dela some (o cliente descarta notices): esta
 * consulta, rodada no fim do migrate, é o que deixa o que ficou sem validar visível no log.
 */
export async function unvalidatedConstraints(url: string): Promise<UnvalidatedConstraint[]> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const rows = await sql<{ table: string; name: string; contype: 'c' | 'f' }[]>`
      select c.conrelid::regclass::text as "table", c.conname as name, c.contype
        from pg_constraint c
        join pg_namespace n on n.oid = c.connamespace
       where not c.convalidated and c.contype in ('c', 'f')
         and n.nspname not in ('pg_catalog', 'information_schema')
       order by 1, 2`;
    return rows.map((r) => ({
      table: r.table,
      name: r.name,
      kind: r.contype === 'c' ? 'check' : 'foreign key',
    }));
  } finally {
    await sql.end();
  }
}
