'use client';

import { useEffect, useRef, useState } from 'react';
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
type Want =
  | { key: string }
  | { before: string; not: string; from: Back }
  | { after: string; not: string; from: Back }
  | null;
/** De onde a pessoa saiu ao trocar de janela: para voltar a ela se a janela nova estiver vazia. */
type Back = { key: string; anchor: number } | null;
/** Rodada mais perto disso da borda da janela pode ter jogos do lado de fora: a janela é recentrada nela. */
const EDGE_MS = 7 * DAY_MS;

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
  // na troca de janela a lista anterior fica na tela (a navegação não some e o foco fica no botão)
  const last = useRef<GsEventList | null>(null);
  if (query.data) last.current = query.data;
  const data = query.data ?? (query.loading ? last.current : null);

  const rounds = data ? fixtureRounds(data.data, tz, groupBy === 'day') : [];
  const index = data ? pickRound(rounds, want) : -1;
  const round = index >= 0 ? rounds[index] : undefined;
  const windowFrom = req.params.from;
  const windowTo = req.params.to;
  const today = isoDate(new Date(), tz);
  const fresh = !!query.data;

  // tela ligada por dias: sem navegação da pessoa, a janela acompanha a data
  useEffect(() => {
    if (want === null && fresh && (today < windowFrom || today > windowTo)) setAnchor(Date.now());
  }, [want, fresh, today, windowFrom, windowTo]);
  // rodada encostada na borda pode estar cortada: recentra a janela nela antes de mostrar
  const edgeCut =
    fresh &&
    !!round?.label &&
    ((index === 0 &&
      Date.parse(round.events[0]!.starts_at) - Date.parse(`${windowFrom}T00:00:00Z`) < EDGE_MS) ||
      (index === rounds.length - 1 &&
        Date.parse(`${windowTo}T23:59:59Z`) - Date.parse(round.events.at(-1)!.starts_at) < EDGE_MS));
  const roundKey = round?.key;
  const roundMid = round
    ? (Date.parse(round.events[0]!.starts_at) + Date.parse(round.events.at(-1)!.starts_at)) / 2
    : 0;
  useEffect(() => {
    if (!edgeCut || !roundKey) return;
    setAnchor(roundMid);
    setWant({ key: roundKey });
  }, [edgeCut, roundKey, roundMid]);

  if (!data) {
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

  const c = competition.data;
  const season = c?.seasons?.find((s) => s.current) ?? c?.seasons?.[0];
  // antes do começo (ou depois do fim) da temporada não há o que buscar
  const canPrev = index > 0 || !season?.start_date || windowFrom > season.start_date;
  const canNext =
    (index >= 0 && index < rounds.length - 1) || !season?.end_date || windowTo < season.end_date;
  const link = linkTemplate(eventLink);
  const nav = useScreenNav();

  const go = (step: -1 | 1) => {
    // janela nova vazia e a pessoa volta: retorna à rodada de onde saiu, não à vizinha dela
    if (index < 0 && want && 'from' in want && want.from && ('before' in want ? step > 0 : step < 0)) {
      setAnchor(want.from.anchor);
      setWant({ key: want.from.key });
      return;
    }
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
    const from: Back = round ? { key: round.key, anchor } : want && 'from' in want ? want.from : null;
    setWant(step < 0 ? { before: edge, not, from } : { after: edge, not, from });
  };

  // "Agora" só na janela que tem o dia de hoje e numa rodada que ainda tem jogo (depois da temporada, não)
  const isCurrent =
    !!round &&
    windowFrom <= today &&
    today <= windowTo &&
    index === currentRoundIndex(rounds) &&
    round.events.some((e) => e.status !== 'finished');
  const byDay = !round?.label && groupBy === 'day';
  const label = round ? (round.label ?? fmt.date(round.events[0]!.starts_at)) : t.title;

  return (
    <WidgetFrame kind="competition_fixtures" busy={query.loading}>
      <header className="gs-header">
        {c ? <Crest decorative src={c.logo} name={c.name} size="sm" /> : null}
        <h3 className="gs-title gs-truncate">{c?.name ?? t.title}</h3>
        <span className="gs-spacer" />
        {season ? <span>{season.label}</span> : null}
      </header>
      <nav
        className="gs-line"
        data-gs-fixtures-nav=""
        aria-label={t.title}
        style={{ justifyContent: 'space-between' }}
      >
        <button
          type="button"
          className="gs-button"

          aria-label={byDay ? t.previousDay : t.previous}
          disabled={!canPrev}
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

          aria-label={byDay ? t.nextDay : t.next}
          disabled={!canNext}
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
      <span className="gs-row-status">
        {badge ? <StatusBadge event={event} /> : <time dateTime={event.starts_at}>{when}</time>}
      </span>
      <span className="gs-row-teams">
        <Side p={home} short={shortNames} goals={started ? event.score.home : null} />
        <Side p={away} short={shortNames} goals={started ? event.score.away : null} />
      </span>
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
    <span className="gs-line" data-lost={p.winner === false || undefined}>
      <Crest decorative={name === p.name} src={p.logo} name={p.name} size="sm" />
      <span className="gs-truncate" title={name === p.name ? undefined : p.name}>
        {name}
      </span>
      {goals !== null ? <span className="gs-line-score">{goals}</span> : null}
    </span>
  );
}
