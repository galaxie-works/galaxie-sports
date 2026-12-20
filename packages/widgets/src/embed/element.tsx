/**
 * Embed HTML dos widgets: o elemento `<galaxie-widget>` para qualquer página (WordPress, CMS de portal,
 * HTML puro), sem React nem build do lado de quem instala.
 *
 * ```html
 * <script src="<SITE_URL da plataforma>/embed.js" async></script>
 * <galaxie-widget widget="<id do widget>" key="gs_pk_live_..."></galaxie-widget>
 * ```
 *
 * O script (`scripts/build-embed.mjs` empacota este arquivo com o React) registra o elemento uma vez. Cada
 * elemento lê a configuração salva no Builder em `<origem do script>/e/<id>.json` (tema, idioma, mercado,
 * entidade padrão e a base da API, sem segredo) e desenha o widget num Shadow DOM, isolado do CSS do tema
 * do site. As chamadas à API saem da própria página, então a API confere a origem do site contra as
 * origens permitidas da chave publicável, como no componente instalado pelo registry.
 *
 * Torcedor logado (#1020): o servidor do site emite o token `gft_` (`POST /v1/fans/tokens`, chave secreta) e a
 * página o entrega ao widget pela propriedade `el.fanToken`, pelo atributo `fan-token` (lido e esvaziado na hora, para
 * não ficar no DOM ao alcance de outros scripts, #2201; tirar o atributo ou `fan-token=""` sai da conta) ou, melhor, por uma função que
 * busca um token novo (renovado um minuto antes de vencer):
 *
 * ```html
 * <script>
 *   window.galaxieSports = { getFanToken: () => fetch('/minha-api/galaxie-token').then((r) => r.json()).then((j) => j.token) };
 * </script>
 * ```
 *
 * A função também pode ir no próprio elemento (`el.getFanToken = …`). O clique em "Entrar" dispara o evento
 * `galaxie:fan-sign-in` (sobe até o documento) para o site abrir o login dele. Depois do login (ou do logout)
 * sem recarregar a página, o site dispara `galaxie:fan-token-changed` no `document` (ou chama
 * `el.refreshFanToken()`) e os widgets pedem o token de novo.
 *
 * Estado do torcedor (#1105): o elemento mostra no atributo `fan-status` o que falta para o Perfil usar os
 * recursos sociais (`needs_guardian`, `needs_verification`, `read_only`, `can_write` ou `blocked`) e dispara
 * `galaxie:fan-status` (sobe até o documento, `detail.status`) quando muda, para o site abrir a autorização do
 * responsável ou a comprovação de idade. Sem torcedor, o atributo some e `detail.status` vem null.
 */
import { createRoot, type Root } from 'react-dom/client';

import type { WidgetKind, WidgetLocale, WidgetTheme } from '../core/model.js';
import { FAN_TOKEN_TIMEOUT_MS } from '../core/model.js';
import { useEffect, type ReactNode } from 'react';
import {
  FAN_STATUS_EVENT,
  FAN_TOKEN_CHANGED_EVENT,
  WIDGET_KINDS,
  DISPLAY_PARAMS,
  normalizeLocale,
  parseLiveListOptions,
  parseWidgetDisplay,
  parseWidgetNavigation,
  WIDGET_ACTION_EVENT,
  parseStandingsOptions,
} from '../core/model.js';
import { GalaxieWidgetProvider, useFanSession } from '../core/react.js';
import { parseWidgetOptions } from '../options.js';
import { parseScreen, type ScreenDocument } from '../screen/document.js';
import { ScreenView } from '../screen/render.js';
import { EmbeddedWidget, resolveEmbed, type EmbedOverrides, type WidgetSlotConfig } from './widget-switch.js';

export { EmbeddedWidget, resolveEmbed, type EmbedOverrides, type WidgetSlotConfig } from './widget-switch.js';

export const EMBED_TAG = 'galaxie-widget';
/** Elemento da Screen (docs/17 §6): `<galaxie-screen screen="<id>" event-id="<jogo>" key="…">`. */
export const SCREEN_TAG = 'galaxie-screen';
/** Atributos da Screen: os do widget que valem para ela e o `screen`. */
export const SCREEN_ATTRIBUTES = [
  'screen',
  'key',
  'locale',
  'market',
  'event-id',
  'competition-id',
  'team-id',
  'fan-token',
  'guardian-request',
] as const;
/** Eventos da Screen para a página (sobem até o documento, atravessando o Shadow DOM). */
export const SCREEN_READY_EVENT = 'galaxie:screen-ready';
export const SCREEN_TAB_EVENT = 'galaxie:screen-tab';
export const SCREEN_ERROR_EVENT = 'galaxie:screen-error';
/** Jogo aberto (ou fechado) dentro da Screen de campeonato ou de time (#2545). */
export const SCREEN_NAVIGATE_EVENT = 'galaxie:screen-navigate';

/** O que `/s/<id>.json` devolve: a versão publicada da Screen, sem segredo. */
export interface ScreenEmbedConfig {
  id: string;
  version: number;
  theme: WidgetTheme;
  /** Tipo de cada widget salvo que a Screen referencia (Shopping, grade nos canais). */
  refKinds: Record<string, WidgetKind>;
  screen: ScreenDocument;
  apiBaseUrl: string;
}

/** Lê e confere a resposta de `/s/<id>.json` (vem da rede: o documento passa por `parseScreen`). */
export function parseScreenEmbedConfig(raw: unknown): ScreenEmbedConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.id !== 'string' || typeof c.apiBaseUrl !== 'string' || !c.theme || typeof c.theme !== 'object')
    return null;
  const parsed = parseScreen(c.screen);
  if (!parsed.ok) return null;
  const refKinds: Record<string, WidgetKind> = {};
  if (c.refKinds && typeof c.refKinds === 'object')
    for (const [id, kind] of Object.entries(c.refKinds as Record<string, unknown>))
      if ((WIDGET_KINDS as readonly unknown[]).includes(kind)) refKinds[id] = kind as WidgetKind;
  return {
    id: c.id,
    version: typeof c.version === 'number' ? c.version : 0,
    theme: c.theme as WidgetTheme,
    refKinds,
    screen: parsed.screen,
    apiBaseUrl: c.apiBaseUrl,
  };
}

/** O que `/e/<id>.json` devolve: a configuração pública do widget salvo. */
export interface EmbedConfig extends WidgetSlotConfig {
  version: number;
  theme: WidgetTheme;
  /** Base da API pública que o widget chama. */
  apiBaseUrl: string;
}

/** Atributos que trocam o salvo no Builder (um mesmo widget servindo a vários jogos ou competições). */
export const EMBED_ATTRIBUTES = [
  'widget',
  'key',
  'locale',
  'market',
  'event-id',
  'competition-id',
  'team-id',
  'person-id',
  'fan-token',
  // chat na smart TV (#983): `mode="tv"` e o endereço da sala no celular (`join-url`, com `{event}`)
  'mode',
  'join-url',
  // adolescente sem autorização (#1108/#1113): `guardian-request` liga o pedido ao responsável pelo fluxo da Galaxie
  'guardian-request',
  // exibição fora do site (#697, #699): os mesmos nomes da URL da página hospedada (`DISPLAY_PARAMS`)
  ...DISPLAY_PARAMS,
  // ações (#700): `navigation="app"` faz o widget só avisar (evento `galaxie:action`), sem abrir link
  'navigation',
  // controle remoto na TV (#698): `remote-control="off"` deixa setas, foco e voltar com o app
  'remote-control',
] as const;

/** Evento do clique em "Entrar" num recurso do torcedor (sobe até o documento, atravessando o Shadow DOM). */
export const FAN_SIGN_IN_EVENT = 'galaxie:fan-sign-in';

type FanTokenGetter = () => string | null | undefined | Promise<string | null | undefined>;

/** `window.galaxieSports.getFanToken`, a função da página para todos os widgets. */
function pageFanTokenGetter(): FanTokenGetter | undefined {
  const g = (globalThis as { galaxieSports?: { getFanToken?: unknown } }).galaxieSports?.getFanToken;
  return typeof g === 'function' ? (g as FanTokenGetter) : undefined;
}

/**
 * Pedido de token em voo na função da página: N elementos que montam juntos esperam a mesma resposta (#2200).
 * Só enquanto está em voo: depois de responder, o próximo pedido (renovação depois de um 401) chama de novo.
 */
let pageTokenInFlight = new WeakMap<FanTokenGetter, Promise<Awaited<ReturnType<FanTokenGetter>>>>();
let pageTokenWatching = false;

/**
 * Sessão trocada (`galaxie:fan-token-changed`, logout ou outra conta): o pedido em voo é da sessão anterior e não
 * serve para a nova. Escuta na captura para limpar antes de qualquer widget pedir de novo.
 */
function watchPageTokenChanges(): void {
  if (pageTokenWatching || typeof document === 'undefined') return;
  pageTokenWatching = true;
  document.addEventListener(
    FAN_TOKEN_CHANGED_EVENT,
    () => {
      pageTokenInFlight = new WeakMap();
    },
    true,
  );
}

export function sharedPageToken(fn: FanTokenGetter): ReturnType<FanTokenGetter> {
  watchPageTokenChanges();
  const pending = pageTokenInFlight.get(fn);
  if (pending) return pending;
  const release = () => {
    clearTimeout(timer);
    if (pageTokenInFlight.get(fn) === promise) pageTokenInFlight.delete(fn);
  };
  // getter da página que nunca responde não prende as novas tentativas: passado o prazo do widget, o próximo pedido chama de novo
  const timer = setTimeout(release, FAN_TOKEN_TIMEOUT_MS);
  const promise = Promise.resolve()
    .then(() => fn())
    .finally(release);
  pageTokenInFlight.set(fn, promise);
  return promise;
}

/** Aviso de widget indisponível no idioma do site (#2192): sem a configuração, não há o idioma salvo. */
const UNAVAILABLE: Record<WidgetLocale, string> = {
  'pt-BR': 'Galaxie Sports: widget indisponível.',
  es: 'Galaxie Sports: widget no disponible.',
  en: 'Galaxie Sports: widget unavailable.',
  fr: 'Galaxie Sports\u202f: widget indisponible.',
};

/**
 * Idioma do aviso de erro: o atributo `locale` do elemento, senão o `lang` mais próximo (o do elemento, de um
 * ancestral, inclusive fora de um shadow root, ou do `<html>`). Idioma que o widget não fala cai no inglês;
 * página sem `lang` (ou `lang=""`, "desconhecido" no HTML), no português. O atributo `locale` vai ao idioma
 * base ou ao inglês, como no desenho do widget (#2485).
 */
function inheritedLang(el: Element): string {
  // sobe também pelos shadow roots (widget dentro de um componente Lit/Stencil) até o <html>
  let node: Element | null = el;
  while (node) {
    const found: Element | null = node.closest('[lang]');
    if (found) return found.getAttribute('lang') ?? '';
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return '';
}

export function unavailableLocale(el: Element): WidgetLocale {
  // o atributo segue o mesmo critério do desenho do widget (resolveEmbed): idioma base, senão inglês (#2485)
  const own = el.getAttribute('locale')?.trim();
  if (own) return normalizeLocale(own);
  const lang = inheritedLang(el).trim().toLowerCase();
  if (!lang) return 'pt-BR';
  const base = lang.split(/[-_]/)[0];
  if (base === 'pt') return 'pt-BR';
  if (base === 'es' || base === 'en' || base === 'fr') return base;
  return 'en';
}

/** Lê e confere a resposta de `/e/<id>.json` (vem da rede: nada de confiar no formato). */
export function parseEmbedConfig(raw: unknown): EmbedConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<EmbedConfig>;
  if (typeof c.id !== 'string' || !(WIDGET_KINDS as readonly unknown[]).includes(c.kind)) return null;
  if (!c.theme || typeof c.theme !== 'object') return null;
  if (c.locale != null && typeof c.locale !== 'string') return null;
  if (typeof c.market !== 'string' || typeof c.apiBaseUrl !== 'string') return null;
  return {
    ...c,
    // locale salvo fora da lista (config antiga, valor cru) renderiza no idioma base ou em inglês, em vez de
    // derrubar o widget com "indisponível" (#2485)
    locale: normalizeLocale(c.locale),
    defaults: c.defaults && typeof c.defaults === 'object' ? c.defaults : {},
    standings: parseStandingsOptions(c.standings),
    liveList: parseLiveListOptions(c.liveList),
    options: parseWidgetOptions(c.kind as WidgetKind, c.options),
  } as EmbedConfig;
}

/** Domínio do produto: a API dele vale de qualquer origem do script. */
const PRODUCT_DOMAIN = 'galaxiesports.com';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * Sufixos onde vizinhos não são do mesmo dono: segundo nível genérico de país (`com.br`, `co.uk`) e hospedagem
 * compartilhada (`github.io`, `vercel.app`...). O domínio pai nunca pode ser um deles.
 */
const COUNTRY_SECOND_LEVEL = new Set([
  'com',
  'net',
  'org',
  'gov',
  'edu',
  'co',
  'ac',
  'or',
  'ne',
  'go',
  'mil',
  'nom',
  'art',
  'blog',
  'app',
  'dev',
  'esp',
  'tv',
]);
const SHARED_HOSTS = [
  'github.io',
  'githubusercontent.com',
  'vercel.app',
  'now.sh',
  'netlify.app',
  'pages.dev',
  'workers.dev',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'railway.app',
  'azurewebsites.net',
  'cloudfront.net',
  'amazonaws.com',
  'appspot.com',
  'web.app',
  'firebaseapp.com',
  'blogspot.com',
  'wordpress.com',
  'ngrok.io',
  'ngrok-free.app',
  'trycloudflare.com',
];
const IP_HOST = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

/**
 * O domínio pai (`platform.exemplo.com` → `exemplo.com`). null para IP, quando não sobra um domínio com ponto,
 * ou quando o pai é sufixo público ou hospedagem compartilhada (`clube.com.br` → `com.br` não vale).
 */
function parentDomain(host: string): string | null {
  if (IP_HOST.test(host)) return null;
  const labels = host.split('.');
  if (labels.length < 3) return null;
  const parent = labels.slice(1);
  if (parent.length === 2 && parent[1]!.length === 2 && COUNTRY_SECOND_LEVEL.has(parent[0]!)) return null;
  const domain = parent.join('.');
  if (SHARED_HOSTS.some((shared) => within(domain, shared))) return null;
  return domain;
}

/**
 * A base da API da configuração, se for confiável para receber a chave publicável e o token do torcedor (#2184).
 * Vale só `https:` (ou `http:` em localhost, com o script também em localhost), num destes hosts: o domínio do
 * produto, o próprio host do script ou outro host do mesmo domínio pai do script (`platform.x.com` → `api.x.com`).
 * Qualquer outra base, mesmo vinda de uma configuração adulterada no cache, é recusada.
 */
export function trustedApiBase(apiBaseUrl: string, scriptOrigin: string): string | null {
  const parse = (u: string) => {
    try {
      return u ? new URL(u) : null;
    } catch {
      return null;
    }
  };
  const api = parse(apiBaseUrl);
  if (!api) return null;
  const script = parse(scriptOrigin);
  if (api.username || api.password) return null;
  const host = api.hostname.toLowerCase();
  if (api.protocol === 'http:') {
    const local = LOCAL_HOSTS.has(host) && !!script && LOCAL_HOSTS.has(script.hostname.toLowerCase());
    return local ? apiBaseUrl : null;
  }
  if (api.protocol !== 'https:') return null;
  if (within(host, PRODUCT_DOMAIN)) return apiBaseUrl;
  if (!script) return null;
  const scriptHost = script.hostname.toLowerCase();
  if (host === scriptHost) return apiBaseUrl;
  const parent = parentDomain(scriptHost);
  return parent && within(host, parent) ? apiBaseUrl : null;
}

/** Espelha no elemento o estado de idade do torcedor (atributo `fan-status` e evento `galaxie:fan-status`). */
function FanStatusMirror({ host }: { host: HTMLElement }) {
  const fan = useFanSession();
  const status = fan.status === 'ready' ? (fan.me?.age_status ?? null) : null;
  useEffect(() => {
    if (status) host.setAttribute('fan-status', status);
    else host.removeAttribute('fan-status');
    host.dispatchEvent(
      new CustomEvent(FAN_STATUS_EVENT, { bubbles: true, composed: true, detail: { status } }),
    );
  }, [host, status]);
  // widget trocado ou indisponível: o estado do torcedor sai do elemento
  useEffect(
    () => () => {
      if (!host.hasAttribute('fan-status')) return;
      host.removeAttribute('fan-status');
      host.dispatchEvent(
        new CustomEvent(FAN_STATUS_EVENT, { bubbles: true, composed: true, detail: { status: null } }),
      );
    },
    [host],
  );
  return null;
}

/** Origem de onde o script foi carregado: é dela que sai a configuração dos widgets. */
function scriptOrigin(): string | null {
  const src = (document.currentScript as HTMLScriptElement | null)?.src;
  if (!src) return null;
  try {
    return new URL(src).origin;
  } catch {
    return null;
  }
}

/** Validade da configuração lida (igual ao `max-age` de `/e/<id>.json`). */
const CONFIG_TTL_MS = 60_000;

const HOST_CSS =
  ':host{display:block}:host([hidden]){display:none}.gs-embed-error{margin:0;font:13px/1.4 system-ui,sans-serif;opacity:.7}';

export interface DefineEmbedOptions {
  /** Origem das configurações (`/e/<id>.json`). Padrão: a do próprio script. */
  origin?: string | null;
  /** fetch da configuração e da API (testes). Padrão: o do navegador. */
  fetch?: typeof fetch;
}

/** Registra `<galaxie-widget>` (uma vez só: o script pode aparecer duas vezes na mesma página). */
export function defineGalaxieWidgetElement(options: DefineEmbedOptions = {}): void {
  if (typeof customElements === 'undefined' || customElements.get(EMBED_TAG)) return;
  const baseOrigin = options.origin ?? scriptOrigin() ?? globalThis.location?.origin ?? '';
  const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  // vários elementos com o mesmo widget na página: uma leitura da configuração por CONFIG_TTL_MS (o mesmo
  // cache da rota), para um widget salvo de novo chegar a páginas abertas há muito tempo; falha não fica
  const configs = new Map<string, { pending: Promise<EmbedConfig | null>; expiresAt: number }>();
  const screens = new Map<string, { pending: Promise<ScreenEmbedConfig | null>; expiresAt: number }>();
  const loadScreen = (id: string) => {
    const cached = screens.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.pending;
    const pending = fetchImpl(`${baseOrigin}/s/${encodeURIComponent(id)}.json`, { credentials: 'omit' })
      .then((res) => (res.ok ? res.json() : null))
      .then(parseScreenEmbedConfig)
      .then((config) => (config && trustedApiBase(config.apiBaseUrl, baseOrigin) ? config : null))
      .catch(() => null)
      .then((config) => {
        if (!config) screens.delete(id);
        return config;
      });
    screens.set(id, { pending, expiresAt: Date.now() + CONFIG_TTL_MS });
    return pending;
  };
  const loadConfig = (id: string) => {
    const cached = configs.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.pending;
    const pending = fetchImpl(`${baseOrigin}/e/${encodeURIComponent(id)}.json`, { credentials: 'omit' })
      .then((res) => (res.ok ? res.json() : null))
      .then(parseEmbedConfig)
      // a chave e o token do torcedor só vão para uma API confiável (#2184)
      .then((config) => (config && trustedApiBase(config.apiBaseUrl, baseOrigin) ? config : null))
      .catch(() => null)
      .then((config) => {
        if (!config) configs.delete(id);
        return config;
      });
    configs.set(id, { pending, expiresAt: Date.now() + CONFIG_TTL_MS });
    return pending;
  };

  class GalaxieWidgetElement extends HTMLElement {
    static observedAttributes: readonly string[] = [...EMBED_ATTRIBUTES];
    protected root: Root | null = null;
    private mount: HTMLDivElement | null = null;
    protected renderId = 0;
    private fanGetter: FanTokenGetter | undefined;
    /** O token entregue pelo atributo ou pela propriedade (o atributo fica vazio logo depois de lido, #2201). */
    private fanTokenValue: string | null = null;
    private blankingFanToken = false;

    /** Token do torcedor entregue por script (não fica no DOM). `null` sai da conta. */
    get fanToken(): string | null {
      return this.fanTokenValue;
    }
    set fanToken(token: string | null | undefined) {
      const next = typeof token === 'string' ? token.trim() || null : null;
      if (next === this.fanTokenValue) return;
      this.fanTokenValue = next;
      if (this.root) void this.update().then(() => this.refreshFanToken());
    }

    /** Função que busca um token novo do torcedor (vale mais que o atributo e que a da página). */
    get getFanToken(): FanTokenGetter | undefined {
      return this.fanGetter;
    }
    set getFanToken(fn: FanTokenGetter | undefined) {
      this.fanGetter = typeof fn === 'function' ? fn : undefined;
      if (this.root) void this.update().then(() => this.refreshFanToken());
    }

    /**
     * Confere de novo a sessão do torcedor em todos os widgets da página (depois de entrar ou sair sem
     * recarregar): dispara `galaxie:fan-token-changed` no `document`.
     */
    refreshFanToken(): void {
      document.dispatchEvent(new CustomEvent(FAN_TOKEN_CHANGED_EVENT));
    }

    /**
     * O token na hora do pedido: a função do elemento, a da página (lida agora, então `window.galaxieSports`
     * pode vir depois do embed.js) ou o atributo `fan-token`.
     */
    protected readonly currentFanToken = (): ReturnType<FanTokenGetter> => {
      if (this.fanGetter) return this.fanGetter();
      const page = pageFanTokenGetter();
      return page ? sharedPageToken(page) : this.fanTokenValue;
    };

    /** Valor posto na propriedade antes de o elemento ser definido (embed `async`) escondia o accessor. */
    private adoptEarlyProperties() {
      for (const prop of ['fanToken', 'getFanToken'] as const) {
        if (Object.prototype.hasOwnProperty.call(this, prop)) {
          const value = (this as Record<string, unknown>)[prop];
          delete (this as Record<string, unknown>)[prop];
          (this as Record<string, unknown>)[prop] = value;
        }
      }
    }

    connectedCallback() {
      this.adoptEarlyProperties();
      if (!this.mount) {
        const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = HOST_CSS;
        this.mount = document.createElement('div');
        shadow.append(style, this.mount);
      }
      this.root ??= createRoot(this.mount);
      void this.update();
    }

    disconnectedCallback() {
      // o React desmonta fora do ciclo do elemento (desmontar durante o callback gera aviso). Framework que
      // move o nó desconecta e reconecta no mesmo tick: aí a raiz fica e é reaproveitada (#2186)
      const root = this.root;
      if (!root) return;
      queueMicrotask(() => {
        if (this.isConnected || this.root !== root) return;
        this.root = null;
        root.unmount();
      });
    }

    attributeChangedCallback(name: string, _old: string | null, value: string | null) {
      if (name === 'fan-token') {
        // o token sai do DOM, mas o atributo fica vazio: tirar o atributo (removeAttribute, framework que
        // renderiza sem token) continua sendo "saiu da conta" para quem já usava assim
        if (this.blankingFanToken) {
          this.blankingFanToken = false;
          return;
        }
        if (value) {
          this.blankingFanToken = true;
          this.setAttribute('fan-token', '');
        }
        this.fanToken = value;
        return;
      }
      if (this.root) void this.update();
    }

    protected async update() {
      const id = this.getAttribute('widget')?.trim();
      const ticket = ++this.renderId;
      const config = id ? await loadConfig(id) : null;
      if (ticket !== this.renderId || !this.root) return;
      if (!config) {
        this.root.render(<p className="gs-embed-error">{UNAVAILABLE[unavailableLocale(this)]}</p>);
        return;
      }
      const overrides: EmbedOverrides = {
        locale: this.getAttribute('locale'),
        market: this.getAttribute('market'),
        eventId: this.getAttribute('event-id'),
        competitionId: this.getAttribute('competition-id'),
        teamId: this.getAttribute('team-id'),
        personId: this.getAttribute('person-id'),
        mode: this.getAttribute('mode')?.trim() || null,
        joinUrl: this.getAttribute('join-url')?.trim() || null,
      };
      const { locale, market } = resolveEmbed(config, overrides);
      this.root.render(
        this.provide(
          { apiBaseUrl: config.apiBaseUrl, theme: config.theme, locale, market, widgetId: config.id },
          <EmbeddedWidget config={config} overrides={overrides} />,
        ),
      );
    }

    /** O provider com a chave, o tema, o idioma e a sessão do torcedor deste elemento, em volta do conteúdo. */
    protected provide(
      base: {
        apiBaseUrl: string;
        theme: WidgetTheme;
        locale: WidgetLocale;
        market: string;
        /** Id do widget salvo (ou da Screen) que vai nas ações para a página. */
        widgetId: string;
      },
      children: ReactNode,
    ) {
      return (
        <GalaxieWidgetProvider
          baseUrl={base.apiBaseUrl}
          publishableKey={this.getAttribute('key')?.trim() ?? ''}
          theme={base.theme}
          locale={base.locale}
          market={base.market}
          fetch={options.fetch}
          fanToken={this.fanTokenValue}
          getFanToken={this.currentFanToken}
          display={parseWidgetDisplay((name) => this.getAttribute(name))}
          widgetId={base.widgetId}
          navigation={parseWidgetNavigation(this.getAttribute('navigation'))}
          remoteControl={this.getAttribute('remote-control') !== 'off'}
          onAction={(action) =>
            this.dispatchEvent(
              new CustomEvent(WIDGET_ACTION_EVENT, { bubbles: true, composed: true, detail: action }),
            )
          }
          guardianRequest={
            this.hasAttribute('guardian-request') && this.getAttribute('guardian-request') !== 'false'
          }
          onFanSignIn={() =>
            this.dispatchEvent(new CustomEvent(FAN_SIGN_IN_EVENT, { bubbles: true, composed: true }))
          }
        >
          <FanStatusMirror host={this} />
          {children}
        </GalaxieWidgetProvider>
      );
    }
  }

  /**
   * A Screen publicada para o jogo do `event-id` (docs/17 §6). Mesma sessão do torcedor e mesmos cuidados com a
   * chave e a base da API do widget; trocar `event-id` atualiza sem recarregar a página.
   */
  class GalaxieScreenElement extends GalaxieWidgetElement {
    static override observedAttributes: readonly string[] = [...SCREEN_ATTRIBUTES];

    private emit(name: string, detail: Record<string, unknown>) {
      this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
    }

    protected override async update() {
      const id = this.getAttribute('screen')?.trim();
      const ticket = ++this.renderId;
      const config = id ? await loadScreen(id) : null;
      if (ticket !== this.renderId || !this.root) return;
      if (!config) {
        this.root.render(<p className="gs-embed-error">{UNAVAILABLE[unavailableLocale(this)]}</p>);
        this.emit(SCREEN_ERROR_EVENT, { screen: id ?? null, reason: 'screen_unavailable' });
        return;
      }
      const ownLocale = this.getAttribute('locale');
      const ownMarket = this.getAttribute('market') ?? '';
      const locale = ownLocale?.trim() ? normalizeLocale(ownLocale.trim()) : config.screen.locale;
      const market = (/^[A-Za-z]{2}$/.test(ownMarket) ? ownMarket : config.screen.market).toUpperCase();
      const eventId = this.getAttribute('event-id')?.trim() || null;
      const competitionId = this.getAttribute('competition-id')?.trim() || null;
      const teamId = this.getAttribute('team-id')?.trim() || null;
      // Screen de jogo que abre ao tocar num jogo: carregada junto (mesma origem, mesmo cache)
      const target = config.screen.eventScreenId ? await loadScreen(config.screen.eventScreenId) : null;
      if (ticket !== this.renderId || !this.root) return;
      const eventScreen =
        target && target.screen.context === 'event'
          ? { screen: target.screen, refKinds: target.refKinds }
          : null;
      // detalhe dos eventos: o event-id de sempre e, quando houver, o campeonato ou o time do snippet
      const subject = {
        eventId,
        ...(competitionId ? { competitionId } : {}),
        ...(teamId ? { teamId } : {}),
      };
      this.root.render(
        this.provide(
          { apiBaseUrl: config.apiBaseUrl, theme: config.theme, locale, market, widgetId: config.id },
          <ScreenView
            key={`${eventId ?? ''}|${competitionId ?? ''}|${teamId ?? ''}`}
            screen={config.screen}
            eventId={eventId}
            competitionId={competitionId}
            teamId={teamId}
            refKinds={config.refKinds}
            eventScreen={eventScreen}
            onTabChange={(tab, openEventId) =>
              this.emit(SCREEN_TAB_EVENT, {
                screen: config.id,
                ...subject,
                tab,
                ...(openEventId ? { openEventId } : {}),
              })
            }
            onStatus={(status) =>
              status === 'ok'
                ? this.emit(SCREEN_READY_EVENT, { screen: config.id, version: config.version, ...subject })
                : this.emit(SCREEN_ERROR_EVENT, {
                    screen: config.id,
                    ...subject,
                    reason:
                      config.screen.context === 'event'
                        ? 'event_not_found'
                        : `${config.screen.context}_not_found`,
                  })
            }
            onNavigate={(event) =>
              this.emit(SCREEN_NAVIGATE_EVENT, { screen: config.id, ...subject, openEventId: event })
            }
          />,
        ),
      );
    }
  }

  customElements.define(EMBED_TAG, GalaxieWidgetElement);
  if (!customElements.get(SCREEN_TAG)) customElements.define(SCREEN_TAG, GalaxieScreenElement);
}
