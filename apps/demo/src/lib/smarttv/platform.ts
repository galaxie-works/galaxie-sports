/**
 * Adaptador de marca do app de smart TV (#710): o que muda entre Samsung (Tizen), LG (webOS) e navegador. Só sair do
 * app; as teclas de voltar de cada marca já chegam aos widgets pelo `isBackKey` (#698).
 */

interface TizenGlobal {
  application?: { getCurrentApplication?: () => { exit?: () => void } };
}
interface WebOsGlobal {
  platformBack?: () => void;
}

/** Voltar na tela inicial: fecha o app na TV; no navegador não faz nada. */
export function exitTvApp(win: Window & { tizen?: TizenGlobal; webOS?: WebOsGlobal } = window): void {
  try {
    const tizenApp = win.tizen?.application?.getCurrentApplication?.();
    if (tizenApp?.exit) {
      tizenApp.exit();
      return;
    }
    if (win.webOS?.platformBack) {
      win.webOS.platformBack();
      return;
    }
  } catch {
    // API da TV indisponível (página aberta fora do pacote): segue no navegador
  }
}
