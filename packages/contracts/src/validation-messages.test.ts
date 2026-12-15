/**
 * #2097: as mensagens de validação dos contratos chegam ao integrador em `errors[].message` (fromZodError na API), e
 * erro da API pública é sempre em inglês. Este teste lê o código-fonte e recusa texto em português nas mensagens.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = new URL('.', import.meta.url).pathname;

// Linhas que dão mensagem a uma validação: message:, addIssue, ou o 2º argumento de regex/refine/min/max/length.
const MESSAGE_LINE = /message:|addIssue\(|\.(regex|refine|min|max|length|startsWith|endsWith|includes)\(/;
const LITERAL = /'([^'\\]|\\.)*'|`([^`\\]|\\.)*`|"([^"\\]|\\.)*"/g;
const PORTUGUESE =
  /[áàâãéêíóôõúç]|\b(use o|use um|use só|use de|só|obrigat|inválid|desconhecid|inexistente|código|caminho|mercado|tipo\(s\)|fuso|chave|letras|números|ou)\b/i;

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
        if (!MESSAGE_LINE.test(line)) return;
        for (const literal of line.match(LITERAL) ?? []) {
          if (PORTUGUESE.test(literal)) found.push(`${file}:${i + 1} ${literal}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});
