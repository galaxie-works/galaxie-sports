import { createHash } from 'node:crypto';

/**
 * Id determinístico no formato UUID v7 (#1935): os 48 bits do tempo vêm de `at` (o Feed e o chat ordenam pelo id) e o
 * resto vem do sha-256 da chave. Rodar o seed de novo gera os mesmos ids, e o `on conflict do nothing` não duplica.
 */
export function seedId(key: string, at: Date): string {
  const h = createHash('sha256').update(`galaxie-seed:${key}`).digest();
  const b = Buffer.alloc(16);
  const ms = BigInt(Math.max(0, Math.floor(at.getTime())));
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  h.copy(b, 6, 0, 10);
  b[6] = (b[6]! & 0x0f) | 0x70; // versão 7
  b[8] = (b[8]! & 0x3f) | 0x80; // variante RFC 4122
  const x = b.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** Gerador pseudoaleatório com semente (mulberry32): a mesma semente dá as mesmas escolhas a cada execução. */
export function rng(seed: string): () => number {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

/** `n` itens distintos da lista (ou todos, se a lista for menor). */
export function sample<T>(r: () => number, list: readonly T[], n: number): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, Math.max(0, Math.min(n, copy.length)));
}
