'use client';

/**
 * Placar e estado do topo da página do evento ao vivo (#2146). O topo é server component com `getEvent` em cache de
 * minutos; sem isto, no meio do jogo ele mostrava placar e minuto velhos enquanto a linha do tempo logo abaixo, viva
 * pelo SSE, mostrava outros. Aqui o topo lê a mesma consulta da linha do tempo (`timelineKey`), com o dado do
 * servidor como ponto de partida, e divide com ela a conexão SSE.
 */
import type { Event, EventTimeline } from '@galaxie/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { StatusBadgeView } from '@/components/sport/event-card-view';
import { fetchTimeline, timelineKey } from '@/lib/galaxie/live';
import type { ContentLocale } from '@/lib/i18n/config';
import { useI18n } from '@/lib/i18n/client';

import { useLiveRefresh } from './use-live-refresh';

/** Estados com placar no topo (os mesmos do server component da página). */
const STARTED = new Set(['live', 'break', 'finished', 'suspended', 'abandoned']);
/** Antes do apito: a API só marca `live` com a bola rolando, então o topo confere de tempos em tempos até começar. */
const PRE_MATCH = new Set(['scheduled', 'starting']);

/**
 * A linha do tempo do evento, viva enquanto o jogo está ao vivo. Sem `initial` (evento sem linha do tempo), não busca
 * nada e o topo fica com o dado do servidor.
 */
export function useLiveTimeline(
  eventId: string,
  initial: EventTimeline | null,
  content: ContentLocale,
): EventTimeline | undefined {
  const key = timelineKey(eventId, content);
  const q = useQuery({
    queryKey: key,
    queryFn: () => fetchTimeline(eventId, content),
    initialData: initial ?? undefined,
    initialDataUpdatedAt: initial ? Date.parse(initial.generated_at) : undefined,
    staleTime: initial?.live ? 5_000 : Infinity,
    enabled: !!initial,
  });
  const live = !!q.data?.live;
  // ao vivo: SSE; antes do apito: verificação periódica (sem SSE) até a linha do tempo dizer que começou;
  // encerrado, adiado ou cancelado: nada
  const preMatch = !!q.data && PRE_MATCH.has(q.data.status);
  useLiveRefresh({
    queryKey: key,
    eventIds: live ? [eventId] : [],
    enabled: live || preMatch,
    dataUpdatedAt: q.dataUpdatedAt,
    errorUpdatedAt: q.errorUpdatedAt,
  });
  return initial ? q.data : undefined;
}

type ServerState = Pick<Event, 'status' | 'clock'> & {
  score: Pick<Event['score'], 'home' | 'away'>;
  /** Luta (MMA): com o resultado gravado, o selo diz "encerrado", não "aguardando resultado". */
  fight?: { result: unknown } | null;
};

/** O estado como o topo desenha: o da linha do tempo quando há, senão o do servidor. */
export function liveState(server: ServerState, timeline: EventTimeline | undefined): ServerState {
  if (!timeline) return server;
  return {
    ...server,
    status: timeline.status,
    clock: timeline.clock
      ? { minute: timeline.clock.minute, extra: timeline.clock.extra_minute, period: timeline.clock.period }
      : server.clock,
    score: {
      home: timeline.score.home ?? server.score.home,
      away: timeline.score.away ?? server.score.away,
    },
  };
}

interface LiveProps {
  eventId: string;
  initial: EventTimeline | null;
  content: ContentLocale;
  server: ServerState;
}

/** Selo do estado (minuto ao vivo, intervalo, encerrado…) que acompanha o jogo. */
export function LiveStatusBadge({ eventId, initial, content, server }: LiveProps) {
  const { t } = useI18n();
  const state = liveState(server, useLiveTimeline(eventId, initial, content));
  return <StatusBadgeView event={state} t={t.sport} />;
}

/**
 * Placar central. Antes do jogo mostra `children` (horário ou "a confirmar", desenhados pelo servidor); quando a
 * linha do tempo diz que o jogo começou, passa ao placar sem recarregar a página.
 */
export function LiveScore({
  eventId,
  initial,
  content,
  server,
  children,
}: LiveProps & { children: ReactNode }) {
  const state = liveState(server, useLiveTimeline(eventId, initial, content));
  if (!STARTED.has(state.status)) return <>{children}</>;
  // Placar ausente (ex.: jogo abandonado sem dado do fornecedor) aparece como "?", não vira 0.
  return (
    <span className="text-4xl font-bold tabular-nums sm:text-5xl">
      {state.score.home ?? <span className="text-muted-foreground">?</span>}
      <span className="text-muted-foreground mx-2">–</span>
      {state.score.away ?? <span className="text-muted-foreground">?</span>}
    </span>
  );
}
