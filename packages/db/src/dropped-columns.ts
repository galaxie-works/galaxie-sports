/**
 * `DROP COLUMN` de uma coluna que o schema do drizzle da versão anterior ainda declara (#1928).
 *
 * O `insert` do drizzle nomeia toda coluna declarada na tabela, com `default` nas que não vieram:
 * `insert into "chat"."room" ("tenant_id", "event_id", "shield") values ($1, $2, default)`. Nos segundos em que a
 * versão antiga roda sobre o schema novo (o migrate vem antes da troca), qualquer insert dela na tabela falha com
 * 42703 se a coluna já caiu. Por isso a coluna sai de `packages/db/src/schema` no PR que para de usá-la (PR A, sem
 * migration), e o `contrair` seguinte leva só o `DROP COLUMN` (docs/runbooks/migrations.md).
 *
 * Aqui só a leitura: as colunas que a migration tira e, entre elas, as que ainda aparecem no schema dado (o da base
 * do PR, no CI). A procura é de texto, como a do resto do check: `chat.table('room', { … x: boolean('shield') … })`.
 */

export interface DroppedColumn {
  /** Linha (1-based) do `DROP`. */
  line: number;
  /** Schema do Postgres (`public` quando a migration não diz). */
  schema: string;
  table: string;
  column: string;
}

export interface SchemaSource {
  file: string;
  text: string;
}

const NAME = String.raw`(?:"[^"]+"|[A-Za-z_]\w*)`;
const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1) : s.toLowerCase());
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tira comentários sem mudar posições (o resto do texto fica igual, nomes entre aspas inclusive). */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
}

/** Toda coluna que a migration remove com `ALTER TABLE … DROP [COLUMN] [IF EXISTS] x`. */
export function droppedColumns(sql: string): DroppedColumn[] {
  const text = stripComments(sql);
  const out: DroppedColumn[] = [];
  const alter = new RegExp(
    String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${NAME})(?:\s*\.\s*(${NAME}))?([^;]*)`,
    'gi',
  );
  for (const a of text.matchAll(alter)) {
    const [first, second, body] = [a[1]!, a[2], a[3]!];
    const schema = second ? unquote(first) : 'public';
    const table = unquote(second ?? first);
    const bodyAt = a.index + a[0].length - body.length;
    const drop = new RegExp(String.raw`\bDROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(${NAME})`, 'gi');
    for (const d of body.matchAll(drop)) {
      const raw = d[1]!;
      // DROP CONSTRAINT / DEFAULT / NOT NULL / IDENTITY / EXPRESSION não tiram coluna
      if (!raw.startsWith('"') && /^(constraint|default|not|identity|expression|column)$/i.test(raw))
        continue;
      out.push({
        line: text.slice(0, bodyAt + d.index).split('\n').length,
        schema,
        table,
        column: unquote(raw),
      });
    }
  }
  return out;
}

/** As colunas removidas que o schema do drizzle ainda declara, com o arquivo onde estão. */
export function stillDeclared(
  dropped: DroppedColumn[],
  sources: SchemaSource[],
): Array<DroppedColumn & { file: string }> {
  // variável → schema do Postgres (`export const chat = pgSchema('chat')`), em qualquer arquivo
  const schemaOf = new Map<string, string>();
  for (const s of sources)
    for (const m of s.text.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*pgSchema\(\s*['"]([^'"]+)['"]\s*\)/g))
      schemaOf.set(m[1]!, m[2]!);
  // ajudantes de coluna (`const createdAt = () => timestamp('created_at', …)`, `function chatId() {…}`), em qualquer
  // arquivo: a tabela que chama `createdAt()` declara `created_at` sem o nome aparecer no bloco dela
  const helperColumn = new Map<string, string>();
  for (const s of sources) {
    const defs = [
      ...s.text.matchAll(
        /(?:^|\n)\s*(?:export\s+)?(?:(?:const|let)\s+(\w+)\s*=\s*(?:\([^)]*\)|\w+)\s*=>|function\s+(\w+)\s*\()/g,
      ),
    ];
    defs.forEach((m) => {
      const start = m.index + m[0].length;
      // o corpo vai até a próxima declaração de topo do arquivo (ajudante ou não)
      const next = /\n(?:export\s+)?(?:const|let|function|class)\b/g;
      next.lastIndex = start;
      const body = s.text.slice(start, next.exec(s.text)?.index ?? s.text.length);
      if (/\.table\(|\bpgTable\(/.test(body)) return;
      const column = /\w\(\s*['"]([^'"]+)['"]/.exec(body)?.[1];
      if (column) helperColumn.set((m[1] ?? m[2])!, column);
    });
  }
  const hits: Array<DroppedColumn & { file: string }> = [];
  for (const d of dropped) {
    const helpers = [...helperColumn].filter(([, c]) => c === d.column).map(([h]) => escape(h));
    for (const s of sources) {
      const tables = [
        ...s.text.matchAll(/\b(\w+)\.table\(\s*['"]([^'"]+)['"]|\bpgTable\(\s*['"]([^'"]+)['"]/g),
      ];
      const at = tables.findIndex((t) =>
        t[3] !== undefined
          ? d.schema === 'public' && t[3] === d.table
          : t[2] === d.table && schemaOf.get(t[1]!) === d.schema,
      );
      if (at === -1) continue;
      const block = s.text.slice(tables[at]!.index, tables[at + 1]?.index ?? s.text.length);
      const direct = new RegExp(String.raw`\w\(\s*['"]${escape(d.column)}['"]`);
      const viaHelper = helpers.length ? new RegExp(String.raw`:\s*(?:${helpers.join('|')})\s*\(`) : null;
      if (direct.test(block) || viaHelper?.test(block)) hits.push({ ...d, file: s.file });
    }
  }
  return hits;
}

/**
 * Colunas que já saíram do schema do drizzle e esperam o `contrair` (`packages/db/pending-drops.txt`, uma
 * `schema.tabela.coluna` por linha, `#` comenta). Entre o PR que tira a coluna do schema e o `contrair`, o
 * `drizzle-kit generate` do check de drift propõe o `DROP` dela: com a coluna listada, o check aceita.
 */
export function parsePendingDrops(text: string): Set<string> {
  return new Set(
    text
      .split('\n')
      .map((l) => l.replace(/#.*/, '').trim())
      .filter(Boolean),
  );
}

/**
 * As declarações da migration gerada que não são um `DROP COLUMN` de coluna pendente. Vazio = a migration só tira
 * colunas que esperam o `contrair`, e o drift é o esperado.
 */
export function unexpectedDrift(sql: string, pending: Set<string>): string[] {
  const out: string[] = [];
  for (const raw of stripComments(sql).split(';')) {
    const statement = raw.replace(/\s+/g, ' ').trim();
    if (!statement) continue;
    const drops = droppedColumns(statement);
    const only = new RegExp(String.raw`^ALTER TABLE ${NAME}(?:\s*\.\s*${NAME})? DROP COLUMN ${NAME}$`, 'i');
    const d = drops[0];
    if (drops.length !== 1 || !only.test(statement) || !pending.has(`${d!.schema}.${d!.table}.${d!.column}`))
      out.push(statement);
  }
  return out;
}
