import { AppWidgets } from '@/components/app-widgets';
import { MyProfile } from '@/components/my-profile';
import { fill } from '@/lib/i18n';
import { signedIn } from '@/lib/signed-in';

export default async function MePage() {
  const me = await signedIn('/eu');
  const { t, site } = me;
  return (
    <>
      <h1>{t.navProfile}</h1>
      {me.widgets ? (
        <AppWidgets config={me.widgets}>
          <MyProfile
            gamification={site.modules.gamification}
            t={{
              loading: t.loading,
              error: t.error,
              retry: t.retry,
              teen: t.teen,
              profileManaged: fill(t.profileManaged, { brand: site.brand_name }),
            }}
          />
        </AppWidgets>
      ) : (
        <p className="muted">{fill(t.notReady, { brand: site.brand_name })}</p>
      )}
      {me.profiles.length > 1 ? (
        <a className="button ghost" href="/perfil">
          {t.switchProfile}
        </a>
      ) : null}
    </>
  );
}
