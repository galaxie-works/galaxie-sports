import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { LoadingStatus } from '@/components/app-shell/loading-status';
import { PageHeader } from '@/components/app-shell/page-header';
import { TablePanelSkeleton } from '@/components/app-shell/skeletons';
import { ChatRoomPanel, type RoomPermissions } from '@/components/chat/chat-room-panel';
import { RoomPollsPanel } from '@/components/chat/room-polls-panel';
import { RoomReportPanel } from '@/components/chat/room-report';
import { ChatSponsorshipPanel } from '@/components/chat/chat-sponsorship-panel';
import { ClientArea } from '@/components/client/client-area';
import { EmptyState } from '@/components/app-shell/empty-state';
import { loadChatRoom, loadRoomMessages, loadRoomReportData, loadRoomStats } from '@/lib/chat/panel-data';
import { roomPollsAction } from '@/lib/chat/room-polls';
import { buildRoomReport } from '@/lib/chat/room-report';
import { fill } from '@/lib/i18n/text';
import {
  AUTHOR_ACTION_RULE,
  MUTE_MINUTES,
  ROOM_ACTION_RULE,
  SUSPEND_DAYS,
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
        const [messages, reportData, polls] = await Promise.all([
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
        ]);
        const clock = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone });
        const num = new Intl.NumberFormat(locale);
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
        const can: RoomPermissions = {
          hide: allowed(ctx, 'moderation.hide', place).ok,
          pin: allowed(ctx, 'moderation.pin', place).ok,
          file: allowed(ctx, 'moderation.queue.view').ok,
          room: allowed(ctx, ROOM_ACTION_RULE, place).ok,
          muteMinutes: minutesFor(AUTHOR_ACTION_RULE.mute),
          shadowMinutes: minutesFor(AUTHOR_ACTION_RULE.shadow_mute),
          suspendDays: allowed(ctx, AUTHOR_ACTION_RULE.suspend, place).ok ? [...SUSPEND_DAYS] : [],
          ban: allowed(ctx, AUTHOR_ACTION_RULE.ban, place).ok,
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
            {stats ? (
              <div className="flex flex-col gap-1 text-sm">
                <p className="text-muted-foreground">
                  {fill(T.room.peak, {
                    n: num.format(stats.peak),
                    time: stats.peakAt ? clock.format(new Date(stats.peakAt)) : '–',
                  })}
                </p>
                {stats.overflow > 0 ? (
                  <p className="text-destructive" role="status">
                    {fill(T.room.overflow, {
                      n: num.format(stats.overflow),
                      time: stats.firstOverflowAt ? clock.format(new Date(stats.firstOverflowAt)) : '–',
                    })}
                  </p>
                ) : null}
              </div>
            ) : null}
            <ChatRoomPanel
              fixtureId={fixtureId}
              title={title}
              state={room?.state ?? null}
              slowModeSeconds={room?.slowModeSeconds ?? null}
              initial={messages}
              can={can}
              timeZone={timeZone}
            />
            {polls ? (
              <RoomPollsPanel
                fixtureId={fixtureId}
                initial={polls}
                canLaunch={can.room}
                timeZone={timeZone}
              />
            ) : null}
            {/* relatório de fim de jogo (#981): motivos, reincidentes, picos colados num lance e gasto da Cosmos */}
            {reportData ? (
              <RoomReportPanel
                report={buildRoomReport(reportData)}
                T={T.report}
                unknown={T.room.author.unknown}
                f={f}
              />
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
