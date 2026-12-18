'use client';

/**
 * Campeonato: líder, artilheiro e campeão atual no topo; tabela e próximos jogos, resultados, artilharia, mata-mata e
 * galeria de campeões em abas. Aba sem dado para a competição não aparece.
 */
import { useEffect, useRef, useState } from 'react';

import {
  Bracket,
  ChampionsGallery,
  CompetitionLeaders,
  StandingsTable,
  addIsoDays,
  isoDate,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
  type GsStandings,
} from '@galaxie/widgets';

import { fill } from '@/lib/i18n/text';
import { railOrder, shortName } from '@/lib/smarttv/view';

import { GameTile } from './cards';
import { Badge, Notice, Widgets, useScrollKeys, useTv } from './parts';

export interface CompetitionRef {
  id: string;
  name: string;
}
export type CompetitionTab = 'overview' | 'results' | 'leaders' | 'bracket' | 'champions';

type EventList = { data: GsEvent[] };
interface TeamRef {
  name: string;
  short_name: string | null;
  logo: string | null;
}

const LIST_MS = 5 * 60_000;
const NEXT_DAYS = 7;
const RESULT_DAYS = 30;
const RESULTS = 12;

export function Competition({
  competition,
  tab,
  zoom,
  onTab,
  onGame,
  onBackdrop,
}: {
  competition: CompetitionRef;
  tab: CompetitionTab;
  zoom: number;
  onTab: (tab: CompetitionTab) => void;
  onGame: (event: GsEvent) => void;
  onBackdrop: (sport: string | null) => void;
}) {
  const { t } = useTv();
  const { market } = useGalaxieWidget();
  const [today] = useState(() => isoDate(new Date()));
  const scroller = useRef<HTMLDivElement>(null);
  const onTabsKey = useScrollKeys(scroller);
  const base = `/v1/competitions/${encodeURIComponent(competition.id)}`;
  const next = useGalaxieQuery<EventList>(
    '/v1/events',
    {
      competition: competition.id,
      from: today,
      to: addIsoDays(today, NEXT_DAYS),
      limit: 12,
      market,
      include: 'broadcasts',
    },
    () => LIST_MS,
  );
  const past = useGalaxieQuery<EventList>(
    '/v1/events',
    {
      competition: competition.id,
      from: addIsoDays(today, -RESULT_DAYS),
      to: today,
      status: 'finished',
      limit: 100,
      market,
    },
    () => LIST_MS,
  );
  const standings = useGalaxieQuery<GsStandings>(`${base}/seasons/current/standings`);
  const leaders = useGalaxieQuery<{
    data: { person: { name: string; photo: string | null }; team: TeamRef | null; value: number }[];
  }>(`${base}/seasons/current/leaders`, { category: 'goals', limit: 10 });
  const bracket = useGalaxieQuery<{ rounds: unknown[] }>(`${base}/seasons/current/bracket`);
  const champions = useGalaxieQuery<{
    editions: { season_label: string; champion: TeamRef | null; champion_name: string }[];
  }>(`${base}/champions`);

  const events = railOrder(next.data?.data ?? []);
  // a API lista do mais antigo ao mais novo
  const results = [...(past.data?.data ?? [])].reverse().slice(0, RESULTS);
  const sport = (events[0] ?? results[0])?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);

  const groups = standings.data?.groups ?? [];
  const leader = groups.length === 1 ? groups[0]!.rows[0] : undefined;
  const scorer = leaders.data?.data[0];
  const champion = champions.data?.editions[0];
  const facts = [
    leader
      ? {
          label: t.leader,
          name: shortName(leader.participant),
          image: leader.participant.logo,
          value: fill(t.points, { n: leader.points ?? 0 }),
        }
      : null,
    scorer
      ? {
          label: t.topScorer,
          name: scorer.person.name,
          image: scorer.person.photo,
          photo: true,
          value: fill(t.goals, { n: scorer.value }),
        }
      : null,
    champion
      ? {
          label: t.lastChampion,
          name: champion.champion ? shortName(champion.champion) : champion.champion_name,
          image: champion.champion?.logo ?? null,
          value: champion.season_label,
        }
      : null,
  ].filter((x) => x !== null);

  const tabs: { id: CompetitionTab; label: string; on: boolean }[] = [
    { id: 'overview', label: t.standings, on: true },
    { id: 'results', label: t.results, on: results.length > 0 },
    { id: 'leaders', label: t.topScorers, on: Boolean(leaders.data?.data.length) },
    { id: 'bracket', label: t.bracket, on: Boolean(bracket.data?.rounds.length) },
    { id: 'champions', label: t.champions, on: Boolean(champions.data?.editions.length) },
  ];
  const loading = [next, past, standings, leaders, bracket, champions].some((q) => q.loading && !q.data);

  return (
    <section className="tv-competition" aria-busy={loading}>
      <header className="tv-comp-head">
        <h1 className="tv-heading">{competition.name}</h1>
        <div className="tv-facts">
          {facts.map((f) => (
            <div key={f.label} className="tv-fact">
              <Badge src={f.image} name={f.name} size="m" photo={'photo' in f} />
              <span>
                <small className="tv-mut">{f.label}</small>
                <strong className="tv-cut">{f.name}</strong>
                <small>{f.value}</small>
              </span>
            </div>
          ))}
        </div>
      </header>
      <div className="tv-tabs" role="tablist" onKeyDown={onTabsKey}>
        {tabs
          .filter((x) => x.on || x.id === tab)
          .map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={tab === x.id}
              className="tv-tab"
              data-main={tab === x.id || undefined}
              onClick={() => onTab(x.id)}
            >
              {x.label}
            </button>
          ))}
      </div>
      <div className="tv-scroll" ref={scroller}>
        {tab === 'overview' ? (
          <div className="tv-split">
            <Widgets zoom={zoom}>
              <StandingsTable competitionId={competition.id} />
            </Widgets>
            {events.length ? (
              <div className="tv-grid" data-cols="2">
                {events.map((e) => (
                  <GameTile key={e.id} event={e} withDay onSelect={onGame} />
                ))}
              </div>
            ) : next.loading ? null : (
              <Notice>{t.noNextGames}</Notice>
            )}
          </div>
        ) : null}
        {tab === 'results' ? (
          <div className="tv-grid" data-cols="3">
            {results.map((e) => (
              <GameTile key={e.id} event={e} withDay onSelect={onGame} />
            ))}
          </div>
        ) : null}
        {tab === 'leaders' ? (
          <div className="tv-split">
            <Widgets zoom={zoom}>
              <CompetitionLeaders competitionId={competition.id} category="goals" limit={10} />
            </Widgets>
            <Widgets zoom={zoom}>
              <CompetitionLeaders competitionId={competition.id} category="assists" limit={10} />
            </Widgets>
          </div>
        ) : null}
        {tab === 'bracket' ? (
          <Widgets zoom={zoom}>
            <Bracket competitionId={competition.id} layout="rounds" />
          </Widgets>
        ) : null}
        {tab === 'champions' ? (
          <Widgets zoom={zoom}>
            <ChampionsGallery competitionId={competition.id} showRunnerUp />
          </Widgets>
        ) : null}
      </div>
    </section>
  );
}
