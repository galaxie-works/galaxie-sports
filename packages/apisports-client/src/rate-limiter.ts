export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Espaçamento por chave (uma por API/esporte): no máximo 1 chamada a cada 60/perMinute segundos
 * (6 s no free). Sem rajada inicial — um cliente novo não pode disparar o minuto inteiro de uma vez,
 * o que estouraria o limite e pode levar a bloqueio pelo firewall do fornecedor.
 * As chamadas são serializadas por chave para que a ordem de espera seja justa.
 */
interface Bucket {
  tokens: number;
  updatedAt: number;
  queue: Promise<unknown>;
  /** Número da última vaga tomada (#2634): só ela pode ser devolvida, e uma vez. */
  taken: number;
  returned: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private perMinute: number,
    private readonly clock: Clock = systemClock,
  ) {}

  setPerMinute(perMinute: number): void {
    this.perMinute = perMinute;
  }

  /** Espera a vaga e devolve o número dela, para `giveBack`. */
  take(key: string): Promise<number> {
    const bucket = this.buckets.get(key) ?? {
      tokens: 1,
      updatedAt: this.clock.now(),
      queue: Promise.resolve(),
      taken: 0,
      returned: 0,
    };
    this.buckets.set(key, bucket);
    const next = bucket.queue.then(() => this.acquire(bucket));
    bucket.queue = next.catch(() => {});
    return next;
  }

  /**
   * Devolve a vaga tomada por uma chamada que não saiu (#2053): ex.: o Governor recusou porque outro processo já está
   * buscando a mesma requisição. O balde nunca passa de uma vaga.
   *
   * Só vale para a última vaga tomada (#2634): se outra chamada já tomou a seguinte, a vaga devolvida já foi reposta
   * pelo tempo e devolvê-la deixaria passar uma chamada a mais na janela do minuto.
   */
  giveBack(key: string, ticket: number): void {
    const bucket = this.buckets.get(key);
    if (!bucket || ticket !== bucket.taken || bucket.returned === ticket) return;
    bucket.returned = ticket;
    bucket.tokens = Math.min(1, bucket.tokens + 1);
  }

  private async acquire(bucket: Bucket): Promise<number> {
    const ratePerMs = this.perMinute / 60_000;
    for (;;) {
      const now = this.clock.now();
      bucket.tokens = Math.min(1, bucket.tokens + (now - bucket.updatedAt) * ratePerMs);
      bucket.updatedAt = now;
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return ++bucket.taken;
      }
      await this.clock.sleep(Math.ceil((1 - bucket.tokens) / ratePerMs));
    }
  }
}
