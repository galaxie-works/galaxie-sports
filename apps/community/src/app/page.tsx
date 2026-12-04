import { notFound } from 'next/navigation';

import { AppWidgets } from '@/components/app-widgets';
import { Communities } from '@/components/communities';
import { appContext } from '@/lib/context';
import { fill } from '@/lib/i18n';
import { loginUrl } from '@/lib/session';
import { signedIn } from '@/lib/signed-in';

const NOTICES = {
  invalida: 'codeInvalid',
  'sem-perfil': 'noProfiles',
  indisponivel: 'unavailable',
} as const;

export default async function Home({ searchParams }: { searchParams: Promise<{ entrada?: string }> }) {
  const ctx = await appContext();
  if (!ctx) notFound();
  const { site, t } = ctx;
  const { entrada } = await searchParams;
  const notice = entrada && entrada in NOTICES ? t[NOTICES[entrada as keyof typeof NOTICES]] : null;

  if (!ctx.session)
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

  const me = await signedIn('/');
  return (
    <>
      {notice ? <p className="notice">{notice}</p> : null}
      <h1>{fill(t.welcome, { name: me.profile.nickname })}</h1>
      {me.widgets ? (
        <AppWidgets config={me.widgets}>
          <Communities
            t={{
              members: t.members,
              memberOf: t.memberOf,
              loading: t.loading,
              noCommunities: t.noCommunities,
              error: t.error,
            }}
          />
        </AppWidgets>
      ) : (
        <p className="muted">{fill(t.notReady, { brand: site.brand_name })}</p>
      )}
    </>
  );
}
