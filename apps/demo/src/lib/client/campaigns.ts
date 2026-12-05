/**
 * Campanhas e Prêmios da Gamificação no painel do cliente (#941, #945), só no servidor. O tenant vem sempre da
 * sessão. A ficha do país dá a moeda, o teto por unidade e se a classificação jurídica é obrigatória; o regulamento é
 * montado aqui com o modelo do `@galaxie/game-rules` (o mesmo texto que a publicação grava).
 */
import {
  campaignChecklist,
  campaignRegulation,
  listCampaignAwards,
  listGameCatalog,
  listGamePrograms,
  listTenantCampaigns,
  type CampaignCheckItem,
  type CampaignPolicy,
  type GameProgramView,
  type TenantCampaignView,
} from '@galaxie/db/game';
import { resolvePolicy, type CountryPolicy, type PolicyHardening } from '@galaxie/engage';
import { buildRegulation, countryTimeZone, type RegulationLocale } from '@galaxie/game-rules';

import { pool } from '@/lib/auth/db';
import { gameDb } from '@/lib/client/gamification';

export const REGULATION_LOCALES: readonly RegulationLocale[] = ['pt', 'es', 'en'];

export interface CampaignPolicyView extends CampaignPolicy {
  currency: string;
  /** false = a ficha do país esconde o valor de referência do Prêmio na vitrine do torcedor (#1884). */
  showValueToFan: boolean;
  /** A ficha do país proíbe o que a Campanha precisa (sem ficha que sirva): não dá para publicar. */
  missing: boolean;
}

/** Ficha que vale para o programa (cliente + país), já com o endurecimento do cliente. */
export async function campaignPolicy(tenantId: string, country: string): Promise<CampaignPolicyView> {
  const [policies, countries] = await Promise.all([
    pool.query<{ country: string; policy: unknown }>('select country, policy from engage.country_policy'),
    pool.query<{ country: string; primary: boolean; hardening: unknown }>(
      'select country, is_primary as primary, hardening from engage.tenant_country where tenant_id = $1',
      [tenantId],
    ),
  ]);
  const resolved = resolvePolicy(
    country,
    new Map(policies.rows.map((p) => [p.country, p.policy as CountryPolicy])),
    countries.rows.map((c) => ({
      country: c.country,
      primary: c.primary,
      hardening: (c.hardening as PolicyHardening | null) ?? null,
    })),
  );
  if (!resolved)
    return {
      currency: 'USD',
      maxValue: 0,
      legalClassificationRequired: true,
      excludedRegions: [],
      showValueToFan: true,
      missing: true,
    };
  const p = resolved.policy;
  return {
    currency: p.currency,
    maxValue: p.prizeCampaign.maxValue,
    legalClassificationRequired: p.prizeCampaign.legalClassificationRequired,
    excludedRegions: p.prizeCampaign.excludedRegions,
    showValueToFan: p.prizeCampaign.showValueToFan !== false,
    missing: false,
  };
}

/** Regulamento do modelo nos três idiomas, a partir da Campanha como está gravada. */
export function regulationTexts(input: {
  campaign: TenantCampaignView;
  organizer: string;
  sponsor: string | null;
  /** Regiões excluídas pela ficha do país, que entram no regulamento (#1730). */
  excludedRegions: readonly string[];
  achievementNames: Record<string, Partial<Record<RegulationLocale, string>>>;
}): Record<RegulationLocale, string> {
  const c = input.campaign;
  const out = {} as Record<RegulationLocale, string>;
  for (const locale of REGULATION_LOCALES) {
    const pick = (v: Partial<Record<RegulationLocale, string>>) => v[locale] ?? v.pt ?? v.es ?? v.en ?? '';
    out[locale] = buildRegulation(
      {
        organizer: input.organizer,
        title: pick(c.title),
        country: c.programCountry,
        basis: c.basis,
        period: c.period,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        currency: c.currency,
        sponsor: input.sponsor,
        legalClassification: c.legalClassification,
        excludedRegions: input.excludedRegions,
        timeZone: countryTimeZone(c.programCountry),
        prizes: c.prizes.map((p) => ({
          kind: p.kind,
          name: pick(p.name),
          unitValue: p.unitValue,
          trigger: p.trigger,
          rankFrom: p.rankFrom,
          rankTo: p.rankTo,
          level: p.level,
          achievementName: p.achievementId
            ? pick(input.achievementNames[p.achievementId] ?? {}) || p.achievementId
            : null,
          step: p.step,
          quantity: p.quantity,
        })),
      },
      locale,
    );
  }
  return out;
}

export async function sponsorsOf(tenantId: string): Promise<{ id: string; name: string }[]> {
  const r = await pool.query<{ id: string; name: string }>(
    'select id, name from engage.sponsor where tenant_id = $1 and archived_at is null order by lower(name)',
    [tenantId],
  );
  return r.rows;
}

type Dated<T> = Omit<T, 'startsAt' | 'endsAt' | 'publishedAt' | 'closedAt' | 'createdAt'> & {
  startsAt: string | null;
  endsAt: string | null;
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
};

export type CampaignRow = Dated<TenantCampaignView>;

export interface CampaignsOverview {
  programs: GameProgramView[];
  /** Quem organiza (a organização que assina, senão o nome do cliente): vai no regulamento e na declaração. */
  organizer: string;
  selected: string | null;
  policy: CampaignPolicyView | null;
  campaigns: CampaignRow[];
  sponsors: { id: string; name: string }[];
  /** Conquistas ligadas no programa, para o gatilho de Degrau. */
  achievements: { id: string; name: Partial<Record<RegulationLocale, string>>; steps: number }[];
  /** Campanha aberta no painel, com o regulamento do modelo e os vencedores. */
  open: {
    id: string;
    regulation: Record<RegulationLocale, string>;
    /** Lista de checagem da ficha do país (#1730); os itens `confirm` o organizador marca ao publicar. */
    checklist: CampaignCheckItem[];
    awards: {
      awardId: string;
      prizeId: string;
      externalAccountId: string;
      position: number | null;
      status: string;
      deliveredAt: string | null;
      createdAt: string;
    }[];
  } | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function campaignsOverview(
  tenant: { id: string; name: string; organizationName?: string | null },
  country?: string,
  campaignId?: string,
): Promise<CampaignsOverview> {
  const db = gameDb();
  const organizer = tenant.organizationName ?? tenant.name;
  const programs = await listGamePrograms(db, tenant.id);
  const active = programs.filter((p) => p.active);
  const selected =
    active.find((p) => p.country === country)?.country ??
    active.find((p) => p.primary)?.country ??
    active[0]?.country ??
    null;
  if (!selected)
    return {
      programs,
      organizer,
      selected: null,
      policy: null,
      campaigns: [],
      sponsors: [],
      achievements: [],
      open: null,
    };
  const key = { tenantId: tenant.id, programCountry: selected };
  const [policy, campaigns, sponsors, catalog] = await Promise.all([
    campaignPolicy(tenant.id, selected),
    listTenantCampaigns(db, key),
    sponsorsOf(tenant.id),
    listGameCatalog(db, key),
  ]);
  const achievements = catalog
    .filter((a) => a.enabled && a.available)
    .map((a) => ({ id: a.id, name: a.name, steps: a.thresholds.length || 1 }));
  const rows: CampaignRow[] = campaigns.map((c) => ({
    ...c,
    startsAt: iso(c.startsAt),
    endsAt: iso(c.endsAt),
    publishedAt: iso(c.publishedAt),
    closedAt: iso(c.closedAt),
    createdAt: c.createdAt.toISOString(),
  }));
  const current = campaigns.find((c) => c.id === campaignId) ?? null;
  let open: CampaignsOverview['open'] = null;
  if (current) {
    const [awards, stored] = await Promise.all([
      listCampaignAwards(db, { tenantId: tenant.id, campaignId: current.id }),
      current.status === 'draft'
        ? null
        : campaignRegulation(db, { tenantId: tenant.id, campaignId: current.id }),
    ]);
    // rascunho: prévia do modelo com a ficha de hoje; publicada: o texto gravado na publicação, que não muda
    const preview = regulationTexts({
      campaign: current,
      organizer,
      sponsor: sponsors.find((s) => s.id === current.sponsorId)?.name ?? null,
      excludedRegions: policy.excludedRegions,
      achievementNames: Object.fromEntries(achievements.map((a) => [a.id, a.name])),
    });
    open = {
      id: current.id,
      regulation: stored
        ? { pt: stored.pt ?? preview.pt, es: stored.es ?? preview.es, en: stored.en ?? preview.en }
        : preview,
      checklist: campaignChecklist(policy, current),
      awards: awards.map((w) => ({
        awardId: w.awardId,
        prizeId: w.prizeId,
        externalAccountId: w.externalAccountId,
        position: w.position,
        status: w.status,
        deliveredAt: iso(w.deliveredAt),
        createdAt: w.createdAt.toISOString(),
      })),
    };
  }
  return { programs, organizer, selected, policy, campaigns: rows, sponsors, achievements, open };
}
