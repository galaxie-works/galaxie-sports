'use client';

import { useState } from 'react';

import {
  STARTED_STATUSES,
  contextTexts,
  fillText,
  sidesOf,
  type GsEvent,
  type GsEventContext,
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
  useGalaxieWidget,
} from '../core/react.js';

export interface AiContextProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /**
   * `scenario` (antes do jogo), `recap` (depois) ou `auto` (padrão): o resumo quando o jogo já começou
   * e saiu, senão o cenário; com os dois prontos, o torcedor alterna entre eles.
   */
  show?: 'auto' | 'scenario' | 'recap' | undefined;
  /** Linha com os escudos e o status do jogo (padrão: sim). */
  showHeader?: boolean | undefined;
  /** Hora em que o texto foi escrito (padrão: não). */
  showGeneratedAt?: boolean | undefined;
}

/** O texto muda poucas vezes por jogo (cenário de véspera, resumo depois do apito): 5 minutos. */
const CONTEXT_REFRESH_MS = 5 * 60_000;

/** Contexto de IA do jogo, da corrida ou da luta: o cenário antes e o resumo depois, no idioma do widget. */
export function AiContext({
  eventId,
  show = 'auto',
  showHeader = true,
  showGeneratedAt = false,
}: AiContextProps) {
  const { texts } = useGalaxieWidget();
  const fmt = useFormatters();
  const path = eventId ? `/v1/events/${encodeURIComponent(eventId)}` : null;
  const event = useGalaxieQuery<GsEvent>(path, {}, () => CONTEXT_REFRESH_MS);
  const context = useGalaxieQuery<GsEventContext>(path && `${path}/context`, {}, () => CONTEXT_REFRESH_MS);
  const [picked, setPicked] = useState<'scenario' | 'recap' | null>(null);
  // corrida na F1, luta no MMA, jogo nos demais (épico #731)
  const t = contextTexts(texts.context, event.data?.sport);

  // as palavras dependem do esporte do evento: espera a leitura dele para não trocar "jogo" por "corrida" na tela
  const eventPending = event.loading && !event.data;
  if (!context.data || eventPending) {
    return (
      <WidgetFrame kind="ai_context" busy={context.loading || eventPending}>
        <h3 className="gs-title">{t.title}</h3>
        {context.loading || eventPending ? (
          <LoadingState lines={4} />
        ) : (
          <ErrorState error={context.error} onRetry={context.retry} />
        )}
      </WidgetFrame>
    );
  }

  const scenario = context.data.data.find((c) => c.kind === 'scenario') ?? null;
  const recap = context.data.data.find((c) => c.kind === 'recap') ?? null;
  const started = event.data ? STARTED_STATUSES.has(event.data.status) : Boolean(recap);
  const preferred = show === 'auto' ? (started && recap ? 'recap' : 'scenario') : show;
  const kind = show === 'auto' && picked ? picked : preferred;
  const current = kind === 'recap' ? recap : scenario;
  const both = show === 'auto' && scenario && recap;
  // F1: o nome do GP no lugar de "casa x fora" (a corrida tem o grid inteiro, não dois lados)
  const race = event.data?.sport === 'formula-1';
  const { home, away } = event.data && !race ? sidesOf(event.data) : { home: undefined, away: undefined };
  // o GP e a sessão ("GP de Las Vegas · Corrida"), como no resultado da corrida
  const raceName = race
    ? [event.data?.stage?.name ?? event.data?.competition?.name, event.data?.session?.name]
        .filter(Boolean)
        .join(' · ') || null
    : null;

  return (
    <WidgetFrame kind="ai_context">
      <header className="gs-header">
        <h3 className="gs-title">{t.title}</h3>
        <span className="gs-spacer" />
        {both ? (
          <span className="gs-seg" role="group" aria-label={t.title}>
            {(['scenario', 'recap'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setPicked(k)}>
                {t[k]}
              </button>
            ))}
          </span>
        ) : current ? (
          <span className="gs-badge">{t[current.kind]}</span>
        ) : null}
      </header>
      {showHeader && home && away && event.data ? (
        <div className="gs-line">
          <Crest src={home.logo} name={home.name} size="sm" />
          <span className="gs-truncate">
            {home.short_name ?? home.name} {texts.versus} {away.short_name ?? away.name}
          </span>
          <Crest src={away.logo} name={away.name} size="sm" />
          <span className="gs-spacer" />
          <StatusBadge event={event.data} />
        </div>
      ) : showHeader && raceName && event.data ? (
        <div className="gs-line">
          <span className="gs-truncate">{raceName}</span>
          <span className="gs-spacer" />
          <StatusBadge event={event.data} />
        </div>
      ) : null}
      {current ? (
        <>
          <p className="gs-prose" aria-live="polite">
            {current.text}
          </p>
          {current.origin === 'llm' || showGeneratedAt ? (
            <span className="gs-muted gs-small">
              {[
                current.origin === 'llm' ? t.aiNote : null,
                showGeneratedAt && current.generated_at
                  ? fillText(texts.extra.writtenAt, { time: fmt.dateTime(current.generated_at) })
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          ) : null}
        </>
      ) : (
        <EmptyState>{t.empty}</EmptyState>
      )}
    </WidgetFrame>
  );
}
