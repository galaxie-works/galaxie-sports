import { BlockList, isIP } from 'node:net';

/**
 * Proteções da rota interna de revalidação, que o proxy deixa passar sem sessão (o chamador é o próprio
 * servidor): origem local e corpo com teto, lido em stream (um corpo grande nunca é carregado inteiro).
 */

/** Endereços do próprio host. */
export function isLoopback(address: string | null | undefined): boolean {
  if (!address) return false;
  const a = address.trim().toLowerCase();
  return a === '::1' || a.startsWith('127.') || a.startsWith('::ffff:127.');
}

/**
 * Proxies confiáveis na frente da demo, além do próprio host: `DEMO_TRUSTED_PROXIES`, CIDRs separados por vírgula
 * (ex.: as faixas da Cloudflare quando o domínio passa pelo proxy dela). Lido uma vez por processo.
 */
function trustedProxies(raw = process.env.DEMO_TRUSTED_PROXIES): BlockList {
  const list = new BlockList();
  list.addSubnet('127.0.0.0', 8, 'ipv4');
  list.addAddress('::1', 'ipv6');
  for (const item of (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [address, bits] = item.split('/');
    const family = isIP(address ?? '');
    if (!family) continue;
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (bits === undefined) list.addAddress(address!, type);
    else if (/^\d+$/.test(bits)) list.addSubnet(address!, Number(bits), type);
  }
  return list;
}

let cachedTrusted: BlockList | null = null;

const isTrusted = (list: BlockList, address: string) => {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '');
  const family = isIP(plain);
  return family !== 0 && list.check(plain, family === 6 ? 'ipv6' : 'ipv4');
};

/**
 * Quem conectou no servidor (#2114). Cada proxy ACRESCENTA à direita do `x-forwarded-for` o endereço que viu; o que
 * está à esquerda veio do próprio cliente e pode ser inventado. Por isso a origem é o endereço mais à direita que
 * não é de um proxy confiável (o próprio host e `DEMO_TRUSTED_PROXIES`). Na produção o Traefik descarta o
 * `X-Forwarded-For` que chega de fora e grava só o par que conectou nele; o Next grava o endereço do socket quando
 * o header não veio. Cadeia de proxies: infra/traefik/README.md › IP do cliente.
 */
export function clientAddress(headers: Headers, trusted?: BlockList): string | null {
  const chain = (headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!chain.length) return null;
  const list = trusted ?? (cachedTrusted ??= trustedProxies());
  let i = chain.length - 1;
  while (i >= 0 && isLoopback(chain[i])) i--;
  // No máximo UM salto de proxy confiável (o ponto da Cloudflare que o Traefik acrescentou). Um Worker de outra conta
  // também sai por um endereço da Cloudflare e escreve o X-Forwarded-For que quiser: pular mais de um salto devolveria
  // o valor inventado por ele (#2231).
  if (i > 0 && isTrusted(list, chain[i]!)) i--;
  // todos confiáveis (chamada local): o primeiro da cadeia
  return i >= 0 ? chain[i]! : chain[0]!;
}

/** Só para testes: a lista de proxies a partir de um valor de `DEMO_TRUSTED_PROXIES`. */
export const trustedProxiesFrom = (raw: string) => trustedProxies(raw);

export class BodyTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`corpo acima de ${limit} bytes`);
  }
}

/**
 * Corpo como texto, com teto em bytes: recusa pelo Content-Length antes de ler e, sem ele (ou com ele
 * mentindo), para de ler assim que passa do teto.
 */
export async function readBodyWithLimit(request: Request, limit: number): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit))
    throw new BodyTooLargeError(limit);
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError(limit);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
