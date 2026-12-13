import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { guardedLookup, isNotPublicError, isPrivateName, isPublicAddress } from '@galaxie/net-guard';

/**
 * Destinos que um webhook nunca alcança (SSRF) vêm de `@galaxie/net-guard`, a mesma regra das outras buscas de
 * URL de fora: loopback, redes privadas, link-local (metadata 169.254.169.254 das nuvens), CGNAT, multicast,
 * reservadas, de documentação e os formatos IPv6 que embutem um IPv4 (mapeado, compatível, traduzido, NAT64,
 * 6to4, Teredo).
 */

/** O endereço (IP literal) está numa faixa privada/reservada? Nome de host: false (conferido no socket). */
export function isBlockedAddress(address: string): boolean {
  return isIP(address) !== 0 && !isPublicAddress(address);
}

/** O endereço resolvido não entra na mensagem (ela vai para `last_error`, que o operador e o cliente veem). */
export class BlockedTargetError extends Error {
  constructor(host: string) {
    super(`target_blocked: ${host} resolves to an internal, private or reserved address`);
    this.name = 'BlockedTargetError';
  }
}

/**
 * `lookup` do socket que recusa o host se QUALQUER endereço resolvido for bloqueado. A checagem é feita no
 * endereço que o socket vai de fato usar (sem janela entre "resolver para validar" e "resolver para conectar":
 * DNS rebinding).
 */
const webhookLookup = guardedLookup();

/** Host que nunca recebe entrega: IP literal bloqueado ou nome interno (localhost, .local, nome sem ponto…). */
const blockedHost = (host: string): boolean => (isIP(host) ? !isPublicAddress(host) : isPrivateName(host));

export interface WebhookPost {
  headers: OutgoingHttpHeaders;
  body: string;
  timeoutMs: number;
  /** Permite destinos em rede privada/loopback (desenvolvimento e testes). Padrão false. */
  allowPrivateTargets?: boolean;
}

/** Resposta de uma entrega: status e, só em falha, o começo do corpo (diagnóstico no painel, #1007). */
export interface WebhookResponse {
  status: number;
  /** Até `WEBHOOK_EXCERPT_CHARS` caracteres do corpo, sem controle; só quando o status não é 2xx. */
  excerpt?: string;
}

/** Quanto do corpo de uma resposta com falha é lido (bytes) e guardado (caracteres). */
export const WEBHOOK_EXCERPT_BYTES = 1024;
export const WEBHOOK_EXCERPT_CHARS = 300;

/** Trecho legível do corpo: sem caracteres de controle, espaços colapsados. */
export function webhookExcerpt(raw: Buffer): string {
  return (
    raw
      .toString('utf8')
      // eslint-disable-next-line no-control-regex -- tira caracteres de controle de propósito
      .replace(/[\u0000-\u001f\u007f\ufffd]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, WEBHOOK_EXCERPT_CHARS)
  );
}

/**
 * POST de uma entrega: devolve o status HTTP (sem seguir redirects). Corpo da resposta descartado em 2xx; em falha,
 * só o primeiro KiB é lido (o resto é cortado), para o painel mostrar o que o receptor respondeu.
 * Sem `allowPrivateTargets`, destinos em rede privada/reservada falham com BlockedTargetError — no IP
 * literal da URL e em cada resolução de DNS do socket.
 */
export function postWebhookResponse(url: string, post: WebhookPost): Promise<WebhookResponse> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const host = target.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (!post.allowPrivateTargets && blockedHost(host)) return reject(new BlockedTargetError(host));
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(
      target,
      {
        method: 'POST',
        headers: { ...post.headers, 'content-length': Buffer.byteLength(post.body) },
        signal: AbortSignal.timeout(post.timeoutMs),
        // conexão própria: um socket do pool global aberto sem o `lookup` conferido nunca é reaproveitado
        agent: false,
        ...(post.allowPrivateTargets ? {} : { lookup: webhookLookup }),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) {
          res.resume();
          return resolve({ status });
        }
        // corpo comprimido não vira texto legível: só o aviso
        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
        if (encoding && encoding !== 'identity') {
          res.destroy();
          return resolve({ status, excerpt: `(corpo comprimido: ${encoding.slice(0, 20)})` });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          const excerpt = webhookExcerpt(Buffer.concat(chunks).subarray(0, WEBHOOK_EXCERPT_BYTES));
          resolve(excerpt ? { status, excerpt } : { status });
        };
        res.on('data', (chunk: Buffer) => {
          if (done) return;
          chunks.push(chunk);
          size += chunk.length;
          if (size >= WEBHOOK_EXCERPT_BYTES) {
            finish();
            res.destroy();
          }
        });
        res.on('end', finish);
        // corpo cortado ou timeout no meio: fica o que chegou (o status já veio)
        res.on('error', finish);
        res.on('close', finish);
      },
    );
    // recusa do `lookup` (nome que resolve para rede privada) vira o erro de sempre, sem o IP resolvido
    req.on('error', (err) => reject(isNotPublicError(err) ? new BlockedTargetError(host) : err));
    req.end(post.body);
  });
}

/** Só o status (compatível com o transporte antigo). */
export function postWebhook(url: string, post: WebhookPost): Promise<number> {
  return postWebhookResponse(url, post).then((r) => r.status);
}
