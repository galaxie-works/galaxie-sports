'use client';

import type { CommunityDetail, CommunityGameList, CommunityMemberList } from '@galaxie/contracts';
import { CommunityFeed, CommunityPlay, ShopTheGame } from '@galaxie/widgets';
import { useState } from 'react';

import { useFanJson } from './use-fan-json';

export interface CommunityTexts {
  tabFeed: string;
  tabGames: string;
  tabPlay: string;
  tabMembers: string;
  tabShop: string;
  members: string;
  loading: string;
  loadMore: string;
  empty: string;
  error: string;
  joinToSee: string;
  adultsOnlyList: string;
  roomOpen: string;
  roomSoon: string;
  roomClosed: string;
  notFoundTitle: string;
}

type Tab = 'feed' | 'play' | 'games' | 'members' | 'shop';

/** Comunidade: Feed (o widget), Jogar (enquetes e trivia, #1936), Jogos com acesso às Salas e Lista de membros. */
export function CommunityView({
  id,
  locale,
  liveChat,
  shopWidgetId,
  t,
}: {
  id: string;
  locale: string;
  liveChat: boolean;
  /** Widget Shopping do cliente; a aba aparece nas Comunidades de time, campeonato ou atleta. */
  shopWidgetId: string | null;
  t: CommunityTexts;
}) {
  const [tab, setTab] = useState<Tab>('feed');
  const [detail] = useFanJson<CommunityDetail>(`/v1/communities/${encodeURIComponent(id)}`);
  if (detail.status === 'error')
    return <p className="notice">{detail.code === 404 ? t.notFoundTitle : t.error}</p>;
  const c = detail.status === 'ok' ? detail.data.data : null;
  const tabs: [Tab, string][] = [
    ['feed', t.tabFeed],
    ['play', t.tabPlay],
    ['games', t.tabGames],
    ['members', t.tabMembers],
  ];
  const shop =
    shopWidgetId && c && c.anchor.type !== 'sport' ? { widgetId: shopWidgetId, anchor: c.anchor } : null;
  if (shop) tabs.push(['shop', t.tabShop]);
  return (
    <>
      <h1>{c?.name ?? '…'}</h1>
      {c ? <p className="muted">{t.members.replace('{n}', String(c.members))}</p> : null}
      <div className="tabs" role="tablist">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            className={tab === key ? 'tab active' : 'tab'}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'feed' ? <CommunityFeed communityId={id} /> : null}
        {tab === 'play' ? <CommunityPlay communityId={id} /> : null}
        {tab === 'games' ? <Games id={id} locale={locale} liveChat={liveChat} t={t} /> : null}
        {tab === 'members' ? <Members id={id} t={t} /> : null}
        {tab === 'shop' && shop ? (
          <ShopTheGame
            widgetId={shop.widgetId}
            teamId={shop.anchor.type === 'participant' ? shop.anchor.id : undefined}
            competitionId={shop.anchor.type === 'competition' ? shop.anchor.id : undefined}
            personId={shop.anchor.type === 'person' ? shop.anchor.id : undefined}
          />
        ) : null}
      </div>
    </>
  );
}

function Games({
  id,
  locale,
  liveChat,
  t,
}: {
  id: string;
  locale: string;
  liveChat: boolean;
  t: CommunityTexts;
}) {
  const [state] = useFanJson<CommunityGameList>(`/v1/communities/${encodeURIComponent(id)}/games`);
  if (state.status === 'loading') return <p className="muted">{t.loading}</p>;
  if (state.status === 'error') return <p className="notice">{state.code === 409 ? t.joinToSee : t.error}</p>;
  if (!state.data.data.length) return <p className="muted">{t.empty}</p>;
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  return (
    <ul className="list">
      {state.data.data.map((g) => {
        const sides = g.participants.map((p) => p.name ?? '—').join(' × ');
        const room = liveChat ? g.room : null;
        const label = !room
          ? null
          : room.state === 'open'
            ? t.roomOpen
            : room.state === 'closed'
              ? t.roomClosed
              : t.roomSoon.replace('{when}', when(room.opens_at));
        const body = (
          <span className="grow">
            <strong>{sides}</strong>
            <span className="muted small">
              {when(g.starts_at)}
              {g.competition?.name ? ` · ${g.competition.name}` : ''}
              {label ? ` · ${label}` : ''}
            </span>
          </span>
        );
        return (
          <li key={g.fixture_id}>
            {room && room.state === 'open' ? (
              <a className="row" href={`/sala/${g.fixture_id}`}>
                {body}
              </a>
            ) : (
              <div className="row">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Members({ id, t }: { id: string; t: CommunityTexts }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [pages, setPages] = useState<CommunityMemberList[]>([]);
  const path = `/v1/communities/${encodeURIComponent(id)}/members${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`;
  const [state] = useFanJson<CommunityMemberList>(path);
  const loaded =
    state.status === 'ok' && !pages.some((p) => p === state.data) ? [...pages, state.data] : pages;
  if (state.status === 'error') return <p className="notice">{state.code === 409 ? t.joinToSee : t.error}</p>;
  if (!loaded.length) return <p className="muted">{t.loading}</p>;
  const last = loaded[loaded.length - 1]!;
  const members = loaded.flatMap((p) => p.data);
  return (
    <>
      <p className="muted small">
        {t.members.replace('{n}', String(last.total))} · {t.adultsOnlyList}
      </p>
      {members.length ? (
        <ul className="list">
          {members.map((m) => (
            <li key={m.profile_id} className="row">
              <span className="avatar" aria-hidden="true">
                {m.avatar_url ? <img src={m.avatar_url} alt="" /> : [...m.nickname][0]?.toUpperCase()}
              </span>
              <strong>{m.nickname}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t.empty}</p>
      )}
      {last.next ? (
        <button
          className="button ghost"
          type="button"
          onClick={() => {
            setPages(loaded);
            setCursor(last.next);
          }}
        >
          {t.loadMore}
        </button>
      ) : null}
    </>
  );
}
