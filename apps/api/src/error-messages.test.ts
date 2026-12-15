/**
 * #2209: erro da API é contrato público e sai sempre em inglês (`title`, `detail` e `errors[].message`). Este teste
 * lê o código-fonte (AST do TypeScript) e recusa texto em português onde nasce um erro HTTP:
 * - argumentos de `problems.*(…)`, `new ProblemError(…)` e dos atalhos locais que os embrulham (`bad`, `counted`);
 * - `message:` (o `errors[]` e o `addIssue` do zod);
 * - a mensagem do zod em `.regex/.refine/.min/.max/.length/…(…, 'texto')`, que vira `errors[].message`.
 * Log do pino, CLI, semente e erro interno (o handler troca o 500 por um texto genérico) podem ficar em português
 * (regra 4 do CONTRIBUTING). Mensagem guardada numa constante e passada depois não é vista: o caso comum é o literal.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('.', import.meta.url));
// fora da superfície HTTP: linha de comando e semente rodam no terminal da operação
const SKIP_DIRS = new Set(['cli', 'seed-galaxie']);
const ERROR_HELPERS = new Set(['bad', 'counted']);
const ZOD_MESSAGE_METHODS = new Set([
  'regex',
  'refine',
  'superRefine',
  'min',
  'max',
  'length',
  'startsWith',
  'endsWith',
  'includes',
  'email',
  'url',
  'uuid',
]);

const PORTUGUESE =
  /[áàâãéêíóôõúç]|\b(use o|use um|desconhecid[oa]|invalid[oa]|obrigatori[oa]|nao|precisa|perfil|jogo|chave|plano|banco de dados|exclu[ií]d[oa]|encontrad[oa]|permitid[oa]|configurad[oa]|sem|para|ou|ao|pelo|pela|deve|existe)\b/i;
const URL_LIKE = /\b[\w.-]+\.(com|br|io|dev|org)\b\S*/gi;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : sources(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

/** O alvo é a origem de um erro HTTP? */
function isErrorCall(node: ts.CallExpression | ts.NewExpression): boolean {
  const callee = node.expression;
  if (ts.isNewExpression(node)) return ts.isIdentifier(callee) && callee.text === 'ProblemError';
  if (ts.isIdentifier(callee)) return ERROR_HELPERS.has(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  if (ts.isIdentifier(callee.expression) && callee.expression.text === 'problems') return true;
  return ZOD_MESSAGE_METHODS.has(callee.name.text);
}

/** Literais de texto dentro de um nó (template literal conta as partes fixas). */
function literals(node: ts.Node, out: ts.Node[] = []): ts.Node[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
    out.push(node);
    return out;
  }
  // função passada ao refine/superRefine: o texto dela é verificado pelo `message:` lá dentro
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return out;
  ts.forEachChild(node, (child) => void literals(child, out));
  return out;
}

function textOf(node: ts.Node, file: ts.SourceFile): string {
  if (ts.isTemplateExpression(node))
    return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
  return (node as ts.StringLiteral).text ?? node.getText(file);
}

describe('mensagens de erro da API (#2209)', () => {
  it('estão em inglês', () => {
    const found = new Set<string>();
    for (const path of sources(root)) {
      const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
      const check = (node: ts.Node) => {
        for (const lit of literals(node)) {
          const text = textOf(lit, file).replace(URL_LIKE, '');
          if (PORTUGUESE.test(text)) {
            const line = file.getLineAndCharacterOfPosition(lit.getStart(file)).line + 1;
            found.add(`${relative(root, path)}:${line} ${lit.getText(file)}`);
          }
        }
      };
      const visit = (node: ts.Node) => {
        if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && isErrorCall(node))
          for (const arg of node.arguments ?? []) check(arg);
        // `message: tr(locale, {pt, es, en})` é conteúdo localizado (aviso do hipismo), não erro: só o literal conta
        if (
          ts.isPropertyAssignment(node) &&
          node.name.getText(file) === 'message' &&
          !ts.isCallExpression(node.initializer)
        )
          check(node.initializer);
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    expect([...found]).toEqual([]);
  });
});
