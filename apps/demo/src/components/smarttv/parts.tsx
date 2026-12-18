'use client';

/** Peças comuns das telas da TV: escudo no disco claro, placar ou horário, cartão de jogo e avisos. */
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import {
  LIVE_STATUSES,
  STARTED_STATUSES,
  clockText,
  scoreText,
  useGalaxieWidget,
  type GsEvent,
} from '@galaxie/widgets';

import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/config';
import { duelOf, shortName } from '@/lib/smarttv/view';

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
  size: 's' | 'm' | 'l' | 'xl';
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

export function GameTile({
  event,
  onSelect,
  onFocus,
  named = false,
  withDay = false,
  main = false,
}: {
  event: GsEvent;
  onSelect: () => void;
  onFocus?: () => void;
  /** Nomes dos times no cartão (grades); na faixa do início o nome fica no destaque. */
  named?: boolean;
  withDay?: boolean;
  /** Recebe o foco quando a tela abre. */
  main?: boolean;
}) {
  const status = useStatus();
  const title = useTitle();
  const { shortDay } = useTime();
  const duel = duelOf(event);
  const scored = hasScore(event);
  return (
    <button
      type="button"
      className="tv-tile"
      data-named={named || undefined}
      data-main={main || undefined}
      data-gs-event={event.id}
      aria-label={[title(event), scored ? scoreText(event.score) : null, status(event)]
        .filter(Boolean)
        .join(', ')}
      onClick={onSelect}
      onFocus={onFocus}
    >
      <span className="tv-row">
        {duel ? (
          <>
            <Badge src={duel.home.logo} name={duel.home.name} size="m" />
            <Badge src={duel.away.logo} name={duel.away.name} size="m" />
          </>
        ) : (
          <Badge src={event.competition?.logo ?? null} name={event.competition?.name ?? ''} size="m" />
        )}
      </span>
      {named ? <strong className="tv-tile-name">{title(event)}</strong> : null}
      <span className="tv-tile-foot">
        <span data-live={isLive(event) || undefined}>{status(event)}</span>
        {scored ? <b>{scoreText(event.score)}</b> : null}
        {withDay && !hasStarted(event) ? <span className="tv-mut">{shortDay(event.starts_at)}</span> : null}
      </span>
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
