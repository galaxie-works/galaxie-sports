/**
 * Competições que a marca alcança pela cobertura de dados (#1763, fase 4), para o Builder mostrar só o que ela pode
 * publicar. A demo fala com a API pela chave da Galaxie, que vê tudo: o recorte é refeito aqui com a mesma regra da
 * API (`coversCompetition`), a partir dos direitos da marca, de `core.competition` e do `config/geo`.
 */
import {
  coversCompetition,
  entitlements,
  type CoverageScope,
  type InternationalScope,
} from '@galaxie/billing';
import { loadGeoConfig, type GeoConfig } from '@galaxie/geo';
import { sql } from 'drizzle-orm';

import { builderDb } from '@/lib/builder/store';
import { catalog } from '@/lib/client/entitlements';

const TTL_MS = 10 * 60_000;
let geo: GeoConfig | null = null;
let facts: {
  at: number;
  rows: Promise<{ id: string; sport: string; slug: string; country_code: string | null }[]>;
} | null = null;

function competitions() {
  if (facts && Date.now() - facts.at < TTL_MS) return facts.rows;
  const rows = builderDb().execute<{ id: string; sport: string; slug: string; country_code: string | null }>(
    sql`select id, sport, slug, country_code from core.competition`,
  ) as unknown as Promise<{ id: string; sport: string; slug: string; country_code: string | null }[]>;
  rows.catch(() => {
    if (facts?.rows === rows) facts = null;
  });
  facts = { at: Date.now(), rows };
  return rows;
}

/** Ids das competições cobertas pela marca; null = todas (sem cobertura definida ou plano que cobre tudo). */
export async function coveredCompetitionIds(tenantId: string): Promise<string[] | null> {
  const c = catalog();
  const ent = await entitlements({ db: builderDb(), catalog: c }, tenantId);
  const scope: CoverageScope | null = ent?.coverage ?? null;
  if (!scope || scope.all) return null;
  geo ??= loadGeoConfig();
  const g = geo;
  const confederationOf = (code: string) => g.country(code)?.confederation ?? null;
  return (await competitions())
    .filter((r) => {
      const entry = g.scopeEntries(r.sport).find((e) => e.slug === r.slug);
      return coversCompetition(
        c,
        scope,
        {
          sport: r.sport,
          slug: r.slug,
          countryCode: r.country_code,
          scope: (entry?.scope as InternationalScope | undefined) ?? null,
          confederations: entry?.confederations ?? [],
          countries: entry?.countries ?? [],
        },
        confederationOf,
      );
    })
    .map((r) => r.id);
}
