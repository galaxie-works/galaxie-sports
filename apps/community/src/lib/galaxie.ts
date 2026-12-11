/**
 * Conversa do servidor do app com a API (`/internal/community-app/*`), com a chave do app (`GALAXIE_APP_KEY`, só no
 * servidor). O navegador nunca fala com essas rotas: os segredos da sessão ficam no cookie httpOnly e só passam
 * aqui, no corpo do pedido.
 */

export interface SiteInfo {
  tenant_id: string;
  slug: string;
  brand_name: string;
  logo_url: string | null;
  primary_color: string;
  accent_color: string | null;
  login_url: string;
  default_locale: string;
  /** Chave publicável do cliente para o navegador; sem ela, o app só mostra a entrada. */
  publishable_key: string | null;
  /** Widget Shopping do Builder (só com o módulo `shopping`). */
  shop_widget_id: string | null;
  modules: { gamification: boolean; shopping: boolean; live_chat: boolean };
}

export interface AppProfile {
  profile_id: string;
  nickname: string;
  avatar_url: string | null;
  age_band: '13_17' | '18plus';
  /** Idioma do Perfil (pt-BR, es-xx, en); ausente em API antiga. */
  locale?: string;
}

export interface IssuedToken {
  token: string;
  expires_at: string;
  profile_id: string;
}

/** A API recusou (`status`) ou não respondeu (`status` 503). */
export class GalaxieAppError extends Error {
  constructor(readonly status: number) {
    super(`a API respondeu ${status}`);
    this.name = 'GalaxieAppError';
  }
}

export interface GalaxieAppClientOptions {
  apiUrl: string;
  appKey: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Quanto tempo o site de um host fica guardado neste processo (a marca muda pouco). */
  siteTtlMs?: number;
}

export class GalaxieAppClient {
  private readonly sites = new Map<string, { at: number; site: SiteInfo | null }>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly siteTtlMs: number;

  constructor(private readonly options: GalaxieAppClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.siteTtlMs = options.siteTtlMs ?? 60_000;
  }

  private async post<T>(
    path: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; data: T | null }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.options.apiUrl}/internal/community-app/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-galaxie-app-key': this.options.appKey },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new GalaxieAppError(503);
    }
    if (res.status === 204) return { status: 204, data: null };
    if (!res.ok) return { status: res.status, data: null };
    const json = (await res.json()) as { data?: T };
    return { status: res.status, data: json.data ?? null };
  }

  /** O site do host, ou null se o host não tem app ativo. Guarda por um minuto, inclusive o "não tem". */
  async site(host: string): Promise<SiteInfo | null> {
    const key = host.toLowerCase();
    const hit = this.sites.get(key);
    if (hit && this.now() - hit.at < this.siteTtlMs) return hit.site;
    const r = await this.post<SiteInfo>('sites/resolve', { host: key });
    if (r.status !== 200 && r.status !== 404) throw new GalaxieAppError(r.status);
    const site = r.status === 200 ? r.data : null;
    this.sites.set(key, { at: this.now(), site });
    if (this.sites.size > 1_000) this.sites.delete(this.sites.keys().next().value!);
    return site;
  }

  /** Troca o código por uma sessão. Código inválido, usado ou vencido: null. */
  async redeem(
    host: string,
    code: string,
  ): Promise<{ session: string; expires_at: string; profiles: AppProfile[] } | null> {
    const r = await this.post<{ session: string; expires_at: string; profiles: AppProfile[] }>('sessions', {
      host,
      code,
    });
    if (r.status === 400) return null;
    if (r.status !== 201 || !r.data) throw new GalaxieAppError(r.status);
    return r.data;
  }

  /** Perfis da sessão; sessão vencida ou encerrada: null. */
  async profiles(host: string, session: string): Promise<AppProfile[] | null> {
    const r = await this.post<{ profiles: AppProfile[] }>('sessions/profiles', { host, session });
    if (r.status === 401) return null;
    if (r.status !== 200 || !r.data) throw new GalaxieAppError(r.status);
    return r.data.profiles;
  }

  /** Token `gft_` do Perfil; sessão vencida ou Perfil fora dela: null. */
  async token(host: string, session: string, profileId: string): Promise<IssuedToken | null> {
    const r = await this.post<IssuedToken>('sessions/token', { host, session, profile_id: profileId });
    if (r.status === 401 || r.status === 403 || r.status === 404) return null;
    if (r.status !== 201 || !r.data) throw new GalaxieAppError(r.status);
    return r.data;
  }

  async revoke(host: string, session: string): Promise<void> {
    await this.post('sessions/revoke', { host, session });
  }
}

let shared: GalaxieAppClient | undefined;

/** O cliente do processo, com as variáveis do ambiente. */
export function galaxie(): GalaxieAppClient {
  if (!shared) {
    const apiUrl = process.env.GALAXIE_API_URL ?? 'http://localhost:8080';
    const appKey = process.env.GALAXIE_APP_KEY;
    if (!appKey) throw new GalaxieAppError(503);
    shared = new GalaxieAppClient({ apiUrl: apiUrl.replace(/\/$/, ''), appKey });
  }
  return shared;
}
