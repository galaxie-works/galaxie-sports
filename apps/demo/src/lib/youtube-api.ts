/** IFrame Player API do YouTube (o player oficial, exigido pelos termos): usada pela demo e pelo app de TV. */
export interface YtPlayer {
  destroy(): void;
  playVideo(): void;
  pauseVideo(): void;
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
export function loadYoutubeApi(): Promise<YtNamespace> {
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

export const YT_ENDED = 0;
export const YT_PLAYING = 1;
export const YT_BUFFERING = 3;
