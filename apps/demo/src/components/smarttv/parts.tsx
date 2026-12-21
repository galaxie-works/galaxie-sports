'use client';

/** Peças comuns das telas da TV: escudo no disco claro, situação do jogo, horários e avisos. */
import {
  createContext,
  useContext,
  useMemo,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useState,
} from 'react';

import {
  FOCUSABLE_SELECTOR,
  LIVE_STATUSES,
  STARTED_STATUSES,
  clockText,
  useGalaxieWidget,
  type GsEvent,
} from '@galaxie/widgets';

import type { Dictionary } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/config';
import { fill } from '@/lib/i18n/text';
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
  photo = false,
}: {
  src: string | null;
  name: string;
  size: 'xs' | 's' | 't' | 'm' | 'l' | 'xl';
  /** Foto de pessoa: ocupa o disco inteiro. */
  photo?: boolean;
}) {
  // imagem que não carrega dá lugar às iniciais, não ao ícone de imagem quebrada
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className="tv-badge" data-size={size} data-photo={photo || undefined} aria-hidden>
      {src && src !== broken ? (
        <img src={src} alt="" onError={() => setBroken(src)} />
      ) : (
        <b>{name.slice(0, 2).toUpperCase()}</b>
      )}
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

export function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="tv-empty" role="status">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function LoadError({ main = false, onRetry }: { main?: boolean; onRetry: () => void }) {
  const { t } = useTv();
  return (
    <Notice
      action={
        <button type="button" className="tv-btn" data-main={main || undefined} onClick={onRetry}>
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

/** Conteúdo mais alto que a tela: com o foco nas abas, as setas rolam até o próximo item aparecer. */
export function useScrollKeys(scroller: RefObject<HTMLElement | null>) {
  return (e: KeyboardEvent) => {
    const box = scroller.current;
    if (!box || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const down = e.key === 'ArrowDown';
    const room = down ? box.scrollHeight - box.clientHeight - box.scrollTop > 1 : box.scrollTop > 0;
    const next = down ? box.querySelector(FOCUSABLE_SELECTOR) : null;
    if (!room || (next && next.getBoundingClientRect().top < box.getBoundingClientRect().bottom)) return;
    e.preventDefault();
    box.scrollBy({ top: (down ? 0.6 : -0.6) * box.clientHeight, behavior: 'smooth' });
  };
}

/** Resultado da luta encerrada: quem venceu, como e quando. null nos outros esportes. */
export function useFightResult() {
  const { t } = useTv();
  return (e: GsEvent): string | null => {
    const result = e.fight?.result;
    if (!result) return null;
    const winner = e.participants.find((p) => p.winner);
    return [
      winner ? fill(t.winner, { name: shortName(winner) }) : null,
      result.method_name,
      result.round ? fill(t.round, { n: result.round }) : null,
      result.time,
    ]
      .filter(Boolean)
      .join(', ');
  };
}

/** Nome do país no idioma da página (a lista já vem no navegador da TV). */
export function useCountryName(): (code: string) => string {
  const { locale } = useTv();
  return useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    return (code) => names.of(code) ?? code;
  }, [locale]);
}
