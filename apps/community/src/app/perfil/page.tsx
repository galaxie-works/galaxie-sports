import { notFound, redirect } from 'next/navigation';

import { appContext } from '@/lib/context';
import { galaxie } from '@/lib/galaxie';
import { loginUrl, safeReturnTo } from '@/lib/session';

/** Escolha do Perfil: a Conta tem mais de um, e a entrada não disse qual usar. */
export default async function ChooseProfile({
  searchParams,
}: {
  searchParams: Promise<{ return_to?: string }>;
}) {
  const ctx = await appContext();
  if (!ctx) notFound();
  const { site, t, session, host } = ctx;
  const returnTo = safeReturnTo((await searchParams).return_to);
  const profiles = session ? await galaxie().profiles(host, session) : null;
  if (!profiles) redirect(loginUrl(site.login_url, returnTo));
  return (
    <div className="card">
      <h1>{t.chooseProfile}</h1>
      <p className="muted">{t.chooseProfileLead}</p>
      {profiles.length ? (
        <ul className="profiles">
          {profiles.map((p) => (
            <li key={p.profile_id}>
              <form action="/perfil/escolher" method="post">
                <input type="hidden" name="profile_id" value={p.profile_id} />
                <input type="hidden" name="return_to" value={returnTo} />
                <button type="submit">
                  <span className="avatar" aria-hidden="true">
                    {p.avatar_url ? <img src={p.avatar_url} alt="" /> : [...p.nickname][0]?.toUpperCase()}
                  </span>
                  <span>
                    <strong>{p.nickname}</strong>
                    {p.age_band === '13_17' ? <span className="muted"> · {t.teen}</span> : null}
                  </span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="notice">{t.noProfiles}</p>
      )}
    </div>
  );
}
