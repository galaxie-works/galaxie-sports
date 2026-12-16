'use client';

import { useState } from 'react';

import {
  VIDEOS_REFRESH_MS,
  durationText,
  fillText,
  relatedVideoMeta,
  relatedVideosLimit,
  safeEmbedUrl,
  safeImage,
  safeLink,
  type GsRelated,
  type GsRelatedItem,
} from '../core/model.js';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  WidgetFrame,
  useFormatters,
  useGalaxieQuery,
  useGalaxieWidget,
  useWidgetAction,
} from '../core/react.js';

export interface RelatedVideosProps {
  /** Id do evento na API Galaxie. */
  eventId: string;
  /** Máximo de vídeos (padrão 6). */
  limit?: number | undefined;
  /** `short` (verticais curtos) ou `long`. Padrão: os dois. */
  format?: 'short' | 'long' | undefined;
  /** Tipos separados por vírgula (ex.: `highlights,goal`). Padrão: todos. */
  types?: string | undefined;
  /** Duração no canto da miniatura (padrão: sim). */
  showDuration?: boolean | undefined;
  /** Nome do canal embaixo do título (padrão: sim). */
  showChannel?: boolean | undefined;
  /** Data de publicação (padrão: não). */
  showDate?: boolean | undefined;
}

/**
 * Vídeos do jogo (melhores momentos, gols, entrevistas, reações) de canais oficiais, de detentores de
 * direitos e da imprensa, no idioma do país. O vídeo toca ali mesmo, no player oficial.
 */
export function RelatedVideos({
  eventId,
  limit = 6,
  format,
  types,
  showDuration = true,
  showChannel = true,
  showDate = false,
}: RelatedVideosProps) {
  const { texts, market } = useGalaxieWidget();
  const fmt = useFormatters();
  const t = texts.videos;
  const max = relatedVideosLimit(limit);
  const query = useGalaxieQuery<GsRelated>(
    eventId ? `/v1/events/${encodeURIComponent(eventId)}/related` : null,
    { limit: max, format, type: types, country: market },
    () => VIDEOS_REFRESH_MS,
  );
  // o vídeo escolhido vale só para este jogo e enquanto continuar na lista (troca de evento ou polling)
  const [picked, setPlaying] = useState<{ eventId: string; id: string } | null>(null);

  if (!query.data) {
    return (
      <WidgetFrame kind="related_videos" busy={query.loading}>
        <h3 className="gs-title">{t.title}</h3>
        {query.loading ? (
          <LoadingState lines={4} />
        ) : (
          <ErrorState error={query.error} onRetry={query.retry} />
        )}
      </WidgetFrame>
    );
  }

  const items = query.data.data.slice(0, max);
  const playing = picked?.eventId === eventId ? (items.find((item) => item.id === picked.id) ?? null) : null;
  const player = playing ? safeEmbedUrl(playing.embed_url) : null;

  return (
    <WidgetFrame kind="related_videos">
      <header className="gs-header">
        <h3 className="gs-title">{t.title}</h3>
        <span className="gs-spacer" />
        {player ? (
          <button type="button" className="gs-button" onClick={() => setPlaying(null)}>
            {t.close}
          </button>
        ) : null}
      </header>
      {player && playing ? (
        <iframe
          className="gs-player"
          data-vertical={playing.aspect_ratio === '9:16' || undefined}
          src={`${player}${player.includes('?') ? '&' : '?'}autoplay=1&rel=0`}
          title={playing.title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          // Defesa em profundidade (#2193): o player só roda script e fala com a própria
          // origem; pode abrir o vídeo no YouTube em aba nova, mas nunca navegar o site.
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : null}
      {items.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <ul className="gs-videos">
          {items.map((item) => (
            <VideoTile
              key={item.id}
              item={item}
              label={fillText(t.play, { title: item.title })}
              showDuration={showDuration}
              meta={relatedVideoMeta(item, showChannel, showDate, fmt.date)}
              onPlay={() => setPlaying({ eventId, id: item.id })}
              eventId={eventId}
            />
          ))}
        </ul>
      )}
    </WidgetFrame>
  );
}

function VideoTile({
  item,
  label,
  onPlay,
  showDuration,
  meta,
  eventId,
}: {
  item: GsRelatedItem;
  label: string;
  onPlay: () => void;
  eventId: string;
  showDuration: boolean;
  meta: string;
}) {
  const duration = showDuration ? durationText(item.duration_seconds) : null;
  const thumb = safeImage(item.thumbnail_url);
  const inner = (
    <>
      {thumb ? <img src={thumb} alt="" loading="lazy" decoding="async" /> : null}
      <span className="gs-thumb-type">{item.content_type_label}</span>
      {duration ? <span className="gs-thumb-badge">{duration}</span> : null}
    </>
  );
  const href = safeLink(item.url);
  // ação `video_selected` (#700): com o app decidindo, o vídeo toca no player do app, nunca dentro do widget
  const { select, appNavigates } = useWidgetAction();
  const choose = (e?: { preventDefault(): void }) =>
    select(
      'video_selected',
      { video_id: item.id, title: item.title, url: href, event_id: eventId || null },
      e ?? null,
    );
  return (
    <li className="gs-video" data-gs-video={item.id}>
      {appNavigates && !href ? (
        <button type="button" className="gs-thumb" aria-label={label} onClick={() => choose()}>
          {inner}
        </button>
      ) : safeEmbedUrl(item.embed_url) && !appNavigates ? (
        <button
          type="button"
          className="gs-thumb"
          aria-label={label}
          onClick={() => {
            choose();
            onPlay();
          }}
        >
          {inner}
        </button>
      ) : href ? (
        <a
          className="gs-thumb"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          onClick={choose}
        >
          {inner}
        </a>
      ) : (
        <span className="gs-thumb">{inner}</span>
      )}
      <span className="gs-clamp" title={item.title}>
        {item.title}
      </span>
      {meta ? <span className="gs-muted gs-small gs-truncate">{meta}</span> : null}
    </li>
  );
}
