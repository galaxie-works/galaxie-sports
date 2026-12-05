/**
 * App da Comunidade (#1026, #1029): a demo é o primeiro cliente. O app manda quem não tem sessão para a "página de
 * login do cliente", que aqui é `/community-handoff?return_to=…`: com a sessão da demo e o perfil de torcedor, a rota
 * pede o token `gft_`, troca por um código de uso único (`POST /v1/community-app/handoffs`, chave da demo, só no
 * servidor) e redireciona para o app. O token nunca passa pela URL.
 */
import { isCommunityAppPath } from '@galaxie/contracts';
import { API_URL, apiHeaders } from '@/lib/galaxie/server';

export { COMMUNITY_HANDOFF_PATH, FAN_PROFILE_PARAM } from './community-app-paths';

/** `return_to` que o app mandou: só um caminho dele (começa com uma barra só, sem espaços). */
export function safeAppReturn(value: string | null): string | undefined {
  if (!value || value.length > 500 || !isCommunityAppPath(value)) return undefined;
  return value;
}

export type HandoffResult =
  { ok: true; url: string } | { ok: false; reason: 'not_configured' | 'under_min_age' | 'unavailable' };

export async function requestCommunityHandoff(
  token: string,
  returnTo: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<HandoffResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${API_URL}/v1/community-app/handoffs`, {
      method: 'POST',
      headers: apiHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(returnTo ? { tokens: [token], return_to: returnTo } : { tokens: [token] }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  // 409: o site do app não foi configurado (ou está desligado) no tenant da demo; 403: módulo fora do plano
  if (res.status === 409 || res.status === 403) return { ok: false, reason: 'not_configured' };
  // 400 com token válido = nenhum Perfil com 13 anos ou mais
  if (res.status === 400) return { ok: false, reason: 'under_min_age' };
  if (res.status !== 201) return { ok: false, reason: 'unavailable' };
  const body = (await res.json().catch(() => null)) as { data?: { url?: unknown } } | null;
  const url = body?.data?.url;
  if (typeof url !== 'string' || !isAppUrl(url)) return { ok: false, reason: 'unavailable' };
  return { ok: true, url };
}

/** https; http só no `*.localhost` do dev (`COMMUNITY_APP_DOMAIN=localhost:3100`). */
export function isAppUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.username || u.password) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && /(^|\.)localhost$/.test(u.hostname));
  } catch {
    return false;
  }
}
