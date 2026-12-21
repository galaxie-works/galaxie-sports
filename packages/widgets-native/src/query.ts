import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { PUBLISHABLE_KEY_HEADER, apiLocale, localTimeZone, queryTimeZone } from '@galaxie/widgets/model';

/** Header do id do pacote do app, conferido pela API na chave de app (#703). */
export const APP_ID_HEADER = 'x-galaxie-app-id';

import { useGalaxieNative } from './provider.js';

/** Erro da API (status HTTP; 0 = rede). Mesmo formato do `GalaxieWidgetError` do web. */
export class GalaxieNativeError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GalaxieNativeError';
  }
}

export interface GalaxieNativeQueryState<T> {
  data: T | null;
  error: GalaxieNativeError | null;
  loading: boolean;
  retry: () => void;
}

type QueryParams = Record<string, string | number | undefined>;

/** Depois de um erro com dados na tela, tenta de novo neste intervalo (o mesmo do web). */
export const ERROR_RETRY_MS = 60_000;

/** O app está na frente? Em segundo plano (ou inativo, no iOS) o polling espera ele voltar. */
const isActive = (state: AppStateStatus | string | null | undefined) => state == null || state === 'active';

/**
 * GET na API com a chave publicável (ou no servidor do parceiro, sem chave). `refreshMs(data)` decide o próximo
 * polling (null = parar); com o app em segundo plano (`AppState`) o polling espera ele voltar à frente, como o web
 * espera a aba ficar visível.
 */
export function useGalaxieQuery<T>(
  path: string | null,
  params: QueryParams = {},
  refreshMs?: (data: T) => number | null,
): GalaxieNativeQueryState<T> {
  const { baseUrl, publishableKey, origin, appId, fetchImpl, locale, market, timeZone } = useGalaxieNative();
  const query = new URLSearchParams();
  const all: QueryParams = {
    locale: apiLocale(locale, market),
    tz: path ? queryTimeZone(path, timeZone ?? localTimeZone()) : undefined,
    ...params,
  };
  for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== '') query.set(k, String(v));
  const qs = query.toString();
  const url = path ? `${baseUrl}${path}${qs ? `?${qs}` : ''}` : null;

  const [state, setState] = useState<Omit<GalaxieNativeQueryState<T>, 'retry'>>({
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
      lastUrl.current = null;
      hasData.current = false;
      setState((s) =>
        s.data === null && s.error === null && !s.loading ? s : { data: null, error: null, loading: false },
      );
      return;
    }
    // outra chave (ou origem) com a mesma URL é outra resposta: os dados da chave anterior não ficam na tela
    const identity = `${url}|${publishableKey ?? ''}|${origin ?? ''}|${appId ?? ''}`;
    if (lastUrl.current !== identity) {
      lastUrl.current = identity;
      hasData.current = false;
      setState({ data: null, error: null, loading: true });
    } else {
      setState((s) => ({ ...s, error: null, loading: true }));
    }

    let cancelled = false;
    let waitingActive = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;

    const schedule = (ms: number | null) => {
      if (ms === null || cancelled) return;
      timer = setTimeout(() => {
        if (!isActive(AppState.currentState)) waitingActive = true;
        else void load();
      }, ms);
    };

    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await (fetchImpl ?? globalThis.fetch)(url, {
          headers: publishableKey
            ? {
                accept: 'application/json',
                [PUBLISHABLE_KEY_HEADER]: publishableKey,
                // sem página no app: a origem cadastrada na chave vai no header (no navegador, ele mesmo manda)
                ...(origin ? { origin } : {}),
                // chave de app (#703): o id do pacote no lugar da origem
                ...(appId ? { [APP_ID_HEADER]: appId } : {}),
              }
            : { accept: 'application/json' },
          signal: controller.signal,
        });
        if (!res.ok) {
          const problem = (await res.json().catch(() => null)) as { title?: string } | null;
          throw new GalaxieNativeError(res.status, problem?.title ?? `HTTP ${res.status}`);
        }
        const data = (await res.json()) as T | null;
        // 200 com `null` (proxy ou base errada) não é dado: vira erro, como no pacote web
        if (data === null) throw new GalaxieNativeError(res.status, 'invalid_response');
        if (cancelled) return;
        hasData.current = true;
        setState({ data, error: null, loading: false });
        schedule(refreshRef.current?.(data) ?? null);
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        const error =
          err instanceof GalaxieNativeError
            ? err
            : new GalaxieNativeError(0, err instanceof Error ? err.message : String(err));
        setState((s) => ({ data: s.data, error, loading: false }));
        if (hasData.current) schedule(ERROR_RETRY_MS);
      }
    };

    const sub = AppState.addEventListener('change', (next) => {
      if (isActive(next) && waitingActive) {
        waitingActive = false;
        void load();
      }
    });
    void load();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller?.abort();
      sub.remove();
    };
  }, [url, publishableKey, origin, appId, fetchImpl, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // a URL acabou de aparecer e o efeito ainda não rodou: já é carregando, e não "sem dados" (igual ao pacote web)
  const loading = state.loading || (url !== null && state.data === null && state.error === null);
  return { ...state, loading, retry };
}
