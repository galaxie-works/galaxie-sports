'use client';

/**
 * App de smart TV da Galaxie (#710), navegável só com o controle remoto (#698). Um provider só para o app inteiro: as
 * setas andam do menu para as telas e entre os itens. O mesmo código roda na Samsung (Tizen), na LG (webOS) e no
 * navegador do computador (setas do teclado e Esc).
 *
 * Telas (#708), sobre as maquetes dos esportes: Início (destaque e faixa do dia), Ao vivo, Campeonatos, Campeonato
 * (tabela, resultados e artilharia), Jogo (placar, texto da IA e lances), Detalhes (os widgets), Vídeo e Ajustes (idioma e país, que define os canais).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  FOCUSABLE_SELECTOR,
  GalaxieWidgetProvider,
  type GsEvent,
  type WidgetAction,
  type WidgetLocale,
} from '@galaxie/widgets';
import { PREVIEW_IDS, createPreviewFetch } from '@galaxie/widgets/fixtures';

import { COOKIE_MAX_AGE, LOCALE_COOKIE, type Locale } from '@/lib/i18n/config';
import { fill } from '@/lib/i18n/text';
import { exitTvApp } from '@/lib/smarttv/platform';
import type { Audience } from '@/lib/smarttv/catalog';
import { backdropOf } from '@/lib/smarttv/view';

import { Details, Game, type DetailsTab } from './game';
import { Home, type HomeState } from './home';
import { Competition, type CompetitionRef, type CompetitionTab } from './competition';
import { Competitions, Countries, NO_FILTER, type CatalogFilter } from './competitions';
import { Live, Settings } from './lists';
import { TvContext, useTime, type SmartTvTexts } from './parts';
import { VideoScreen } from './videos';
import { TV_CSS, TV_THEME } from './styles';

type Screen =
  | { kind: 'home' }
  | { kind: 'live' }
  | { kind: 'competitions' }
  | { kind: 'settings' }
  | { kind: 'countries' }
  | { kind: 'game'; eventId: string }
  | { kind: 'details'; eventId: string; tab: DetailsTab }
  | { kind: 'video'; eventId: string; videoId: string }
  | { kind: 'competition'; competition: CompetitionRef; tab: CompetitionTab };

const ROOTS = ['home', 'live', 'competitions', 'settings'] as const;
type Root = (typeof ROOTS)[number];
const isRoot = (kind: Screen['kind']): kind is Root => (ROOTS as readonly string[]).includes(kind);

/** Sombra sobre a maquete: cada composição deixa livre um pedaço diferente dela. */
const SHADE: Record<Screen['kind'], string> = {
  home: 'home',
  game: 'game',
  details: 'game',
  video: 'list',
  live: 'list',
  competitions: 'list',
  countries: 'list',
  competition: 'list',
  settings: 'list',
};

const NO_AUDIENCE: Audience = {};
const MARKET_KEY = 'galaxie-tv-pais';
/** Letra base dos widgets (14 px) a 26 px numa tela de 1080p. */
const WIDGET_ZOOM = 1.9;

export interface SmartTvAppProps {
  /** Idioma da página (o do cookie ou do navegador). */
  locale: Locale;
  /** Textos do app no idioma da página. */
  texts: SmartTvTexts;
  /** Países da tela de ajustes: os mercados com onde assistir. */
  markets: readonly string[];
  /** Audiência das competições em cada país dos ajustes: a ordem da tela Campeonatos. */
  audiences: Readonly<Record<string, Audience>>;
  /** Campeonato sempre presente na tela Campeonatos (`SMARTTV_COMPETITION_ID`). */
  featuredCompetition: string | null;
  /** Dados de prévia, sem API (`?preview=1`): para testar no emulador e para as capturas. */
  preview: boolean;
}

export function SmartTvApp({
  locale,
  texts: t,
  markets,
  audiences,
  featuredCompetition,
  preview,
}: SmartTvAppProps) {
  const widgetLocale = toWidgetLocale(locale);
  const [stack, setStack] = useState<Screen[]>([{ kind: 'home' }]);
  // a decisão entre voltar e sair do app lê a pilha mais nova, não a do último render
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const [home, setHome] = useState<HomeState>({ day: 'today', heroId: null });
  const [sport, setSport] = useState<string | null>(null);
  const [filter, setFilter] = useState<CatalogFilter>(NO_FILTER);
  const [market, setMarket] = useState('BR');
  const [notice, setNotice] = useState<string | null>(null);
  const fetchImpl = useMemo(() => (preview ? createPreviewFetch() : undefined), [preview]);
  const zoom = useWidgetZoom();
  const context = useMemo(() => ({ t, locale }), [t, locale]);
  const audience = audiences[market] ?? NO_AUDIENCE;
  const featured = preview ? PREVIEW_IDS.competition : featuredCompetition;

  useEffect(() => {
    const saved = window.localStorage.getItem(MARKET_KEY);
    if (saved && markets.includes(saved)) setMarket(saved);
  }, [markets]);
  // tela nova: o foco vai para o primeiro item dela; ao voltar, para o item de onde a pessoa saiu. Os dados chegam
  // depois, então tenta por até 2 s, e desiste na primeira tecla (a pessoa já está navegando). `data-main` marca o item
  // principal da tela quando ele não é o primeiro; `aria-busy`, a tela que ainda espera os dados
  const mainRef = useRef<HTMLElement>(null);
  // `now`: item que não sai do lugar quando os dados chegam, então recebe o foco sem esperar por eles
  const returnTo = useRef<{ index: number; key: string; now?: boolean }[]>([]);
  useEffect(() => {
    const saved = returnTo.current[stack.length - 1];
    const wanted = saved?.index ?? 0;
    returnTo.current = returnTo.current.slice(0, stack.length - 1);
    let tries = 0;
    let timer = 0;
    const cancel = () => window.clearTimeout(timer);
    const place = () => {
      const items = focusables(mainRef.current);
      // na volta vale o item, não a posição: a lista pode ter mudado de ordem enquanto isso
      const main = items.find((x) => (saved ? focusKey(x) === saved.key : x.matches('[data-main]')));
      const target = main ?? items[Math.min(wanted, items.length - 1)];
      const busy = mainRef.current?.querySelector('[aria-busy=true]') != null;
      const ready = main ? saved?.now || !busy : !busy && !saved && items.length > wanted;
      if (target && (ready || tries >= 20)) {
        document.removeEventListener('keydown', cancel, true);
        target.focus();
      } else if (tries++ < 20) timer = window.setTimeout(place, 100);
    };
    document.addEventListener('keydown', cancel, { capture: true, once: true });
    place();
    return () => {
      cancel();
      document.removeEventListener('keydown', cancel, true);
    };
  }, [stack]);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [notice]);

  const screen = stack[stack.length - 1] ?? { kind: 'home' };
  const root = isRoot(screen.kind)
    ? screen.kind
    : ([...stack].reverse().find((x) => isRoot(x.kind))?.kind ?? 'home');
  /** Guarda a posição do foco na tela que fica para trás, para a volta cair no mesmo item. */
  const keepFocus = useCallback(() => {
    const active = document.activeElement as HTMLElement;
    returnTo.current[stackRef.current.length - 1] = {
      index: Math.max(0, focusables(mainRef.current).indexOf(active)),
      key: focusKey(active),
    };
  }, []);
  const push = useCallback(
    (next: Screen) => {
      keepFocus();
      setStack((s) => [...s, next]);
    },
    [keepFocus],
  );
  const goRoot = (kind: Root) => {
    returnTo.current = [];
    setStack(kind === 'home' ? [{ kind }] : [{ kind: 'home' }, { kind }]);
  };
  // trocar de aba não empilha: Voltar sai da tela, não passa por cada aba
  const replaceTop = (next: Screen) => {
    keepFocus();
    setStack((s) => [...s.slice(0, -1), next]);
  };
  const openGame = useCallback((event: GsEvent) => push({ kind: 'game', eventId: event.id }), [push]);
  const openCompetition = ({ id, name }: CompetitionRef) =>
    push({ kind: 'competition', competition: { id, name }, tab: 'overview' });

  const back = useCallback(() => {
    if (stackRef.current.length > 1) {
      stackRef.current = stackRef.current.slice(0, -1);
      setStack(stackRef.current);
    } else exitTvApp();
  }, []);

  const onAction = useCallback(
    (action: WidgetAction) => {
      if (action.type === 'back') {
        back();
        return;
      }
      if (action.type === 'game_selected') {
        push({ kind: 'game', eventId: (action.data as { event_id: string }).event_id });
        return;
      }
      if (action.type === 'channel_selected') {
        const d = action.data as {
          channel_name: string;
          operator_channel: { number?: string | null } | null;
        };
        const number = d.operator_channel?.number;
        setNotice(number ? fill(t.channel, { name: d.channel_name, number }) : d.channel_name);
      }
    },
    [back, push, t.channel],
  );

  const chooseMarket = (code: string) => {
    setMarket(code);
    window.localStorage.setItem(MARKET_KEY, code);
  };
  const chooseLanguage = (value: Locale) => {
    document.cookie = `${LOCALE_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
    window.location.reload();
  };

  return (
    <GalaxieWidgetProvider
      baseUrl={preview ? 'https://preview.local' : '/api/tv'}
      theme={TV_THEME}
      locale={widgetLocale}
      market={market}
      fetch={fetchImpl}
      display={{ screen: 'tv', scale: 1 }}
      navigation="app"
      widgetId="smarttv"
      onAction={onAction}
      className="gs-tv-app"
    >
      <TvContext.Provider value={context}>
        {/* no início, o futebol abre na mesa com todos os esportes; os outros trazem a maquete deles */}
        <Backdrop src={backdropOf(screen.kind === 'home' && sport === 'football' ? null : sport)} />
        <div className="tv-shade" data-kind={SHADE[screen.kind]} />
        <div className="tv-safe">
          <nav className="tv-nav" aria-label={t.menu}>
            <img className="tv-logo" src="/brand/galaxie_logo_dark.png" alt="Galaxie Sports" />
            {ROOTS.map((kind) => (
              <button
                key={kind}
                type="button"
                className="tv-nav-item"
                aria-current={root === kind ? 'page' : undefined}
                onClick={() => goRoot(kind)}
              >
                {t[kind]}
              </button>
            ))}
            <Clock />
          </nav>

          <main className="tv-main" ref={mainRef}>
            {screen.kind === 'home' ? (
              <Home
                state={home}
                onState={setHome}
                onGame={openGame}
                onWatch={(e) => push({ kind: 'details', eventId: e.id, tab: 'watch' })}
                onBackdrop={setSport}
              />
            ) : null}
            {screen.kind === 'live' ? <Live onGame={openGame} onHome={() => goRoot('home')} /> : null}
            {screen.kind === 'countries' ? (
              <Countries
                current={filter.country?.code ?? null}
                audience={audience}
                onCountry={(country) => {
                  // país novo recomeça em todos os esportes: ele pode não ter o que estava escolhido
                  setFilter({ country, sport: null });
                  back();
                }}
              />
            ) : null}
            {screen.kind === 'video' ? (
              <VideoScreen
                eventId={screen.eventId}
                videoId={screen.videoId}
                onPlay={(videoId) => replaceTop({ ...screen, videoId })}
              />
            ) : null}
            {screen.kind === 'competitions' ? (
              <Competitions
                featured={featured}
                filter={filter}
                audience={audience}
                onFilter={(next) => {
                  setFilter(next);
                  replaceTop({ ...screen });
                  // "Limpar filtros" some com a lista de volta: o foco vai para a aba que passou a valer
                  if (next === NO_FILTER)
                    returnTo.current[stack.length - 1] = { index: 0, key: 'esporte-todos', now: true };
                }}
                onRetry={() =>
                  // o botão some enquanto a consulta roda; depois dela, o foco entra como numa tela nova
                  window.setTimeout(() => {
                    if (stackRef.current[stackRef.current.length - 1] !== screen) return;
                    returnTo.current = returnTo.current.slice(0, stackRef.current.length - 1);
                    setStack((s) => [...s.slice(0, -1), { ...screen }]);
                  })
                }
                onCountries={() => push({ kind: 'countries' })}
                onCompetition={openCompetition}
              />
            ) : null}
            {screen.kind === 'competition' ? (
              <Competition
                competition={screen.competition}
                tab={screen.tab}
                onTab={(tab) => replaceTop({ ...screen, tab })}
                zoom={zoom}
                onGame={openGame}
                onBackdrop={setSport}
              />
            ) : null}
            {screen.kind === 'game' ? (
              <Game
                eventId={screen.eventId}
                onVideo={(videoId) => push({ kind: 'video', eventId: screen.eventId, videoId })}
                onDetails={(tab) => push({ kind: 'details', eventId: screen.eventId, tab })}
                onCompetition={openCompetition}
                onBackdrop={setSport}
              />
            ) : null}
            {screen.kind === 'details' ? (
              <Details
                eventId={screen.eventId}
                tab={screen.tab}
                market={market}
                zoom={zoom}
                onVideo={(videoId) => push({ kind: 'video', eventId: screen.eventId, videoId })}
                onTab={(tab) => replaceTop({ ...screen, tab })}
                onBackdrop={setSport}
              />
            ) : null}
            {screen.kind === 'settings' ? (
              <Settings
                market={market}
                markets={markets}
                onMarket={chooseMarket}
                onLanguage={chooseLanguage}
              />
            ) : null}
          </main>
          {notice ? (
            <p className="tv-notice" role="status">
              {notice}
            </p>
          ) : null}
        </div>
      </TvContext.Provider>
      <style>{TV_CSS}</style>
    </GalaxieWidgetProvider>
  );
}

/** Duas camadas: a maquete nova só aparece depois de carregada, por cima da anterior. */
function Backdrop({ src }: { src: string }) {
  const [layers, setLayers] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    const img = new Image();
    img.onload = () => {
      if (current) setLayers((l) => [...l.filter((x) => x !== src).slice(-1), src]);
    };
    img.src = src;
    return () => {
      current = false;
    };
  }, [src]);
  const top = layers[layers.length - 1];
  return layers.map((x) => (
    <div
      key={x}
      className="tv-back"
      data-on={x === top || undefined}
      style={{ backgroundImage: `url(${x})` }}
    />
  ));
}

function Clock() {
  const { time } = useTime();
  // a hora vem só no navegador: a do servidor é de outro fuso
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  return <time className="tv-clock">{now ? time(now) : ''}</time>;
}

/** Escala dos widgets (medidos em px) para a mesma proporção em 720p, 1080p e 4K. */
function useWidgetZoom(): number {
  const [zoom, setZoom] = useState(WIDGET_ZOOM);
  useEffect(() => {
    const read = () => setZoom(WIDGET_ZOOM * Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  return zoom;
}

/** O que identifica um item entre uma visita e outra da tela: o jogo, ou o texto do botão. */
const focusKey = (el: HTMLElement) => el.dataset.gsEvent ?? el.dataset.key ?? el.textContent ?? '';

/** Itens que o controle alcança dentro da tela: o mesmo critério do provider (visíveis e sem item dentro). */
function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
  return all.filter((el) => el.getClientRects().length > 0 && !all.some((o) => o !== el && el.contains(o)));
}

function toWidgetLocale(locale: Locale): WidgetLocale {
  if (locale.startsWith('es')) return 'es';
  if (locale.startsWith('en')) return 'en';
  return 'pt-BR';
}
