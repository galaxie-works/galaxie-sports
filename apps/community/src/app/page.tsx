import { notFound, redirect } from 'next/navigation';

import { appContext } from '@/lib/context';
import { galaxie } from '@/lib/galaxie';
import { fill } from '@/lib/i18n';
import { loginUrl } from '@/lib/session';

const NOTICES = {
  invalida: 'codeInvalid',
  'sem-perfil': 'noProfiles',
  indisponivel: 'unavailable',
} as const;

export default async function Home({ searchParams }: { searchParams: Promise<{ entrada?: string }> }) {
  const ctx = await appContext();
  if (!ctx) notFound();
  const { site, t, session, profileId, host } = ctx;
  const { entrada } = await searchParams;
  const notice = entrada && entrada in NOTICES ? t[NOTICES[entrada as keyof typeof NOTICES]] : null;

  const profiles = session ? await galaxie().profiles(host, session) : null;
  const profile = profiles?.find((p) => p.profile_id === profileId) ?? null;
  if (profiles && !profile) redirect('/perfil');

  if (!profile)
    return (
      <>
        {notice ? <p className="notice">{notice}</p> : null}
        <div className="card">
          <h1>{site.brand_name}</h1>
          <p className="muted">{fill(t.signInLead, { brand: site.brand_name })}</p>
          <a className="button" href={loginUrl(site.login_url, '/')}>
            {t.signIn}
          </a>
        </div>
      </>
    );

  return (
    <div className="card">
      <h1>{fill(t.welcome, { name: profile.nickname })}</h1>
      <p className="muted">{fill(t.communitiesSoon, { brand: site.brand_name })}</p>
      {profiles && profiles.length > 1 ? (
        <a className="button ghost" href="/perfil">
          {t.switchProfile}
        </a>
      ) : null}
    </div>
  );
}
