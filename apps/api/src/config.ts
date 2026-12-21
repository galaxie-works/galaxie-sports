import { BlockList, isIP } from 'node:net';
import type { ServerOptions } from './server.js';

const csv = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const positiveInt = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${name} deve ser um inteiro ≥ 0 (recebido "${value}").`);
  return n;
};

/**
 * Opções de hardening lidas do ambiente (docs/11 §4, SECURITY.md):
 * - `CORS_ORIGINS` — origens separadas por vírgula (`*` = qualquer); vazio = sem CORS;
 * - `ADMIN_KEY_HASHES` — hashes `sha256$...` das chaves administrativas (vazio = /internal desligado);
 * - `ADMIN_IP_ALLOWLIST` — IPs/CIDRs autorizados em /internal;
 * - `TRUST_PROXY` — `true`, `false` ou lista de IPs/CIDRs dos proxies confiáveis;
 * - `CLOUDFLARE_IPS` — faixas da Cloudflare (#2231): com elas, o `request.ip` é o torcedor que a Cloudflare gravou no
 *   `X-Forwarded-For`, e não o ponto da borda (ver `trustOneCloudflareHop`);
 * - `API_BODY_LIMIT` (bytes), `HSTS_MAX_AGE` (s), `USAGE_FLUSH_MS`, `USAGE_PERSIST_MS`;
 * - `PUBLISHABLE_RATE_LIMIT_PER_MINUTE` — limite da chave publicável por chave × IP (padrão 60);
 * - `AUTH_ATTEMPTS_PER_MINUTE` — tentativas de autenticação fora do cache por IP e por prefixo (padrão 60);
 * - `COMMUNITY_APP_DOMAIN` — domínio base dos subdomínios do App da Comunidade (#1029), como `community.galaxiesports.com`;
 * - `COMMUNITY_APP_KEY_HASHES` e `COMMUNITY_APP_IP_ALLOWLIST` — chave do servidor do app em `/internal/community-app`.
 */
export function hardeningFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<ServerOptions> {
  const out: Partial<ServerOptions> = {};
  const origins = csv(env.CORS_ORIGINS);
  if (origins.length) out.cors = { origins };

  const keyHashes = csv(env.ADMIN_KEY_HASHES);
  if (keyHashes.length) out.admin = { keyHashes, ipAllowlist: csv(env.ADMIN_IP_ALLOWLIST) };

  const appDomain = env.COMMUNITY_APP_DOMAIN?.trim().toLowerCase();
  const appKeys = csv(env.COMMUNITY_APP_KEY_HASHES);
  if (appDomain || appKeys.length)
    out.communityApp = {
      ...(appDomain ? { baseDomain: appDomain } : {}),
      keyHashes: appKeys,
      ipAllowlist: csv(env.COMMUNITY_APP_IP_ALLOWLIST),
    };

  const tp = env.TRUST_PROXY?.trim();
  if (tp === 'true') out.trustProxy = true;
  else if (tp && tp !== 'false') {
    const cloudflare = csv(env.CLOUDFLARE_IPS);
    out.trustProxy = cloudflare.length ? trustOneCloudflareHop(csv(tp), cloudflare) : csv(tp);
  }

  const bodyLimit = positiveInt('API_BODY_LIMIT', env.API_BODY_LIMIT);
  if (bodyLimit) out.bodyLimit = bodyLimit;
  const hsts = positiveInt('HSTS_MAX_AGE', env.HSTS_MAX_AGE);
  if (hsts) out.security = { hstsMaxAgeSec: hsts };
  const flush = positiveInt('USAGE_FLUSH_MS', env.USAGE_FLUSH_MS);
  if (flush) out.usageFlushIntervalMs = flush;
  const persist = positiveInt('USAGE_PERSIST_MS', env.USAGE_PERSIST_MS);
  if (persist) out.usagePersistIntervalMs = persist;
  const pkLimit = positiveInt('PUBLISHABLE_RATE_LIMIT_PER_MINUTE', env.PUBLISHABLE_RATE_LIMIT_PER_MINUTE);
  if (pkLimit) out.publishableRateLimitPerMinute = pkLimit;
  const authAttempts = positiveInt('AUTH_ATTEMPTS_PER_MINUTE', env.AUTH_ATTEMPTS_PER_MINUTE);
  if (authAttempts) out.authThrottle = { attemptsPerMinute: authAttempts };
  return out;
}

const blockListOf = (cidrs: string[]): BlockList => {
  const list = new BlockList();
  for (const item of cidrs) {
    const [address = '', bits] = item.split('/');
    const family = isIP(address);
    if (!family) continue;
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (bits === undefined) list.addAddress(address, type);
    else if (/^\d+$/.test(bits)) list.addSubnet(address, Number(bits), type);
  }
  return list;
};

const inList = (list: BlockList, address: string): boolean => {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '');
  const family = isIP(plain);
  return family !== 0 && list.check(plain, family === 6 ? 'ipv6' : 'ipv4');
};

/**
 * `trustProxy` do Fastify atrás de Traefik e Cloudflare (#2231). Confia no salto 0 (quem conectou: o gateway da rede,
 * `TRUST_PROXY`) e em UM salto da Cloudflare (o ponto da borda que o Traefik acrescentou). Não confia em mais nada: um
 * Worker de outra conta também sai por um endereço da Cloudflare e escreve o `X-Forwarded-For` que quiser, então pular
 * mais de um salto da Cloudflare devolveria o valor inventado por ele.
 */
export function trustOneCloudflareHop(
  proxies: string[],
  cloudflare: string[],
): (address: string, hop: number) => boolean {
  const local = blockListOf(proxies);
  const edge = blockListOf(cloudflare);
  return (address, hop) => (hop === 0 ? inList(local, address) : hop === 1 ? inList(edge, address) : false);
}
