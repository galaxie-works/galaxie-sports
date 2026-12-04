/**
 * A marca escolhe os países do pacote de país (#1763, fase 3): quantos o plano inclui mais os comprados
 * (`coverage_extra_countries`). A primeira escolha define a cobertura da marca (`api.tenant.coverage` deixa de ser
 * null). Tirar um país vale uma vez por ciclo: nenhum sai se algum foi escolhido há menos de `cycleDays` (o
 * `created_at` da linha conta a troca), então tirar e pôr em duas gravações também é uma troca só.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from '@galaxie/db/client';
import { tenant, tenantCoverageCountry } from '@galaxie/db/schema';
import type { Catalog } from '../catalog/catalog.js';
import { countryPackage } from './coverage.js';

export type ChooseCountriesErrorCode =
  'no_country_package' | 'too_many' | 'invalid_code' | 'one_swap_per_cycle' | 'empty';

export class ChooseCountriesError extends Error {
  constructor(
    readonly code: ChooseCountriesErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ChooseCountriesError';
  }
}

const CODE_RE = /^[A-Z]{2}(-[A-Z]{3})?$/;

/** Quantos países a marca pode escolher: o que o plano inclui mais os comprados. Null = o plano cobre tudo. */
export function allowedCountries(
  catalog: Pick<Catalog, 'plans'>,
  plan: string,
  extraCountries: number,
): number | null {
  const c = catalog.plans[plan]?.coverage;
  if (!c || c.all) return null;
  return c.countries + Math.max(0, extraCountries);
}

export async function chooseCoverageCountries(
  db: Database,
  catalog: Pick<Catalog, 'plans' | 'coverage'>,
  input: {
    tenantId: string;
    countries: readonly string[];
    chosenBy: string;
    now?: Date;
    /** Tamanho do ciclo para a regra da troca (30 no mensal, 365 no anual). */
    cycleDays?: number;
  },
): Promise<{ countries: string[]; added: string[]; removed: string[] }> {
  const cp = countryPackage(catalog);
  if (!cp) throw new ChooseCountriesError('no_country_package', 'O catálogo não tem pacote de país.');
  const sport = cp[1].sport;
  const now = input.now ?? new Date();
  const wanted = [...new Set(input.countries.map((c) => c.trim().toUpperCase()))].sort();
  const bad = wanted.find((c) => !CODE_RE.test(c));
  if (bad) throw new ChooseCountriesError('invalid_code', `Código de país inválido: ${bad}.`);

  return db.transaction(async (tx) => {
    const [t] = await tx
      .select({ plan: tenant.plan, extra: tenant.coverageExtraCountries, coverage: tenant.coverage })
      .from(tenant)
      .where(eq(tenant.id, input.tenantId))
      .for('update');
    if (!t) throw new Error(`tenant ${input.tenantId} não existe`);
    // lista vazia para quem vê tudo ligaria o recorte sem país nenhum e cortaria as ligas
    if (!wanted.length && t.coverage === null)
      throw new ChooseCountriesError('empty', 'Escolha ao menos um país para ligar a cobertura.');
    const allowed = allowedCountries(catalog, t.plan, t.extra);
    if (allowed !== null && wanted.length > allowed)
      throw new ChooseCountriesError(
        'too_many',
        `O plano cobre ${allowed} país(es); foram escolhidos ${wanted.length}.`,
      );

    const current = await tx
      .select({ code: tenantCoverageCountry.countryCode, createdAt: tenantCoverageCountry.createdAt })
      .from(tenantCoverageCountry)
      .where(and(eq(tenantCoverageCountry.tenantId, input.tenantId), eq(tenantCoverageCountry.sport, sport)));
    const have = new Set(current.map((r) => r.code));
    const added = wanted.filter((c) => !have.has(c));
    const removed = [...have].filter((c) => !wanted.includes(c)).sort();

    // tirar um país vale uma vez por ciclo: só sai país escolhido há mais de um ciclo. Pôr numa vaga livre não conta,
    // e a vaga aberta agora só se reabre no ciclo seguinte (o país novo fica com a data de hoje)
    if (removed.length) {
      const cycleMs = (input.cycleDays ?? 30) * 86_400_000;
      const recent = current.some((r) => now.getTime() - r.createdAt.getTime() < cycleMs);
      if (recent)
        throw new ChooseCountriesError('one_swap_per_cycle', 'O país da cobertura troca uma vez por ciclo.');
    }

    if (removed.length)
      await tx
        .delete(tenantCoverageCountry)
        .where(
          and(
            eq(tenantCoverageCountry.tenantId, input.tenantId),
            eq(tenantCoverageCountry.sport, sport),
            inArray(tenantCoverageCountry.countryCode, removed),
          ),
        );
    if (added.length)
      await tx.insert(tenantCoverageCountry).values(
        added.map((countryCode) => ({
          tenantId: input.tenantId,
          sport,
          countryCode,
          chosenBy: input.chosenBy,
          createdAt: now,
        })),
      );
    // a primeira escolha liga a cobertura da marca
    await tx
      .update(tenant)
      .set({ coverage: [], updatedAt: now })
      .where(and(eq(tenant.id, input.tenantId), isNull(tenant.coverage)));
    return { countries: wanted, added, removed };
  });
}
