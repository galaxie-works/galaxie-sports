import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { appContext } from '@/lib/context';
import { GalaxieAppError, galaxie } from '@/lib/galaxie';
import { fill } from '@/lib/i18n';
import { pendingTag } from '@/lib/sign-in';
import { PENDING_COOKIE, safeReturnTo, unpackPending } from '@/lib/session';

/**
 * "Entrar como X?": o código chegou sem a marca do `/login` (#1807). Mostra os Perfis da Conta do link e só troca a
 * Conta deste navegador se a pessoa confirmar.
 */
export default async function ConfirmSignIn({
  searchParams,
}: {
  searchParams: Promise<{ return_to?: string }>;
}) {
  const ctx = await appContext();
  if (!ctx) notFound();
  const { site, t, host } = ctx;
  const returnTo = safeReturnTo((await searchParams).return_to);
  const pending = unpackPending((await cookies()).get(PENDING_COOKIE)?.value ?? null);
  if (!pending) redirect('/?entrada=invalida');
  const profiles = await galaxie()
    .profiles(host, pending.session)
    .catch((err: unknown) => {
      if (err instanceof GalaxieAppError) redirect('/?entrada=indisponivel');
      throw err;
    });
  if (!profiles?.length) redirect('/?entrada=invalida');
  return (
    <div className="card">
      <h1>{fill(t.confirmTitle, { name: profiles.map((p) => p.nickname).join(', ') })}</h1>
      <p className="muted">{fill(t.confirmLead, { brand: site.brand_name })}</p>
      <ul className="profiles static">
        {profiles.map((p) => (
          <li key={p.profile_id}>
            <span className="avatar" aria-hidden="true">
              {p.avatar_url ? <img src={p.avatar_url} alt="" /> : [...p.nickname][0]?.toUpperCase()}
            </span>
            <span>
              <strong>{p.nickname}</strong>
              {p.age_band === '13_17' ? <span className="muted"> · {t.teen}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <div className="actions">
        <form action="/entrar/continuar" method="post">
          <input type="hidden" name="return_to" value={returnTo} />
          <input type="hidden" name="pending" value={pendingTag(pending.session)} />
          <button type="submit" className="button">
            {t.confirmYes}
          </button>
        </form>
        <form action="/entrar/cancelar" method="post">
          <button type="submit" className="button ghost">
            {t.confirmNo}
          </button>
        </form>
      </div>
    </div>
  );
}
