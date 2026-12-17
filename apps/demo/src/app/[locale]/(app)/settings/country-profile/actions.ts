'use server';

/**
 * Ações de Ajustes → Conformidade → Ficha por país (#954), só admin da Galaxie: gravar uma ficha (com versão e motivo) e os
 * países de um cliente. A sessão de admin é conferida de novo no servidor; as regras ficam em `@galaxie/engage`.
 */
import type { CountryPolicy, PolicyIssue, TenantCountry } from '@galaxie/engage';
import { revalidateRoute } from '@/lib/revalidate-route';

import { requireAdmin } from '@/lib/auth/admin';
import { isUuid } from '@/lib/client/tenants';
import {
  PolicyError,
  savePolicy,
  setTenantCountries,
  TENANT_COUNTRY_ISSUES,
  type TenantCountryIssue,
} from '@/lib/engage/country-policies';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';

export interface PolicyActionResult {
  ok: boolean;
  error?: string;
  issues?: PolicyIssue[];
  version?: number;
}

const PATH = '/settings/country-profile';

const isTenantIssue = (m: string): m is TenantCountryIssue =>
  (TENANT_COUNTRY_ISSUES as readonly string[]).includes(m);

async function fail(err: unknown): Promise<PolicyActionResult> {
  const T = getDictionary(await getRequestLocale()).countryPolicies;
  if (err instanceof PolicyError) {
    // os problemas vêm em código: os dos países do cliente na `message` (#2513) e os da ficha em `code`, com os
    // `params` (#2571); a tela recebe o texto no idioma de quem usa
    const issues = err.issues.map((i) =>
      i.code
        ? { ...i, message: fill(T.policyIssues[i.code], i.params ?? {}) }
        : isTenantIssue(i.message)
          ? { ...i, message: T.tenantIssues[i.message] }
          : i,
    );
    return { ok: false, error: T.errors[err.code], issues };
  }
  console.error('ajustes/ficha-por-pais: ação falhou', err);
  return { ok: false, error: T.errors.generic };
}

export async function savePolicyAction(input: {
  country: string;
  policy: CountryPolicy;
  expectedVersion: number | null;
  reason: string;
  allowLowerWriteAge: boolean;
}): Promise<PolicyActionResult> {
  const me = await requireAdmin();
  try {
    if (typeof input?.country !== 'string' || !input.policy || typeof input.policy !== 'object')
      throw new PolicyError('invalid');
    const { version } = await savePolicy({
      country: input.country,
      policy: input.policy,
      expectedVersion: typeof input.expectedVersion === 'number' ? input.expectedVersion : null,
      reason: typeof input.reason === 'string' ? input.reason.slice(0, 500) : null,
      allowLowerWriteAge: input.allowLowerWriteAge === true,
      actor: `galaxie:${me.id}`,
    });
    revalidateRoute(PATH);
    return { ok: true, version };
  } catch (err) {
    return fail(err);
  }
}

export async function setTenantCountriesAction(
  tenantId: string,
  countries: TenantCountry[],
): Promise<PolicyActionResult> {
  const me = await requireAdmin();
  try {
    if (!isUuid(tenantId) || !Array.isArray(countries) || countries.length > 60)
      throw new PolicyError('invalid');
    await setTenantCountries(
      tenantId,
      countries.map((c) => ({
        country: String(c.country),
        primary: c.primary === true,
        hardening: c.hardening && typeof c.hardening === 'object' ? c.hardening : null,
      })),
      `galaxie:${me.id}`,
    );
    revalidateRoute(PATH);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}
