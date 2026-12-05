import { notFound } from 'next/navigation';

import { AppWidgets } from '@/components/app-widgets';
import { CommunityView } from '@/components/community-view';
import { fill } from '@/lib/i18n';
import { signedIn } from '@/lib/signed-in';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CommunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const me = await signedIn(`/c/${id}`);
  const { t, site } = me;
  if (!me.widgets) return <p className="muted">{fill(t.notReady, { brand: site.brand_name })}</p>;
  return (
    <>
      <a className="back" href="/">
        ← {t.back}
      </a>
      <AppWidgets config={me.widgets}>
        <CommunityView
          id={id}
          locale={me.locale}
          liveChat={site.modules.live_chat}
          shopWidgetId={site.modules.shopping ? site.shop_widget_id : null}
          t={{
            tabFeed: t.tabFeed,
            tabGames: t.tabGames,
            tabPlay: t.tabPlay,
            tabMembers: t.tabMembers,
            tabShop: t.tabShop,
            members: t.members,
            loading: t.loading,
            loadMore: t.loadMore,
            empty: t.empty,
            error: t.error,
            joinToSee: t.joinToSee,
            adultsOnlyList: t.adultsOnlyList,
            roomOpen: t.roomOpen,
            roomSoon: t.roomSoon,
            roomClosed: t.roomClosed,
            notFoundTitle: t.notFoundTitle,
          }}
        />
      </AppWidgets>
    </>
  );
}
