/**
 * Proxy da página do responsável legal (#1108) para a API: `POST /api/guardian/view`, `/verify` e `/decide`. Sem
 * sessão e sem chave: o segredo do link vai no corpo, e a API confere. Aqui só o limite por pessoa (IP do Traefik),
 * porque a API vê um IP só para todos os responsáveis. Nada do corpo vai para o log.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { BodyTooLargeError, clientAddress, readBodyWithLimit } from '@/lib/cache/request-guard';
import { API_URL } from '@/lib/galaxie/server';

const ACTIONS = new Set(['view', 'verify', 'decide', 'revoke', 'settings']);
const PER_MINUTE = 20;
const MAX_BODY = 4 * 1024;
const hits = new Map<string, { count: number; resetAt: number }>();

/** Janela fixa em memória por IP (o site roda num contêiner; a API tem a trava geral). */
export function allow(ip: string, now = Date.now()): boolean {
  let w = hits.get(ip);
  if (!w || w.resetAt <= now) {
    if (hits.size >= 10_000) hits.clear();
    w = { count: 0, resetAt: now + 60_000 };
    hits.set(ip, w);
  }
  w.count += 1;
  return w.count <= PER_MINUTE;
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const headers = { 'cache-control': 'no-store' };
  if (!ACTIONS.has(action)) return NextResponse.json({ title: 'Not found' }, { status: 404, headers });
  if (!allow(clientAddress(request.headers) ?? 'local'))
    // i18n-ignore-next-line: título de problema da API (protocolo), não é tela
    return NextResponse.json({ title: 'Too many requests' }, { status: 429, headers });
  let body: string;
  try {
    body = await readBodyWithLimit(request, MAX_BODY);
  } catch (err) {
    if (err instanceof BodyTooLargeError)
      // i18n-ignore-next-line: título de problema da API (protocolo), não é tela
      return NextResponse.json({ title: 'Payload too large' }, { status: 413, headers });
    throw err;
  }
  try {
    const res = await fetch(`${API_URL}/v1/guardian-consent/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => null);
    return NextResponse.json(json, { status: res.status, headers });
  } catch {
    return NextResponse.json({ title: 'Unavailable' }, { status: 503, headers });
  }
}
