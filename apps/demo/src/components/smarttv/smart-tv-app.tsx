'use client';

/**
 * App de smart TV da Galaxie (#710): telas montadas com os widgets em `display=tv`, navegáveis só com o controle
 * remoto (#698). Um provider só para o app inteiro: as setas andam do menu para os widgets e entre eles. O mesmo
 * código roda na Samsung (Tizen), na LG (webOS) e no navegador do computador (setas do teclado e Esc).
 *
 * Telas (#708): Início (jogos de hoje, ao vivo e amanhã), Jogo (placar, o que está em jogo, confronto direto, contexto
 * de IA e onde assistir), Campeonato (tabela e jogos) e Ajustes (idioma e país, que define os canais).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  AiContext,
  DEFAULT_THEMES,
  GalaxieWidgetProvider,
  HeadToHead,
  LiveList,
  MatchCard,
  MatchStakes,
  StandingsTable,
  WhereToWatch,
  type WidgetAction,
  type WidgetLocale,
} from '@galaxie/widgets';
import { PREVIEW_IDS, createPreviewFetch } from '@galaxie/widgets/fixtures';

import { exitTvApp } from '@/lib/smarttv/platform';
import { SMARTTV_MARKETS, smartTvTexts, type SmartTvTexts } from '@/lib/smarttv/texts';

type Screen =
  | { kind: 'home' }
  | { kind: 'game'; eventId: string; competition: { id: string; name: string } | null }
  | { kind: 'competition'; id: string; name: string | null }
  | { kind: 'settings' };

type HomeTab = 'today' | 'live' | 'tomorrow';

const MARKET_KEY = 'galaxie-tv-pais';
const LOCALE_COOKIE = 'galaxie-idioma';
const LANGUAGES: { cookie: string; widget: WidgetLocale; label: string }[] = [
  { cookie: 'pt-BR', widget: 'pt-BR', label: 'Português' },
  { cookie: 'es', widget: 'es', label: 'Español' },
  { cookie: 'en', widget: 'en', label: 'English' },
];

export interface SmartTvAppProps {
  /** Idioma da página (o do cookie ou do navegador). */
  locale: string;
  /** Campeonato da tela "Campeonato" sem jogo escolhido (`SMARTTV_COMPETITION_ID`); null esconde o atalho. */
  featuredCompetition: string | null;
  /** Dados de prévia, sem API (`?preview=1`): para testar no emulador e para as capturas. */
  preview: boolean;
}

export function SmartTvApp({ locale, featuredCompetition, preview }: SmartTvAppProps) {
  const widgetLocale = toWidgetLocale(locale);
  const t = smartTvTexts(widgetLocale);
  const [stack, setStack] = useState<Screen[]>([{ kind: 'home' }]);
  const [tab, setTab] = useState<HomeTab>('today');
  const [market, setMarket] = useState('BR');
  const [notice, setNotice] = useState<string | null>(null);
  const fetchImpl = useMemo(() => (preview ? createPreviewFetch() : undefined), [preview]);
  const featured = preview ? PREVIEW_IDS.competition : featuredCompetition;

  useEffect(() => {
    const saved = window.localStorage.getItem(MARKET_KEY);
    if (saved && SMARTTV_MARKETS.some((m) => m.code === saved)) setMarket(saved);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [notice]);

  const screen = stack[stack.length - 1]!;
  const push = (next: Screen) => setStack((s) => [...s, next]);
  const goRoot = (next: Screen) => setStack(next.kind === 'home' ? [next] : [{ kind: 'home' }, next]);

  const onAction = useCallback(
    (action: WidgetAction) => {
      if (action.type === 'back') {
        if (stack.length > 1) setStack((s) => s.slice(0, -1));
        else exitTvApp();
        return;
      }
      if (action.type === 'game_selected') {
        const d = action.data as { event_id: string; competition: { id: string; name: string } | null };
        push({ kind: 'game', eventId: d.event_id, competition: d.competition });
        return;
      }
      if (action.type === 'channel_selected') {
        const d = action.data as {
          channel_name: string;
          operator_channel: { number?: string | null } | null;
        };
        const number = d.operator_channel?.number;
        setNotice(number ? `${d.channel_name} · ${t.channel} ${number}` : d.channel_name);
      }
    },
    [stack.length, t.channel],
  );

  const chooseMarket = (code: string) => {
    setMarket(code);
    window.localStorage.setItem(MARKET_KEY, code);
  };
  const chooseLanguage = (cookie: string) => {
    document.cookie = `${LOCALE_COOKIE}=${cookie}; path=/; max-age=31536000; samesite=lax`;
    window.location.reload();
  };

  return (
    <GalaxieWidgetProvider
      baseUrl={preview ? 'https://preview.local' : '/api/tv'}
      theme={DEFAULT_THEMES.dark}
      locale={widgetLocale}
      market={market}
      fetch={fetchImpl}
      display={{ screen: 'tv' }}
      navigation="app"
      widgetId="smarttv"
      onAction={onAction}
      className="gs-tv-app"
    >
      <div className="tv-safe">
        <nav className="tv-nav" aria-label={t.menu}>
          <span className="tv-brand">Galaxie Sports</span>
          <NavButton active={screen.kind === 'home'} onClick={() => goRoot({ kind: 'home' })}>
            {t.home}
          </NavButton>
          {featured ? (
            <NavButton
              active={screen.kind === 'competition'}
              onClick={() => goRoot({ kind: 'competition', id: featured, name: null })}
            >
              {t.competition}
            </NavButton>
          ) : null}
          <NavButton active={screen.kind === 'settings'} onClick={() => goRoot({ kind: 'settings' })}>
            {t.settings}
          </NavButton>
        </nav>

        <main className="tv-main">
          {screen.kind === 'home' ? <Home tab={tab} onTab={setTab} t={t} /> : null}
          {screen.kind === 'game' ? (
            <Game
              eventId={screen.eventId}
              market={market}
              t={t}
              onCompetition={
                screen.competition
                  ? () =>
                      push({
                        kind: 'competition',
                        id: screen.competition!.id,
                        name: screen.competition!.name,
                      })
                  : null
              }
            />
          ) : null}
          {screen.kind === 'competition' ? <Competition id={screen.id} /> : null}
          {screen.kind === 'settings' ? (
            <Settings
              t={t}
              market={market}
              locale={widgetLocale}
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
        <p className="tv-hint">{t.hint}</p>
      </div>
      <style>{TV_CSS}</style>
    </GalaxieWidgetProvider>
  );
}

function NavButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      className="tv-nav-item"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Home({ tab, onTab, t }: { tab: HomeTab; onTab: (tab: HomeTab) => void; t: SmartTvTexts }) {
  const tabs: { id: HomeTab; label: string }[] = [
    { id: 'today', label: t.today },
    { id: 'live', label: t.live },
    { id: 'tomorrow', label: t.tomorrow },
  ];
  return (
    <section className="tv-screen">
      <div className="tv-tabs" role="tablist">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            className="tv-tab"
            onClick={() => onTab(x.id)}
          >
            {x.label}
          </button>
        ))}
      </div>
      <LiveList
        key={tab}
        day={tab === 'tomorrow' ? 'tomorrow' : 'today'}
        mode={tab === 'live' ? 'live' : 'all'}
        showCompetitionLogo
      />
    </section>
  );
}

function Game({
  eventId,
  market,
  t,
  onCompetition,
}: {
  eventId: string;
  market: string;
  t: SmartTvTexts;
  onCompetition: (() => void) | null;
}) {
  return (
    <section className="tv-screen tv-game">
      <div className="tv-col">
        <MatchCard eventId={eventId} />
        <MatchStakes eventId={eventId} />
        {onCompetition ? (
          <button type="button" className="tv-tab" onClick={onCompetition}>
            {t.seeCompetition}
          </button>
        ) : null}
      </div>
      <div className="tv-col">
        <WhereToWatch eventId={eventId} market={market} showWatchLinks={false} />
        <HeadToHead eventId={eventId} />
        <AiContext eventId={eventId} />
      </div>
    </section>
  );
}

function Competition({ id }: { id: string }) {
  return (
    <section className="tv-screen tv-game">
      <div className="tv-col">
        <StandingsTable competitionId={id} />
      </div>
      <div className="tv-col">
        <LiveList competitionId={id} day="today" mode="all" />
      </div>
    </section>
  );
}

function Settings({
  t,
  market,
  locale,
  onMarket,
  onLanguage,
}: {
  t: SmartTvTexts;
  market: string;
  locale: WidgetLocale;
  onMarket: (code: string) => void;
  onLanguage: (cookie: string) => void;
}) {
  return (
    <section className="tv-screen">
      <h2 className="tv-heading">{t.language}</h2>
      <div className="tv-tabs">
        {LANGUAGES.map((l) => (
          <button
            key={l.cookie}
            type="button"
            className="tv-tab"
            aria-pressed={locale === l.widget}
            onClick={() => onLanguage(l.cookie)}
          >
            {l.label}
          </button>
        ))}
      </div>
      <h2 className="tv-heading">{t.country}</h2>
      <p className="tv-sub">{t.countryHint}</p>
      <div className="tv-tabs">
        {SMARTTV_MARKETS.map((m) => (
          <button
            key={m.code}
            type="button"
            className="tv-tab"
            aria-pressed={market === m.code}
            onClick={() => onMarket(m.code)}
          >
            {m.name}
          </button>
        ))}
      </div>
    </section>
  );
}

function toWidgetLocale(locale: string): WidgetLocale {
  if (locale.startsWith('es')) return 'es';
  if (locale.startsWith('en')) return 'en';
  return 'pt-BR';
}

/** Margem segura de 5% (overscan da TV) e o desenho do menu e das abas; o resto é o CSS dos widgets. */
const TV_CSS = `
html,body{background:#0b0d12}
.gs-tv-app{min-height:100vh}
.tv-safe{box-sizing:border-box;min-height:100vh;padding:5vh 5vw;display:flex;flex-direction:column;gap:2vh}
.tv-nav{display:flex;align-items:center;gap:1vw}
.tv-brand{font-weight:800;font-size:1.4em;margin-right:2vw}
.tv-nav-item,.tv-tab{border:2px solid var(--gs-border);border-radius:999px;background:transparent;color:var(--gs-foreground);font:inherit;padding:.4em 1.2em;cursor:pointer}
.tv-nav-item[aria-current=page],.tv-tab[aria-selected=true],.tv-tab[aria-pressed=true]{background:var(--gs-primary);border-color:var(--gs-primary);color:#fff}
.tv-main{flex:1}
.tv-screen{display:flex;flex-direction:column;gap:2vh}
.tv-tabs{display:flex;flex-wrap:wrap;gap:1vw}
.tv-game{display:grid;grid-template-columns:1fr 1fr;gap:2vw;align-items:start}
.tv-col{display:flex;flex-direction:column;gap:2vh;min-width:0}
.tv-heading{font-size:1.3em;margin:1vh 0 0}
.tv-sub{color:var(--gs-muted-foreground);margin:0}
.tv-notice{position:fixed;right:5vw;bottom:8vh;background:var(--gs-surface);border:2px solid var(--gs-primary);border-radius:12px;padding:.8em 1.4em;margin:0}
.tv-hint{color:var(--gs-muted-foreground);font-size:.8em;margin:0}
`;
