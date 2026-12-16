'use client';

import type { RelatedItem } from '@galaxie/contracts';
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  ExternalLink,
  VolumeX,
  XIcon,
} from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/reui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';
import { cn } from '@/lib/utils';
import { safeExternalUrl } from '@/lib/safe-external-url';

// ─── fonte do player por plataforma ──────────────────────────────────────────────────────────────

/**
 * Como tocar cada item. Hoje só há YouTube, que por termos da API precisa do player oficial
 * (embed; nada de extrair stream). A marca e parte dos controles do YouTube não podem ser removidas.
 *
 * TODO(docs/12 §11): vídeo próprio do parceiro (HLS/MP4 licenciado) poderá entrar como
 * `{ kind: 'stream', src, mime }` e usar um player nosso (ex.: Limeplay) — não adicionado agora.
 */
export type PlayerSource = { kind: 'youtube'; videoId: string };

export function playerSource(item: RelatedItem): PlayerSource | null {
  switch (item.provider) {
    case 'youtube':
      return { kind: 'youtube', videoId: item.external_id };
    default:
      return null;
  }
}

// ─── player oficial do YouTube (IFrame Player API, domínio sem cookies) ─────────────────────────

interface YtPlayer {
  destroy(): void;
  playVideo(): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getPlayerState(): number;
}
interface YtNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      host: string;
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, number | string>;
      events: {
        onReady?: (e: { target: YtPlayer }) => void;
        onStateChange?: (e: { data: number; target: YtPlayer }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YtPlayer;
}
declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YtNamespace> | null = null;

/** Carrega a IFrame Player API só quando o painel abre (nada do YouTube antes do clique). */
function loadYoutubeApi(): Promise<YtNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT!);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    // bloqueado (bloqueador de anúncio, rede): rejeita em vez de ficar pendente, e a próxima abertura tenta de novo
    s.onerror = () => {
      apiPromise = null;
      s.remove();
      reject(new Error('IFrame Player API do YouTube não carregou'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const YT_ENDED = 0;
const YT_PLAYING = 1;
const YT_BUFFERING = 3;
/** Tempo para o vídeo começar com som antes de cair no autoplay mudo. */
export const AUTOPLAY_FALLBACK_MS = 1_500;
/** Contagem até o próximo vídeo quando o player recusa o atual. */
export const UNPLAYABLE_SKIP_SECONDS = 5;

/**
 * Erros do `onError` da IFrame API que tiram o vídeo da vitrine (a API é avisada): 100 = removido ou
 * privado; 101 e 150 = o dono do conteúdo não permite tocar fora do YouTube (ex.: reivindicação de
 * direitos, que a Data API não mostra antes do play). 2 e 5 são do player: só pula.
 */
const BLOCK_CODES = new Set([100, 101, 150]);

function reportUnplayable(itemId: string, code: number) {
  if (!BLOCK_CODES.has(code)) return;
  void fetch('/api/related/playback-error', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ item_id: itemId, code }),
    keepalive: true,
  }).catch(() => {});
}

function YoutubeEmbed({
  videoId,
  title,
  onEnded,
  onUnplayable,
  onMutedFallback,
}: {
  videoId: string;
  title: string;
  onEnded?: () => void;
  /** O player recusou o vídeo (código do `onError`). */
  onUnplayable?: (code: number) => void;
  /** Tocando mudo: entrega a ação de ativar o som (null quando o som voltou). O botão fica fora do player. */
  onMutedFallback?: (unmute: (() => void) | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YtPlayer | null>(null);
  const ended = useRef(onEnded);
  const unplayable = useRef(onUnplayable);
  /** Autoplay com som bloqueado (ex.: Safari do iPhone): tocando mudo, à espera de um toque. */
  const [mutedFallback, setMutedFallback] = useState(false);
  useEffect(() => {
    ended.current = onEnded;
    unplayable.current = onUnplayable;
  }, [onEnded, onUnplayable]);

  useEffect(() => {
    let player: YtPlayer | undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void loadYoutubeApi().then(
      (YT) => {
        if (cancelled || !host.current) return;
        const el = document.createElement('div');
        host.current.replaceChildren(el);
        player = new YT.Player(el, {
          host: 'https://www.youtube-nocookie.com',
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onReady: ({ target }) => {
              target.playVideo();
              // O navegador pode recusar o autoplay com som (a política de autoplay não é nossa):
              // sem reprodução — ou se o próprio player silenciou — toca mudo e oferece ativar o som.
              timer = setTimeout(() => {
                if (cancelled) return;
                const state = target.getPlayerState();
                const started = state === YT_PLAYING || state === YT_BUFFERING;
                if (!started || target.isMuted()) {
                  target.mute();
                  target.playVideo();
                  setMutedFallback(true);
                  // os comandos chegam ao iframe de forma assíncrona: se o play saiu antes do mute valer,
                  // tenta de novo (mudo, o autoplay é sempre permitido)
                  timer = setTimeout(() => {
                    const s = target.getPlayerState();
                    if (!cancelled && s !== YT_PLAYING && s !== YT_BUFFERING) target.playVideo();
                  }, 500);
                }
              }, AUTOPLAY_FALLBACK_MS);
            },
            onStateChange: ({ data }) => {
              if (data === YT_ENDED) ended.current?.();
            },
            onError: ({ data }) => {
              if (timer) clearTimeout(timer);
              unplayable.current?.(data);
            },
          },
        });
        playerRef.current = player;
        host.current.querySelector('iframe')?.setAttribute('title', title);
      },
      (err: unknown) => {
        // sem a API (#2164): o embed simples toca o vídeo, só sem passar sozinho para o próximo
        console.warn('[related-player] API do YouTube indisponível, embed simples', err);
        if (cancelled || !host.current) return;
        const frame = document.createElement('iframe');
        frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&rel=0`;
        frame.title = title;
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        host.current.replaceChildren(frame);
      },
    );
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      player?.destroy();
      playerRef.current = null;
    };
  }, [videoId, title]);

  // som ativado pelos controles do próprio player (o isMuted() do YouTube atualiza com atraso): some o aviso
  useEffect(() => {
    if (!mutedFallback) return;
    const id = setInterval(() => {
      if (playerRef.current && !playerRef.current.isMuted()) setMutedFallback(false);
    }, 1_000);
    return () => clearInterval(id);
  }, [mutedFallback]);

  useEffect(() => {
    if (!mutedFallback) return;
    onMutedFallback?.(() => {
      const p = playerRef.current;
      if (!p) return;
      p.unMute();
      p.playVideo();
      setMutedFallback(false);
    });
    return () => onMutedFallback?.(null);
  }, [mutedFallback, onMutedFallback]);

  return <div ref={host} className="size-full [&_iframe]:size-full" />;
}

// ─── estado do player (no layout: o painel sobrevive à navegação entre páginas) ──────────────────

interface PlayerState {
  items: RelatedItem[];
  index: number;
}

interface PlayerApi {
  /** Vídeo tocando agora (null = painel fechado). */
  current: RelatedItem | null;
  /** Abre o painel no vídeo `index` da lista (a lista já filtrada pelo tipo ativo). */
  open: (items: RelatedItem[], index: number) => void;
  close: () => void;
}

const PlayerContext = createContext<PlayerApi | null>(null);

export function useRelatedPlayer(): PlayerApi {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('useRelatedPlayer precisa de <RelatedPlayerProvider> (layout do app).');
  return ctx;
}

/**
 * Provider + painel acoplado. Fica no layout do app como irmão do conteúdo: do `lg` para cima o painel
 * ocupa uma coluna à direita (o conteúdo encolhe e continua clicável — nada de overlay); abaixo disso ocupa
 * a tela, porque a coluna deixaria as miniaturas abaixo do mínimo do YouTube. Trocar de página não fecha o painel nem interrompe o vídeo.
 */
export function RelatedPlayerProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PlayerState | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const open = useCallback((items: RelatedItem[], index: number) => {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    setState({ items, index });
  }, []);
  const close = useCallback(() => {
    setState(null);
    // devolve o foco a quem abriu (se ainda estiver na página)
    const el = opener.current;
    opener.current = null;
    if (el?.isConnected) requestAnimationFrame(() => el.focus());
  }, []);
  const setIndex = useCallback((index: number) => setState((s) => (s ? { ...s, index } : s)), []);

  const api = useMemo<PlayerApi>(
    () => ({ current: state ? (state.items[state.index] ?? null) : null, open, close }),
    [state, open, close],
  );

  return (
    <PlayerContext value={api}>
      {children}
      {state ? (
        <RelatedPlayerPanel
          items={state.items}
          index={state.index}
          onIndexChange={setIndex}
          onClose={close}
        />
      ) : null}
    </PlayerContext>
  );
}

// ─── painel ──────────────────────────────────────────────────────────────────────────────────────

function duration(sec: number | null): string | null {
  if (sec === null) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * Painel lateral que toca o vídeo no player oficial da plataforma. O quadro segue a proporção do vídeo e
 * nunca fica abaixo do mínimo do YouTube (RMF: 200×200 px; em janela baixa o painel rola em vez de encolher
 * o player), e nada fica por cima do player. Anterior/próximo (e as setas) percorrem a lista filtrada e o
 * fim do vídeo avança sozinho. Esc fecha. Não é modal: o resto do app segue clicável.
 */
function RelatedPlayerPanel({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: RelatedItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const tp = t.media.player;
  const item = items[index]!;
  const source = playerSource(item);
  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;
  const go = (delta: number) => {
    const next = index + delta;
    if (next >= 0 && next < items.length) onIndexChange(next);
  };
  const closeButton = useRef<HTMLButtonElement>(null);
  // foco no painel ao abrir (sem prender: Tab sai do painel normalmente)
  useEffect(() => closeButton.current?.focus(), []);
  const vertical = item.aspect_ratio === '9:16';
  const tier = t.media.tiers[item.channel.source_tier];
  const time = duration(item.duration_seconds);
  /** Erro do player no vídeo atual (null = tocando normalmente). */
  const [failure, setFailure] = useState<{ itemId: string; code: number } | null>(null);
  const failed = failure?.itemId === item.id ? failure.code : null;
  /** Ativar o som quando o autoplay só saiu mudo; a troca de vídeo desmonta o embed e limpa isto. */
  const [unmute, setUnmute] = useState<(() => void) | null>(null);
  const onMutedFallback = useCallback((action: (() => void) | null) => setUnmute(() => action), []);
  const onUnplayable = useCallback(
    (code: number) => {
      setFailure({ itemId: item.id, code });
      reportUnplayable(item.id, code);
    },
    [item.id],
  );

  return (
    <aside
      aria-label={tp.label}
      className="bg-popover text-popover-foreground fixed inset-0 z-50 flex flex-col overflow-y-auto text-sm lg:sticky lg:top-0 lg:z-10 lg:h-svh lg:w-[26rem] lg:shrink-0 lg:self-start lg:border-l xl:w-[30rem]"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        if (e.key === 'ArrowRight') go(1);
        if (e.key === 'ArrowLeft') go(-1);
      }}
    >
      <header className="flex items-start gap-2 p-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="line-clamp-2 text-base leading-snug font-medium">{item.title}</h2>
          <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
            <span className="flex items-center gap-1">
              {item.channel.title}
              {tier ? <BadgeCheck className="text-primary size-3.5" aria-label={tier} /> : null}
            </span>
            {time ? <span>· {time}</span> : null}
          </p>
          <div className="flex flex-wrap gap-1 pt-1">
            <Badge variant="primary-light" size="sm">
              {item.content_type_label}
            </Badge>
            <Badge variant="outline" size="sm">
              {item.aspect_ratio}
            </Badge>
            {item.format === 'short' ? (
              <Badge variant="outline" size="sm">
                {t.media.short}
              </Badge>
            ) : null}
            {tier ? (
              <Badge variant="outline" size="sm">
                {tier}
              </Badge>
            ) : null}
          </div>
        </div>
        <Button ref={closeButton} variant="ghost" size="icon-sm" onClick={onClose} aria-label={tp.close}>
          <XIcon aria-hidden />
        </Button>
      </header>

      {/* Horizontal ocupa a largura do painel (480×270 no xl, o recomendado para 16:9); vertical cabe na altura. */}
      <div className="flex justify-center bg-black">
        <div
          className={cn(
            'relative min-h-[200px] w-full min-w-[200px]',
            vertical
              ? 'aspect-[9/16] max-h-[calc(100dvh-13rem)] max-w-[calc((100dvh-13rem)*9/16)]'
              : 'aspect-video',
          )}
          data-aspect={item.aspect_ratio}
        >
          {failed !== null ? (
            <UnplayableNotice
              key={item.id}
              code={failed}
              url={item.url}
              onNext={hasNext ? () => go(1) : null}
            />
          ) : source?.kind === 'youtube' ? (
            <YoutubeEmbed
              key={source.videoId}
              videoId={source.videoId}
              title={item.title}
              onEnded={hasNext ? () => go(1) : undefined}
              onUnplayable={onUnplayable}
              onMutedFallback={onMutedFallback}
            />
          ) : null}
        </div>
      </div>

      {unmute ? (
        <div className="flex justify-center px-4 pt-4">
          <Button variant="outline" size="sm" onClick={unmute}>
            <VolumeX aria-hidden /> {tp.unmute}
          </Button>
        </div>
      ) : null}

      <div className="flex items-center gap-2 p-4">
        <Button
          variant="outline"
          size="sm"
          onClick={() => go(-1)}
          disabled={!hasPrev}
          aria-label={tp.previousVideo}
        >
          <ChevronLeft aria-hidden /> {tp.previous}
        </Button>
        <span className="text-muted-foreground flex-1 text-center text-xs tabular-nums">
          {fill(tp.position, { index: index + 1, total: items.length })}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => go(1)}
          disabled={!hasNext}
          aria-label={tp.nextVideo}
        >
          {tp.next} <ChevronRight aria-hidden />
        </Button>
      </div>
      <a
        href={safeExternalUrl(item.url)}
        target="_blank"
        rel="noreferrer"
        className="text-muted-foreground hover:text-foreground flex items-center justify-center gap-1.5 pb-4 text-xs"
      >
        <ExternalLink className="size-3" aria-hidden /> {tp.openOnPlatform}
      </a>
    </aside>
  );
}

// ─── vídeo recusado pelo player ──────────────────────────────────────────────────────────────────

/**
 * Aviso no lugar do player quando o YouTube recusa o vídeo: o motivo, o link para assistir lá e a
 * contagem de 5 s até o próximo da lista (ou o aviso de que era o último).
 */
function UnplayableNotice({ code, url, onNext }: { code: number; url: string; onNext: (() => void) | null }) {
  const { t } = useI18n();
  const tu = t.media.player.unplayable;
  const [seconds, setSeconds] = useState(UNPLAYABLE_SKIP_SECONDS);
  const next = useRef(onNext);
  useEffect(() => {
    next.current = onNext;
  }, [onNext]);
  const counting = onNext !== null;
  useEffect(() => {
    if (!counting) return;
    const id = setInterval(() => setSeconds((s) => Math.max(0, s - 1)), 1_000);
    return () => clearInterval(id);
  }, [counting]);
  useEffect(() => {
    if (seconds === 0) next.current?.();
  }, [seconds]);
  const reason = code === 101 || code === 150 ? tu.embedBlocked : code === 100 ? tu.removed : tu.error;

  return (
    <div
      role="alert"
      className="bg-background text-foreground absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-y-auto p-6 text-center"
    >
      <CircleSlash className="text-muted-foreground size-8" aria-hidden />
      <div className="flex flex-col gap-1">
        <p className="text-base font-medium">{tu.title}</p>
        <p className="text-muted-foreground text-sm">{reason}</p>
      </div>
      {onNext ? (
        <p className="text-sm tabular-nums" aria-live="polite">
          {fill(tu.countdown, { seconds })}
        </p>
      ) : (
        <p className="text-muted-foreground text-sm">{tu.last}</p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {onNext ? (
          <Button size="sm" onClick={onNext}>
            {tu.skipNow} <ChevronRight aria-hidden />
          </Button>
        ) : null}
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <ExternalLink aria-hidden /> {t.media.player.openOnPlatform}
        </a>
      </div>
    </div>
  );
}
