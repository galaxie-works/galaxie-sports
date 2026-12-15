/**
 * Teto do cadastro público antes de criar o usuário (#2115). O limite do Better Auth fica no envio do código, que
 * vem depois do `createUser`: sem este teto, um script enchia a tabela de usuários (e Ajustes › Usuários) e
 * consultava à vontade quais domínios têm trial. Conta por IP e, para e-mail de empresa, por domínio (domínio de
 * e-mail grátis é de todo mundo e não entra). Fica na memória do processo, como os outros tetos da demo (um
 * processo por contêiner); reiniciar zera a contagem, o que só devolve o teto, nunca abre mais do que ele.
 */

/** Cadastros novos por IP na janela: uma equipe atrás do mesmo NAT ainda cabe. */
export const SIGNUPS_PER_IP = 5;
/** Cadastros novos por domínio de empresa na janela. */
export const SIGNUPS_PER_DOMAIN = 10;
export const SIGNUP_WINDOW_MS = 60 * 60_000;

export class SignupLimiter {
  /** `ip:…` ou `domain:…` → instantes dos cadastros aceitos na janela. */
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly perIp = SIGNUPS_PER_IP,
    private readonly perDomain = SIGNUPS_PER_DOMAIN,
    private readonly windowMs = SIGNUP_WINDOW_MS,
  ) {}

  /**
   * Conta a tentativa; `false` quando o IP ou o domínio já passou do teto. Sem IP conhecido (chamada local), só o
   * domínio conta. Nada é contado quando a tentativa é recusada.
   */
  take(ip: string | null, domain: string | null, now = Date.now()): boolean {
    this.prune(now);
    const keys = [
      ...(ip ? [{ key: `ip:${ip}`, max: this.perIp }] : []),
      ...(domain ? [{ key: `domain:${domain.toLowerCase()}`, max: this.perDomain }] : []),
    ];
    if (keys.some(({ key, max }) => (this.hits.get(key)?.length ?? 0) >= max)) return false;
    for (const { key } of keys) this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
    return true;
  }

  private prune(now: number) {
    const since = now - this.windowMs;
    for (const [key, times] of this.hits) {
      const kept = times.filter((t) => t > since);
      if (kept.length) this.hits.set(key, kept);
      else this.hits.delete(key);
    }
  }
}
