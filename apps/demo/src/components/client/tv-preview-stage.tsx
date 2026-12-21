'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

const TV_WIDTH = 1920;
const TV_HEIGHT = 1080;

/**
 * Prévia do modo TV no Builder (#697): uma tela Full HD (1920 × 1080) reduzida à largura do painel, com a margem
 * segura de 5% em cada borda. O widget dentro dela usa `display=tv` (letra, espaço e páginas da TV).
 */
export function TvPreviewStage({ background, children }: { background: string; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / TV_WIDTH || 0.25);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={outer}
      data-testid="tv-preview"
      className="relative w-full overflow-hidden rounded-lg border"
      style={{ aspectRatio: `${TV_WIDTH} / ${TV_HEIGHT}`, background }}
    >
      <div
        className="absolute top-0 left-0 overflow-hidden"
        style={{
          width: TV_WIDTH,
          height: TV_HEIGHT,
          padding: `${TV_HEIGHT * 0.05}px ${TV_WIDTH * 0.05}px`,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        {children}
      </div>
    </div>
  );
}
