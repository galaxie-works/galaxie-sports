import { notFound } from 'next/navigation';

import { AppWidgets } from '@/components/app-widgets';
import { GameRoom } from '@/components/game-room';
import { fill } from '@/lib/i18n';
import { signedIn } from '@/lib/signed-in';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sala do Jogo (o chat ao vivo do jogo), aberta pela aba Jogos de uma Comunidade. */
export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const me = await signedIn(`/sala/${id}`);
  if (!me.site.modules.live_chat) notFound();
  const { t, site } = me;
  if (!me.widgets) return <p className="muted">{fill(t.notReady, { brand: site.brand_name })}</p>;
  return (
    <>
      <a className="back" href="/">
        ← {t.back}
      </a>
      <AppWidgets config={me.widgets}>
        <GameRoom eventId={id} />
      </AppWidgets>
    </>
  );
}
