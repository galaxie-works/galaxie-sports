import jsQRModule from 'jsqr';
import { describe, expect, it } from 'vitest';
import { qrMatrix, qrPath, type QrMatrix } from './core/model.js';

// o pacote é CommonJS: no ESM a função vem no default ou no próprio módulo
const jsQR = ((jsQRModule as unknown as { default?: typeof jsQRModule }).default ??
  jsQRModule) as unknown as (
  data: Uint8ClampedArray,
  width: number,
  height: number,
) => { data: string } | null;

/* QR code do chat na TV (#983): o que o codificador gera, um leitor de verdade (jsQR) lê de volta. */

function decode(matrix: QrMatrix): string | null {
  const scale = 4;
  const quiet = 4;
  const size = (matrix.length + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
        }
    }),
  );
  return jsQR(pixels, size, size)?.data ?? null;
}

describe('QR code (nível M, versões 1 a 10)', () => {
  it('o leitor lê de volta endereços de vários tamanhos, cada um na menor versão que cabe', () => {
    const cases: [string, number][] = [
      ['https://a.b', 1],
      ['https://clube.example.com/jogo/abc', 3],
      [`https://clube.example.com/ao-vivo/sala?jogo=${'x'.repeat(60)}`, 6],
      // versão 7 em diante leva a informação de versão
      [`https://clube.example.com/${'y'.repeat(90)}`, 7],
      [`https://clube.example.com/${'z'.repeat(185)}`, 10],
    ];
    for (const [text, version] of cases) {
      const m = qrMatrix(text)!;
      expect(m.length).toBe(version * 4 + 17);
      expect(decode(m)).toBe(text);
    }
  });

  it('acentos vão em UTF-8', () => {
    const text = 'https://clube.example.com/sala-do-jogo/são-paulo';
    expect(decode(qrMatrix(text)!)).toBe(text);
  });

  it('endereço que não cabe na versão 10 não vira QR', () => {
    expect(qrMatrix(`https://x.y/${'a'.repeat(300)}`)).toBeNull();
  });

  it('o caminho SVG tem um retângulo por sequência escura, com a margem', () => {
    expect(
      qrPath(
        [
          [true, true, false],
          [false, false, true],
        ],
        4,
      ),
    ).toBe('M4 4h2v1h-2zM6 5h1v1h-1z');
  });
});
