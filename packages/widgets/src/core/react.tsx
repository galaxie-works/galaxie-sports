'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

import {
  AGE_CHECK_CONSENT_VERSION,
  GS_CARD_FRAME_COLORS,
  GS_CARD_PRISM,
  type GsCardRarity,
  FAN_TOKEN_CHANGED_EVENT,
  FAN_TOKEN_RENEW_BEFORE_MS,
  FAN_TOKEN_TIMEOUT_MS,
  fanTokenSubject,
  LIVE_STATUSES,
  PROBLEM_STATUSES,
  fanGateMessage,
  fanTokenExpiresAt,
  fillText,
  isFanToken,
  PUBLISHABLE_KEY_HEADER,
  maxAgeMs,
  pollDelayMs,
  queryRetryMs,
  WIDGET_CSS,
  apiLocale,
  intlLocale,
  createFormatters,
  liveClockText,
  eventIcs,
  flagEmoji,
  initials,
  pickCurrentGames,
  sidesOf,
  localTimeZone,
  normalizeLocale,
  queryTimeZone,
  textsFor,
  themeToCssVars,
  type FanCapability,
  type FanStatus,
  type GsCompetitionContext,
  type GsAgeVerification,
  type GsFanMe,
  type GsEvent,
  type GsGames,
  type WidgetKind,
  type WidgetLocale,
  type WidgetTexts,
  type WidgetTheme,
  applyRefresh,
  displayScale,
  normalizeWidgetDisplay,
  type WidgetDisplay,
  widgetAction,
  type WidgetAction,
  type WidgetActionDataMap,
  type WidgetActionType,
  type WidgetNavigation,
  FOCUS_KEYS,
  FOCUSABLE_SELECTOR,
  isBackKey,
  TV_PAGE_SIZE,
  tvPageCount,
  nextFocusIndex,
} from './model.js';

// ─── provider ────────────────────────────────────────────────────────────────────────────────────

export interface GalaxieWidgetProviderProps {
  /**
   * Base da API pública, ex.: https://api.exemplo.com, ou um proxy no backend da operadora
   * (`/api/galaxie`, docs/05 §1.3), que injeta a chave secreta.
   */
  baseUrl: string;
  /**
   * Chave publicável da operadora (vai no header `x-galaxie-publishable-key`). Obrigatória quando
   * `baseUrl` é de outra origem; com o proxy na mesma origem, fica vazia e nenhum header vai.
   */
  publishableKey?: string | undefined;
  theme: WidgetTheme;
  locale: WidgetLocale;
  /** País ISO2: onde assistir e variante do espanhol. */
  market?: string | undefined;
  /** Fuso IANA das datas; padrão: o do navegador. */
  timeZone?: string | undefined;
  /** fetch alternativo (testes, preview do Builder com dados de exemplo). */
  fetch?: typeof fetch | undefined;
  className?: string | undefined;
  /**
   * Token do torcedor (`gft_`), emitido pelo servidor do site com a chave secreta (`POST /v1/fans/tokens`).
   * Nunca a chave secreta no navegador. Sem token, os recursos do torcedor mostram "entre para participar".
   */
  fanToken?: string | null | undefined;
  /**
   * Busca um token novo no servidor do site (chamada no começo, um minuto antes de o token vencer e quando a
   * API recusa o token). Vale mais que `fanToken`. Devolver null = torcedor saiu.
   */
  getFanToken?: (() => FanTokenResult | Promise<FanTokenResult>) | undefined;
  /** Clique em "Entrar" num recurso do torcedor: o site abre o login dele. Sem isso, o botão não aparece. */
  onFanSignIn?: (() => void) | undefined;
  /**
   * Adolescente sem a autorização do responsável (`needs_guardian`): o widget oferece o pedido pelo fluxo da Galaxie
   * (#1108), com o e-mail do responsável e o aviso ao adolescente. Desligado, mostra só o aviso padrão: ligue quando o
   * site não tiver o próprio fluxo de autorização.
   */
  guardianRequest?: boolean | undefined;
  /**
   * Exibição fora do site (#697, #699): preset de tela (`tv` para leitura a 3 m), escala, fundo transparente,
   * atualização e cor principal. Os mesmos nomes da URL da página hospedada e dos atributos do embed.
   */
  display?: WidgetDisplay | undefined;
  /**
   * Ações (#700): o widget avisa quando a pessoa escolhe um jogo, um canal ou um vídeo, quando carrega e quando dá
   * erro. O app decide o que fazer (ir ao canal no guia da operadora, abrir o player dele).
   */
  onAction?: ((action: WidgetAction) => void) | undefined;
  /** `app`: o widget só avisa e não abre link nenhum; `widget` (padrão): abre o link como hoje e avisa também. */
  navigation?: WidgetNavigation | undefined;
  /**
   * Controle remoto na TV (#698): `false` desliga para o app que já tem a navegação dele (setas, foco e voltar ficam
   * com o app). Só vale com `display.screen === 'tv'`.
   */
  remoteControl?: boolean | undefined;
  /** Id do widget salvo no Builder, que vai nas ações (o embed e a página hospedada preenchem). */
  widgetId?: string | undefined;
  children?: ReactNode;
}

export type FanTokenResult = string | null | undefined;

/** Sessão do torcedor nos widgets (token `gft_`, #1020). */
export interface GalaxieFanSession {
  status: FanStatus;
  me: GsFanMe | null;
  /** O Perfil pode fazer isso? (`read`, `predict`, `write`; vem da faixa etária, pela API) */
  can: (capability: FanCapability) => boolean;
  /**
   * fetch numa rota do torcedor (`/v1/fans/me/...`, `/v1/events/.../presence`…), com o token e a chave
   * publicável. Token recusado → pede outro uma vez e repete.
   */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  onSignIn: (() => void) | undefined;
  /**
   * Confere a sessão de novo, pedindo outro token a `getFanToken`: chame depois de o torcedor entrar ou sair
   * sem recarregar a página. O evento `galaxie:fan-token-changed` no `document` faz o mesmo.
   */
  refresh: () => void;
}

export interface GalaxieWidgetContextValue {
  baseUrl: string;
  publishableKey: string;
  theme: WidgetTheme;
  locale: WidgetLocale;
  market: string | undefined;
  timeZone: string | undefined;
  fetchImpl: typeof fetch | undefined;
  texts: WidgetTexts;
  fan: GalaxieFanSession;
  guardianRequest: boolean;
  /** Parâmetros de exibição já conferidos (vazio = o padrão, como no site). */
  display: WidgetDisplay;
  navigation: WidgetNavigation;
  /** Manda uma ação ao `onAction` do provider (sem `onAction`, não faz nada). */
  emitAction: <T extends WidgetActionType>(
    type: T,
    data: WidgetActionDataMap[T],
    kind?: WidgetKind | null,
  ) => void;
}

const GalaxieWidgetContext = createContext<GalaxieWidgetContextValue | null>(null);

/**
 * Bloco dentro de uma Screen (docs/17 §7). Fora de uma Screen o contexto é null e nada muda no widget.
 * `inactive`: o bloco está numa aba fechada, então carrega uma vez (para saber se há dado) e não atualiza
 * sozinho até a aba abrir. `reportEmpty`: o widget diz que não tem o que mostrar neste jogo (a aba em que
 * todos os blocos estão vazios some, decisão do dono de 15/12/2026).
 */
export interface ScreenSlotValue {
  inactive: boolean;
  reportEmpty: (empty: boolean) => void;
}
export const ScreenSlotContext = createContext<ScreenSlotValue | null>(null);

/**
 * Navegação da Screen de campeonato ou de time (#2545): o widget que lista jogos chama `openEvent` e a Screen abre o
 * detalhe do jogo no lugar, com "voltar". Fora dessas Screens (ou sem Screen de jogo escolhida) é null e o widget
 * segue o próprio link.
 */
export const ScreenNavContext = createContext<((eventId: string) => void) | null>(null);

/** Abre o jogo na Screen (null = o widget não está numa Screen que navega). */
export function useScreenNav(): ((eventId: string) => void) | null {
  return useContext(ScreenNavContext);
}

/** O widget está numa aba fechada da Screen? Conexões abertas (stream, polling próprio) fecham enquanto estiver. */
export function useScreenInactive(): boolean {
  return useContext(ScreenSlotContext)?.inactive ?? false;
}

/** Avisa a Screen, enquanto montado, que o bloco está sem dado (só dentro de uma Screen). */
export function useReportEmpty(empty: boolean): void {
  const slot = useContext(ScreenSlotContext);
  const report = slot?.reportEmpty;
  useEffect(() => {
    if (!report || !empty) return;
    report(true);
    return () => report(false);
  }, [report, empty]);
}

export function useGalaxieWidget(): GalaxieWidgetContextValue {
  const value = useContext(GalaxieWidgetContext);
  if (!value) throw new Error('Os widgets Galaxie precisam estar dentro de <GalaxieWidgetProvider>.');
  return value;
}

/** Contexto dos widgets (API, chave, idioma) e a raiz `.gs-root` com as CSS variables do tema. */
export function GalaxieWidgetProvider({
  baseUrl,
  publishableKey = '',
  theme,
  locale,
  market,
  timeZone,
  fetch: fetchImpl,
  className,
  fanToken,
  getFanToken,
  onFanSignIn,
  guardianRequest = false,
  display: rawDisplay,
  onAction,
  navigation = 'widget',
  remoteControl = true,
  widgetId,
  children,
}: GalaxieWidgetProviderProps) {
  // o callback mais novo sem refazer o contexto a cada render do pai
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;
  const emitAction = useCallback<GalaxieWidgetContextValue['emitAction']>(
    (type, data, kind) => {
      const handler = onActionRef.current;
      if (!handler) return;
      try {
        handler(widgetAction(type, data, { id: widgetId, kind }));
      } catch (err) {
        // erro no código do app não quebra o widget
        console.error('[galaxie-widgets] onAction lançou', err);
      }
    },
    [widgetId],
  );
  const fan = useFanSessionState({
    baseUrl: baseUrl.replace(/\/+$/, ''),
    publishableKey,
    fetchImpl,
    fanToken,
    getFanToken,
    onFanSignIn,
  });
  // tema passado inline (objeto novo a cada render do pai) não re-renderiza a árvore toda: vale o conteúdo (#2199)
  const themeKey = JSON.stringify(theme);
  const stableTheme = useMemo(() => theme, [themeKey]);
  const displayKey = JSON.stringify(rawDisplay ?? null);
  const display = useMemo(() => normalizeWidgetDisplay(rawDisplay), [displayKey]);
  // `primary-color` troca só a cor principal; o resto do tema salvo fica
  const shownTheme = useMemo(
    () => (display.primaryColor ? { ...stableTheme, primary: display.primaryColor } : stableTheme),
    [stableTheme, display.primaryColor],
  );
  const value = useMemo<GalaxieWidgetContextValue>(
    () => ({
      baseUrl: baseUrl.replace(/\/+$/, ''),
      publishableKey,
      theme: stableTheme,
      locale: normalizeLocale(locale),
      market: market?.toUpperCase(),
      timeZone,
      fetchImpl,
      texts: textsFor(locale),
      fan,
      guardianRequest,
      display,
      navigation,
      emitAction,
    }),
    [
      baseUrl,
      publishableKey,
      stableTheme,
      locale,
      market,
      timeZone,
      fetchImpl,
      fan,
      guardianRequest,
      display,
      navigation,
      emitAction,
    ],
  );
  const scale = displayScale(display);
  const rootRef = useRef<HTMLDivElement>(null);
  useRemoteControl(rootRef, remoteControl && display.screen === 'tv', emitAction);
  const rootStyle = useMemo(
    () =>
      ({
        ...themeToCssVars(shownTheme),
        ...(scale !== 1 ? { '--gs-screen-zoom': String(scale) } : {}),
      }) as CSSProperties,
    [shownTheme, scale],
  );
  return (
    <GalaxieWidgetContext.Provider value={value}>
      <div
        className={className ? `gs-root ${className}` : 'gs-root'}
        data-gs-mode={stableTheme.mode}
        data-gs-screen={display.screen && display.screen !== 'web' ? display.screen : undefined}
        data-gs-zoom={scale !== 1 ? '' : undefined}
        data-gs-transparent={display.transparent ? '' : undefined}
        style={rootStyle}
        ref={rootRef}
      >
        {/* uma cópia por documento (ou shadow root): o React 19 junta os <style> com o mesmo href (#2199) */}
        <style href="galaxie-widgets" precedence="default">
          {WIDGET_CSS}
        </style>
        {children}
      </div>
    </GalaxieWidgetContext.Provider>
  );
}

// ─── controle remoto (#698) ────────────────────────────────────────────────────────────────────────

/** Raízes com o controle remoto ligado, na ordem em que montaram. */
const remoteRoots: HTMLElement[] = [];
/** Raiz onde o foco esteve por último e a posição do item, para retomar quando o item some (lista ao vivo, detalhe). */
const lastFocus: { root: HTMLElement | null; index: number } = { root: null, index: 0 };

/** Itens que o controle alcança: visíveis e sem outro item dentro (o feed com `tabindex` e botões fica com os botões). */
function focusablesIn(root: HTMLElement): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => el.getClientRects().length > 0,
  );
  return all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
}

/** Elemento com foco, atravessando shadow roots (o embed desenha num Shadow DOM). */
function deepActiveElement(doc: Document): Element | null {
  let el: Element | null = doc.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * Raiz que atende as teclas quando a página está sem foco: a do último foco, se ainda tem itens; senão, a primeira
 * que tem algum (contagem regressiva sem links não segura o controle dos widgets seguintes).
 */
function idleOwner(): HTMLElement | null {
  const last = lastFocus.root;
  if (last && remoteRoots.includes(last) && focusablesIn(last).length) return last;
  return remoteRoots.find((r) => focusablesIn(r).length > 0) ?? null;
}

/**
 * Direcional e voltar no modo TV (#698): as setas levam o foco ao item mais perto naquele sentido, Enter escolhe
 * (link ou botão), e voltar manda a ação `back` para o app retomar o controle. Sem foco nenhum na página, a primeira
 * raiz de TV com itens recebe o foco no primeiro item assim que ele aparece; se o item com foco some, a próxima seta
 * volta para perto de onde ele estava. Tecla já tratada (`preventDefault`, ex.: voltar fecha o detalhe da carta) não
 * passa daqui. Funciona com o teclado no computador.
 */
function useRemoteControl(
  rootRef: { current: HTMLDivElement | null },
  enabled: boolean,
  emitAction: GalaxieWidgetContextValue['emitAction'],
) {
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    const doc = root.ownerDocument;
    remoteRoots.push(root);
    const nothingFocused = () => {
      const active = deepActiveElement(doc);
      return !active || active === doc.body || active === doc.documentElement;
    };
    const inside = (e: Event) => e.composedPath().includes(root);

    const onFocusIn = (e: FocusEvent) => {
      const target = e.composedPath()[0];
      if (!(target instanceof HTMLElement)) return;
      const i = focusablesIn(root).indexOf(target);
      if (i >= 0) {
        lastFocus.root = root;
        lastFocus.index = i;
      }
    };
    root.addEventListener('focusin', onFocusIn);

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mine = inside(e);
      // tecla que o app manda ao `document.activeElement`: no embed é o elemento de fora do Shadow DOM, e nada aqui
      // dentro a ouviria. Repete no item com foco, para o detalhe aberto tratar o voltar antes do app (#698)
      const tree = root.getRootNode();
      if (!mine && tree instanceof ShadowRoot && e.composedPath()[0] === tree.host) {
        const focused = deepActiveElement(doc);
        if (focused && root.contains(focused)) {
          const { key, code, keyCode, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing } = e;
          const init = { key, code, keyCode, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing };
          const again = new KeyboardEvent('keydown', {
            ...init,
            bubbles: true,
            composed: true,
            cancelable: true,
          });
          if (!focused.dispatchEvent(again)) e.preventDefault();
          return;
        }
      }
      if (!mine && !(nothingFocused() && idleOwner() === root)) return;
      if (isBackKey(e)) {
        e.preventDefault();
        emitAction('back', {});
        return;
      }
      const dir = FOCUS_KEYS[e.key];
      if (!dir) return;
      const target = e.composedPath()[0] as Element | undefined;
      // campo usa as setas: cursor no texto, opção no <select>
      const tag = target?.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (tag === 'INPUT' && (dir === 'left' || dir === 'right')) return;
      const items = focusablesIn(root);
      if (!items.length) return;
      const current = mine ? deepActiveElement(doc) : null;
      if (!current || !root.contains(current) || !items.includes(current as HTMLElement)) {
        e.preventDefault();
        const back = lastFocus.root === root ? Math.min(lastFocus.index, items.length - 1) : 0;
        items[back]!.focus();
        return;
      }
      const others = items.filter((el) => el !== current);
      const i = nextFocusIndex(
        current.getBoundingClientRect(),
        others.map((el) => el.getBoundingClientRect()),
        dir,
      );
      // sem item naquele sentido, a tecla segue (a página pode rolar até o texto de baixo)
      if (i < 0) return;
      e.preventDefault();
      const next = others[i]!;
      next.focus();
      next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    doc.addEventListener('keydown', onKey);

    // foco inicial (uma vez): o primeiro item, quando a página ainda não tem foco e esta é a raiz que atende
    let focusedOnce = false;
    const tryInitialFocus = () => {
      if (focusedOnce || !nothingFocused() || idleOwner() !== root) return;
      const first = focusablesIn(root)[0];
      if (first) {
        focusedOnce = true;
        first.focus();
      }
    };
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(tryInitialFocus);
    observer?.observe(root, { childList: true, subtree: true });
    tryInitialFocus();

    return () => {
      doc.removeEventListener('keydown', onKey);
      root.removeEventListener('focusin', onFocusIn);
      observer?.disconnect();
      const at = remoteRoots.indexOf(root);
      if (at >= 0) remoteRoots.splice(at, 1);
      if (lastFocus.root === root) lastFocus.root = null;
    };
  }, [rootRef, enabled, emitAction]);
}

// ─── páginas na TV (#697) ─────────────────────────────────────────────────────────────────────────

/**
 * Na TV a lista longa vira páginas em vez de rolar (#697): `children(start, end)` desenha só a janela de itens, e embaixo
 * vêm "‹ 1/3 ›", que o controle remoto alcança pelas setas e troca com o OK. No site e no celular, desenha a lista
 * inteira e nada mais, a não ser que o parâmetro `page-size` peça páginas (#699), que vale em qualquer tela. Os botões nunca ficam `disabled` (o foco sumiria com eles no fim da lista).
 */
export function TvPaged({
  total,
  size: defaultSize = TV_PAGE_SIZE,
  resetKey,
  children,
}: {
  total: number;
  size?: number;
  /** Muda quando a lista é outra (data, campeonato, time): volta à primeira página. */
  resetKey?: string | undefined;
  children: (start: number, end: number) => ReactNode;
}) {
  const { display, texts } = useGalaxieWidget();
  const [state, setState] = useState({ page: 0, key: resetKey });
  const size = display.pageSize ?? defaultSize;
  const pages = tvPageCount(total, size);
  const paged = (display.screen === 'tv' || display.pageSize !== undefined) && pages > 1;
  // ajuste no render: outra lista volta ao começo; lista que encolheu traz a página para dentro (e não pula de volta)
  const page = state.key !== resetKey ? 0 : Math.min(state.page, pages - 1);
  if (state.key !== resetKey || page !== state.page) setState({ page, key: resetKey });
  const go = (to: number) => setState({ page: Math.min(Math.max(to, 0), pages - 1), key: resetKey });
  const start = paged ? page * size : 0;
  const end = paged ? Math.min(total, (page + 1) * size) : total;
  const label = fillText(texts.pageOf, { page: page + 1, pages });
  // a mesma árvore com ou sem páginas: as linhas não remontam quando a lista cabe numa página só
  return (
    <>
      {children(start, end)}
      {paged ? (
        <nav className="gs-pager" aria-label={texts.pagination}>
          <button
            type="button"
            aria-label={texts.previousPage}
            aria-disabled={page === 0}
            onClick={() => go(page - 1)}
          >
            ‹
          </button>
          <span aria-live="polite" aria-label={label}>
            {page + 1}/{pages}
          </span>
          <button
            type="button"
            aria-label={texts.nextPage}
            aria-disabled={page === pages - 1}
            onClick={() => go(page + 1)}
          >
            ›
          </button>
        </nav>
      ) : null}
    </>
  );
}

// ─── torcedor ────────────────────────────────────────────────────────────────────────────────────

/** Quanto a resposta do `GET /v1/fans/me` vale para outro widget da mesma página com o mesmo token (#2200). */
const FAN_ME_SHARE_MS = 5_000;

type FanMeResult = { status: number; ok: boolean; body: unknown };

/**
 * `GET /v1/fans/me` compartilhado na página: N widgets (N elementos do embed, N providers) com o mesmo fetch,
 * API, chave e token fazem um pedido só, e a resposta vale por alguns segundos. Erro de rede não fica guardado.
 */
const fanMeShared = new WeakMap<
  object,
  Map<string, { at: number; seq: number; promise: Promise<FanMeResult> }>
>();
/** Ordem dos pedidos e dos refresh() na página (o relógio repete o mesmo milissegundo). */
let fanMeSeq = 0;
const nextFanMeSeq = () => ++fanMeSeq;

function sharedFanMe(
  fetcher: object,
  key: string,
  load: () => Promise<Response>,
  /** Resposta pedida antes deste refresh() não serve (login, logout ou verificação). */
  since: number,
  now = Date.now(),
): Promise<FanMeResult> {
  let shared = fanMeShared.get(fetcher);
  if (!shared) fanMeShared.set(fetcher, (shared = new Map()));
  for (const [k, v] of shared) if (now - v.at > FAN_ME_SHARE_MS) shared.delete(k);
  const hit = shared.get(key);
  if (hit && hit.seq > since) return hit.promise;
  const promise = load().then(async (res) => ({
    status: res.status,
    ok: res.ok,
    body: res.ok ? await res.json().catch(() => null) : null,
  }));
  shared.set(key, { at: now, seq: nextFanMeSeq(), promise });
  promise.catch(() => {
    if (shared.get(key)?.promise === promise) shared.delete(key);
  });
  return promise;
}

function useFanSessionState({
  baseUrl,
  publishableKey,
  fetchImpl,
  fanToken,
  getFanToken,
  onFanSignIn,
}: {
  baseUrl: string;
  publishableKey: string;
  fetchImpl: typeof fetch | undefined;
  fanToken: string | null | undefined;
  getFanToken: GalaxieWidgetProviderProps['getFanToken'];
  onFanSignIn: (() => void) | undefined;
}): GalaxieFanSession {
  const hasCallback = Boolean(getFanToken);
  const getRef = useRef(getFanToken);
  getRef.current = getFanToken;
  const signInRef = useRef(onFanSignIn);
  signInRef.current = onFanSignIn;
  const tokenRef = useRef<string | null>(null);
  // um pedido de token novo por vez: recusas ao mesmo tempo esperam o mesmo
  const renewRef = useRef<Promise<string | null> | null>(null);
  // sobe a cada refresh(): pedido de token iniciado antes do login ou logout não vale mais
  const generationRef = useRef(0);
  // quando foi o último refresh(): o `me` compartilhado de antes dele não vale (#2200)
  const refreshedAtRef = useRef(0);
  // de quem é o `me` na tela (cliente:Perfil do token), para não mostrar o Perfil anterior com o token novo
  const meSubjectRef = useRef<string | null>(null);
  const [state, setState] = useState<{ status: FanStatus; me: GsFanMe | null }>(() => ({
    status: hasCallback || isFanToken(fanToken) ? 'checking' : 'none',
    me: null,
  }));
  const [attempt, setAttempt] = useState(0);

  // o token novo: o do callback (se houver) ou o da prop; qualquer outra coisa conta como "sem login"
  const obtain = useCallback(async (): Promise<string | null> => {
    let t: FanTokenResult = fanToken;
    if (getRef.current) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new FanTokenTimeout()), FAN_TOKEN_TIMEOUT_MS);
      });
      try {
        t = await Promise.race([Promise.resolve(getRef.current()), timeout]);
      } catch (e) {
        // o site não respondeu: não é "sem login", é a sessão que não deu para conferir
        if (e instanceof FanTokenTimeout) throw e;
        t = null;
      } finally {
        clearTimeout(timer);
      }
    }
    return isFanToken(t) ? t.trim() : null;
  }, [fanToken]);

  const renew = useCallback((): Promise<string | null> => {
    if (renewRef.current) return renewRef.current;
    const generation = generationRef.current;
    const pending = obtain()
      .then((t) => {
        if (generation === generationRef.current) tokenRef.current = t;
        return t;
      })
      .finally(() => {
        if (renewRef.current === pending) renewRef.current = null;
      });
    renewRef.current = pending;
    return pending;
  }, [obtain]);

  const call = useCallback(
    (token: string, path: string, init: RequestInit = {}) => {
      // só caminhos da API: `@outro.host/x`, `//outro.host` ou `/\outro.host` levariam o token para fora
      if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\'))
        throw new TypeError(`Caminho da API inválido: ${path}`);
      const headers = new Headers(init.headers);
      headers.set('accept', headers.get('accept') ?? 'application/json');
      headers.set('authorization', `Bearer ${token}`);
      if (publishableKey) headers.set(PUBLISHABLE_KEY_HEADER, publishableKey);
      return (fetchImpl ?? globalThis.fetch)(`${baseUrl}${path}`, { ...init, headers, credentials: 'omit' });
    },
    [baseUrl, publishableKey, fetchImpl],
  );

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastToken: string | null = null;
    // conferência de antes de um refresh() (login ou logout) não grava nada, nem na janela até a limpeza
    const generation = generationRef.current;
    const stale = () => cancelled || generation !== generationRef.current;
    const check = async () => {
      let token: string | null;
      try {
        token = await renew();
      } catch {
        // o site não respondeu a tempo: avisa e tenta de novo depois (a promessa antiga fica de lado)
        if (stale()) return;
        setState((s) => (s.me ? s : { status: 'unavailable', me: null }));
        timer = setTimeout(() => void check(), FAN_TOKEN_TIMEOUT_MS);
        return;
      }
      if (stale()) return;
      tokenRef.current = token;
      if (!token) {
        meSubjectRef.current = null;
        setState({ status: 'none', me: null });
        return;
      }
      // outro torcedor no mesmo widget: o Perfil anterior sai da tela já
      if (meSubjectRef.current && meSubjectRef.current !== fanTokenSubject(token)) {
        meSubjectRef.current = null;
        setState({ status: 'checking', me: null });
      }
      try {
        const me = (t: string) =>
          sharedFanMe(
            fetchImpl ?? globalThis.fetch,
            `${baseUrl}\n${publishableKey}\n${t}`,
            () => call(t, '/v1/fans/me'),
            refreshedAtRef.current,
          );
        let res = await me(token);
        if (stale()) return;
        if (res.status === 403) {
          // não é a sessão: a chave não leva o torcedor (presa a um widget) ou o recurso está fechado
          meSubjectRef.current = null;
          setState({ status: 'unavailable', me: null });
          return;
        }
        if (res.status === 401 && getRef.current) {
          // o site pode ter devolvido um token guardado e vencido: pede outro uma vez
          const fresh = await renew();
          if (stale()) return;
          if (fresh && fresh !== token) {
            token = fresh;
            tokenRef.current = fresh;
            if (meSubjectRef.current && meSubjectRef.current !== fanTokenSubject(fresh)) {
              meSubjectRef.current = null;
              setState({ status: 'checking', me: null });
            }
            res = await me(fresh);
            if (stale()) return;
          }
        }
        if (res.status === 401) {
          // token vencido, de outro cliente ou de Perfil excluído; com o callback, o próximo pedido tenta outro
          tokenRef.current = null;
          meSubjectRef.current = null;
          setState({ status: 'expired', me: null });
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (res.body ?? {}) as { data?: GsFanMe };
        const ok = Boolean(body.data && Array.isArray(body.data.capabilities));
        meSubjectRef.current = ok ? fanTokenSubject(token) : null;
        setState(ok ? { status: 'ready', me: body.data! } : { status: 'unavailable', me: null });
      } catch {
        if (stale()) return;
        setState((s) => (s.me ? s : { status: 'unavailable', me: null }));
      }
      // renova antes de vencer (só quem sabe pedir outro); se a fonte devolveu o mesmo token já perto de
      // vencer (token fixo), não adianta conferir de novo
      const exp = fanTokenExpiresAt(token);
      const wait = exp === null ? null : exp - Date.now() - FAN_TOKEN_RENEW_BEFORE_MS;
      const stuck = token === lastToken && wait !== null && wait < 5_000;
      lastToken = token;
      if (wait !== null && getRef.current && !stuck)
        timer = setTimeout(() => void check(), Math.max(5_000, wait));
    };
    // já pronto: segue pronto enquanto confere, para o widget não desmontar (texto digitado no chat fica)
    setState((s) => (s.status === 'checking' || s.status === 'ready' ? s : { ...s, status: 'checking' }));
    void check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [obtain, call, hasCallback, attempt]);

  const fanFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      // um refresh() no meio (login ou logout) vale mais que o que esta chamada descobrir
      const generation = generationRef.current;
      const current = () => generation === generationRef.current;
      let token: string | null;
      try {
        token = tokenRef.current ?? (await renew());
      } catch {
        return new Response(null, { status: 503 });
      }
      if (!token || !current()) return new Response(null, { status: 401 });
      const res = await call(token, path, init);
      if (res.status !== 401 || !getRef.current) return res;
      // recusado: se outra chamada já trocou o token, usa o novo; senão pede outro (um pedido por vez)
      let fresh: string | null;
      try {
        fresh = tokenRef.current && tokenRef.current !== token ? tokenRef.current : await renew();
      } catch {
        return res;
      }
      if (!current()) return res;
      tokenRef.current = fresh;
      if (!fresh) {
        meSubjectRef.current = null;
        setState({ status: 'none', me: null });
        return res;
      }
      if (fresh === token) {
        // a fonte não tem outro (token fixo): a sessão terminou
        tokenRef.current = null;
        meSubjectRef.current = null;
        setState({ status: 'expired', me: null });
        return res;
      }
      const again = await call(fresh, path, init);
      if (!current()) return again;
      // recusado de novo, ou o token novo é de outro Perfil: a sessão é conferida
      if (again.status === 401 || (meSubjectRef.current && meSubjectRef.current !== fanTokenSubject(fresh)))
        setAttempt((n) => n + 1);
      return again;
    },
    [renew, call],
  );

  const refresh = useCallback(() => {
    // descarta o pedido de token em voo: ele começou antes do login ou do logout
    generationRef.current += 1;
    refreshedAtRef.current = nextFanMeSeq();
    renewRef.current = null;
    // até a conferência terminar, nada sai com o token de quem entrou ou saiu antes
    tokenRef.current = null;
    setAttempt((n) => n + 1);
  }, []);
  // o site avisa que o torcedor entrou ou saiu (login sem recarregar a página)
  useEffect(() => {
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    doc.addEventListener(FAN_TOKEN_CHANGED_EVENT, refresh);
    return () => doc.removeEventListener(FAN_TOKEN_CHANGED_EVENT, refresh);
  }, [refresh]);

  const onSignIn = useCallback(() => signInRef.current?.(), []);
  return useMemo<GalaxieFanSession>(
    () => ({
      status: state.status,
      me: state.me,
      can: (c) => state.status === 'ready' && Boolean(state.me?.capabilities.includes(c)),
      fetch: fanFetch,
      onSignIn: onFanSignIn ? onSignIn : undefined,
      refresh,
    }),
    [state, fanFetch, onSignIn, Boolean(onFanSignIn), refresh],
  );
}

/** O `getFanToken` do site passou de `FAN_TOKEN_TIMEOUT_MS` sem responder. */
class FanTokenTimeout extends Error {}

/** Sessão do torcedor (dentro de `<GalaxieWidgetProvider>`). */
export function useFanSession(): GalaxieFanSession {
  return useGalaxieWidget().fan;
}

// ─── leitura das rotas do torcedor (Gamificação, #919 e #926) ───

export interface FanJson<T> {
  data: T | null;
  error: boolean;
  loading: boolean;
  reload: () => void;
}

/** Leitura de uma rota do torcedor com o token (`fan.fetch`), relida a cada `refreshMs` com a aba visível. */
export function useFanJson<T>(path: string | null, refreshMs?: number): FanJson<T> {
  const fan = useFanSession();
  const fetchRef = useRef(fan.fetch);
  fetchRef.current = fan.fetch;
  const [state, setState] = useState<{ data: T | null; error: boolean; loading: boolean }>({
    data: null,
    error: false,
    loading: Boolean(path),
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const loadedPath = useRef<string | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    if (loadedPath.current !== path) {
      // outro recorte: o dado anterior sai da tela (não fica com o rótulo novo se a leitura falhar)
      loadedPath.current = path;
      setState({ data: null, error: false, loading: true });
    } else setState((s) => ({ ...s, loading: s.data === null }));
    fetchRef
      .current(path)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { data?: T };
        if (!cancelled) setState({ data: body.data ?? null, error: false, loading: false });
      })
      .catch(() => {
        // a releitura que falha mantém o que já estava na tela
        if (!cancelled) setState((s) => ({ data: s.data, error: s.data === null, loading: false }));
      });
    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  useEffect(() => {
    if (!path || !refreshMs) return;
    let last = Date.now();
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      last = Date.now();
      reload();
    };
    const timer = setInterval(tick, refreshMs);
    // aba que volta depois de um tempo escondida relê na hora (sem esperar o próximo ciclo)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last >= refreshMs) tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path, refreshMs, reload]);

  return { ...state, reload };
}

/**
 * Portão dos recursos do torcedor: mostra `children` só se o Perfil pode `need` (padrão `write`). Sem token,
 * "entre para participar" (com o botão quando o site passa `onFanSignIn`); `13_17` onde precisa escrever, só
 * leitura; `under13`, indisponível.
 */
export function FanGate({ need = 'write', children }: { need?: FanCapability; children?: ReactNode }) {
  const { texts, fan, guardianRequest } = useGalaxieWidget();
  const message = fanGateMessage(fan.status, fan.me?.capabilities ?? [], need);
  if (message === null) return <>{children}</>;
  if (message === 'checking') return <div className="gs-state">{texts.loading}</div>;
  // adulto que precisa comprovar a idade: a verificação da Galaxie, quando o cliente tem o módulo (#1109)
  if (fan.status === 'ready' && fan.me?.age_band === '18plus' && fan.me.age_status === 'needs_verification')
    return <AgeCheck fallback={<p>{texts.fan.ageCheck.title}</p>} />;
  // adolescente sem a autorização: o pedido ao responsável pelo fluxo da Galaxie, quando o site ligou (#1108)
  const asksGuardian =
    guardianRequest &&
    fan.status === 'ready' &&
    fan.me?.age_band === '13_17' &&
    fan.me.age_status === 'needs_guardian';
  // sem `read` por falta da autorização não é "menor de 13" (#1909)
  const waitsGuardian =
    fan.status === 'ready' && fan.me?.age_band === '13_17' && fan.me.age_status === 'needs_guardian';
  const text =
    message === 'unavailable'
      ? texts.error
      : message === 'signIn'
        ? texts.fan.signIn
        : message === 'expired'
          ? texts.fan.expired
          : message === 'readOnly'
            ? texts.fan.readOnly
            : waitsGuardian
              ? texts.fan.needsGuardian
              : texts.fan.restricted;
  const canSignIn = (message === 'signIn' || message === 'expired') && fan.onSignIn;
  // a chave zera o estado quando troca o Perfil
  if (asksGuardian) return <GuardianRequest key={fan.me?.profile_id} fallback={<p>{text}</p>} />;
  // adolescente só leitura onde precisa escrever: com o fluxo da Galaxie ligado, ele mesmo pode cancelar (#1909)
  const offersRevoke = guardianRequest && message === 'readOnly' && fan.me?.age_band === '13_17';
  return (
    <div className="gs-state" data-gs-fan={message}>
      <p>{text}</p>
      {offersRevoke && <GuardianRevoke key={fan.me?.profile_id} />}
      {canSignIn && (
        <button type="button" className="gs-button" onClick={fan.onSignIn}>
          {texts.fan.signInAction}
        </button>
      )}
    </div>
  );
}

/**
 * Estado da verificação de idade no widget. `hidden`: sem o módulo, sem chaves ou Perfil que não pode; mostra o padrão.
 * `unavailable`: desligada no país do torcedor (#1857); a comprovação é a do site.
 */
type AgeCheckState =
  | 'loading'
  | 'hidden'
  | 'unavailable'
  | 'idle'
  | 'starting'
  | 'pending'
  | 'waiting'
  | 'review'
  | 'failed'
  | 'limit'
  | 'error';

/** Enquanto a verificação está `pending`, confere de novo a cada tanto, até este limite (2 minutos). */
const AGE_CHECK_POLL_MS = 4_000;
const AGE_CHECK_POLL_MAX = 30;
/** Falha mais antiga que isto não aparece na abertura: o torcedor vê o aviso e o consentimento de novo. */
const AGE_CHECK_RECENT_MS = 3_600_000;

/** Verificações aprovadas que já fizeram o widget reler o Perfil (vale para a página toda). */
const AGE_CHECK_REFRESHED = new Set<string>();

/** O que mostrar para a última verificação; `approved` relê o Perfil. */
export function ageCheckStateOf(
  v: GsAgeVerification | null,
  now = Date.now(),
):
  | Exclude<AgeCheckState, 'loading' | 'hidden' | 'unavailable' | 'starting' | 'waiting' | 'limit' | 'error'>
  | 'approved' {
  if (!v) return 'idle';
  if (v.status === 'approved') return 'approved';
  if (v.status === 'pending') return 'pending';
  if (v.status === 'review') return 'review';
  const at = Date.parse(v.decided_at ?? v.created_at);
  return Number.isFinite(at) && now - at < AGE_CHECK_RECENT_MS ? 'failed' : 'idle';
}

/** Volta do provedor: só origem e caminho (a API corta query e fragmento); fora de https, a API recusa. */
export function ageCheckReturnUrl(href: string): string | null {
  try {
    const u = new URL(href);
    return u.protocol === 'https:' ? `${u.origin}${u.pathname}` : null;
  } catch {
    return null;
  }
}

/**
 * Comprovação de idade feita pela Galaxie (#1109, módulo `age_verification`): aviso de biometria, consentimento
 * e ida para a tela do provedor na mesma aba (ele volta para a origem e o caminho da página). Na volta, confere até
 * a decisão chegar pelo webhook e, aprovada, relê o Perfil. Sem o módulo (403), sem as chaves (503) ou fora de
 * https, mostra `fallback` e o site segue com a comprovação dele (evento `galaxie:fan-status`).
 */
export function AgeCheck({ fallback }: { fallback?: ReactNode }) {
  const { texts, fan } = useGalaxieWidget();
  const t = texts.fan.ageCheck;
  const [state, setState] = useState<AgeCheckState>('loading');
  const [consent, setConsent] = useState(false);
  // caminhos que a API oferece agora (#1842): `document` é o de quem recusa o rosto
  const [methods, setMethods] = useState<readonly ('face' | 'document')[]>(['face']);
  // quem oferece e a política de privacidade do cliente, para o aviso v2 (#1855)
  const [client, setClient] = useState<{ name: string; privacy_url: string | null } | null>(null);
  const [polls, setPolls] = useState(0);
  // sobe a cada conferência manual: reagenda a automática (o timer anterior foi invalidado pela geração)
  const [round, setRound] = useState(0);
  const fetchRef = useRef(fan.fetch);
  fetchRef.current = fan.fetch;
  const refreshRef = useRef(fan.refresh);
  refreshRef.current = fan.refresh;
  // sobe a cada ação do torcedor: resposta de um pedido anterior não sobrescreve o estado novo
  const generationRef = useRef(0);

  const load = useCallback(async (): Promise<AgeCheckState> => {
    try {
      const res = await fetchRef.current('/v1/fans/me/age-verification');
      if (!res.ok) return res.status === 403 || res.status === 404 || res.status === 503 ? 'hidden' : 'error';
      const body = (await res.json()) as {
        data: GsAgeVerification | null;
        methods?: ('face' | 'document')[];
        available_in_country?: boolean;
        client?: { name?: unknown; privacy_url?: unknown };
      };
      if (body.client)
        setClient({
          name: typeof body.client.name === 'string' ? body.client.name : '',
          privacy_url: typeof body.client.privacy_url === 'string' ? body.client.privacy_url : null,
        });
      // API antiga, sem `methods`: só o rosto
      if (Array.isArray(body.methods)) setMethods(body.methods);
      const next = ageCheckStateOf(body.data ?? null);
      // desligada no país (#1857): sem oferta; aprovada antes continua relendo o Perfil uma vez
      const off = body.available_in_country === false;
      if (off && next !== 'approved') return 'unavailable';
      // nenhum caminho configurado no provedor: some, como o 503 no início
      if (Array.isArray(body.methods) && body.methods.length === 0 && next !== 'approved') return 'hidden';
      if (next !== 'approved') return next;
      // uma releitura do Perfil por aprovação (o portão desmonta este componente durante a releitura): se ainda
      // falta comprovar (faixa congelada, ficha que pede documento), oferece outra verificação em vez de reler sem parar
      const id = body.data!.verification_id;
      if (AGE_CHECK_REFRESHED.has(id)) return off ? 'unavailable' : 'idle';
      AGE_CHECK_REFRESHED.add(id);
      refreshRef.current();
      // liberado, o portão troca este componente pelo recurso; senão a próxima conferência cai no `idle` acima
      return 'pending';
    } catch {
      return 'error';
    }
  }, []);

  const reload = useCallback(
    (resetPolls: boolean) => {
      const generation = ++generationRef.current;
      if (resetPolls) setPolls(0);
      void load().then((next) => {
        if (generation !== generationRef.current) return;
        setState(next);
        setRound((n) => n + 1);
      });
    },
    [load],
  );

  useEffect(() => {
    reload(true);
    return () => {
      generationRef.current += 1;
    };
  }, [reload]);

  // página restaurada do cache do navegador (botão Voltar depois de ir ao provedor): confere de novo
  useEffect(() => {
    const win = globalThis as {
      addEventListener?: Window['addEventListener'];
      removeEventListener?: Window['removeEventListener'];
    };
    if (!win.addEventListener || !win.removeEventListener) return;
    const onShow = (e: Event) => {
      if ((e as PageTransitionEvent).persisted) reload(true);
    };
    win.addEventListener('pageshow', onShow);
    return () => win.removeEventListener?.('pageshow', onShow);
  }, [reload]);

  // a decisão chega pelo webhook alguns segundos depois da volta: confere de novo, com limite
  useEffect(() => {
    if (state !== 'pending') return;
    if (polls >= AGE_CHECK_POLL_MAX) {
      setState('waiting');
      return;
    }
    const generation = generationRef.current;
    const timer = setTimeout(() => {
      void load().then((next) => {
        if (generation !== generationRef.current) return;
        setState(next);
        setPolls((n) => n + 1);
      });
    }, AGE_CHECK_POLL_MS);
    return () => clearTimeout(timer);
  }, [state, polls, round, load]);

  const start = useCallback(
    async (method: 'face' | 'document' = 'face') => {
      const loc = (globalThis as { location?: Location }).location;
      const returnUrl = loc ? ageCheckReturnUrl(loc.href) : null;
      // o rosto pede o consentimento biométrico; o documento não usa biometria (#1842)
      if ((method === 'face' && !consent) || !loc) return;
      if (!returnUrl) return setState('hidden');
      const generation = ++generationRef.current;
      setState('starting');
      const settle = (next: AgeCheckState) => {
        if (generation === generationRef.current) setState(next);
      };
      try {
        const res = await fetchRef.current('/v1/fans/me/age-verification', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            method === 'document'
              ? { returnUrl, method: 'document' }
              : {
                  returnUrl,
                  consent: { givenAt: new Date().toISOString(), textVersion: AGE_CHECK_CONSENT_VERSION },
                },
          ),
        });
        if (res.status === 429) return settle('limit');
        if (res.status === 403) {
          const problem = (await res.json().catch(() => null)) as { age_gate?: { reason?: string } } | null;
          if (problem?.age_gate?.reason === 'not_in_country') return settle('unavailable');
        }
        // o documento deixou de estar configurado: o rosto continua valendo, então erro, não esconder (#1842)
        if (res.status === 503 && method === 'document') return settle('error');
        if (res.status === 403 || res.status === 503) return settle('hidden');
        if (!res.ok) return settle('error');
        const body = (await res.json()) as { data: GsAgeVerification };
        if (!body.data.url) return settle('error');
        if (generation !== generationRef.current) return;
        loc.assign(body.data.url);
      } catch {
        settle('error');
      }
    },
    [consent],
  );

  const toIdle = () => {
    generationRef.current += 1;
    setState('idle');
  };

  const clientName = client?.name.trim() || t.clientFallback;
  // só https: o endereço vem do painel do cliente, mas o widget não abre outro esquema
  const privacyUrl =
    client?.privacy_url && /^https:\/\//i.test(client.privacy_url) ? client.privacy_url : null;
  if (state === 'hidden') return <div className="gs-state">{fallback}</div>;
  if (state === 'unavailable')
    return (
      <div className="gs-state" data-gs-age-check="unavailable" role="status">
        <p>{t.notInCountry}</p>
        {/* o caminho do próprio site, quando ele passou um */}
        {fallback}
      </div>
    );
  if (state === 'loading') return <div className="gs-state">{texts.loading}</div>;
  const again = (
    <button type="button" className="gs-button" onClick={toIdle}>
      {t.retry}
    </button>
  );
  if (state === 'pending' || state === 'waiting')
    return (
      <div className="gs-state" data-gs-age-check={state} role="status">
        <p>{state === 'pending' ? t.pending : t.waiting}</p>
        <button type="button" className="gs-button" onClick={() => reload(true)}>
          {t.check}
        </button>
        {again}
      </div>
    );
  if (state === 'review')
    return (
      <div className="gs-state" data-gs-age-check="review" role="status">
        <p>{t.review}</p>
      </div>
    );
  if (state === 'failed' || state === 'limit' || state === 'error')
    return (
      <div className="gs-state" data-gs-age-check={state} role="status">
        <p>{state === 'failed' ? t.failed : state === 'limit' ? t.limit : t.error}</p>
        {state !== 'limit' && again}
      </div>
    );
  return (
    <div className="gs-state" data-gs-age-check="idle">
      <p>
        <strong>{t.title}</strong>
      </p>
      <p>{fillText(t.notice, { client: clientName })}</p>
      <ul>
        <li>{t.noticeFace}</li>
        <li>{t.noticeKeep}</li>
        <li>
          {t.noticeOptional}
          {/* a frase do documento só com o caminho do documento ligado (#1842) */}
          {methods.includes('document') ? ` ${t.noticeDocument}` : ''}
          {/* só é verdade quando o Perfil ainda lê sem verificar: o portão pode barrar até a leitura */}
          {fan.can('read') ? ` ${t.noticeWithout}` : ''}
        </li>
        {privacyUrl ? (
          <li>
            {t.noticeRights}{' '}
            <a href={privacyUrl} target="_blank" rel="noopener noreferrer">
              {fillText(t.noticePrivacyLink, { client: clientName })}
            </a>
          </li>
        ) : null}
      </ul>
      {methods.includes('face') && (
        <>
          {/* consentimento destacado (LGPD art. 11, I): em bloco próprio, nunca marcado de início */}
          <label
            data-gs-age-check-consent=""
            style={{
              display: 'block',
              border: '1px solid currentColor',
              borderRadius: 6,
              padding: '8px 10px',
            }}
          >
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} />{' '}
            {fillText(t.consent, { client: clientName })}
          </label>
          <button
            type="button"
            className="gs-button"
            disabled={!consent || state === 'starting'}
            onClick={() => void start()}
          >
            {state === 'starting' ? t.starting : t.start}
          </button>
        </>
      )}
      {methods.includes('document') && (
        <div data-gs-age-check-method="document">
          <p>
            <strong>{t.documentTitle}</strong>
          </p>
          <p>{t.documentNotice}</p>
          <button
            type="button"
            className="gs-button"
            disabled={state === 'starting'}
            onClick={() => void start('document')}
          >
            {t.documentStart}
          </button>
        </div>
      )}
    </div>
  );
}

/** `GET` e `POST /v1/fans/me/guardian-consent` (o que o widget usa, #1108). */
interface GsGuardianRequest {
  request_id: string;
  /** `revoked`: autorizado e depois cancelado (pelo link ou pelo adolescente); pode pedir de novo na hora. */
  status: 'pending' | 'granted' | 'denied' | 'expired' | 'revoked';
  expires_at: string;
  decided_at: string | null;
}

type GuardianRequestState =
  | { step: 'loading' }
  | { step: 'hidden' }
  | { step: 'form' }
  | { step: 'pending'; until: Date }
  | { step: 'denied'; until: Date }
  | { step: 'granted' };

/** Negou: o adolescente só pede de novo depois de 30 dias (`GUARDIAN_DENIED_COOLDOWN_MS` no `@galaxie/engage`). */
const GUARDIAN_COOLDOWN_MS = 30 * 86_400_000;
/** Conferência do pedido pendente: a cada minuto, por até uma hora com o widget aberto. */
const GUARDIAN_POLL_MS = 60_000;
const GUARDIAN_POLL_MAX = 60;
/** Pedido enviado num widget: os outros da página releem (não oferecem um segundo envio, que derruba o link). */
const GUARDIAN_REQUEST_EVENT = 'galaxie:guardian-request';

/** Estado do último pedido: pendente e ainda valendo, negado há menos de 30 dias ou nada (formulário). */
export function guardianRequestStateOf(req: GsGuardianRequest | null, now: Date): GuardianRequestState {
  if (!req) return { step: 'form' };
  if (req.status === 'granted') return { step: 'granted' };
  if (req.status === 'pending' && new Date(req.expires_at) > now)
    return { step: 'pending', until: new Date(req.expires_at) };
  if (req.status === 'denied' && req.decided_at) {
    const until = new Date(new Date(req.decided_at).getTime() + GUARDIAN_COOLDOWN_MS);
    if (until > now) return { step: 'denied', until };
  }
  return { step: 'form' };
}

/**
 * O adolescente pede a autorização do responsável (#1108) com o aviso curto do #1113: para que serve, o que vai no
 * e-mail, o que fica guardado e o que nunca pode antes dos 18. Onde a ficha pede para ouvir o menor, a API recusa sem
 * a resposta dele e o widget pergunta "você quer participar?" (sem texto livre: menor não escreve). Sem o fluxo
 * configurado (503, 403), mostra o `fallback`.
 */
export function GuardianRequest({ fallback }: { fallback?: ReactNode }) {
  const { texts, fan, locale, market, timeZone } = useGalaxieWidget();
  const t = texts.fan.guardianRequest;
  const [state, setState] = useState<GuardianRequestState>({ step: 'loading' });
  const [email, setEmail] = useState('');
  const [askVoice, setAskVoice] = useState(false);
  const [wants, setWants] = useState<'yes' | 'unsure' | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // acabou de cancelar a autorização no widget (#1909): a confirmação vem aqui, acima do formulário
  const [revokedNotice, setRevokedNotice] = useState(false);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const profileRef = useRef(fan.me?.profile_id);
  profileRef.current = fan.me?.profile_id;
  const fetchRef = useRef(fan.fetch);
  fetchRef.current = fan.fetch;
  const id = useId();
  // depois do envio, o foco vai para a confirmação (o botão some da tela)
  const statusRef = useRef<HTMLParagraphElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current && state.step === 'pending') statusRef.current?.focus();
    sent.current = false;
  }, [state.step]);
  useEffect(() => {
    if (revokedNotice && state.step === 'form') noticeRef.current?.focus();
  }, [revokedNotice, state.step]);

  // lê o último pedido; autorizado, relê a sessão (o portão libera sem recarregar a página)
  const refreshRef = useRef(fan.refresh);
  refreshRef.current = fan.refresh;
  const load = useCallback(async (): Promise<GuardianRequestState> => {
    try {
      const res = await fetchRef.current('/v1/fans/me/guardian-consent');
      if (res.status === 403 || res.status === 404 || res.status === 503) return { step: 'hidden' };
      if (!res.ok) return { step: 'form' };
      const body = (await res.json()) as { data: GsGuardianRequest | null };
      if (body.data?.status === 'granted') refreshRef.current();
      if (body.data?.status === 'revoked' && justRevoked !== null && justRevoked === profileRef.current) {
        justRevoked = null;
        setRevokedNotice(true);
      }
      return guardianRequestStateOf(body.data ?? null, new Date());
    } catch {
      return { step: 'form' };
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load().then((next) => {
      if (!cancelled) setState(next);
    });
    const again = () =>
      void load().then((next) => {
        if (!cancelled) setState(next);
      });
    window.addEventListener(GUARDIAN_REQUEST_EVENT, again);
    return () => {
      cancelled = true;
      window.removeEventListener(GUARDIAN_REQUEST_EVENT, again);
    };
  }, [load]);

  // pedido pendente com o widget aberto: confere a resposta a cada minuto (por até uma hora) e ao voltar à aba
  const pending = state.step === 'pending';
  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    let checks = 0;
    const check = () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      void load().then((next) => {
        if (!cancelled && next.step !== 'pending') setState(next);
      });
    };
    const timer = setInterval(() => {
      if (++checks > GUARDIAN_POLL_MAX) return clearInterval(timer);
      check();
    }, GUARDIAN_POLL_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [pending, load]);

  const send = async () => {
    setError(null);
    if (askVoice && !wants) return setError(t.voiceRequired);
    setSending(true);
    try {
      const res = await fetchRef.current('/v1/fans/me/guardian-consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          askVoice && wants ? { guardianEmail: email, minorVoice: { wants } } : { guardianEmail: email },
        ),
      });
      if (res.status === 201) {
        const body = (await res.json()) as { data: GsGuardianRequest };
        setEmail('');
        sent.current = true;
        setState(guardianRequestStateOf(body.data, new Date()));
        window.dispatchEvent(new Event(GUARDIAN_REQUEST_EVENT));
      } else if (res.status === 400) {
        const problem = (await res.json().catch(() => null)) as { errors?: { path?: string }[] } | null;
        const path = problem?.errors?.[0]?.path;
        // a ficha do país pede para ouvir o menor: pergunta e deixa mandar de novo
        if (path === 'minorVoice') {
          setAskVoice(true);
          setError(t.voiceRequired);
        } else setError(t.invalidEmail);
      } else if (res.status === 409) {
        // já autorizado (o load relê a sessão) ou negado há pouco: relê o estado
        const next = await load();
        setState(next);
        if (next.step === 'form') setError(t.error);
      } else if (res.status === 429) setError(t.limit);
      // 403: o módulo não está no plano. 503 pode ser o e-mail que não saiu: dá para tentar de novo
      else if (res.status === 403) setState({ step: 'hidden' });
      else setError(t.error);
    } catch {
      setError(t.error);
    }
    setSending(false);
  };

  const date = (d: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale, market), { dateStyle: 'long', timeZone }).format(d);
  if (state.step === 'hidden') return <div className="gs-state">{fallback}</div>;
  if (state.step === 'loading')
    return (
      <div className="gs-state" role="status" aria-busy="true">
        {texts.loading}
      </div>
    );
  if (state.step === 'granted')
    return (
      <div className="gs-state" data-gs-guardian="granted" role="status">
        <p>{t.alreadyGranted}</p>
      </div>
    );
  if (state.step === 'pending' || state.step === 'denied')
    return (
      <div className="gs-state" data-gs-guardian={state.step} role="status">
        <p ref={statusRef} tabIndex={-1}>
          {fillText(state.step === 'pending' ? t.pending : t.denied, { date: date(state.until) })}
        </p>
        {state.step === 'pending' && (
          <button type="button" className="gs-button" onClick={() => setState({ step: 'form' })}>
            {t.otherEmail}
          </button>
        )}
      </div>
    );
  return (
    <form
      className="gs-state"
      data-gs-guardian="form"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {revokedNotice && (
        <p ref={noticeRef} tabIndex={-1} role="status" data-gs-guardian="revoked">
          {t.revoked}
        </p>
      )}
      <p>
        <strong>{t.title}</strong>
      </p>
      <p>{t.notice}</p>
      <ul>
        <li>{t.noticeEmail}</li>
        <li>{t.noticeKeep}</li>
        <li>{t.noticeLimits}</li>
        <li>{t.noticeCancel}</li>
      </ul>
      <label htmlFor={`${id}-email`}>{t.emailLabel}</label>
      <input
        id={`${id}-email`}
        type="email"
        autoComplete="off"
        required
        maxLength={254}
        value={email}
        aria-invalid={error === t.invalidEmail || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => setEmail(e.currentTarget.value)}
      />
      {askVoice && (
        <fieldset>
          <legend>{t.voiceQuestion}</legend>
          {(['yes', 'unsure'] as const).map((v) => (
            <label key={v}>
              <input type="radio" name={`${id}-voice`} checked={wants === v} onChange={() => setWants(v)} />{' '}
              {v === 'yes' ? t.voiceYes : t.voiceUnsure}
            </label>
          ))}
          <p>{t.voiceHint}</p>
        </fieldset>
      )}
      {error && (
        <p id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="gs-button" disabled={sending || !email.trim()}>
        {sending ? t.sending : t.send}
      </button>
    </form>
  );
}

/** Perfil que acabou de cancelar no widget: o pedido que aparece em seguida confirma o cancelamento. */
let justRevoked: string | null = null;

/** Ação secundária com cara de link (o `.gs-link` é pílula de destaque). */
const TEXT_BUTTON: CSSProperties = {
  background: 'none',
  border: 0,
  padding: 0,
  color: 'inherit',
  font: 'inherit',
  textDecoration: 'underline',
  cursor: 'pointer',
};

/**
 * O adolescente cancela a autorização que o responsável deu pelo fluxo da Galaxie (#1112, #1909): só aparece quando
 * o último pedido está autorizado, pede confirmação e relê a sessão (o que estava liberado fecha na hora).
 */
export function GuardianRevoke() {
  const { texts, fan } = useGalaxieWidget();
  const t = texts.fan.guardianRequest;
  const [step, setStep] = useState<'hidden' | 'link' | 'confirm' | 'sending'>('hidden');
  const [error, setError] = useState(false);
  const fetchRef = useRef(fan.fetch);
  fetchRef.current = fan.fetch;
  const refreshRef = useRef(fan.refresh);
  refreshRef.current = fan.refresh;
  const profileRef = useRef(fan.me?.profile_id);
  profileRef.current = fan.me?.profile_id;
  const id = useId();
  const questionRef = useRef<HTMLParagraphElement>(null);
  const linkRef = useRef<HTMLButtonElement>(null);
  // "voltar" devolve o foco ao link; abrir a confirmação leva o foco à pergunta (nunca direto ao "sim")
  const back = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void fetchRef
        .current('/v1/fans/me/guardian-consent')
        .then(async (res) => {
          const body = res.ok ? ((await res.json()) as { data: GsGuardianRequest | null }) : null;
          if (!cancelled) setStep(body?.data?.status === 'granted' ? 'link' : 'hidden');
        })
        .catch(() => undefined);
    load();
    window.addEventListener(GUARDIAN_REQUEST_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(GUARDIAN_REQUEST_EVENT, load);
    };
  }, []);
  useEffect(() => {
    if (step === 'confirm') questionRef.current?.focus();
    // só o link consome o "voltar": o efeito da confirmação pode rodar depois do clique (a resposta do erro chega
    // fora do evento) e não pode apagar o pedido de devolver o foco (#1973)
    if (step === 'link' && back.current) {
      back.current = false;
      linkRef.current?.focus();
    }
  }, [step]);

  const revoke = async () => {
    setError(false);
    setStep('sending');
    try {
      const res = await fetchRef.current('/v1/fans/me/guardian-consent', { method: 'DELETE' });
      if (res.ok || res.status === 404) {
        // cancelada: a sessão relida troca este portão pelo pedido, que mostra a confirmação. 404: não havia
        // autorização da Galaxie a cancelar (o responsável cancelou antes ou vale a do cliente): só some
        if (res.ok) justRevoked = profileRef.current ?? null;
        setStep('hidden');
        window.dispatchEvent(new Event(GUARDIAN_REQUEST_EVENT));
        refreshRef.current();
        return;
      }
    } catch {
      // cai no erro abaixo
    }
    setError(true);
    setStep('confirm');
  };

  if (step === 'hidden') return null;
  if (step === 'link')
    return (
      <button
        ref={linkRef}
        type="button"
        style={TEXT_BUTTON}
        data-gs-guardian="revoke"
        onClick={() => setStep('confirm')}
      >
        {t.revoke}
      </button>
    );
  return (
    <div role="group" aria-labelledby={`${id}-q`} data-gs-guardian="revoke-confirm">
      <p id={`${id}-q`} ref={questionRef} tabIndex={-1}>
        {t.revokeConfirm}
      </p>
      {error && <p role="alert">{t.error}</p>}
      <button type="button" className="gs-button" disabled={step === 'sending'} onClick={() => void revoke()}>
        {t.revokeYes}
      </button>{' '}
      <button
        type="button"
        style={TEXT_BUTTON}
        disabled={step === 'sending'}
        onClick={() => {
          back.current = true;
          setStep('link');
        }}
      >
        {t.revokeNo}
      </button>
    </div>
  );
}

// ─── dados ───────────────────────────────────────────────────────────────────────────────────────

export class GalaxieWidgetError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** `Retry-After` da resposta (429, 503), quando veio. */
    readonly retryAfter: string | null = null,
  ) {
    super(message);
    this.name = 'GalaxieWidgetError';
  }
}

export interface GalaxieQueryState<T> {
  data: T | null;
  error: GalaxieWidgetError | null;
  loading: boolean;
  retry: () => void;
}

type QueryParams = Record<string, string | number | undefined>;

/** Resposta lida uma vez e entregue a todos os widgets que pediram a mesma URL ao mesmo tempo (#2178). */
interface SharedResponse {
  ok: boolean;
  status: number;
  body: unknown;
  retryAfter: string | null;
  maxAgeMs: number | null;
}

/** Pedido compartilhado que passa disto é abortado e conta como falha (com recuo). */
const SHARED_GET_TIMEOUT_MS = 20_000;

/**
 * Pedidos em voo por `fetch` (cada provider pode ter o seu) e por URL + chave: o cartão do jogo, a timeline e
 * a faixa de placares do mesmo jogo fazem um GET só quando batem juntos. Sai do mapa ao terminar; entre um
 * ciclo e outro quem segura a resposta é o cache HTTP do navegador, pelo `max-age` da borda. Todos recebem o
 * MESMO objeto: widget nenhum muta o `data` (ordene e filtre cópias).
 */
const inflight = new WeakMap<typeof fetch, Map<string, Promise<SharedResponse>>>();

function sharedGet(
  fetchFn: typeof fetch,
  url: string,
  publishableKey: string | undefined,
): Promise<SharedResponse> {
  let byUrl = inflight.get(fetchFn);
  if (!byUrl) inflight.set(fetchFn, (byUrl = new Map()));
  const key = `${url}|${publishableKey ?? ''}`;
  const pending = byUrl.get(key);
  if (pending) return pending;
  const request = (async (): Promise<SharedResponse> => {
    // conexão pendurada não pode prender todos os widgets da URL (nem o "tentar de novo")
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SHARED_GET_TIMEOUT_MS);
    try {
      const res = await fetchFn(url, {
        headers: publishableKey
          ? { accept: 'application/json', [PUBLISHABLE_KEY_HEADER]: publishableKey }
          : { accept: 'application/json' },
        signal: controller.signal,
      });
      const body: unknown = await res.json().catch(() => null);
      return {
        ok: res.ok,
        status: res.status,
        body,
        retryAfter: res.headers?.get?.('retry-after') ?? null,
        maxAgeMs: maxAgeMs(res.headers?.get?.('cache-control') ?? null),
      };
    } finally {
      clearTimeout(timeout);
    }
  })().finally(() => byUrl.delete(key));
  byUrl.set(key, request);
  return request;
}

/**
 * Sem chave publicável, o widget só chama uma base da mesma origem da página (caminho relativo ou a
 * própria origem): é o proxy no backend da operadora, que repassa com a chave secreta (docs/05 §1.3).
 * A base é resolvida contra a página como o `fetch` faria (espaços, barras invertidas, `https:host`).
 * Base de outra origem (a API da Galaxie, ou um proxy num subdomínio) sem chave → `missing_key`.
 */
export function needsPublishableKey(
  baseUrl: string,
  /** Página atual; `null` = fora do navegador (sem `location`). */
  page: Pick<Location, 'href' | 'origin'> | null = globalThis.location ?? null,
): boolean {
  if (!page) return true;
  try {
    return new URL(baseUrl, page.href).origin !== page.origin;
  } catch {
    return true;
  }
}

/**
 * GET na API pública com a chave publicável (ou no proxy da operadora, sem chave). `refreshMs(data)`
 * decide o próximo polling (null = parar); com a aba escondida o polling espera ela voltar.
 */
export function useGalaxieQuery<T>(
  path: string | null,
  params: QueryParams = {},
  refreshMs?: (data: T) => number | null,
): GalaxieQueryState<T> {
  const { baseUrl, publishableKey, fetchImpl, locale, market, timeZone, display } = useGalaxieWidget();
  const refreshParam = display.refresh;
  // aba fechada da Screen: carrega uma vez e espera a aba abrir para atualizar (como a aba escondida do navegador)
  const inactive = useContext(ScreenSlotContext)?.inactive ?? false;
  const inactiveRef = useRef(inactive);
  inactiveRef.current = inactive;
  const resumeRef = useRef<(() => void) | null>(null);
  const query = new URLSearchParams();
  const all: QueryParams = {
    locale: apiLocale(locale, market),
    tz: path ? queryTimeZone(path, timeZone ?? localTimeZone()) : undefined,
    ...params,
  };
  for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== '') query.set(k, String(v));
  const url = path ? `${baseUrl}${path}${query.toString() ? `?${query}` : ''}` : null;

  const [state, setState] = useState<Omit<GalaxieQueryState<T>, 'retry'>>({
    data: null,
    error: null,
    loading: url !== null,
  });
  const [attempt, setAttempt] = useState(0);
  const refreshRef = useRef(refreshMs);
  refreshRef.current = refreshMs;
  const lastUrl = useRef<string | null>(null);
  const hasData = useRef(false);

  useEffect(() => {
    if (!url) {
      // a entidade saiu das props: nada de dados velhos (nem de "carregando") na tela
      lastUrl.current = null;
      hasData.current = false;
      setState((s) =>
        s.data === null && s.error === null && !s.loading ? s : { data: null, error: null, loading: false },
      );
      return;
    }
    // outra chave com a mesma URL é outra resposta: os dados da chave anterior não ficam na tela
    const identity = `${url}|${publishableKey ?? ''}`;
    if (lastUrl.current !== identity) {
      lastUrl.current = identity;
      hasData.current = false;
      setState({ data: null, error: null, loading: true });
    } else {
      setState((s) => ({ ...s, error: null, loading: true }));
    }
    if (!publishableKey && !fetchImpl && needsPublishableKey(baseUrl)) {
      setState({ data: null, error: new GalaxieWidgetError(401, 'missing_key'), loading: false });
      return;
    }

    let cancelled = false;
    let waitingVisible = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const doc = typeof document === 'undefined' ? null : document;

    const schedule = (ms: number | null) => {
      if (ms === null || cancelled) return;
      timer = setTimeout(() => {
        if (doc?.hidden || inactiveRef.current) waitingVisible = true;
        else void load();
      }, ms);
    };

    const load = async () => {
      clearTimeout(timer);
      try {
        const res = await sharedGet(fetchImpl ?? globalThis.fetch, url, publishableKey);
        if (!res.ok) {
          const problem = res.body as { title?: string } | null;
          throw new GalaxieWidgetError(res.status, problem?.title ?? `HTTP ${res.status}`, res.retryAfter);
        }
        // 200 sem JSON (HTML de um proxy ou base errada) não é dado
        if (res.body === null) throw new GalaxieWidgetError(res.status, 'invalid_response');
        if (cancelled) return;
        const data = res.body as T;
        failures = 0;
        hasData.current = true;
        setState({ data, error: null, loading: false });
        // `refresh` da exibição: desligado para tudo; um número vira piso (#699)
        schedule(applyRefresh(pollDelayMs(refreshRef.current?.(data) ?? null, res.maxAgeMs), refreshParam));
      } catch (err) {
        if (cancelled) return;
        const error =
          err instanceof GalaxieWidgetError
            ? err
            : new GalaxieWidgetError(0, err instanceof Error ? err.message : String(err));
        setState((s) => ({ data: s.data, error, loading: false }));
        // erro passageiro: os dados (ou o aviso de erro) ficam na tela e a próxima tentativa vem sozinha,
        // recuando de 5 s a 5 min (#2187)
        // sem nada na tela, chave inválida e recurso inexistente não insistem; com o placar na tela, um 403/404
        // passageiro (borda, WAF) não pode congelá-lo
        const permanent =
          error.status === 401 || error.status === 403 || error.status === 404 || error.status === 410;
        if (permanent && !hasData.current) return;
        failures += 1;
        // `refresh` em segundos também é piso da nova tentativa (#699); `off` não desliga a recuperação de erro
        const retry = queryRetryMs(failures, error.retryAfter);
        schedule(typeof refreshParam === 'number' ? Math.max(retry, refreshParam * 1000) : retry);
      }
    };

    const resume = () => {
      if (waitingVisible && !doc?.hidden && !inactiveRef.current) {
        waitingVisible = false;
        void load();
      }
    };
    resumeRef.current = resume;
    const onVisibility = () => resume();
    doc?.addEventListener('visibilitychange', onVisibility);
    void load();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (resumeRef.current === resume) resumeRef.current = null;
      doc?.removeEventListener('visibilitychange', onVisibility);
    };
  }, [url, baseUrl, publishableKey, fetchImpl, attempt, refreshParam]);

  // a aba da Screen abriu: a atualização que esperava roda agora
  useEffect(() => {
    if (!inactive) resumeRef.current?.();
  }, [inactive]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // a URL acabou de aparecer (consulta que esperava outra) e o efeito ainda não rodou: já é carregando, e não "sem
  // dados". Sem isso o widget mostra o vazio por um instante e a Screen esconde a aba dele
  const loading = state.loading || (url !== null && state.data === null && state.error === null);
  return { ...state, loading, retry };
}

/** Formatadores de data, hora e número no idioma do widget (datas no fuso do navegador). */
export function useFormatters() {
  const { locale, market, timeZone } = useGalaxieWidget();
  return useMemo(() => createFormatters(locale, market, timeZone), [locale, market, timeZone]);
}

// ─── peças visuais ───────────────────────────────────────────────────────────────────────────────

// ─── sinal de visualização (#1138) ──────────────────────────────────────────────────────────────

/** Espera para juntar as visualizações da página num pedido só. */
const VIEW_FLUSH_MS = 2_000;
const viewQueues = new Map<
  string,
  {
    baseUrl: string;
    publishableKey: string;
    counts: Map<string, number>;
    timer: ReturnType<typeof setTimeout> | null;
  }
>();

function flushViews(id: string, leaving = false): void {
  const q = viewQueues.get(id);
  if (!q || !q.counts.size) return;
  if (q.timer) clearTimeout(q.timer);
  q.timer = null;
  const v = [...q.counts].map(([kind, n]) => `${kind}:${n}`).join(',');
  q.counts.clear();
  const headers = new Headers();
  if (q.publishableKey) headers.set(PUBLISHABLE_KEY_HEADER, q.publishableKey);
  // keepalive só quando a aba some (o header pede preflight, que nem todo navegador aceita com keepalive);
  // falha não importa ao torcedor
  void globalThis
    .fetch(`${q.baseUrl}/v1/widgets/views?v=${encodeURIComponent(v)}`, {
      headers,
      credentials: 'omit',
      ...(leaving ? { keepalive: true } : {}),
    })
    .catch(() => {});
}

let flushOnHide = false;

/**
 * Uma visualização do widget (uma por carga, quando ele termina de carregar): mede a faixa de capacidade da operadora.
 * Só no navegador e com o fetch de verdade (o preview do Builder, com dados de exemplo, não conta). As da página vão
 * juntas, num pedido a cada {@link VIEW_FLUSH_MS} ou quando a aba some.
 */
export function reportWidgetView(
  ctx: Pick<GalaxieWidgetContextValue, 'baseUrl' | 'publishableKey' | 'fetchImpl'>,
  /** `screen`: a Screen aberta conta uma visualização inteira, não uma por widget dentro dela (docs/17 §7). */
  kind: WidgetKind | 'screen',
): void {
  if (ctx.fetchImpl || typeof window === 'undefined' || typeof globalThis.fetch !== 'function') return;
  const id = `${ctx.baseUrl} ${ctx.publishableKey}`;
  let q = viewQueues.get(id);
  if (!q) {
    q = { baseUrl: ctx.baseUrl, publishableKey: ctx.publishableKey, counts: new Map(), timer: null };
    viewQueues.set(id, q);
  }
  q.counts.set(kind, (q.counts.get(kind) ?? 0) + 1);
  q.timer ??= setTimeout(() => flushViews(id), VIEW_FLUSH_MS);
  if (!flushOnHide && typeof document !== 'undefined') {
    flushOnHide = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') for (const key of viewQueues.keys()) flushViews(key, true);
    });
  }
}

/** Tipo do widget em volta (dentro da `WidgetFrame`), para as ações saírem com ele. */
const WidgetKindContext = createContext<{
  kind: WidgetKind;
  /** Quantos avisos de erro estão na tela da moldura: com erro, não há `loaded`. */
  errors: { current: number };
} | null>(null);

/** Código fixo da ação `error` (#700), em inglês, pelo status e pela mensagem do erro. */
export function errorActionCode(error: GalaxieWidgetError): string {
  if (error.message === 'missing_key') return 'missing_key';
  if (error.message === 'invalid_response') return 'invalid_response';
  switch (error.status) {
    case 0:
      return 'network_error';
    case 401:
      return 'invalid_key';
    case 403:
      return 'forbidden';
    case 404:
    case 410:
      return 'not_found';
    case 429:
      return 'rate_limited';
    default:
      return error.status >= 500 ? 'server_error' : 'error';
  }
}

/**
 * Ação do widget em volta (#700). `select(type, data, event?)`: avisa o app e, com `navigation="app"`, cancela o
 * clique (o link não abre). Devolve `appNavigates` para o widget trocar link por botão quando o app decide.
 */
export function useWidgetAction() {
  const ctx = useContext(GalaxieWidgetContext);
  const kind = useContext(WidgetKindContext)?.kind ?? null;
  const emit = ctx?.emitAction;
  const appNavigates = ctx?.navigation === 'app';
  const select = useCallback(
    <T extends WidgetActionType>(
      type: T,
      data: WidgetActionDataMap[T],
      event?: { preventDefault(): void } | null,
    ) => {
      if (appNavigates) event?.preventDefault();
      emit?.(type, data, kind);
    },
    [emit, kind, appNavigates],
  );
  return { select, appNavigates };
}

/** Moldura do widget (o cartão com borda e fundo do tema). Conta a visualização quando o widget termina de carregar. */
export function WidgetFrame({
  kind,
  busy = false,
  children,
}: {
  kind: WidgetKind;
  busy?: boolean;
  children: ReactNode;
}) {
  const ctx = useContext(GalaxieWidgetContext);
  // dentro de uma Screen quem conta é a Screen: uma visualização por abertura (decisão do dono de 15/12/2026)
  const inScreen = useContext(ScreenSlotContext) !== null;
  const counted = useRef(false);
  const loadedSent = useRef(false);
  const errors = useRef(0);
  const frame = useMemo(() => ({ kind, errors }), [kind]);
  useEffect(() => {
    if (busy || !ctx) return;
    // dentro de uma Screen a visualização é da Screen; o `loaded` continua por widget
    if (!counted.current && !inScreen) {
      counted.current = true;
      reportWidgetView(ctx, kind);
    }
    // `loaded` só com o conteúdo na tela: o aviso de erro (efeito do filho, que roda antes) segura; um
    // "tentar de novo" que dá certo manda o `loaded` depois
    if (errors.current > 0) loadedSent.current = false;
    else if (!loadedSent.current) {
      loadedSent.current = true;
      ctx.emitAction('loaded', {}, kind);
    }
  });
  return (
    <WidgetKindContext.Provider value={frame}>
      <section className="gs-card" data-gs-widget={kind} aria-busy={busy || undefined}>
        {children}
      </section>
    </WidgetKindContext.Provider>
  );
}

/** Escudo, logo ou bandeira com as iniciais como reserva (sem logo ou com a imagem quebrada). */
/**
 * O texto ao lado do escudo já diz o nome completo? Com sigla ("FLA") o escudo continua
 * sendo a única fonte de "Flamengo" para o leitor de tela e não pode ficar mudo (#2194).
 */
export function nameShown(
  team: { name?: string | null; short_name?: string | null } | null | undefined,
): boolean {
  // `short_name ?? name` só cai no nome com null/undefined: sigla vazia ('') não mostra nada.
  return team?.short_name == null || team.short_name === team.name;
}

export function Crest({
  src,
  name,
  size = 'md',
  className = 'gs-crest',
  decorative = false,
}: {
  src: string | null | undefined;
  name: string;
  size?: 'lg' | 'md' | 'sm' | 'xs';
  className?: string;
  /** O nome já aparece em texto ao lado: o escudo não é lido de novo (#2194). */
  decorative?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  // Sem nome de verdade ("?" de reserva) o leitor de tela não anuncia nada.
  const label = name.trim();
  const hidden = decorative || !label || label === '?';
  if (!src || broken) {
    return hidden ? (
      <span className={`${className} gs-initials`} data-size={size} aria-hidden="true">
        {initials(name)}
      </span>
    ) : (
      <span className={`${className} gs-initials`} data-size={size} role="img" aria-label={name}>
        {initials(name)}
      </span>
    );
  }
  return (
    <img
      className={className}
      data-size={size}
      src={src}
      alt={hidden ? '' : name}
      aria-hidden={hidden || undefined}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}

/** Estado do jogo: minuto ao vivo pulsando, intervalo, encerrado, adiado… */
export function StatusBadge({
  event,
}: {
  event: Pick<GsEvent, 'status' | 'clock'> & { sport?: string | undefined };
}) {
  const { texts } = useGalaxieWidget();
  const label = texts.status[event.status] ?? event.status;
  if (LIVE_STATUSES.has(event.status) || event.status === 'starting') {
    // futebol: o minuto; outros esportes: a parcial em andamento ("3Q", "S4")
    const minute = event.status === 'live' ? liveClockText(event, texts) : null;
    return (
      <span className="gs-badge" data-tone="live">
        <span className="gs-dot" aria-hidden="true" />
        {minute ?? label}
        {minute ? <span className="gs-sr-only"> {label}</span> : null}
      </span>
    );
  }
  if (PROBLEM_STATUSES.has(event.status)) {
    return (
      <span className="gs-badge" data-tone="warn">
        {label}
      </span>
    );
  }
  if (event.status === 'finished') {
    return (
      <span className="gs-badge" data-tone="done">
        {label}
      </span>
    );
  }
  return <span className="gs-badge">{label}</span>;
}

export function LoadingState({ lines = 3 }: { lines?: number }) {
  const { texts } = useGalaxieWidget();
  return (
    <div className="gs-group" role="status">
      <span className="gs-sr-only">{texts.loading}</span>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="gs-skeleton" style={{ width: `${92 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: GalaxieWidgetError | null; onRetry: () => void }) {
  const { texts, emitAction } = useGalaxieWidget();
  const frame = useContext(WidgetKindContext);
  const kind = frame?.kind ?? null;
  const status = error?.status ?? 0;
  const code = error ? errorActionCode(error) : null;
  // o aviso conta como erro na moldura enquanto está na tela
  useEffect(() => {
    if (!frame) return;
    frame.errors.current += 1;
    return () => {
      frame.errors.current -= 1;
    };
  }, [frame]);
  // uma ação por erro diferente (o StrictMode roda o efeito duas vezes em dev); aviso sem erro não manda nada
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!code) return;
    const key = `${kind}|${status}|${code}`;
    if (sent.current === key) return;
    sent.current = key;
    emitAction('error', { status, code }, kind);
  }, [emitAction, kind, status, code]);
  const message =
    error?.message === 'missing_key'
      ? texts.missingKey
      : error?.status === 401
        ? texts.invalidKey
        : error?.status === 403
          ? texts.forbidden
          : error?.status === 404
            ? texts.notFound
            : texts.error;
  // na Screen, recurso inexistente ou fora do plano conta como bloco sem dado
  useReportEmpty(error?.status === 404 || error?.status === 403);
  // sem chave, chave inválida ou sem módulo: tentar de novo não resolve
  const retryable = error?.message !== 'missing_key' && error?.status !== 401 && error?.status !== 403;
  return (
    <div className="gs-state" role="alert" data-gs-error={error?.status ?? 0}>
      <span>{message}</span>
      {!retryable ? null : (
        <button type="button" className="gs-button" onClick={onRetry}>
          {texts.retry}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  useReportEmpty(true);
  return <div className="gs-state">{children}</div>;
}

/** Números em destaque (perfil do atleta, do cavalo): o valor grande e o rótulo embaixo; null não aparece. */
export function StatGrid({ items }: { items: [string, string | number | null | undefined][] }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined);
  return shown.length ? (
    <div className="gs-stats">
      {shown.map(([label, value]) => (
        <div key={label} className="gs-stat">
          <strong>{value}</strong>
          <span className="gs-muted gs-small">{label}</span>
        </div>
      ))}
    </div>
  ) : null;
}

/** Bandeira do país: a imagem da fonte quando há; senão o emoji pelo código ISO; senão o código. */
export function Flag({
  url,
  iso2,
  code,
  name,
}: {
  url?: string | null | undefined;
  iso2?: string | null | undefined;
  code?: string | null | undefined;
  name?: string | null | undefined;
}) {
  const label = name ?? code ?? '';
  if (url) return <Crest src={url} name={label} size="xs" />;
  const emoji = flagEmoji(iso2);
  if (emoji)
    return (
      <span className="gs-flag" role="img" aria-label={label}>
        {emoji}
      </span>
    );
  return code ? <span className="gs-muted gs-small">{code}</span> : null;
}

/** Medalha (ouro, prata, bronze) em um círculo na cor dela. */
export function MedalDot({ medal, label }: { medal: 'G' | 'S' | 'B'; label: string }) {
  return (
    <span className="gs-medal" data-medal={medal} role="img" aria-label={label} title={label}>
      {medal === 'G' ? '1' : medal === 'S' ? '2' : '3'}
    </span>
  );
}

const GAMES_REFRESH_MS = 6 * 60 * 60_000;

/**
 * Edição dos Jogos do widget: a escolhida (`slug`) ou, sem ela, a atual pela lista (`pickCurrentGames`).
 * Devolve o slug quando há, mais o estado da lista para o carregando/erro.
 */
export function useGamesSlug(slug: string | null | undefined): {
  slug: string | null;
  loading: boolean;
  error: GalaxieWidgetError | null;
  retry: () => void;
} {
  const list = useGalaxieQuery<{ data: GsGames[] }>(
    slug ? null : '/v1/multisport/games',
    {},
    () => GAMES_REFRESH_MS,
  );
  if (slug) return { slug, loading: false, error: null, retry: list.retry };
  const current = list.data ? pickCurrentGames(list.data.data) : null;
  return { slug: current?.slug ?? null, loading: list.loading, error: list.error, retry: list.retry };
}

/**
 * Botão "adicionar ao calendário": baixa um `.ics` do jogo montado no navegador (Google Agenda, Outlook e o
 * calendário do celular abrem o arquivo). Só para jogo que ainda não começou.
 */
export function CalendarButton({ event, compact = false }: { event: GsEvent; compact?: boolean }) {
  const { texts } = useGalaxieWidget();
  if (event.status !== 'scheduled') return null;
  const download = () => {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(
      new Blob([eventIcs(event, { versus: texts.versus })], { type: 'text/calendar;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `${event.id}.ics`;
    a.rel = 'noopener';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  return (
    <button
      type="button"
      className="gs-button"
      data-gs-calendar={compact ? 'compact' : ''}
      aria-label={texts.extra.addToCalendar}
      title={texts.extra.addToCalendar}
      onClick={download}
    >
      {compact ? texts.extra.calendarShort : texts.extra.addToCalendar}
    </button>
  );
}

/** Líder (de cada grupo, quando há mais de um) e os próximos jogos decisivos. */
export function CompetitionSituation({ context, max = 3 }: { context: GsCompetitionContext; max?: number }) {
  const { texts } = useGalaxieWidget();
  const fmt = useFormatters();
  const day = fmt.dayMonth;
  const leaders = context.groups.filter((g) => g.leader);
  const games = (context.decisive_events ?? []).slice(0, max);
  if (!leaders.length && !games.length) return null;
  return (
    <div className="gs-group" data-gs-decisive="">
      {leaders.map((g, i) => (
        <div key={g.name ?? i} className="gs-line gs-small">
          <span className="gs-muted">
            {leaders.length > 1 && g.name ? `${texts.extra.leader} · ${g.name}` : texts.extra.leader}
          </span>
          <Crest src={g.leader!.participant.logo} name={g.leader!.participant.name} size="xs" />
          <span className="gs-truncate">
            {g.leader!.participant.short_name ?? g.leader!.participant.name}
          </span>
        </div>
      ))}
      {games.length ? (
        <>
          <div className="gs-group-title">{texts.extra.decisive}</div>
          <ul className="gs-list">
            {games.map((e) => {
              const { home, away } = sidesOf(e);
              return (
                <li key={e.id} className="gs-fixture">
                  <time className="gs-fixture-date" dateTime={e.starts_at}>
                    {day(e.starts_at)}
                  </time>
                  <span className="gs-truncate">
                    {`${home?.short_name ?? home?.name ?? '?'} ${texts.versus} ${away?.short_name ?? away?.name ?? '?'}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}

// ─── Moldura vetor das Cartas (#1822) ──────────────────────────────────────────────────────────────

// Carta 3:4 em 300×400; borda de 4% da largura (guia, seção 3) e selo de 10% no canto superior direito (3.1)
const W = 300;
const H = 400;
const B = 12;
const BADGE = 30;
const PLATE_Y = 280;

/** Contorno da borda: o retângulo de fora menos o de dentro (regra evenodd), com o canto de cada raridade. */
function borderPath(rarity: GsCardRarity): string {
  const outer = `M0 0H${W}V${H}H0Z`;
  if (rarity === 'rare') {
    // cantos facetados: corte em 45°
    const c = B + 10;
    return `${outer}M${c} ${B}H${W - c}L${W - B} ${c}V${H - c}L${W - c} ${H - B}H${c}L${B} ${H - c}V${c}Z`;
  }
  const r = rarity === 'common' ? 4 : 2;
  return (
    `${outer}M${B + r} ${B}H${W - B - r}Q${W - B} ${B} ${W - B} ${B + r}V${H - B - r}` +
    `Q${W - B} ${H - B} ${W - B - r} ${H - B}H${B + r}Q${B} ${H - B} ${B} ${H - B - r}V${B + r}Q${B} ${B} ${B + r} ${B}Z`
  );
}

/** Selo de raridade (guia, 3.1): ponto, losango, gema, louro e prisma, numa caixa de 30×30. */
function Badge({ rarity, fill }: { rarity: GsCardRarity; fill: string }) {
  const s = BADGE;
  const c = s / 2;
  const shape = (() => {
    switch (rarity) {
      case 'common':
        return <circle cx={c} cy={c} r={6} fill={fill} />;
      case 'special':
        return (
          <>
            <path d={`M${c} 6L${s - 6} ${c}L${c} ${s - 6}L6 ${c}Z`} fill={fill} />
            <path
              d={`M${c} 11L${s - 11} ${c}L${c} ${s - 11}L11 ${c}Z`}
              fill="none"
              stroke="#0b1020"
              strokeWidth={1.2}
            />
          </>
        );
      case 'rare':
        return (
          <path
            d={`M${c} 5L${c + 3} ${c - 3}L${s - 5} ${c}L${c + 3} ${c + 3}L${c} ${s - 5}L${c - 3} ${c + 3}L5 ${c}L${c - 3} ${c - 3}Z`}
            fill={fill}
          />
        );
      case 'historic':
        return (
          <path
            d={`M${c - 4} 7A9 9 0 1 0 ${c + 4} 7`}
            fill="none"
            stroke={fill}
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray="3 2"
          />
        );
      case 'legendary': {
        const pts = Array.from({ length: 10 }, (_, i) => {
          const a = (Math.PI / 5) * i - Math.PI / 2;
          const rr = i % 2 ? 4 : 9;
          return `${(c + rr * Math.cos(a)).toFixed(1)} ${(c + 2 + rr * Math.sin(a)).toFixed(1)}`;
        });
        return (
          <>
            <path d={`M${pts.join('L')}Z`} fill={fill} />
            <path
              d={`M${c} 1V4M${c - 8} 3L${c - 6} 6M${c + 8} 3L${c + 6} 6`}
              stroke={fill}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          </>
        );
      }
    }
  })();
  return (
    <g transform={`translate(${W - B - 4 - s} ${B + 4})`}>
      <rect width={s} height={s} rx={6} fill="rgba(11,16,32,.6)" />
      {/* contorno claro: a cor base escura (violeta) continua legível no fundo escuro */}
      <g stroke="rgba(255,255,255,.55)" strokeWidth={0.8}>
        {shape}
      </g>
    </g>
  );
}

/**
 * Moldura vetor da Carta (#1822), desenhada pela interface por cima da arte 3:4: a borda e o selo da raridade e,
 * com `plate`, a placa do título no terço de baixo (Carvão a 60%). A borda que veio na imagem gerada fica por baixo,
 * então a variação dela deixa de contar como defeito. Decorativa (`aria-hidden`): o nome e a raridade vão no rótulo
 * de quem a usa. Ocupa o pai inteiro (posição absoluta): o pai precisa de `position: relative` e proporção 3:4.
 */
export function CardFrame({ rarity, plate = true }: { rarity: GsCardRarity; plate?: boolean }) {
  const id = useId().replace(/:/g, '');
  const prism = `gs-prism-${id}`;
  const color =
    rarity === 'legendary' ? `url(#${prism})` : `var(--gs-card-${rarity}, ${GS_CARD_FRAME_COLORS[rarity]})`;
  return (
    <svg
      className="gs-card-frame"
      data-rarity={rarity}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {rarity === 'legendary' ? (
        <defs>
          <linearGradient id={prism} x1="0" y1="0" x2="1" y2="1">
            {GS_CARD_PRISM.map((c, i) => (
              <stop
                key={c}
                offset={i / (GS_CARD_PRISM.length - 1)}
                stopColor={`var(--gs-card-legendary-${i + 1}, ${c})`}
              />
            ))}
          </linearGradient>
        </defs>
      ) : null}
      {plate ? (
        <rect className="gs-card-plate" x={B} y={PLATE_Y} width={W - 2 * B} height={H - PLATE_Y - B} />
      ) : null}
      <path d={borderPath(rarity)} fill={color} fillRule="evenodd" />
      {rarity === 'special' || rarity === 'historic' ? (
        <rect
          x={B + 3}
          y={B + 3}
          width={W - 2 * B - 6}
          height={H - 2 * B - 6}
          rx={2}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          opacity={0.8}
        />
      ) : null}
      <Badge rarity={rarity} fill={color} />
    </svg>
  );
}
