import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { ChatRoomPanel, type RoomPermissions } from '@/components/chat/chat-room-panel';
import { RoomHighlightsPanel } from '@/components/chat/room-highlights-panel';
import { RoomPollsPanel } from '@/components/chat/room-polls-panel';
import { RoomReportPanel } from '@/components/chat/room-report';
import { ChatSponsorshipPanel } from '@/components/chat/chat-sponsorship-panel';
import { ClientArea } from '@/components/client/client-area';
import { EmptyState } from '@/components/app-shell/empty-state';
import { loadChatRoom, loadRoomMessages, loadRoomReportData, loadRoomStats } from '@/lib/chat/panel-data';
import { roomCosmosHostAction, roomHighlightsAction } from '@/lib/chat/room-highlights';
import { roomPollsAction } from '@/lib/chat/room-polls';
import { buildRoomReport } from '@/lib/chat/room-report';
import { RoomStatsSummary } from '@/components/chat/room-stats-summary';
import {
  AUTHOR_ACTION_RULE,
  MUTE_MINUTES,
  ROOM_ACTION_RULE,
  ROOM_HOST_RULE,
  SUSPEND_DAYS,
  authorActionTarget,
  roomTitle,
} from '@/lib/chat/panel-utils';
import { chatSponsorOptions, listChatSponsorships } from '@/lib/chat/sponsorship';
import { allowed } from '@/lib/client/permissions';
import { getFormatters, getLocale, getT, getTimeZone } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t.chatPanel.title };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Room({ fixtureId }: { fixtureId: string }) {
  const [t, timeZone, f, locale] = await Promise.all([getT(), getTimeZone(), getFormatters(), getLocale()]);
  const T = t.chatPanel;
  return (
    <ClientArea section="chat">
      {async (ctx) => {
        const place = { room: fixtureId };
        if (!UUID.test(fixtureId) || !allowed(ctx, 'moderation.queue.view', place).ok)
          return <EmptyState title={t.client.tenant.denyTitle} description={t.client.tenant.denyBody} />;
        const [room, stats] = await Promise.all([
          loadChatRoom(ctx.tenant.id, fixtureId),
          loadRoomStats(ctx.tenant.id, fixtureId),
        ]);
        // o relatório e as enquetes não derrubam a sala: se a leitura falhar, a sala aparece sem eles
        const [messages, reportData, polls, highlights, cosmos] = await Promise.all([
          room ? loadRoomMessages(ctx.tenant.id, room.roomId) : [],
          room
            ? loadRoomReportData(ctx.tenant.id, room.roomId, fixtureId, allowed(ctx, 'cosmos.view').ok).catch(
                (err: unknown) => {
                  console.error('[chat] relatório da sala indisponível', err);
                  return null;
                },
              )
            : null,
          // enquetes da sala (#984)
          roomPollsAction(fixtureId).catch(() => null),
          // destaques do anfitrião (#968)
          roomHighlightsAction(fixtureId).catch(() => null),
          // a Cosmos como anfitriã nesta sala (#1828)
          roomCosmosHostAction(fixtureId).catch(() => null),
        ]);
        const title = room ? roomTitle(room, T.rooms.versus) : `#${fixtureId.slice(0, 8)}`;
        // patrocínio só desta sala (#985): cadastro do cliente, como os patrocinadores
        const sponsorship = allowed(ctx, 'settings.manage').ok
          ? await Promise.all([
              listChatSponsorships(ctx.tenant.id, locale, fixtureId),
              chatSponsorOptions(ctx.tenant.id),
            ]).catch((err: unknown) => {
              // como o relatório e as enquetes, o patrocínio não derruba a sala
              console.error('[chat] patrocínio da sala indisponível', err);
              return null;
            })
          : null;
        // botões que o cargo abre nesta sala; o silêncio respeita o teto de duração do cargo
        const minutesFor = (rule: typeof AUTHOR_ACTION_RULE.mute) =>
          MUTE_MINUTES.filter((m) => allowed(ctx, rule, { ...place, durationSec: m * 60 }).ok);
        // conduzir a sala como anfitrião (#968): destaques e enquetes, por cargo
        const host = allowed(ctx, ROOM_HOST_RULE, place).ok;
        const can: RoomPermissions = {
          hide: allowed(ctx, 'moderation.hide', place).ok,
          pin: allowed(ctx, 'moderation.pin', place).ok,
          file: allowed(ctx, 'moderation.queue.view').ok,
          room: allowed(ctx, ROOM_ACTION_RULE, place).ok,
          muteMinutes: minutesFor(AUTHOR_ACTION_RULE.mute),
          shadowMinutes: minutesFor(AUTHOR_ACTION_RULE.shadow_mute),
          // suspensão e banimento valem no cliente inteiro: só para quem tem escopo do cliente inteiro (#1994)
          suspendDays: allowed(ctx, AUTHOR_ACTION_RULE.suspend, authorActionTarget('suspend', fixtureId)).ok
            ? [...SUSPEND_DAYS]
            : [],
          ban: allowed(ctx, AUTHOR_ACTION_RULE.ban, authorActionTarget('ban', fixtureId)).ok,
        };
        return (
          <>
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <Link href="/client/chat" className="hover:underline">
                ← {T.room.back}
              </Link>
              <Link href="/client/moderation?module=chat" className="hover:underline">
                {T.room.queue}
              </Link>
            </div>
            {stats ? <RoomStatsSummary stats={stats} locale={locale} timeZone={timeZone} t={t} /> : null}
            <div data-cosmos-ignore className="contents">
              {/* mensagens e apelidos da sala: fora do assistente da Cosmos (#2064) */}
              <ChatRoomPanel
                fixtureId={fixtureId}
                title={title}
                state={room?.state ?? null}
                slowModeSeconds={room?.slowModeSeconds ?? null}
                initial={messages}
                can={can}
                timeZone={timeZone}
              />
            </div>
            {highlights ? (
              <RoomHighlightsPanel
                fixtureId={fixtureId}
                initial={highlights}
                canHost={host}
                timeZone={timeZone}
                cosmos={cosmos}
              />
            ) : null}
            {polls ? (
              <RoomPollsPanel fixtureId={fixtureId} initial={polls} canLaunch={host} timeZone={timeZone} />
            ) : null}
            {/* relatório de fim de jogo (#981): motivos, reincidentes, picos colados num lance e gasto da Cosmos */}
            {reportData ? (
              <div data-cosmos-ignore className="contents">
                {/* reincidentes por apelido: fora do assistente da Cosmos (#2064) */}
                <RoomReportPanel
                  report={buildRoomReport(reportData)}
                  T={T.report}
                  unknown={T.room.author.unknown}
                  f={f}
                />
              </div>
            ) : null}
            {sponsorship ? (
              <ChatSponsorshipPanel
                items={sponsorship[0]}
                sponsors={sponsorship[1]}
                competitions={[]}
                room={{ eventId: fixtureId, title }}
                timeZone={timeZone}
              />
            ) : null}
          </>
        );
      }}
    </ClientArea>
  );
}

// Os params só são lidos dentro do Suspense: fora dele o Next recusa o prerender (dado de requisição no shell)
async function RoomPage({ params }: { params: Promise<{ fixtureId: string }> }) {
  const [t, { fixtureId: raw }] = await Promise.all([getT(), params]);
  // minúsculas: o escopo do cargo e o da punição comparam texto
  const fixtureId = raw.toLowerCase();
  return (
    <>
      <PageHeader
        title={t.chatPanel.title}
        kind="cliente"
        parents={[
          { path: '/client', label: t.client.title, kind: 'cliente' },
          { path: '/client/chat', label: t.chatPanel.title, kind: 'cliente' },
        ]}
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
        <Room fixtureId={fixtureId} />
      </div>
    </>
  );
}

export default function ClientChatRoomPage({ params }: { params: Promise<{ fixtureId: string }> }) {
  return (
    <Suspense
      fallback={
        <LoadingStatus className="mx-auto w-full max-w-6xl p-4 md:p-6">
          <TablePanelSkeleton rows={6} columns={['flex-1', 'w-16']} />
        </LoadingStatus>
      }
    >
      <RoomPage params={params} />
    </Suspense>
  );
}
