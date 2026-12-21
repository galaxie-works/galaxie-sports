'use client';

/**
 * Cartões do app de TV. Jogo por começar: campeonato, horário e cada time na faixa da cor dele, com a posição na tabela.
 * Jogo iniciado: cada escudo com o placar embaixo e os momentos do jogo (gols e expulsões) entre os dois.
 *
 * Tabela e lances só são pedidos quando o cartão chega perto da tela: o proxy da TV tem teto de pedidos por aparelho.
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import {
  periodLabel,
  scoreText,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
  type GsStandings,
  type GsTimeline,
} from '@galaxie/widgets';

import { fill } from '@/lib/i18n/text';
import { createRequestBudget } from '@/lib/smarttv/budget';
import {
  duelOf,
  byWins,
  keyMoments,
  ordinal,
  rankOf,
  shortName,
  teamColor,
  topMoments,
  type Moment,
} from '@/lib/smarttv/view';

import {
  Badge,
  hasScore,
  hasStarted,
  isLive,
  useFightResult,
  useStatus,
  useTime,
  useTitle,
  useTv,
} from './parts';

const LIVE_MS = 30_000;
const DONE_MS = 60 * 60_000;
const NEAR_MS = 700;
/** Lances que cabem no cartão; os anteriores viram "+n". */
const CARD_MOMENTS = 5;

/** O item está perto da tela. Com `once`, fica true depois da primeira vez. */
export function useNear(ref: RefObject<HTMLElement | null>, once = true): boolean {
  const [near, setNear] = useState(false);
  const done = once && near;
  useEffect(() => {
    const el = ref.current;
    if (!el || done) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    // quem passa depressa pela lista não pede nada: só conta o cartão que ficou na tela
    let timer = 0;
    const io = new IntersectionObserver(
      (entries) => {
        window.clearTimeout(timer);
        if (entries[entries.length - 1]!.isIntersecting)
          timer = window.setTimeout(() => setNear(true), NEAR_MS);
        else setNear(false);
      },
      { rootMargin: '10%' },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(timer);
      io.disconnect();
    };
  }, [ref, done]);
  return near;
}

/** Um teto para todos os cartões da TV: a página inteira divide o limite do proxy (#2826). */
const cardBudget = createRequestBudget();

/**
 * O cartão pode pedir o detalhe agora? Fica true enquanto `wanted`; quando o teto do minuto acabou, espera abrir
 * vaga. O cartão mostra o que já tinha enquanto isso (os últimos lances, a tabela já lida).
 */
export function useCardBudget(wanted: boolean): boolean {
  const [granted, setGranted] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!wanted) {
      setGranted(false);
      return;
    }
    if (granted) return;
    const wait = cardBudget.take(Date.now());
    if (wait === 0) {
      setGranted(true);
      return;
    }
    const timer = window.setTimeout(() => setTick((n) => n + 1), wait);
    return () => window.clearTimeout(timer);
  }, [wanted, granted, tick]);
  return wanted && granted;
}

export function standingsPath(event: GsEvent): string | null {
  return event.competition
    ? `/v1/competitions/${encodeURIComponent(event.competition.id)}/seasons/${event.season?.year ?? 'current'}/standings`
    : null;
}

const NO_MOMENTS: Moment[] = [];

/**
 * Gols e expulsões do jogo; a leitura para quando o jogo acaba. Com `enabled` false não há pedido e os últimos
 * lances continuam. Só no futebol: nos outros esportes o cartão mostra os períodos.
 */
export function useMoments(
  event: GsEvent | null | undefined,
  enabled = true,
  /** Cartão de lista: divide o teto dos cartões. A tela do jogo e o destaque da home pedem sem esperar. */
  budgeted = false,
): Moment[] {
  const wanted = enabled && event && event.sport === 'football' && hasStarted(event) && duelOf(event);
  const granted = useCardBudget(budgeted && !!wanted);
  const on = (budgeted ? granted : true) && wanted;
  const { data } = useGalaxieQuery<GsTimeline>(
    on ? `/v1/events/${encodeURIComponent(event.id)}/timeline` : null,
    {},
    () => (event && isLive(event) ? LIVE_MS : DONE_MS),
  );
  const [last, setLast] = useState<GsTimeline | null>(null);
  useEffect(() => {
    if (data) setLast(data);
  }, [data]);
  const timeline = data ?? last;
  return useMemo(
    () => (event && timeline?.event_id === event.id ? keyMoments(timeline, event) : NO_MOMENTS),
    [event, timeline],
  );
}

const MARKS: Record<string, 'penaltyMark' | 'ownGoalMark' | 'penaltyMissedMark'> = {
  penalty_goal: 'penaltyMark',
  own_goal: 'ownGoalMark',
  penalty_missed: 'penaltyMissedMark',
};

/** "Bruno Fernandes (pên.)", "Silva (contra)". */
export function useMomentName() {
  const { t } = useTv();
  return (m: Moment) => [m.name ?? '', MARKS[m.kind] ? t[MARKS[m.kind]!] : null].filter(Boolean).join(' ');
}

/** Última linha: os canais, quando a API já sabe; senão o clássico, ou a rodada e o estádio. */
function useNote() {
  const { t } = useTv();
  const fightResult = useFightResult();
  return (e: GsEvent): string => {
    const fight = fightResult(e);
    if (fight) return fight;
    const { penalty } = e.score;
    if (penalty && penalty.home !== null && penalty.away !== null)
      return fill(t.shootout, { score: scoreText(penalty) });
    const channels =
      e.status === 'finished' || e.broadcasts?.status === 'unknown' ? [] : (e.broadcasts?.channels ?? []);
    if (channels.length) {
      const names = channels
        .slice(0, 3)
        .map((c) => c.name)
        .join(', ');
      return e.broadcasts?.status === 'to_confirm' ? fill(t.channelsToConfirm, { channels: names }) : names;
    }
    const stage = duelOf(e) ? e.stage?.name : (e.session?.name ?? e.fight?.weight_class?.name);
    return [e.derby?.name ?? stage, e.venue?.name].filter(Boolean).join(', ');
  };
}

interface GameTileProps {
  event: GsEvent;
  /** Estáveis entre renders: andar na faixa redesenha só o cartão que mudou. */
  onSelect: (event: GsEvent) => void;
  onFocus?: (event: GsEvent) => void;
  /** Na tela do campeonato, o dia entra no lugar do nome dele. */
  withDay?: boolean;
  /** Recebe o foco quando a tela abre. */
  main?: boolean;
}

export const GameTile = memo(function GameTile({
  event,
  onSelect,
  onFocus,
  withDay = false,
  main = false,
}: GameTileProps) {
  const status = useStatus();
  const title = useTitle();
  const note = useNote()(event);
  const { shortDay } = useTime();
  const ref = useRef<HTMLButtonElement>(null);
  // ao vivo, o cartão fora da tela para de pedir os lances
  const near = useNear(ref, !isLive(event));
  const duel = duelOf(event);
  const scored = hasScore(event);
  const competition = event.competition;
  const day = withDay ? shortDay(event.starts_at) : null;
  return (
    <button
      ref={ref}
      type="button"
      className="tv-tile"
      data-result={scored || undefined}
      data-main={main || undefined}
      data-gs-event={event.id}
      aria-label={[
        title(event),
        scored ? scoreText(event.score) : null,
        day,
        status(event),
        competition?.name,
        note,
      ]
        .filter(Boolean)
        .join(', ')}
      onClick={() => onSelect(event)}
      onFocus={onFocus ? () => onFocus(event) : undefined}
    >
      <span className="tv-tile-head">
        {duel && !withDay ? (
          <Badge src={competition?.logo ?? null} name={competition?.name ?? ''} size="xs" />
        ) : null}
        <span className="tv-cut">{withDay ? day : competition?.name}</span>
        <b data-live={isLive(event) || undefined}>{status(event)}</b>
      </span>
      {!duel ? (
        <span className="tv-tile-solo">
          <Badge src={competition?.logo ?? null} name={competition?.name ?? ''} size="m" />
          <strong>{title(event)}</strong>
        </span>
      ) : scored ? (
        <Result event={event} near={near} />
      ) : (
        <Teams event={event} near={near} />
      )}
      <span className="tv-tile-foot tv-cut">{note}</span>
    </button>
  );
});

function Teams({ event, near }: { event: GsEvent; near: boolean }) {
  const { locale } = useTv();
  const duel = duelOf(event);
  // os cartões do mesmo campeonato que aparecem juntos fazem um pedido só
  const path = standingsPath(event);
  const allowed = useCardBudget(near && !!path);
  const standings = useGalaxieQuery<GsStandings>(allowed ? path : null);
  if (!duel) return null;
  return (
    <span className="tv-tile-teams">
      {(['home', 'away'] as const).map((side) => {
        const team = duel[side];
        const color = teamColor(team);
        const rank = rankOf(standings.data, team.id);
        return (
          <span key={side} className="tv-team">
            <i style={color ? { background: color } : undefined} />
            <Badge src={team.logo} name={team.name} size="t" />
            <strong className="tv-cut">{shortName(team)}</strong>
            {rank ? <small>{ordinal(rank, locale)}</small> : null}
          </span>
        );
      })}
    </span>
  );
}

function Result({ event, near }: { event: GsEvent; near: boolean }) {
  const { texts } = useGalaxieWidget();
  const name = useMomentName();
  const moments = useMoments(event, near, true);
  const duel = duelOf(event);
  if (!duel) return null;
  const { shown, hidden } = topMoments(moments, CARD_MOMENTS);
  const periods = event.score.periods ?? [];
  const side = (key: 'home' | 'away') => {
    const team = duel[key];
    const color = teamColor(team);
    return (
      <span
        className="tv-side"
        data-side={key}
        data-lost={(event.status === 'finished' && team.winner === false) || undefined}
      >
        <i style={color ? { background: color } : undefined} />
        <Badge src={team.logo} name={team.name} size="m" />
        <b>{event.score[key]}</b>
        <small className="tv-cut">{shortName(team)}</small>
      </span>
    );
  };
  let middle: ReactNode = null;
  if (moments.length) {
    middle = (
      <>
        {hidden ? <span className="tv-more">{`+${hidden}`}</span> : null}
        {shown.map((m) => (
          <span key={m.id} className="tv-moment" data-side={m.side} data-kind={m.kind}>
            <b>{m.minute}</b>
            <span className="tv-cut">{name(m)}</span>
          </span>
        ))}
      </>
    );
  } else if (periods.length) {
    middle = periods.slice(-CARD_MOMENTS).map((p) => (
      <span key={p.code} className="tv-period">
        <b>{p.home}</b>
        <span>{periodLabel(p.code, texts)}</span>
        <b>{p.away}</b>
      </span>
    ));
  }
  return (
    <span className="tv-result">
      {side('home')}
      <span className="tv-moments">{middle}</span>
      {side('away')}
    </span>
  );
}

export interface CompetitionCardData {
  id: string;
  name: string;
  logo: string | null;
  country: string | null;
  /** Jogos de hoje e amanhã. */
  games: number;
  sport?: string | undefined;
}

/** Campeonato: escudo, país, quantos jogos tem e quem lidera. */
export function CompetitionCard({
  competition: c,
  main = false,
  onSelect,
}: {
  competition: CompetitionCardData;
  main?: boolean;
  onSelect: (c: CompetitionCardData) => void;
}) {
  const { t } = useTv();
  const ref = useRef<HTMLButtonElement>(null);
  const near = useNear(ref);
  const context = useGalaxieQuery<{
    groups?: {
      leader: {
        points: number | null;
        participant: { name: string; short_name: string | null; logo: string | null };
      } | null;
    }[];
  }>(near ? `/v1/competitions/${encodeURIComponent(c.id)}/context` : null);
  const groups = context.data?.groups ?? [];
  // com vários grupos não há um líder só
  const leader = groups.length === 1 ? groups[0]!.leader : null;
  return (
    <button
      ref={ref}
      type="button"
      className="tv-comp"
      data-main={main || undefined}
      data-key={c.id}
      onClick={() => onSelect(c)}
    >
      <span className="tv-row">
        <Badge src={c.logo} name={c.name} size="m" />
        <span className="tv-comp-name">
          <strong>{c.name}</strong>
          <small className="tv-mut">{c.country}</small>
          <small className="tv-mut">{c.games ? fill(t.gamesSoon, { n: c.games }) : null}</small>
        </span>
      </span>
      <span className="tv-comp-foot" data-empty={!leader || undefined}>
        {leader ? (
          <>
            <span className="tv-mut">{t.leader}</span>
            <Badge src={leader.participant.logo} name={leader.participant.name} size="xs" />
            <span className="tv-cut">{shortName(leader.participant)}</span>
            {leader.points !== null ? (
              <b>{fill(byWins(c.sport) ? t.wins : t.points, { n: leader.points })}</b>
            ) : null}
          </>
        ) : null}
      </span>
    </button>
  );
}
