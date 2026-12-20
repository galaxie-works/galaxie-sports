/**
 * Página hospedada de um widget (#696): `<SITE_URL>/w/<id>?key=<chave publicável>&display=tv`.
 * Só o widget salvo no Builder, em tela cheia, sem a moldura do site, para abrir numa WebView (Android TV, Google TV,
 * Fire TV, celulares), num iframe de parceiro ou no app de smart TV.
 *
 * É uma página mínima: o mesmo `/embed.js` dos portais desenha o `<galaxie-widget>` com os parâmetros da URL (os mesmos
 * nomes dos atributos: `display`, `scale`, `transparent`, `refresh`, `primary-color`, `navigation`, `event-id`...). Um
 * script curto repassa as ações do widget (`galaxie:action`, #700) ao app: `postMessage` ao pai e as pontes do Android
 * (`GalaxieBridge`), do iOS (`webkit.messageHandlers.galaxie`) e do `react-native-webview`.
 *
 * Abre em iframe de qualquer origem (cabeçalhos de `hostedPageHeaders`). A chave publicável vem na URL (`key`) e a API
 * a confere contra as origens da chave, como no site do cliente. Widget arquivado ou inexistente = 404.
 */
import { DISPLAY_PARAMS, normalizeLocale, widgetAction, type WidgetKind } from '@galaxie/widgets';

import { builderDb, getWidget } from '@/lib/builder/store';

/** Parâmetros da URL que viram atributos do `<galaxie-widget>` (o resto da URL é ignorado). */
export const HOSTED_PARAMS = [
  'key',
  'locale',
  'market',
  'event-id',
  'competition-id',
  'team-id',
  'person-id',
  'navigation',
  ...DISPLAY_PARAMS,
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Valor de atributo aceito: curto e sem controle (o atributo é escapado de todo jeito). */
const MAX_VALUE = 256;

/** Caractere de controle (abaixo do espaço): valor assim não vira atributo. */
const hasControlChar = (v: string) => [...v].some((c) => c.charCodeAt(0) < 0x20);

const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Cor de fundo da página: um hex do tema, nunca texto livre dentro do CSS. */
const safeColor = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : 'transparent');

/**
 * Repassa `galaxie:action` às pontes do app. Mesmo formato e mesma ordem de `deliverWidgetAction` de
 * `@galaxie/widgets` (o teste confere); fica inline para a página não precisar de outro script.
 */
export const BRIDGE_SCRIPT = `document.addEventListener('galaxie:action',function(e){var a=e.detail;if(!a)return;var j=JSON.stringify(a),w=window;function t(f){try{f()}catch(_){}}if(w.parent&&w.parent!==w)t(function(){w.parent.postMessage(a,'*')});if(w.GalaxieBridge&&typeof w.GalaxieBridge.postMessage==='function')t(function(){w.GalaxieBridge.postMessage(j)});var i=w.webkit&&w.webkit.messageHandlers&&w.webkit.messageHandlers.galaxie;if(i&&typeof i.postMessage==='function')t(function(){i.postMessage(a)});if(w.ReactNativeWebView&&typeof w.ReactNativeWebView.postMessage==='function')t(function(){w.ReactNativeWebView.postMessage(j)})});`;

/**
 * Avisa a altura do widget (`resized`) a cada mudança, para o app ajustar a WebView ou o iframe dentro de uma tela com
 * rolagem (#716, #717); 0 = o widget se escondeu. Mede o elemento, não a página (o `body` ocupa no mínimo a tela). Sai pelo mesmo `galaxie:action`
 * das outras ações, então vem depois do `BRIDGE_SCRIPT`. Fora da TV: lá a página ocupa a tela inteira, e a margem em `vh`
 * cresceria junto com o iframe.
 */
export function resizeScript(id: string, kind: WidgetKind): string {
  // `<` escapado: nada aqui dentro fecha o <script>
  const action = JSON.stringify(widgetAction('resized', { height: 0 }, { id, kind })).replace(
    /</g,
    '\\u003c',
  );
  return `(function(){var el=document.querySelector('galaxie-widget'),last=0;if(!el||!window.ResizeObserver)return;new window.ResizeObserver(function(){var h=Math.ceil(el.getBoundingClientRect().height);if(h===last)return;last=h;var a=${action};a.data.height=h;document.dispatchEvent(new CustomEvent('galaxie:action',{detail:a}))}).observe(el)})();`;
}

export function hostedPageHtml(input: {
  id: string;
  kind: WidgetKind;
  lang: string;
  background: string;
  params: URLSearchParams;
}): string {
  const attrs = [`widget="${escapeHtml(input.id)}"`];
  for (const name of HOSTED_PARAMS) {
    const value = input.params.get(name);
    if (value === null || value.length > MAX_VALUE || hasControlChar(value)) continue;
    attrs.push(value === '' ? name : `${name}="${escapeHtml(value)}"`);
  }
  const tv = input.params.get('display')?.trim().toLowerCase() === 'tv';
  const transparent = ['', 'true', '1'].includes(
    input.params.get('transparent')?.trim().toLowerCase() ?? 'x',
  );
  const background = transparent ? 'transparent' : safeColor(input.background);
  // TV: margem segura de 5% em cada borda (overscan, #697)
  const padding = tv ? '5vh 5vw' : '0';
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(input.lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="robots" content="noindex">',
    '<title>Galaxie Sports</title>',
    `<style>html,body{margin:0;min-height:100%;background:${background}}body{padding:${padding};box-sizing:border-box}</style>`,
    '<script src="/embed.js" async></script>',
    '</head>',
    '<body>',
    `<galaxie-widget ${attrs.join(' ')}></galaxie-widget>`,
    `<script>${BRIDGE_SCRIPT}</script>`,
    ...(tv ? [] : [`<script>${resizeScript(input.id, input.kind)}</script>`]),
    '</body>',
    '</html>',
  ].join('\n');
}

const NOT_FOUND =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Galaxie Sports</title></head><body></body></html>';

export async function GET(request: Request, ctx: RouteContext<'/w/[id]'>) {
  const raw = (await ctx.params).id;
  const id = UUID.test(raw) ? raw.toLowerCase() : null;
  const widget = id ? await getWidget(builderDb(), id) : null;
  const headers = { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' };
  if (!id || !widget || widget.archivedAt)
    return new Response(NOT_FOUND, { status: 404, headers: { ...headers, 'cache-control': 'no-store' } });
  const params = new URL(request.url).searchParams;
  const html = hostedPageHtml({
    id,
    kind: widget.kind,
    lang: normalizeLocale(params.get('locale') ?? widget.config.locale),
    background: widget.config.theme?.background,
    params,
  });
  return new Response(html, {
    headers: {
      ...headers,
      // a chave na URL é a publicável (já pública no HTML do cliente): a borda pode guardar, como o /e/<id>.json
      'cache-control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
      'referrer-policy': 'no-referrer',
    },
  });
}
