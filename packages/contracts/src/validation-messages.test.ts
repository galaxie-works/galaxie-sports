/**
 * #2097: as mensagens de validação dos contratos chegam ao integrador em `errors[].message` (fromZodError na API), e
 * erro da API pública é sempre em inglês. Este teste lê o código-fonte e recusa texto em português nas mensagens.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('.', import.meta.url));

// Onde nasce a mensagem de uma validação: message:, addIssue, ou o 2º argumento de regex/refine. A mensagem pode vir
// na mesma linha ou nas duas seguintes (refine de várias linhas), e no fecho `}, '...')` de um refine longo.
const MESSAGE_LINE = /message:|addIssue\(|\.(regex|refine)\(/;
const CLOSING_MESSAGE = /^\s*\}\s*,\s*['`"]/;
const WINDOW = 3;
const LITERAL = /'([^'\\]|\\.)*'|`([^`\\]|\\.)*`|"([^"\\]|\\.)*"/g;
const PORTUGUESE =
  /[áàâãéêíóôõúç]|\b(use o|use um|use só|use de|só|obrigat|inválid|desconhecid|inexistente|código|caminho|mercado|tipo\(s\)|fuso|chave|letras|números|ou|sem|nada|prefixo|reservad|mudar|para|de)\b/i;

function sources(): string[] {
  return readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
}

describe('mensagens de validação dos contratos (#2097)', () => {
  it('estão em inglês', () => {
    const found: string[] = [];
    for (const file of sources()) {
      const lines = readFileSync(join(dir, file), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (line.trimStart().startsWith('//') || line.trimStart().startsWith('*')) return;
        const start = MESSAGE_LINE.test(line) ? i : CLOSING_MESSAGE.test(line) ? i : -1;
        if (start < 0) return;
        const span = CLOSING_MESSAGE.test(line) ? 1 : WINDOW;
        for (let j = start; j < Math.min(lines.length, start + span); j++) {
          const text = lines[j]!;
          if (j > start && (text.trimStart().startsWith('.') || text.includes('meta('))) break;
          for (const literal of text.match(LITERAL) ?? []) {
            if (PORTUGUESE.test(literal)) found.push(`${file}:${j + 1} ${literal}`);
          }
        }
      });
    }
    expect(found).toEqual([]);
  });
});
