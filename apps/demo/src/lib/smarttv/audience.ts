/** Audiência das competições por país (config/geo), para a ordem da tela Campeonatos. Só no servidor. */
import { loadGeoConfig } from '@galaxie/geo';

import type { Audience } from './catalog';

let geo: ReturnType<typeof loadGeoConfig> | undefined;

export function marketAudiences(markets: readonly string[]): Record<string, Audience> {
  geo ??= loadGeoConfig();
  const { audience } = geo;
  return Object.fromEntries(
    markets.map((m) => [
      m,
      Object.fromEntries(audience.entries(m).map((e) => [`${e.sport}|${e.slug}`, e.points])),
    ]),
  );
}
