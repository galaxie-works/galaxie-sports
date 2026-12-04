/**
 * Entrada pelo código (`/entrar?code=gch_…&return_to=/…`): o servidor do cliente pediu o código e mandou o torcedor
 * para cá, e o código sai da URL no redirecionamento.
 *
 * Só entra direto quem saiu do próprio app pelo `/login` (cookie `gca_login`, #1807). Sem a marca (entrada iniciada
 * no site do cliente, ou um link de outra pessoa), a sessão fica pendente e o app pergunta "entrar como X?" antes de
 * trocar a Conta deste navegador.
 */
import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import { redirectTo, signInResponse } from '@/lib/sign-in';
import {
  LOGIN_COOKIE,
  PENDING_COOKIE,
  PENDING_TTL_MS,
  cookieOptions,
  packPending,
  readCookie,
  requestHost,
  safeReturnTo,
  unpackPending,
} from '@/lib/session';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const host = requestHost(request.headers);
  const code = url.searchParams.get('code');
  const returnTo = safeReturnTo(url.searchParams.get('return_to'));
  if (!host || !code) return redirectTo(request, '/?entrada=invalida');
  try {
    const client = galaxie();
    if (!(await client.site(host))) return redirectTo(request, '/');
    const redeemed = await client.redeem(host, code);
    if (!redeemed) return redirectTo(request, '/?entrada=invalida');
    if (!redeemed.profiles.length) {
      await client.revoke(host, redeemed.session);
      return redirectTo(request, '/?entrada=sem-perfil');
    }
    if (readCookie(request, LOGIN_COOKIE))
      return signInResponse(
        request,
        { session: redeemed.session, expires: new Date(redeemed.expires_at), profiles: redeemed.profiles },
        returnTo,
      );
    // uma confirmação anterior que ficou pela metade perde a vez
    const previous = unpackPending(readCookie(request, PENDING_COOKIE));
    const res = redirectTo(request, `/entrar/confirmar?return_to=${encodeURIComponent(returnTo)}`);
    res.cookies.set(
      PENDING_COOKIE,
      packPending(redeemed.session, redeemed.expires_at),
      cookieOptions(new Date(Date.now() + PENDING_TTL_MS)),
    );
    if (previous && previous.session !== redeemed.session)
      await client.revoke(host, previous.session).catch(() => {});
    return res;
  } catch (err) {
    if (err instanceof GalaxieAppError) return redirectTo(request, '/?entrada=indisponivel');
    throw err;
  }
}
