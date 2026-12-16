'use client';

import { useState } from 'react';
import {
  FIXTURES_WINDOW_DAYS,
  PROBLEM_STATUSES,
  STARTED_STATUSES,
  competitionFixturesRequest,
  currentRoundIndex,
  fixtureRounds,
  isoDate,
  localTimeZone,
  sidesOf,
  type GsCompetition,
  type GsEvent,
  type GsEventList,
  type GsParticipant,
} from '../core/model.js';
import {
  Crest,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
  WidgetFrame,
  useFormatters,
  useGalaxieQuery,
  useScreenNav,
  useGalaxieWidget,
} from '../core/react.js';

export interface CompetitionFixturesProps {
  /** UUID ou slug do campeonato. */
  competitionId: string;
  /** Agrupa por rodada/fase (padrão) ou por dia. */
  groupBy?: 'round' | 'day' | undefined;
  /** Nome curto dos times (padrão: não). */
  shortNames?: boolean | undefined;
  /** Link de cada jogo no site do cliente (`https://…{event}…`; `{eventId}` também vale). */
  eventLink?: string | undefined;
  /** Abre o link do jogo em outra aba. */
  eventLinkNewTab?: boolean | undefined;
}

const DAY_MS = 24 * 60 * 60_000;

/** O que a navegação procura depois de trocar a janela: uma rodada pelo nome, ou a vizinha de um dia. */
type Want = { key: string } | { before: string; not: string } | { after: string; not: string } | null;

/**
 * Jogos do campeonato (#2552): a temporada rodada a rodada (ou dia a dia), aberta na rodada da data corrente, com
 * anterior e próxima. Pede uma janela de semanas em volta da data e anda com ela quando a pessoa passa da borda.
 */
export function CompetitionFixtures({
  competitionId,
  groupBy = 'round',
  shortNames = false,
  eventLink,
  eventLinkNewTab = false,
}: CompetitionFixturesProps) {
  const { texts, timeZone } = useGalaxieWidget();
  const fmt = useFormatters();
  const t = texts.fixtures;
  const tz = timeZone ?? localTimeZone();
  const [anchor, setAnchor] = useState(() => Date.now());
  const [want, setWant] = useState<Want>(null);

  const competition = useGalaxieQuery<GsCompetition>(
    competitionId ? `/v1/competitions/${encodeURIComponent(competitionId)}` : null,
  );
  const req = competitionFixturesRequest(competitionId, anchor, tz);
  const query = useGalaxieQuery<GsEventList>(req.path, req.params, req.refreshMs);

  if (!query.data) {
    return (
      <WidgetFrame kind="competition_fixtures" busy={query.loading}>
        <h3 className="gs-title">{t.title}</h3>
        {query.loading ? (
          <LoadingState lines={6} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const rounds = fixtureRounds(query.data.data, tz, groupBy === 'day');
  const index = pickRound(rounds, want);
  const round = index >= 0 ? rounds[index] : undefined;
  const c = competition.data;
  const season = c?.seasons?.find((s) => s.current) ?? c?.seasons?.[0];
  const windowFrom = req.params.from;
  const windowTo = req.params.to;
  // antes do começo (ou depois do fim) da temporada não há o que buscar
  const canPrev = index > 0 || !season?.start_date || windowFrom > season.start_date;
  const canNext =
    (index >= 0 && index < rounds.length - 1) || !season?.end_date || windowTo < season.end_date;
  const link = linkTemplate(eventLink);
  const nav = useScreenNav();

  const go = (step: -1 | 1) => {
    const target = index + step;
    if (index >= 0 && target >= 0 && target < rounds.length) {
      setWant({ key: rounds[target]!.key });
      return;
    }
    // passou da borda da janela: anda a janela e procura a rodada vizinha
    const edge = step < 0 ? (rounds[0]?.day ?? windowFrom) : (rounds.at(-1)?.day ?? windowTo);
    const edgeMs = Date.parse(`${edge}T12:00:00Z`);
    setAnchor(edgeMs + step * (FIXTURES_WINDOW_DAYS - 1) * DAY_MS);
    // a rodada da borda pode ter jogos fora da janela velha: não é a vizinha, mesmo começando antes da borda
    const not = rounds[index]?.key ?? '';
    setWant(step < 0 ? { before: edge, not } : { after: edge, not });
  };

  // "Agora" só na janela que tem o dia de hoje (numa janela antiga, a última rodada não é a atual)
  const today = isoDate(new Date(), tz);
  const isCurrent =
    index >= 0 && windowFrom <= today && today <= windowTo && index === currentRoundIndex(rounds);
  const label = round ? (round.label ?? fmt.date(round.events[0]!.starts_at)) : t.title;

  return (
    <WidgetFrame kind="competition_fixtures">
      <header className="gs-header">
        {c ? <Crest decorative src={c.logo} name={c.name} size="sm" /> : null}
        <h3 className="gs-title gs-truncate">{c?.name ?? t.title}</h3>
        <span className="gs-spacer" />
        {season ? <span>{season.label}</span> : null}
      </header>
      <nav className="gs-line" data-gs-fixtures-nav="" style={{ justifyContent: 'space-between' }}>
        <button
          type="button"
          className="gs-button"

          aria-label={t.previous}
          disabled={!canPrev || query.loading}
          onClick={() => go(-1)}
        >
          ‹
        </button>
        <span className="gs-strong gs-truncate" aria-live="polite">
          {label}
          {isCurrent ? (
            <span className="gs-tag" style={{ marginInlineStart: 8 }}>
              {t.current}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="gs-button"

          aria-label={t.next}
          disabled={!canNext || query.loading}
          onClick={() => go(1)}
        >
          ›
        </button>
      </nav>
      {rounds.length === 0 && !season ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : !round ? (
        <EmptyState>{t.emptyRound}</EmptyState>
      ) : (
        <ul className="gs-list">
          {round.events.map((e) => (
            <FixtureRow
              key={e.id}
              event={e}
              when={
                round.label
                  ? `${fmt.dayMonth(e.starts_at)} · ${fmt.time(e.starts_at)}`
                  : fmt.time(e.starts_at)
              }
              shortNames={shortNames}
              link={link}
              newTab={eventLinkNewTab}
              open={nav}
            />
          ))}
        </ul>
      )}
    </WidgetFrame>
  );
}

/** Modelo do link do jogo: http(s) com `{event}` (ou `{eventId}`), como a opção `url` do Builder. */
function linkTemplate(value: string | undefined): string | null {
  if (!value || !/\{event(Id)?\}/.test(value) || /[\s"'<>`]/.test(value)) return null;
  try {
    const url = new URL(value.replaceAll('{eventId}', 'x').replaceAll('{event}', 'x'));
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : null;
  } catch {
    return null;
  }
}

/** A rodada mostrada: a pedida pela navegação, senão a da data corrente. */
function pickRound(rounds: ReturnType<typeof fixtureRounds>, want: Want): number {
  if (want && 'key' in want) {
    const i = rounds.findIndex((r) => r.key === want.key);
    if (i >= 0) return i;
  }
  if (want && 'before' in want) {
    for (let i = rounds.length - 1; i >= 0; i--)
      if (rounds[i]!.day < want.before && rounds[i]!.key !== want.not) return i;
    return -1;
  }
  if (want && 'after' in want) return rounds.findIndex((r) => r.day > want.after && r.key !== want.not);
  return currentRoundIndex(rounds);
}

function FixtureRow({
  event,
  when,
  shortNames,
  link,
  newTab,
  open,
}: {
  event: GsEvent;
  when: string;
  shortNames: boolean;
  link: string | null;
  newTab: boolean;
  /** Screen que navega (#2545): o jogo abre dentro dela, no lugar do link. */
  open?: ((eventId: string) => void) | null | undefined;
}) {
  const { home, away } = sidesOf(event);
  const started = STARTED_STATUSES.has(event.status);
  const badge = started || PROBLEM_STATUSES.has(event.status) || event.status === 'starting';
  const content = (
    <>
      <div className="gs-row-status">
        {badge ? <StatusBadge event={event} /> : <time dateTime={event.starts_at}>{when}</time>}
      </div>
      <div className="gs-row-teams">
        <Side p={home} short={shortNames} goals={started ? event.score.home : null} />
        <Side p={away} short={shortNames} goals={started ? event.score.away : null} />
      </div>
    </>
  );
  if (open)
    return (
      <li className="gs-row" data-gs-event={event.id} data-linked="">
        <button type="button" className="gs-row-link gs-row-button" onClick={() => open(event.id)}>
          {content}
        </button>
      </li>
    );
  if (!link)
    return (
      <li className="gs-row" data-gs-event={event.id}>
        {content}
      </li>
    );
  return (
    <li className="gs-row" data-gs-event={event.id} data-linked="">
      <a
        className="gs-row-link"
        href={link
          .replaceAll('{eventId}', encodeURIComponent(event.id))
          .replaceAll('{event}', encodeURIComponent(event.id))}
        {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {content}
      </a>
    </li>
  );
}

function Side({ p, short, goals }: { p: GsParticipant | undefined; short: boolean; goals: number | null }) {
  if (!p) return null;
  const name = short ? p.short_name || p.name : p.name;
  return (
    <div className="gs-line" data-lost={p.winner === false || undefined}>
      <Crest decorative={name === p.name} src={p.logo} name={p.name} size="sm" />
      <span className="gs-truncate" title={name === p.name ? undefined : p.name}>
        {name}
      </span>
      {goals !== null ? <span className="gs-line-score">{goals}</span> : null}
    </div>
  );
}
