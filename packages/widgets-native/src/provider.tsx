import { createContext, useContext, useMemo, type ReactNode } from 'react';

import {
  DEFAULT_THEMES,
  normalizeLocale,
  textsFor,
  type WidgetLocale,
  type WidgetTexts,
  type WidgetTheme,
} from '@galaxie/widgets/model';

import { nativeTheme, type NativePreset, type NativeTheme } from './theme.js';

export interface GalaxieNativeProviderProps {
  /**
   * Base da API: o servidor do app do parceiro (que injeta a chave secreta) ou a API pública da Galaxie com a chave
   * publicável. Nunca a chave secreta dentro do app.
   */
  baseUrl: string;
  /** Chave publicável (header `x-galaxie-publishable-key`); vazia quando `baseUrl` é o servidor do parceiro. */
  publishableKey?: string | undefined;
  /**
   * Origem cadastrada na chave publicável (ex.: `https://app.clube.com`). O app não tem página, então não há `Origin`
   * nem `Referer`: com a chave publicável, o widget manda esta origem no header `Origin`, e a API a confere com a
   * lista da chave. Sem ela, a API recusa a chave (403 `ORIGIN_NOT_ALLOWED`).
   */
  origin?: string | undefined;
  /** Tema do Builder; padrão: o escuro. */
  theme?: WidgetTheme | undefined;
  /** `phone` (padrão) ou `tv`: letra, espaços e foco para o controle remoto. */
  preset?: NativePreset | undefined;
  locale?: WidgetLocale | undefined;
  /** País ISO2: variante do espanhol e onde assistir. */
  market?: string | undefined;
  /** Fuso IANA das datas; padrão: o do aparelho. */
  timeZone?: string | undefined;
  /** fetch alternativo (testes, dados de exemplo). */
  fetch?: typeof fetch | undefined;
  children?: ReactNode;
}

export interface GalaxieNativeContextValue {
  baseUrl: string;
  publishableKey: string | undefined;
  origin: string | undefined;
  fetchImpl: typeof fetch | undefined;
  locale: WidgetLocale;
  market: string | undefined;
  timeZone: string | undefined;
  texts: WidgetTexts;
  theme: NativeTheme;
}

const Ctx = createContext<GalaxieNativeContextValue | null>(null);

/** Configuração comum dos widgets: base da API, chave publicável, tema, preset, idioma e fuso. */
export function GalaxieNativeProvider({
  baseUrl,
  publishableKey,
  origin,
  theme = DEFAULT_THEMES.dark,
  preset = 'phone',
  locale = 'pt-BR',
  market,
  timeZone,
  fetch: fetchImpl,
  children,
}: GalaxieNativeProviderProps) {
  const value = useMemo<GalaxieNativeContextValue>(
    () => ({
      baseUrl: baseUrl.replace(/\/+$/, ''),
      publishableKey: publishableKey || undefined,
      origin: origin || undefined,
      fetchImpl,
      locale: normalizeLocale(locale),
      market,
      timeZone,
      texts: textsFor(locale),
      theme: nativeTheme(theme, preset),
    }),
    [baseUrl, publishableKey, origin, fetchImpl, locale, market, timeZone, theme, preset],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGalaxieNative(): GalaxieNativeContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('Os widgets da Galaxie precisam ficar dentro de <GalaxieNativeProvider>.');
  return ctx;
}
