'use client';

/**
 * Vídeos do jogo (melhores momentos, gols, entrevistas) no app de TV, no player oficial do YouTube. Nada fica por cima
 * do player e a marca dele aparece inteira (docs/12 §2): o título e os botões do controle ficam ao lado. O player vive
 * noutro site e não recebe as setas do controle; por isso pausar e trocar de vídeo são botões do app.
 */
import { useEffect, useRef, useState } from 'react';

import {
  durationText,
  safeEmbedUrl,
  safeImage,
  useGalaxieQuery,
  useGalaxieWidget,
  type GsRelated,
  type GsRelatedItem,
} from '@galaxie/widgets';

import { loadYoutubeApi, YT_PLAYING, type YtPlayer } from '@/lib/youtube-api';

import { Notice, useTv } from './parts';

const VIDEOS_MS = 10 * 60_000;
const NO_VIDEOS: GsRelatedItem[] = [];

export function useVideos(eventId: string | null) {
  const { market } = useGalaxieWidget();
  const query = useGalaxieQuery<GsRelated>(
    eventId ? `/v1/events/${encodeURIComponent(eventId)}/related` : null,
    { limit: 12, country: market },
    () => VIDEOS_MS,
  );
  return { videos: query.data?.data ?? NO_VIDEOS, loading: query.loading && !query.data };
}

export function VideoCard({ video, onPlay }: { video: GsRelatedItem; onPlay: (id: string) => void }) {
  const thumb = safeImage(video.thumbnail_url);
  const duration = durationText(video.duration_seconds);
  return (
    <button type="button" className="tv-video" data-key={video.id} onClick={() => onPlay(video.id)}>
      <span className="tv-video-thumb">
        {thumb ? <img src={thumb} alt="" loading="lazy" decoding="async" /> : null}
      </span>
      <span className="tv-video-text">
        <small className="tv-mut">{[video.content_type_label, duration].filter(Boolean).join(', ')}</small>
        <strong>{video.title}</strong>
        <small className="tv-mut tv-cut">{`${video.channel.title}, YouTube`}</small>
      </span>
    </button>
  );
}

export function VideoList({ eventId, onPlay }: { eventId: string; onPlay: (id: string) => void }) {
  const { videos } = useVideos(eventId);
  return (
    <div className="tv-videos">
      {videos.map((v) => (
        <VideoCard key={v.id} video={v} onPlay={onPlay} />
      ))}
    </div>
  );
}

/** O vídeo aberto, com a fila dos outros do mesmo jogo. */
export function VideoScreen({
  eventId,
  videoId,
  onPlay,
}: {
  eventId: string;
  videoId: string;
  onPlay: (id: string) => void;
}) {
  const { t } = useTv();
  const { videos, loading } = useVideos(eventId);
  const index = videos.findIndex((v) => v.id === videoId);
  const video = videos[index];
  const embed = safeEmbedUrl(video?.embed_url);
  const youtubeId = embed ? new URL(embed).pathname.split('/').pop()! : null;
  const next = videos.length > 1 ? videos[(index + 1) % videos.length] : undefined;
  const [player, setPlayer] = useState<YtPlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [simple, setSimple] = useState<string | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  const noControls = failed === videoId || simple === videoId;
  useEffect(() => {
    const focusFirst = () => {
      const button = actions.current?.querySelector('button');
      if (button) button.focus();
      else if (document.activeElement?.tagName === 'IFRAME') {
        // vídeo único, sem botão: basta o foco sair do player
        (document.activeElement as HTMLElement).blur();
        window.focus();
      }
    };
    // o botão de pausar saiu: o foco passa para o que sobrou
    if (noControls) focusFirst();
    // clique no player (controle com ponteiro): o Voltar e as setas precisam continuar chegando ao app
    const onBlur = () =>
      window.setTimeout(() => {
        if (document.activeElement?.tagName === 'IFRAME') focusFirst();
      });
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [noControls]);
  if (!video) return loading ? <section aria-busy /> : <Notice>{t.videoGone}</Notice>;
  const refused = !youtubeId || failed === video.id;
  return (
    <section className="tv-watch">
      <div className="tv-player" data-vertical={video.aspect_ratio === '9:16' || undefined}>
        {refused ? (
          <p>{t.videoRefused}</p>
        ) : (
          <Player
            key={youtubeId}
            videoId={youtubeId}
            title={video.title}
            onReady={setPlayer}
            onPlaying={setPlaying}
            onError={() => setFailed(video.id)}
            onSimple={() => setSimple(video.id)}
          />
        )}
      </div>
      <div className="tv-watch-side">
        <small className="tv-mut">{video.content_type_label}</small>
        <h1>{video.title}</h1>
        <p className="tv-mut">{`${video.channel.title}, YouTube`}</p>
        <div className="tv-watch-actions" ref={actions}>
          {refused || simple === video.id ? null : (
            <button
              type="button"
              className="tv-btn"
              data-main
              onClick={() => (playing ? player?.pauseVideo() : player?.playVideo())}
            >
              {playing ? t.pause : t.play}
            </button>
          )}
          {next ? (
            <button
              type="button"
              className="tv-btn"
              data-main={noControls || undefined}
              onClick={() => onPlay(next.id)}
            >
              {t.nextVideo}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function Player({
  videoId,
  title,
  onReady,
  onPlaying,
  onError,
  onSimple,
}: {
  videoId: string;
  title: string;
  onReady: (player: YtPlayer | null) => void;
  onPlaying: (playing: boolean) => void;
  onError: () => void;
  /** Tocando no embed simples, sem controle pelo app. */
  onSimple: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const on = useRef({ onReady, onPlaying, onError, onSimple });
  useEffect(() => {
    on.current = { onReady, onPlaying, onError, onSimple };
  });
  useEffect(() => {
    let player: YtPlayer | undefined;
    let cancelled = false;
    loadYoutubeApi().then(
      (YT) => {
        if (cancelled || !host.current) return;
        const el = document.createElement('div');
        host.current.textContent = '';
        host.current.appendChild(el);
        player = new YT.Player(el, {
          host: 'https://www.youtube-nocookie.com',
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
          events: {
            onReady: ({ target }) => {
              on.current.onReady(target);
              target.playVideo();
            },
            onStateChange: ({ data }) => on.current.onPlaying(data === YT_PLAYING),
            onError: () => on.current.onError(),
          },
        });
        const frame = host.current.querySelector('iframe');
        frame?.setAttribute('title', title);
        // o foco fica nos botões do app: dentro do player o Voltar do controle não chega aqui
        frame?.setAttribute('tabindex', '-1');
      },
      () => {
        // sem a API do player, o embed simples toca; só os botões de pausar ficam de fora
        if (cancelled || !host.current) return;
        const frame = document.createElement('iframe');
        frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&rel=0`;
        frame.title = title;
        frame.allow = 'autoplay; encrypted-media';
        frame.tabIndex = -1;
        host.current.textContent = '';
        host.current.appendChild(frame);
        on.current.onSimple();
      },
    );
    return () => {
      cancelled = true;
      on.current.onReady(null);
      on.current.onPlaying(false);
      player?.destroy();
    };
  }, [videoId, title]);
  return <div className="tv-player-host" ref={host} />;
}
