/**
 * Adaptador de marca do app de smart TV (#710): o que muda entre Samsung (Tizen), LG (webOS) e navegador. Só sair do
 * app; as teclas de voltar de cada marca já chegam aos widgets pelo `isBackKey` (#698).
 */

import { deliverWidgetAction, widgetAction, type WidgetAction } from '@galaxie/widgets';

interface TizenGlobal {
  application?: { getCurrentApplication?: () => { exit?: () => void } };
}
interface WebOsGlobal {
  platformBack?: () => void;
}
/** Objetos nativos do webOS: existem na página mesmo sem a biblioteca webOSTV.js (caso do app hospedado). */
interface WebOsNative {
  webOSSystem?: WebOsGlobal;
  PalmSystem?: WebOsGlobal;
}
interface HostBridges {
  /** WebView do React Native (Android TV, Fire TV, Vega): o app que hospeda a página fecha. */
  ReactNativeWebView?: { postMessage: (message: string) => void };
  /** Ponte do app nativo (Android `addJavascriptInterface`), a mesma das ações dos widgets. */
  GalaxieBridge?: { postMessage: (message: string) => void };
}

/**
 * Mensagem que pede ao app que hospeda a página (WebView) para fechar: a ação `back` no mesmo envelope dos widgets
 * (Voltar na tela inicial; o app decide se fecha ou volta à tela dele).
 */
export const EXIT_MESSAGE = JSON.stringify(widgetAction('back', {}, { id: 'smarttv' }));

/**
 * Voltar na tela inicial: fecha o app na TV (Tizen, webOS) ou pede ao app que hospeda a página num WebView para fechar;
 * no navegador não faz nada.
 */
export function exitTvApp(
  win: Window & { tizen?: TizenGlobal; webOS?: WebOsGlobal } & WebOsNative & HostBridges = window,
): void {
  try {
    const tizenApp = win.tizen?.application?.getCurrentApplication?.();
    if (tizenApp?.exit) {
      tizenApp.exit();
      return;
    }
    // LG: a webOSTV.js não é carregada pela página hospedada; os objetos nativos fazem o mesmo (conferido no simulador)
    const webOs = [win.webOS, win.webOSSystem, win.PalmSystem].find(
      (o) => typeof o?.platformBack === 'function',
    );
    if (webOs?.platformBack) {
      webOs.platformBack();
      return;
    }
    // WebView: cada ponte que existir (Android, iOS, React Native), a mesma entrega das ações dos widgets
    deliverWidgetAction(JSON.parse(EXIT_MESSAGE) as WidgetAction, win);
  } catch {
    // API da TV indisponível (página aberta fora do pacote): segue no navegador
  }
}
