'use client';

/** Peças comuns das telas da TV: escudo no disco claro, placar ou horário, cartão de jogo e avisos. */
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import {
  LIVE_STATUSES,
  STARTED_STATUSES,
  clockText,
  scoreText,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsEvent,
  type GsStandings,
} from '@galaxie/widgets';

import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/config';
import { fill } from '@/lib/i18n/text';
import { duelOf, ordinal, rankOf, shortName, teamColor } from '@/lib/smarttv/view';

export type SmartTvTexts = Dictionary['smarttv'];

export const TvContext = createContext<{ t: SmartTvTexts; locale: Locale } | null>(null);
export function useTv() {
  const value = useContext(TvContext);
  if (!value) throw new Error('tela da TV fora do SmartTvApp');
  return value;
}

/** Escudo num disco claro: escudo de uma cor só (azul-marinho, preto) some no fundo escuro. */
export function Badge({
  src,
  name,
  size,
}: {
  src: string | null;
  name: string;
  size: 'xs' | 's' | 't' | 'm' | 'l' | 'xl';
}) {
  return (
    <span className="tv-badge" data-size={size} aria-hidden>
      {src ? <img src={src} alt="" /> : <b>{name.slice(0, 2).toUpperCase()}</b>}
    </span>
  );
}

export function useTime() {
  const { locale } = useTv();
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
    const day = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short' });
    const shortDay = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric' });
    const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: '2-digit' });
    return {
      time: (value: string | Date) => time.format(new Date(value)),
      day: (value: string) => day.format(new Date(value)),
      shortDay: (value: string) => shortDay.format(new Date(value)),
      date: (value: string) => date.format(new Date(value)).replaceAll(' de ', ' '),
    };
  }, [locale]);
}

export const isLive = (e: GsEvent) => LIVE_STATUSES.has(e.status);
export const hasStarted = (e: GsEvent) => STARTED_STATUSES.has(e.status);
export const hasScore = (e: GsEvent) =>
  hasStarted(e) && e.score.home !== null && e.score.away !== null && duelOf(e) !== null;

/** Situação do jogo: minuto ao vivo, encerrado, adiado ou o horário. */
export function useStatus() {
  const { t } = useTv();
  const { time } = useTime();
  return (e: GsEvent): string => {
    if (isLive(e)) return clockText(e.clock) ?? t.live;
    if (e.status === 'finished' || e.status === 'abandoned') return t.finished;
    if (e.status === 'postponed') return t.postponed;
    if (e.status === 'cancelled') return t.cancelled;
    if (e.status === 'suspended') return t.suspended;
    return time(e.starts_at);
  };
}

/** "Liverpool x Tottenham"; corrida e card usam o nome da etapa. */
export function useTitle() {
  const { texts } = useGalaxieWidget();
  return (e: GsEvent): string => {
    const duel = duelOf(e);
    return duel
      ? `${shortName(duel.home)} ${texts.versus} ${shortName(duel.away)}`
      : (e.stage?.name ?? e.competition?.name ?? '');
  };
}

/** Linha de baixo do cartão: os canais, quando a API já sabe; senão o clássico, ou a rodada e o estádio. */
function useTileNote() {
  const { t } = useTv();
  return (e: GsEvent): string => {
    const channels = e.broadcasts?.status === 'unknown' ? [] : (e.broadcasts?.channels ?? []);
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

/** Cartão de jogo: campeonato e horário, cada time na faixa da cor dele, com a posição na tabela e o placar. */
export function GameTile({
  event,
  onSelect,
  onFocus,
  withDay = false,
  main = false,
}: {
  event: GsEvent;
  onSelect: () => void;
  onFocus?: () => void;
  withDay?: boolean;
  /** Recebe o foco quando a tela abre. */
  main?: boolean;
}) {
  const { locale } = useTv();
  const status = useStatus();
  const title = useTitle();
  const note = useTileNote()(event);
  const { shortDay } = useTime();
  const duel = duelOf(event);
  const scored = hasScore(event);
  const competition = event.competition;
  // os cartões do mesmo campeonato fazem um pedido só
  const standings = useGalaxieQuery<GsStandings>(
    duel && competition
      ? `/v1/competitions/${encodeURIComponent(competition.id)}/seasons/${event.season?.year ?? 'current'}/standings`
      : null,
  );
  const day = withDay && !hasStarted(event) ? shortDay(event.starts_at) : null;
  return (
    <button
      type="button"
      className="tv-tile"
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
      onClick={onSelect}
      onFocus={onFocus}
    >
      <span className="tv-tile-head">
        {duel && !withDay ? (
          <Badge src={competition?.logo ?? null} name={competition?.name ?? ''} size="xs" />
        ) : null}
        {/* na tela do campeonato o nome dele já é o título: ali vai o dia */}
        <span className="tv-cut">{withDay ? day : competition?.name}</span>
        <b data-live={isLive(event) || undefined}>{status(event)}</b>
      </span>
      {duel ? (
        <span className="tv-tile-teams">
          {(['home', 'away'] as const).map((side) => {
            const team = duel[side];
            const color = teamColor(team);
            const rank = rankOf(standings.data, team.id);
            return (
              <span
                key={side}
                className="tv-team"
                data-lost={(event.status === 'finished' && team.winner === false) || undefined}
              >
                <i style={color ? { background: color } : undefined} />
                <Badge src={team.logo} name={team.name} size="t" />
                <strong className="tv-cut">{shortName(team)}</strong>
                {rank ? <small>{ordinal(rank, locale)}</small> : null}
                {scored ? <b>{event.score[side]}</b> : null}
              </span>
            );
          })}
        </span>
      ) : (
        <span className="tv-tile-solo">
          <Badge src={competition?.logo ?? null} name={competition?.name ?? ''} size="m" />
          <strong>{title(event)}</strong>
        </span>
      )}
      <span className="tv-tile-foot tv-cut">{note}</span>
    </button>
  );
}

export function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="tv-empty" role="status">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTv();
  return (
    <Notice
      action={
        <button type="button" className="tv-btn" onClick={onRetry}>
          {t.retry}
        </button>
      }
    >
      {t.loadError}
    </Notice>
  );
}

/** Os widgets medem em px: a escala acompanha a tela, como o resto do app. */
export function Widgets({ zoom, children }: { zoom: number; children: ReactNode }) {
  return (
    <div className="tv-widgets" style={{ zoom }}>
      {children}
    </div>
  );
}
