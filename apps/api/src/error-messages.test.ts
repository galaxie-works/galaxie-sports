/**
 * #2209: erro da API é contrato público e sai sempre em inglês (`title`, `detail` e `errors[].message`). Este teste
 * lê o código-fonte e recusa texto em português onde nasce um erro HTTP: `problems.*(…)`, `new ProblemError(…)` e
 * `message:` dentro de `errors[]`. Log do pino, CLI e erro interno (que vira 500 genérico) podem ficar em português
 * (regra 4 do CONTRIBUTING).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('.', import.meta.url));
// fora da superfície HTTP: linha de comando e semente rodam no terminal da operação
const SKIP_DIRS = new Set(['cli', 'seed-galaxie']);

const ERROR_LINE = /\bproblems\.\w+\(|new ProblemError\(|\bmessage:\s*['`"]/;
const WINDOW = 4;
const LITERAL = /'([^'\\]|\\.)*'|`([^`\\]|\\.)*`|"([^"\\]|\\.)*"/g;
const PORTUGUESE =
  /[áàâãéêíóôõúç]|\b(use o|use um|desconhecid[oa]|invalid[oa]|obrigatori[oa]|nao|precisa|perfil|jogo|chave|plano|banco de dados|exclu[ií]d[oa]|encontrad[oa]|permitid[oa]|configurad[oa]|sem|para|com|ou|ao|pelo|pela)\b/i;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : sources(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('mensagens de erro da API (#2209)', () => {
  it('estão em inglês', () => {
    const found = new Set<string>();
    for (const file of sources(root)) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!ERROR_LINE.test(line)) return;
        for (let j = i; j < Math.min(lines.length, i + WINDOW); j++) {
          const text = lines[j]!;
          const code = text.trimStart();
          if (code.startsWith('//') || code.startsWith('*')) continue;
          if (j > i && /;\s*$/.test(lines[j - 1]!)) break;
          for (const literal of text.match(LITERAL) ?? []) {
            if (PORTUGUESE.test(literal)) found.add(`${relative(root, file)}:${j + 1} ${literal}`);
          }
        }
      });
    }
    expect([...found]).toEqual([]);
  });
});
