import type { Redis } from 'ioredis';

/** Resposta pronta guardada no cache (corpo já serializado + validador). */
export interface CachedResponse {
  status: number;
  body: string;
  etag: string;
  tags: string[];
  /** Headers extras a reproduzir (ex.: x-galaxie-source do espelho). */
  headers?: Record<string, string>;
  /** Content-Type quando o corpo não é JSON (ex.: text/calendar). */
  contentType?: string;
  /** Metadados internos, não enviados (ex.: esporte do evento, para checar o plano no HIT). */
  meta?: Record<string, string>;
  storedAt: number;
  /**
   * TTL efetivo (s) com que a entrada foi gravada (o da rota ou o do `load`, ex.: 10 s ao vivo). No HIT, o
   * Cache-Control usa o que resta dele. Ausente em entradas gravadas antes deste campo.
   */
  ttl?: number;
  /**
   * Purgada por uma mudança (#1831). Rota com `staleSec` trata como vencida: uma requisição recalcula e as que
   * chegam durante o recálculo levam esta, como STALE (`no-cache`). Só entrada com `swr` fica marcada: as
   * outras o purge apaga na hora.
   */
  purged?: boolean;
  /**
   * Gravada por rota com `staleSec` (pode servir STALE depois de purgada). Vai como o primeiro campo do JSON
   * (`{"swr":true,...`): o script do purge decide pelo começo da string, sem decodificar o corpo.
   */
  swr?: boolean;
  /**
   * Corpo já comprimido (base64), feito uma vez no load (#1832): o HIT manda `br` ou `gzip` conforme o
   * `Accept-Encoding`, sem comprimir de novo a cada requisição. Ausente em corpo pequeno e em entrada antiga.
   */
  br?: string;
  gzip?: string;
}

/** Cache de respostas por chave, com invalidação por tag (purge). */
export interface ResponseCache {
  get(key: string): Promise<CachedResponse | undefined>;
  /**
   * Grava a entrada. Com `since` (a `purgeMark()` lida antes de montar a resposta), recusa a gravação se
   * alguma tag dela foi purgada depois disso: a resposta pode ter sido lida do banco antes da mudança que
   * motivou o purge. Retorna se gravou.
   */
  set(key: string, value: CachedResponse, ttlSec: number, since?: number): Promise<boolean>;
  /**
   * Invalida as entradas com qualquer uma das tags: a com `swr` fica marcada como `purged` (servida como STALE só
   * durante o recálculo, #1831), as outras são apagadas. Retorna quantas foram invalidadas.
   */
  purgeTags(tags: string[]): Promise<number>;
  /** Marca d'água dos purges (cresce a cada `purgeTags`); leia antes do load e passe a `set`. */
  purgeMark(): Promise<number>;
}

/** Tempo de vida dos índices de tag: maior que o maior TTL servido (24 h). */
const TAG_TTL_SEC = 2 * 24 * 3600;

/**
 * Por quanto tempo a marca do último purge de uma tag é lembrada: bem acima da duração de um load (o
 * timeout da requisição é 30 s).
 */
const PURGE_MARK_TTL_SEC = 300;

/**
 * Grava a entrada e a indexa nas tags numa operação atômica com a checagem das marcas de purge (um purge
 * nunca cai entre a checagem e a gravação). Grava junto a versão da entrada (#1847), uma chave curta que o `get`
 * lê antes de decidir se a cópia já decodificada na memória ainda vale. KEYS = [entrada, versão, ...marcas das
 * tags, ...índices das tags]; ARGV = [valor, ttl, since ('' = sem checagem), nº de tags, ttl dos índices, versão].
 */
const SET_SCRIPT = `
local n = tonumber(ARGV[4])
if ARGV[3] ~= '' then
  local since = tonumber(ARGV[3])
  for i = 1, n do
    local mark = redis.call('GET', KEYS[2 + i])
    if mark and tonumber(mark) > since then return 0 end
  end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('SET', KEYS[2], ARGV[6], 'EX', ARGV[2])
for i = 1, n do
  local idx = KEYS[2 + n + i]
  redis.call('SADD', idx, KEYS[1])
  redis.call('EXPIRE', idx, ARGV[5])
end
return 1
`;

/**
 * Invalida as entradas. KEYS = entradas seguidas das versões delas (mesma ordem). Com `swr` (`{"swr":true,` no começo do JSON): marca como purgada
 * (`{"purged":true,` na frente), mantendo o TTL. Sem `swr`: apaga. Entrada que já sumiu ou já está marcada fica
 * como está. A versão acompanha: ganha um `p` na frente quando a entrada é marcada e some quando ela é
 * apagada, para nenhuma cópia em memória (#1847) sobreviver ao purge. Retorna quantas invalidou. Só o começo da string é lido; a regravação copia o corpo, por isso o
 * chamador manda as chaves em lotes (PURGE_BATCH) para não segurar o Valkey numa tag larga.
 */
const PURGE_SCRIPT = `
local n = 0
local half = #KEYS / 2
for i = 1, half do
  local v = redis.call('GET', KEYS[i])
  local vk = KEYS[half + i]
  if v then
    if string.sub(v, 1, 12) == '{"swr":true,' then
      redis.call('SET', KEYS[i], '{"purged":true,' .. string.sub(v, 2), 'KEEPTTL')
      local ver = redis.call('GET', vk)
      if ver then redis.call('SET', vk, 'p' .. ver, 'KEEPTTL') end
      n = n + 1
    elseif string.sub(v, 1, 15) ~= '{"purged":true,' then
      redis.call('DEL', KEYS[i], vk)
      n = n + 1
    end
  end
end
return n
`;
/** Chaves por chamada do script do purge (cada regravação copia a entrada inteira: corpo de até ~100 KB mais as versões br e gzip em base64). */
const PURGE_BATCH = 50;
const PURGE_COMMAND = 'galaxieCachePurge';
type CachePurgeCommand = (numKeys: number, ...keys: string[]) => Promise<number>;

/** JSON da entrada com `swr` como primeiro campo (o script do purge lê só o começo). Sem `swr`, igual ao de sempre. */
export function serializeEntry(value: CachedResponse): string {
  if (!value.swr) return JSON.stringify(value);
  const { swr: _swr, purged: _purged, ...rest } = value;
  return JSON.stringify({ swr: true, ...rest });
}

/**
 * Versão da entrada (#1847): muda a cada gravação (`storedAt` e ETag) e ganha um `p` quando um purge a marca. O
 * script do purge faz a mesma conta no Valkey, então a versão lida e a calculada da entrada decodificada batem.
 */
export function entryVersion(value: Pick<CachedResponse, 'storedAt' | 'etag' | 'purged'>): string {
  return `${value.purged ? 'p' : ''}${value.storedAt}.${value.etag}`;
}

/** Cópia em memória das entradas já decodificadas (#1847): teto de bytes e de idade. */
export interface DecodedCacheOptions {
  /** Soma dos tamanhos (JSON no Valkey) guardada na memória. 0 desliga. Padrão 32 MB. */
  maxBytes?: number;
  /**
   * Idade máxima da cópia, em ms. A versão no Valkey já invalida a cópia a cada gravação e purge; o teto cobre a
   * troca de versão da API, quando a cópia antiga (que não grava versão) ainda purga. Padrão 1 s.
   */
  maxAgeMs?: number;
  now?: () => number;
}

/**
 * LRU por bytes das entradas decodificadas. Cada HIT na lista ao vivo decodificava ~100 KB de JSON (corpo e
 * versões comprimidas): ~10% da CPU e boa parte do GC no pico. Com a cópia, o HIT lê só a versão (poucos bytes).
 */
class DecodedEntries {
  private readonly map = new Map<
    string,
    { version: string; value: CachedResponse; bytes: number; at: number }
  >();
  private bytes = 0;
  readonly maxBytes: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;

  constructor(options: DecodedCacheOptions = {}) {
    this.maxBytes = options.maxBytes ?? 32 * 1024 * 1024;
    this.maxAgeMs = options.maxAgeMs ?? 1_000;
    this.now = options.now ?? Date.now;
  }

  get(key: string, version: string): CachedResponse | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.version !== version || this.now() - e.at >= this.maxAgeMs) {
      this.delete(key);
      return undefined;
    }
    // mais recente no fim (ordem de inserção do Map)
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
  }

  set(key: string, version: string, value: CachedResponse, bytes: number): void {
    if (bytes > this.maxBytes / 4) return;
    this.delete(key);
    this.map.set(key, { version, value: Object.freeze(value), bytes, at: this.now() });
    this.bytes += bytes;
    for (const [k] of this.map) {
      if (this.bytes <= this.maxBytes) break;
      this.delete(k);
    }
  }

  delete(key: string): void {
    const e = this.map.get(key);
    if (!e) return;
    this.map.delete(key);
    this.bytes -= e.bytes;
  }
}

/** Nome do comando do script no cliente (defineCommand: EVALSHA, com EVAL só quando o Valkey não tem o script). */
const SET_COMMAND = 'galaxieCacheSet';
type CacheSetCommand = (numKeys: number, ...args: (string | number)[]) => Promise<number>;

/**
 * Cache de respostas no Valkey. A checagem de purge durante o load depende de `<prefixo>purge-seq` só crescer.
 * Se a chave sumir (Valkey reiniciado sem persistência, eviction, limpeza manual), ela recomeça do 0 e as
 * marcas ainda vivas (até 5 min) podem ser maiores que a marca lida: a gravação dessas tags é recusada à toa
 * (a resposta sai sem cache, nunca errada). Uma marca lida antes do sumiço e maior que as novas deixa passar
 * uma gravação que devia ser recusada: volta, por uma janela de load, ao comportamento sem a checagem.
 */
export class RedisResponseCache implements ResponseCache {
  private readonly decoded: DecodedEntries;

  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'gs:',
    decoded: DecodedCacheOptions = {},
  ) {
    this.decoded = new DecodedEntries(decoded);
    if (typeof (redis as unknown as Record<string, unknown>)[SET_COMMAND] !== 'function')
      redis.defineCommand(SET_COMMAND, { lua: SET_SCRIPT });
    if (typeof (redis as unknown as Record<string, unknown>)[PURGE_COMMAND] !== 'function')
      redis.defineCommand(PURGE_COMMAND, { lua: PURGE_SCRIPT });
  }

  private key(k: string) {
    return `${this.prefix}cache:${k}`;
  }
  private versionKey(k: string) {
    return `${this.prefix}cver:${k}`;
  }
  /** Versão a partir da chave da entrada como está no índice da tag (`<prefixo>cache:<k>`). */
  private versionKeyOfEntry(entryKey: string) {
    return this.versionKey(entryKey.slice(`${this.prefix}cache:`.length));
  }
  private tagKey(tag: string) {
    return `${this.prefix}tag:${tag}`;
  }
  private markKey(tag: string) {
    return `${this.prefix}purged:${tag}`;
  }
  private seqKey() {
    return `${this.prefix}purge-seq`;
  }

  async get(key: string): Promise<CachedResponse | undefined> {
    if (!this.decoded.maxBytes) return this.fetch(key);
    // só a versão (poucos bytes); a entrada inteira vem do Valkey e é decodificada só quando ela mudou
    const version = await this.redis.get(this.versionKey(key));
    if (version) {
      const hit = this.decoded.get(key, version);
      if (hit) return hit;
    } else {
      this.decoded.delete(key);
    }
    const raw = await this.redis.get(this.key(key));
    if (!raw) return undefined;
    const value = JSON.parse(raw) as CachedResponse;
    // guarda só se a entrada lida é a da versão lida (uma gravação ou purge entre as duas leituras fica de fora)
    if (version && entryVersion(value) === version) this.decoded.set(key, version, value, raw.length);
    return value;
  }

  private async fetch(key: string): Promise<CachedResponse | undefined> {
    const raw = await this.redis.get(this.key(key));
    return raw ? (JSON.parse(raw) as CachedResponse) : undefined;
  }

  async set(key: string, value: CachedResponse, ttlSec: number, since?: number): Promise<boolean> {
    if (ttlSec <= 0) return false;
    const tags = [...new Set(value.tags)];
    const command = (this.redis as unknown as Record<string, CacheSetCommand>)[SET_COMMAND]!;
    const ok = await command.call(
      this.redis,
      2 + 2 * tags.length,
      this.key(key),
      this.versionKey(key),
      ...tags.map((t) => this.markKey(t)),
      ...tags.map((t) => this.tagKey(t)),
      serializeEntry(value),
      Math.ceil(ttlSec),
      since == null ? '' : String(since),
      tags.length,
      TAG_TTL_SEC,
      entryVersion(value),
    );
    return ok === 1;
  }

  async purgeTags(tags: string[]): Promise<number> {
    const unique = [...new Set(tags)];
    if (!unique.length) return 0;
    // marca antes de apagar: o load que começou antes do purge e grava depois dele é recusado em `set`
    const seq = await this.redis.incr(this.seqKey());
    const marks = this.redis.multi();
    for (const tag of unique) marks.set(this.markKey(tag), seq, 'EX', PURGE_MARK_TTL_SEC);
    await marks.exec();
    // marca em vez de apagar (#1831): a rota com staleSec serve a anterior só enquanto um recálculo roda
    const command = (this.redis as unknown as Record<string, CachePurgeCommand>)[PURGE_COMMAND]!;
    let purged = 0;
    for (const tag of unique) {
      const tk = this.tagKey(tag);
      const members = await this.redis.smembers(tk);
      for (let i = 0; i < members.length; i += PURGE_BATCH) {
        const batch = members.slice(i, i + PURGE_BATCH);
        const keys = [...batch, ...batch.map((m) => this.versionKeyOfEntry(m))];
        purged += await command.call(this.redis, keys.length, ...keys);
      }
      await this.redis.del(tk);
    }
    return purged;
  }

  async purgeMark(): Promise<number> {
    return Number((await this.redis.get(this.seqKey())) ?? 0);
  }
}

/** Cache em memória (testes e desenvolvimento sem Valkey). */
export class MemoryResponseCache implements ResponseCache {
  private readonly entries = new Map<string, { value: CachedResponse; expiresAt: number }>();
  private seq = 0;
  private readonly purgedAt = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  async get(key: string): Promise<CachedResponse | undefined> {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (e.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e.value;
  }

  async set(key: string, value: CachedResponse, ttlSec: number, since?: number): Promise<boolean> {
    if (ttlSec <= 0) return false;
    if (since != null && value.tags.some((t) => (this.purgedAt.get(t) ?? 0) > since)) return false;
    if (this.entries.size > 5_000) this.entries.clear();
    this.entries.set(key, { value, expiresAt: this.now() + ttlSec * 1000 });
    return true;
  }

  async purgeTags(tags: string[]): Promise<number> {
    const wanted = new Set(tags);
    if (!wanted.size) return 0;
    this.seq += 1;
    // a marca só precisa durar um load (memória: só dev e testes, então o teto simples basta)
    if (this.purgedAt.size > 5_000) this.purgedAt.clear();
    for (const t of wanted) this.purgedAt.set(t, this.seq);
    let purged = 0;
    for (const [key, e] of this.entries) {
      if (e.value.purged || !e.value.tags.some((t) => wanted.has(t))) continue;
      if (e.value.swr) e.value = { ...e.value, purged: true };
      else this.entries.delete(key);
      purged += 1;
    }
    return purged;
  }

  async purgeMark(): Promise<number> {
    return this.seq;
  }
}
