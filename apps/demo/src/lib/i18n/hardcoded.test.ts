/**
 * Nenhum texto de interface escrito direto no código: tudo passa pelos dicionários (`lib/i18n/messages`).
 * Varredura do fonte (os comentários saem pelo parser do TypeScript): texto entre tags JSX, atributos de texto visível com
 * valor literal, strings com letras do português ou do espanhol (ã, ç, é, ñ, ¿…) e frases em inglês sem acento
 * (maiúscula e três palavras ou mais, #2172) fora de comentários. Os componentes gerados pelo shadcn/ReUI ficam
 * de fora.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..');

const IGNORED_DIRS = /^components\/(ui|reui|animate-ui|smoothui|examples)\/|^lib\/i18n\/messages\//;

/** Marca e nomes próprios que são iguais em todos os idiomas. */
const ALLOWED = new Set([
  'Galaxie Sports',
  'Galaxie Works',
  'Galactical Sports XP',
  // nome de cada idioma no próprio idioma (seletor de idioma)
  'Português (Brasil)',
  'Español',
  // francês só no widget (#1113): o seletor do Builder mostra o nome no próprio idioma
  'Français (Canada)',
  // formato da chave, código de país e domínio reservado para exemplos (RFC 2606): iguais em todos os idiomas
  'gs_pk_live_…',
  'BR',
  'https://app.example.com',
]);

/** Pendências conhecidas, cada uma com a issue que a resolve: `arquivo:texto`. Não crescer esta lista. */
const PENDING = new Set([
  'lib/engage/country-policies.ts:país repetido', // #2513
  'lib/engage/country-policies.ts:só pode endurecer', // #2513
]);

/** Marca, no comentário da linha de cima, texto que não é interface (prompt do modelo, por exemplo). */
const IGNORE_NEXT_LINE = 'i18n-ignore-next-line';

/** Linhas que não são interface: logs, erros internos e os tipos da trilha (identificadores). */
const IGNORED_LINE = /console\.(info|warn|error|log)|new Error\(|\bkind[=:]\s*['"{]|^\s*\|\s*'|\{ pt: '/;

const USER_FACING_ATTR =
  /\b(title|placeholder|aria-label|alt|label|description|tooltip|subtitle)="([^"]*[A-Za-zÀ-ú]{2,}[^"]*)"/g;
const JSX_TEXT = /(?<![=-])>([^<>{}=;()&|?:]*[A-Za-zÀ-ú]{3,}[^<>{}=;()&|?:]*)</g;
/** Frase em inglês sem acento (#2172): maiúscula, três palavras ou mais só de letras, pontuação final opcional. */
const ENGLISH_SENTENCE = /(['"`])([A-Z][a-z]+(?: [A-Za-z][a-z']*){2,}[.!?]?)\1/g;
const PORTUGUESE_STRING = /(['"`])((?:(?!\1)[^\\\n]|\\.)*[ãõçâêôáéíóúñ¿¡ÃÕÇÁÉÍÓÚÑ](?:(?!\1)[^\\\n]|\\.)*)\1/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    const rel = relative(SRC, path).replace(/\\/g, '/');
    if (!/\.tsx?$/.test(rel) || /\.test\.tsx?$/.test(rel) || IGNORED_DIRS.test(rel)) return [];
    return [path];
  });
}

/** HTTP: "404 Not Found", "403 MODULE_NOT_IN_PLAN" (protocolo, igual em todos os idiomas). */
const HTTP_STATUS = /^\d{3}( [A-Za-z_ ]+)?$/;

/**
 * Troca comentários e strings de várias linhas (exemplos de JSON e de código nas docs, com dados reais
 * da API) por espaços, mantendo as linhas no lugar. Os comentários vêm do parser do TypeScript: um `//` ou
 * `/*` dentro de uma string (o código de exemplo entregue ao cliente) não é comentário e segue varrido (#2122).
 */
function stripComments(code: string, path: string): string {
  // comentário JSX (`{/* … */}`): o parser não devolve como trivia de nenhum token
  code = code.replace(/\{\/\*[\s\S]*?\*\/\}/g, (c) => c.replace(/[^\n]/g, ' '));
  const sf = ts.createSourceFile(
    path,
    code,
    ts.ScriptTarget.Latest,
    false,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const ranges = new Map<number, number>();
  const collect = (r: ts.CommentRange) => void ranges.set(r.pos, r.end);
  const visit = (node: ts.Node) => {
    // o texto JSX não tem trivia: um "// …" ali é texto da tela
    if (node.kind !== ts.SyntaxKind.JsxText)
      ts.forEachLeadingCommentRange(code, node.pos, (pos, end) =>
        collect({ pos, end, kind: ts.SyntaxKind.SingleLineCommentTrivia }),
      );
    // log de console (mesmo quebrado em várias linhas): não é interface
    if (ts.isCallExpression(node) && /^console\.(info|warn|error|log)$/.test(node.expression.getText(sf)))
      ranges.set(node.getStart(sf), node.end);
    // template de várias linhas (exemplo de JSON ou de código com dados reais da API): fora da varredura
    if (
      (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) &&
      node.getText(sf).includes('\n')
    )
      ranges.set(node.getStart(sf), node.end);
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  const chars = code.split('');
  for (const [pos, end] of ranges) for (let i = pos; i < end; i++) if (chars[i] !== '\n') chars[i] = ' ';
  return chars.join('');
}

function findHardcoded(path: string): string[] {
  const rel = relative(SRC, path).replace(/\\/g, '/');
  const raw = readFileSync(path, 'utf8');
  const rawLines = raw.split('\n');
  const lines = stripComments(raw, path).split('\n');
  const tsx = rel.endsWith('.tsx');
  const found: string[] = [];
  lines.forEach((line, i) => {
    if (IGNORED_LINE.test(line) || rawLines[i - 1]?.includes(IGNORE_NEXT_LINE)) return;
    const texts = [
      ...(tsx ? [...line.matchAll(JSX_TEXT)].map((m) => m[1]!.trim()) : []),
      ...(tsx ? [...line.matchAll(USER_FACING_ATTR)].map((m) => m[2]!) : []),
      ...[...line.matchAll(PORTUGUESE_STRING)].map((m) => m[2]!),
      ...[...line.matchAll(ENGLISH_SENTENCE)].map((m) => m[2]!),
    ];
    for (const text of new Set(texts))
      if (!ALLOWED.has(text) && !HTTP_STATUS.test(text) && !PENDING.has(`${rel}:${text}`))
        found.push(`${rel}:${i + 1}  ${text}`);
  });
  return found;
}

describe('textos de interface', () => {
  it('vêm dos dicionários, não do código', () => {
    const files = [join(SRC, 'app'), join(SRC, 'components'), join(SRC, 'lib')].flatMap(sourceFiles);
    expect(files.length).toBeGreaterThan(30);
    expect(files.flatMap(findHardcoded)).toEqual([]);
  });
});
