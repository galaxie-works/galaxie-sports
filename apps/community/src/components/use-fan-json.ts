'use client';

import { useFanSession } from '@galaxie/widgets';
import { useCallback, useEffect, useRef, useState } from 'react';

export type FanJsonState<T> =
  { status: 'loading' } | { status: 'error'; code: number } | { status: 'ok'; data: T };

/** GET numa rota do torcedor, com o token da sessão (o widget renova e repete quando a API recusa o token). */
export function useFanJson<T>(path: string | null): [FanJsonState<T>, () => void] {
  const fan = useFanSession();
  // `fan.fetch` muda a cada render do provider: a leitura usa a última, sem refazer o efeito
  const fetchRef = useRef(fan.fetch);
  fetchRef.current = fan.fetch;
  const [state, setState] = useState<FanJsonState<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  const ready = fan.status === 'ready';
  useEffect(() => {
    if (!path || !ready) return;
    let alive = true;
    setState({ status: 'loading' });
    fetchRef
      .current(path)
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) return setState({ status: 'error', code: res.status });
        setState({ status: 'ok', data: (await res.json()) as T });
      })
      .catch(() => alive && setState({ status: 'error', code: 0 }));
    return () => {
      alive = false;
    };
  }, [path, ready, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  // sem sessão do torcedor (`none`, `expired`) ou com a API fora (`unavailable`): erro, não "carregando" para sempre
  const notReady: FanJsonState<T> =
    fan.status === 'checking'
      ? { status: 'loading' }
      : { status: 'error', code: fan.status === 'unavailable' ? 503 : 401 };
  return [ready ? state : notReady, reload];
}
