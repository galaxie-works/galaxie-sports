/**
 * Migration que contrai o schema. A troca de versão é lado a lado e o candidato roda o migrate antes da troca:
 * por alguns segundos a versão antiga e a nova usam o mesmo banco, então toda migration precisa servir às duas.
 * Coluna, tabela e índice novos (expandir) servem; remover, renomear, mudar o tipo ou exigir NOT NULL (contrair)
 * quebram a versão antiga e, depois de aplicadas, também a volta do código. Elas só entram num PR próprio com o
 * rótulo `contrair`, depois do deploy que parou de usar o que sai (docs/runbooks/migrations.md).
 *
 * Aqui só a leitura do SQL: `destructiveStatements` devolve o que contrai. Quem decide se o PR pode é o CI
 * (`destructive-migrations-cli.ts`), pelo rótulo.
 *
 * O que conta, de propósito conservador (o rótulo é barato, o schema quebrado em produção não é):
 *  - qualquer `DROP` (tabela, coluna, constraint, índice, tipo, view…), menos `DROP DEFAULT`, `DROP NOT NULL`,
 *    `DROP IDENTITY` e `DROP EXPRESSION`, que só afrouxam a coluna. `DROP INDEX [CONCURRENTLY] [IF EXISTS]` conta
 *    mesmo quando o índice foi trocado por outro: a versão antiga ainda pode depender dele (um índice único é o
 *    alvo do `ON CONFLICT` do código velho). Cria o novo num PR, tira o velho no `contrair` seguinte;
 *  - qualquer `RENAME` (tabela, coluna, constraint, índice, valor de enum);
 *  - `ALTER COLUMN … [SET DATA] TYPE` e `SET NOT NULL`;
 *  - `ADD COLUMN … NOT NULL` sem `DEFAULT` (nem `GENERATED`/`serial`): o INSERT da versão antiga, que não conhece
 *    a coluna, passa a falhar;
 *  - `TRUNCATE` (o comando; um trigger `BEFORE TRUNCATE` não conta).
 * Comentários, texto entre aspas simples e nomes entre aspas duplas não contam (uma coluna chamada "drop" é só
 * uma coluna). `ADD CONSTRAINT`, `UPDATE`/`DELETE` e `CREATE INDEX` sem CONCURRENTLY também podem estragar a
 * versão antiga, mas dependem do caso; ficam para a revisão (runbook).
 */

export interface DestructiveStatement {
  /** Linha (1-based) onde a declaração destrutiva começa. */
  line: number;
  /** A regra que pegou, ex.: `DROP COLUMN`, `RENAME COLUMN`, `SET NOT NULL`. */
  rule: string;
  /** O trecho do arquivo, numa linha só. */
  excerpt: string;
}

/**
 * O mesmo texto, do mesmo tamanho, sem o que não é código: comentários (`--` e blocos) viram espaço, e o conteúdo
 * de textos `'…'` e de nomes `"…"` vira `_`. Os índices e as linhas batem com o arquivo original.
 */
function mask(text: string): string {
  const blank = (s: string, fill: string) => s.replace(/[^\n]/g, fill);
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '-' && text[i + 1] === '-') {
      const nl = text.indexOf('\n', i);
      const end = nl === -1 ? text.length : nl;
      out += blank(text.slice(i, end), ' ');
      i = end;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close === -1 ? text.length : close + 2;
      out += blank(text.slice(i, end), ' ');
      i = end;
    } else if (c === "'" || c === '"') {
      // aspas repetidas dentro ('' ou "") escapam a própria aspa; em E'…' a barra também escapa o caractere seguinte
      const escapes = c === "'" && /^[eE]$/.test(text[i - 1] ?? '') && !/\w/.test(text[i - 2] ?? '');
      let close = i + 1;
      while (close < text.length && !(text[close] === c && text[close + 1] !== c))
        close += text[close] === c || (escapes && text[close] === '\\') ? 2 : 1;
      out += c + blank(text.slice(i + 1, close), '_') + (close < text.length ? c : '');
      i = close + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * O que vem depois de `from` até a vírgula seguinte fora de parênteses (ou o fim do comando): inteiro (`full`) e
 * sem o que está entre parênteses (`top`, onde `CHECK (x IS NOT NULL)` não atrapalha a procura de NOT NULL).
 */
function columnDefinition(statement: string, from: number): { full: string; top: string } {
  let depth = 0;
  let full = '';
  let top = '';
  for (let i = from; i < statement.length; i++) {
    const c = statement[i]!;
    if (c === ',' && depth === 0) break;
    full += c;
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (depth === 0) top += c;
  }
  return { full, top };
}

/** Depois de `ADD` sem a palavra COLUMN, isto não é uma coluna. */
const NOT_A_COLUMN = new Set([
  'CONSTRAINT',
  'PRIMARY',
  'FOREIGN',
  'UNIQUE',
  'CHECK',
  'EXCLUDE',
  'VALUE',
  'ATTRIBUTE',
  'TABLE',
  'SCHEMA',
]);

const IDENT = String.raw`(?:"[^"]*"|\w+)`;

export function destructiveStatements(text: string): DestructiveStatement[] {
  const masked = mask(text);
  const found: Array<DestructiveStatement & { at: number }> = [];
  const lineAt = (at: number) => masked.slice(0, at).split('\n').length;
  const add = (at: number, rule: string) => {
    const end = masked.indexOf(';', at);
    const excerpt = text
      .slice(at, end === -1 ? undefined : end)
      .replace(/\s+/g, ' ')
      .trim();
    found.push({
      at,
      line: lineAt(at),
      rule,
      excerpt: excerpt.length > 100 ? `${excerpt.slice(0, 100)}…` : excerpt,
    });
  };

  let offset = 0;
  for (const statement of masked.split(';')) {
    for (const m of statement.matchAll(/\bDROP\s+(MATERIALIZED\s+VIEW|\w+|"[^"]*")/gi)) {
      // `DROP "coluna"` (sem a palavra COLUMN) é um DROP COLUMN
      const kind = m[1]!.startsWith('"') ? 'COLUMN' : m[1]!.toUpperCase().replace(/\s+/g, ' ');
      // ALTER COLUMN … DROP DEFAULT / NOT NULL / IDENTITY / EXPRESSION só afrouxa a coluna
      if (['DEFAULT', 'NOT', 'IDENTITY', 'EXPRESSION'].includes(kind)) continue;
      add(offset + m.index, `DROP ${kind}`);
    }
    for (const m of statement.matchAll(/\bRENAME(?:\s+(COLUMN|TO|CONSTRAINT|VALUE|ATTRIBUTE)\b)?/gi)) {
      add(offset + m.index, m[1] ? `RENAME ${m[1].toUpperCase()}` : 'RENAME');
    }
    for (const m of statement.matchAll(
      new RegExp(String.raw`\bALTER\s+(?:COLUMN\s+)?${IDENT}\s+(?:SET\s+DATA\s+)?TYPE\b`, 'gi'),
    )) {
      add(offset + m.index, 'ALTER COLUMN TYPE');
    }
    for (const m of statement.matchAll(/\bSET\s+NOT\s+NULL\b/gi)) add(offset + m.index, 'SET NOT NULL');
    for (const m of statement.matchAll(
      new RegExp(String.raw`\bADD\s+(COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(${IDENT})`, 'gi'),
    )) {
      // COLUMN é opcional no Postgres: `ADD x integer NOT NULL` também é uma coluna nova
      if (!m[1] && NOT_A_COLUMN.has(m[2]!.toUpperCase())) continue;
      const { full, top } = columnDefinition(statement, m.index + m[0].length);
      // `DEFAULT NULL` não preenche nada: o INSERT da versão antiga ainda leva NULL
      const defaulted =
        /\b(?:DEFAULT|GENERATED|SERIAL|BIGSERIAL|SMALLSERIAL)\b/i.test(top) &&
        !/\bDEFAULT\s+\(*\s*NULL\b/i.test(full);
      if (/\bNOT\s+NULL\b/i.test(top) && !defaulted) add(offset + m.index, 'ADD COLUMN NOT NULL sem DEFAULT');
    }
    // o comando TRUNCATE; o evento de um trigger (`BEFORE TRUNCATE`, `OR TRUNCATE`) não apaga nada
    for (const m of statement.matchAll(/(?<!\b(?:BEFORE|AFTER|OR)\s+)\bTRUNCATE\b/gi))
      add(offset + m.index, 'TRUNCATE');
    offset += statement.length + 1;
  }
  return found.sort((a, b) => a.at - b.at).map(({ at: _at, ...rest }) => rest);
}

/**
 * `CHECK` ou `FOREIGN KEY` acrescentado a uma tabela que já existe sem `NOT VALID` (#2099). Não contrai o schema,
 * mas valida a tabela inteira segurando a trava: `ACCESS EXCLUSIVE` no CHECK, e no FK `SHARE ROW EXCLUSIVE` também
 * na tabela referenciada (a escrita nela para). O padrão é a 0277: a migration acrescenta com `NOT VALID` e a
 * seguinte, separada, faz o `VALIDATE CONSTRAINT`, que só pega `SHARE UPDATE EXCLUSIVE`. Coluna nova com
 * `REFERENCES`/`CHECK` na definição valida do mesmo jeito (separe em `ADD COLUMN` e `ADD CONSTRAINT … NOT VALID`).
 * `PRIMARY KEY`/`UNIQUE` sem `USING INDEX` constroem o índice com `ACCESS EXCLUSIVE`. Tabela criada no mesmo
 * arquivo não conta (está vazia). O corpo `$$…$$` de função não é mascarado e pode dar aviso a mais. O CI só
 * avisa: em tabela pequena a trava é curta, e a decisão fica na revisão.
 */
export function validatingConstraints(text: string): DestructiveStatement[] {
  const masked = mask(text);
  // nome como o Postgres o lê: entre aspas fica como está, sem aspas vai para minúsculas; sem schema, vale o `public`
  const name = (raw: string) => {
    const parts = [...raw.matchAll(/"([^"]*)"|(\w+)/g)].map((p) => p[1] ?? p[2]!.toLowerCase());
    return (parts.length === 1 ? ['public', ...parts] : parts).join('.');
  };
  const tableRef = String.raw`(${IDENT}(?:\s*\.\s*${IDENT})?)`;
  // `CREATE TABLE IF NOT EXISTS` não prova que a tabela é nova: se ela já existe, o comando não faz nada e o
  // CHECK seguinte varre as linhas antigas. Só o `CREATE TABLE` sem a condição libera o aviso.
  const created = new Set<string>();
  for (const m of masked.matchAll(
    new RegExp(String.raw`\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(IF\s+NOT\s+EXISTS\s+)?${tableRef}`, 'gi'),
  )) {
    if (m[1]) continue;
    const at = m.index + m[0].length - m[2]!.length;
    created.add(name(text.slice(at, at + m[2]!.length)));
  }
  const found: DestructiveStatement[] = [];
  let offset = 0;
  for (const statement of masked.split(';')) {
    const alter = new RegExp(
      String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${tableRef}`,
      'i',
    ).exec(statement);
    if (alter) {
      const at = offset + alter.index + alter[0].length - alter[1]!.length;
      const table = name(text.slice(at, at + alter[1]!.length));
      if (!created.has(table)) {
        const push = (index: number, length: number, rule: string) => {
          const excerpt = text
            .slice(offset + alter.index, offset + index + length)
            .replace(/\s+/g, ' ')
            .trim();
          found.push({
            line: masked.slice(0, offset + index).split('\n').length,
            rule,
            excerpt: excerpt.length > 100 ? `${excerpt.slice(0, 100)}…` : excerpt,
          });
        };
        for (const m of statement.matchAll(
          new RegExp(
            String.raw`\bADD\s+(?:CONSTRAINT\s+${IDENT}\s+)?(CHECK|FOREIGN\s+KEY|PRIMARY\s+KEY|UNIQUE)\b`,
            'gi',
          ),
        )) {
          const kind = m[1]!.toUpperCase().replace(/\s+/g, ' ');
          const { full, top } = columnDefinition(statement, m.index + m[0].length);
          if (kind === 'PRIMARY KEY' || kind === 'UNIQUE') {
            // constrói o índice com ACCESS EXCLUSIVE (nem a leitura passa); o seguro é o índice concurrently antes e
            // `ADD CONSTRAINT … USING INDEX`
            if (!/\bUSING\s+INDEX\b/i.test(top))
              push(m.index, m[0].length + full.length, `ADD ${kind} sem USING INDEX`);
            continue;
          }
          if (/\bNOT\s+VALID\b/i.test(full)) continue;
          push(m.index, m[0].length + full.length, `ADD ${kind} sem NOT VALID`);
        }
        // coluna nova com REFERENCES ou CHECK na própria definição: valida igual, e não aceita NOT VALID ali
        for (const m of statement.matchAll(
          new RegExp(String.raw`\bADD\s+(COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(${IDENT})`, 'gi'),
        )) {
          if (!m[1] && NOT_A_COLUMN.has(m[2]!.toUpperCase())) continue;
          const { full, top } = columnDefinition(statement, m.index + m[0].length);
          const inline = /\bREFERENCES\b/i.test(top) ? 'REFERENCES' : /\bCHECK\b/i.test(top) ? 'CHECK' : null;
          if (inline) push(m.index, m[0].length + full.length, `ADD COLUMN com ${inline}`);
        }
      }
    }
    offset += statement.length + 1;
  }
  return found;
}
