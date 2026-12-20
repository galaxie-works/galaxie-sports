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
import { byWins, currentChampion, railOrder, shortName } from '@/lib/smarttv/view';

import { GameTile } from './cards';
import { Badge, LoadError, Notice, Widgets, useScrollKeys, useTv } from './parts';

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
/** A lista vem do mais antigo ao mais novo, até 100: a janela curta basta na liga com jogo todo dia. */
const RESULT_DAYS = { short: 5, long: 30 };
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
  const pastParams = (days: number) => ({
    competition: competition.id,
    from: addIsoDays(today, -days),
    to: today,
    status: 'finished',
    limit: 100,
    market,
  });
  const recent = useGalaxieQuery<EventList>('/v1/events', pastParams(RESULT_DAYS.short), () => LIST_MS);
  const few = recent.data !== null && recent.data.data.length < RESULTS;
  const month = useGalaxieQuery<EventList>(
    few ? '/v1/events' : null,
    pastParams(RESULT_DAYS.long),
    () => LIST_MS,
  );
  const standings = useGalaxieQuery<GsStandings>(`${base}/seasons/current/standings`);
  const leaders = useGalaxieQuery<{
    data: { person: { name: string; photo: string | null }; team: TeamRef | null; value: number }[];
  }>(`${base}/seasons/current/leaders`, { category: 'goals', limit: 10 });
  const bracket = useGalaxieQuery<{ rounds: unknown[] }>(`${base}/seasons/current/bracket`);
  const champions = useGalaxieQuery<{
    editions: {
      season_year: number;
      season_label: string;
      decided_on: string;
      champion: TeamRef | null;
      champion_name: string;
    }[];
  }>(`${base}/champions`);

  const events = railOrder(next.data?.data ?? []);
  // a API lista do mais antigo ao mais novo
  // o mês cheio para nos 100 mais antigos: as duas janelas juntas mantêm os novos na frente
  const all = new Map([...(month.data?.data ?? []), ...(recent.data?.data ?? [])].map((e) => [e.id, e]));
  const results = [...all.values()]
    .sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at))
    .slice(0, RESULTS);
  const sport = (events[0] ?? results[0])?.sport;
  useEffect(() => {
    if (sport) onBackdrop(sport);
  }, [onBackdrop, sport]);

  const groups = standings.data?.groups ?? [];
  const leader = groups.length === 1 ? groups[0]!.rows[0] : undefined;
  const scorer = leaders.data?.data[0];
  const champion = currentChampion(champions.data?.editions ?? [], new Date());
  const facts = [
    leader
      ? {
          label: t.leader,
          name: shortName(leader.participant),
          image: leader.participant.logo,
          value: fill(byWins(sport) ? t.wins : t.points, { n: leader.points ?? 0 }),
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

  // copa sem tabela: a primeira aba fica só com os próximos jogos ou, sem eles, dá lugar ao mata-mata
  const hasTable =
    groups.some((g) => g.rows.length > 0) ||
    (standings.loading && !standings.data) ||
    (standings.error?.status ?? 404) !== 404;
  const hasNext = events.length > 0 || Boolean(next.error && !next.data);
  const tabs: { id: CompetitionTab; label: string; on: boolean }[] = [
    { id: 'overview', label: hasTable ? t.standings : t.nextGames, on: hasTable || hasNext },
    { id: 'results', label: t.results, on: results.length > 0 },
    { id: 'leaders', label: t.topScorers, on: Boolean(leaders.data?.data.length) },
    { id: 'bracket', label: t.bracket, on: Boolean(bracket.data?.rounds.length) },
    { id: 'champions', label: t.champions, on: Boolean(champions.data?.editions.length) },
  ];
  // o foco espera só o que a aba aberta mostra; a primeira, também o que decide se ela existe
  const waits = tab === 'results' ? [recent] : tab === 'overview' ? [next, standings, bracket] : [next];
  const loading = waits.some((q) => q.loading && !q.data);
  const order: CompetitionTab[] = ['overview', 'bracket', 'results', 'leaders', 'champions'];
  const isOn = (id: CompetitionTab) => tabs.some((x) => x.id === id && x.on);
  const shown = tab === 'overview' && !loading ? (order.find(isOn) ?? tab) : tab;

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
          .filter((x) => x.on || x.id === shown)
          .map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={shown === x.id}
              className="tv-tab"
              data-main={shown === x.id || undefined}
              onClick={() => onTab(x.id)}
            >
              {x.label}
            </button>
          ))}
      </div>
      <div className="tv-scroll" ref={scroller}>
        {shown === 'overview' ? (
          <div className={hasTable ? 'tv-split' : undefined}>
            {hasTable ? (
              <Widgets zoom={zoom}>
                <StandingsTable competitionId={competition.id} />
              </Widgets>
            ) : null}
            {events.length ? (
              <div className="tv-grid" data-cols={hasTable ? '2' : '3'}>
                {events.map((e) => (
                  <GameTile key={e.id} event={e} withDay onSelect={onGame} />
                ))}
              </div>
            ) : next.loading ? null : next.error ? (
              <LoadError onRetry={next.retry} />
            ) : (
              <Notice>{t.noNextGames}</Notice>
            )}
          </div>
        ) : null}
        {shown === 'results' ? (
          <div className="tv-grid" data-cols="3">
            {results.map((e) => (
              <GameTile key={e.id} event={e} withDay onSelect={onGame} />
            ))}
          </div>
        ) : null}
        {shown === 'leaders' ? (
          <div className="tv-split">
            <Widgets zoom={zoom}>
              <CompetitionLeaders competitionId={competition.id} category="goals" limit={10} />
            </Widgets>
            <Widgets zoom={zoom}>
              <CompetitionLeaders competitionId={competition.id} category="assists" limit={10} />
            </Widgets>
          </div>
        ) : null}
        {shown === 'bracket' ? (
          <Widgets zoom={zoom}>
            <Bracket competitionId={competition.id} layout="rounds" />
          </Widgets>
        ) : null}
        {shown === 'champions' ? (
          <Widgets zoom={zoom}>
            <ChampionsGallery competitionId={competition.id} showRunnerUp />
          </Widgets>
        ) : null}
      </div>
    </section>
  );
}
