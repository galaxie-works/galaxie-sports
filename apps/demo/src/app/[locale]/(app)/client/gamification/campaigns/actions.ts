'use server';

/**
 * Ações de Campanhas e Prêmios no painel do cliente (#941, #945). O tenant sai sempre da sessão, nunca do navegador.
 * Tudo é conferido de novo aqui e no banco: a ficha do país (teto por unidade e classificação jurídica) vem do
 * servidor, e o regulamento publicado é gerado aqui pelo modelo, nunca recebido do navegador.
 */
import {
  CAMPAIGN_CHECKS,
  addPrizeCodes,
  cancelCampaign,
  classifyCampaign,
  createCampaign,
  listCampaignAwards,
  listGameCatalog,
  markPrizeDelivered,
  publishCampaign,
  removePrize,
  savePrize,
  type CampaignError,
  type PrizeInput,
} from '@galaxie/db/game';
import { countryTimeZone, PREDICTION_SPORTS } from '@galaxie/game-rules';
import { revalidateRoute } from '@/lib/revalidate-route';

import { pool } from '@/lib/auth/db';
import { isStaffRole } from '@/lib/auth/roles';
import { campaignLeagues, campaignPolicy, regulationTexts, sponsorsOf } from '@/lib/client/campaigns';
import { gameDb } from '@/lib/client/gamification';
import { can } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { withStaffAudit } from '@/lib/client/staff';
import { webhookSecrets } from '@/lib/client/webhooks';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

export interface CampaignActionResult {
  ok: boolean;
  error?: string;
}

const PATH = '/client/gamification/campaigns';
const COUNTRY = /^[A-Z]{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALES = ['pt', 'es', 'en'] as const;

async function context() {
  const dict = getDictionary(await getRequestLocale());
  const t = dict.campaigns;
  const ctx = await readClientContext();
  if (!ctx) return { t, error: dict.client.errors.forbidden } as const;
  if (!ctx.tenant) return { t, error: dict.client.errors.noTenant } as const;
  if (!can(ctx, 'settings.manage')) return { t, error: dict.client.errors.role } as const;
  // equipe Galaxie entra em toda área de qualquer cliente, com ou sem o módulo (regra do dono, 19/11, #1392)
  if (!(isStaffRole(ctx.role) || ctx.tenant.modules.includes('gamification')))
    return { t, error: t.errors.module } as const;
  return {
    t,
    tenant: ctx.tenant,
    tenantId: ctx.tenant.id,
    actor: isStaffRole(ctx.role) ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`,
  } as const;
}

type Ctx = Exclude<Awaited<ReturnType<typeof context>>, { error: string }>;

function failure(c: Ctx, code: CampaignError): CampaignActionResult {
  return { ok: false, error: c.t.errors[code] ?? c.t.errors.generic };
}

/** País do programa da Campanha, lido do banco com o tenant da sessão. */
async function campaignCountry(tenantId: string, campaignId: string): Promise<string | null> {
  const r = await pool.query<{ program_country: string }>(
    'select program_country from game.campaign where tenant_id = $1 and id = $2',
    [tenantId, campaignId],
  );
  return r.rows[0]?.program_country ?? null;
}

/** Texto por idioma vindo do formulário: só pt, es e en, aparados; idioma vazio fica de fora. */
function i18n(v: unknown): Partial<Record<(typeof LOCALES)[number], string>> {
  const out: Partial<Record<(typeof LOCALES)[number], string>> = {};
  if (!v || typeof v !== 'object') return out;
  for (const l of LOCALES) {
    const s = (v as Record<string, unknown>)[l];
    if (typeof s === 'string' && s.trim()) out[l] = s.trim();
  }
  return out;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Diferença do fuso para o UTC no instante (ms). */
function zoneOffset(at: number, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(at))
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - at;
}

/** Meia-noite do dia `AAAA-MM-DD` (mais `plusDays`) no fuso, como instante. */
function zonedDayStart(v: unknown, timeZone: string, plusDays: number): Date | null {
  const m = typeof v === 'string' ? YMD.exec(v) : null;
  if (!m) return null;
  // dia que não existe (31/02) não vira 03/03 em silêncio
  const day = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  if (day.getUTCFullYear() !== +m[1]! || day.getUTCMonth() !== +m[2]! - 1 || day.getUTCDate() !== +m[3]!)
    return null;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + plusDays);
  // duas passadas acertam a virada de horário de verão
  let at = guess - zoneOffset(guess, timeZone);
  at = guess - zoneOffset(at, timeZone);
  return new Date(at);
}

function readCountry(v: unknown): string | null {
  const s = String(v ?? '').toUpperCase();
  return COUNTRY.test(s) ? s : null;
}

/** Cria a Campanha em rascunho no programa do país. A moeda vem da ficha do país. */
export const createCampaignAction = withStaffAudit(
  'gamification.campaign.create',
  async (input: {
    country: string;
    basis: 'ranking_month' | 'ranking_year' | 'achievements';
    period?: string;
    startsAt?: string;
    endsAt?: string;
    title: Record<string, string>;
    description?: Record<string, string>;
    sponsorId?: string;
    /** Liga da Campanha de Ranking (#1962); vazio = Ranking do programa inteiro. */
    competitionId?: string;
  }): Promise<CampaignActionResult & { id?: string }> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    const country = readCountry(input.country);
    if (!country) return { ok: false, error: c.t.errors.program_not_found };
    if (!['ranking_month', 'ranking_year', 'achievements'].includes(input.basis))
      return { ok: false, error: c.t.errors.generic };
    const sponsorId = input.sponsorId ? String(input.sponsorId) : null;
    if (sponsorId && !UUID.test(sponsorId)) return failure(c, 'invalid_sponsor');
    const competitionId =
      input.basis !== 'achievements' && input.competitionId ? String(input.competitionId) : null;
    if (competitionId && !UUID.test(competitionId)) return failure(c, 'invalid_competition');
    const tz = countryTimeZone(country);
    try {
      const policy = await campaignPolicy(c.tenantId, country);
      // sem ficha que sirva, a moeda ficaria errada para sempre: nem cria o rascunho
      if (policy.missing) return { ok: false, error: c.t.errors.noPolicy };
      const r = await createCampaign(gameDb(), {
        tenantId: c.tenantId,
        programCountry: country,
        basis: input.basis,
        period: input.basis === 'achievements' ? null : String(input.period ?? ''),
        // datas do calendário no fuso do país do programa: começo do primeiro dia e fim do último
        startsAt: input.basis === 'achievements' ? zonedDayStart(input.startsAt, tz, 0) : null,
        endsAt: input.basis === 'achievements' ? zonedDayStart(input.endsAt, tz, 1) : null,
        title: i18n(input.title),
        description: i18n(input.description),
        currency: policy.currency,
        sponsorId,
        competitionId,
        predictionSports: PREDICTION_SPORTS,
        actor: c.actor,
      });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true, id: r.id };
    } catch (err) {
      console.error('[campanhas] criar falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

/** Acrescenta ou troca um Prêmio do rascunho (o teto por unidade vem da ficha do país). */
export const savePrizeAction = withStaffAudit(
  'gamification.prize.save',
  async (input: {
    campaignId: string;
    prizeId?: string;
    prize: {
      kind: string;
      name: Record<string, string>;
      unitValue?: string | number | null;
      trigger: string;
      rankFrom?: string | number | null;
      rankTo?: string | number | null;
      level?: string | number | null;
      achievementId?: string | null;
      step?: string | number | null;
      quantity?: string | number | null;
    };
  }): Promise<CampaignActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.campaignId ?? ''))) return failure(c, 'campaign_not_found');
    if (input.prizeId && !UUID.test(String(input.prizeId))) return failure(c, 'prize_not_found');
    const p = input.prize ?? ({} as never);
    const prize: PrizeInput = {
      kind: String(p.kind) as PrizeInput['kind'],
      name: i18n(p.name),
      unitValue: num(p.unitValue),
      trigger: String(p.trigger) as PrizeInput['trigger'],
      rankFrom: num(p.rankFrom),
      rankTo: num(p.rankTo),
      level: num(p.level),
      achievementId: p.achievementId ? String(p.achievementId) : null,
      step: num(p.step),
      quantity: num(p.quantity),
    };
    if (prize.kind === 'badge') prize.unitValue = null;
    try {
      const db = gameDb();
      // o país é o da Campanha gravada, nunca o do navegador (teto e Conquistas são do programa dela)
      const country = await campaignCountry(c.tenantId, input.campaignId);
      if (!country) return failure(c, 'campaign_not_found');
      if (prize.trigger === 'achievement_step') {
        // só uma Conquista ligada no programa serve de gatilho
        const catalog = await listGameCatalog(db, { tenantId: c.tenantId, programCountry: country });
        const a = catalog.find((x) => x.id === prize.achievementId && x.enabled && x.available);
        if (!a || (prize.step ?? 0) > Math.max(1, a.thresholds.length)) return failure(c, 'invalid_prize');
      }
      const policy = await campaignPolicy(c.tenantId, country);
      const r = await savePrize(db, {
        tenantId: c.tenantId,
        campaignId: input.campaignId,
        prizeId: input.prizeId,
        prize,
        policy,
      });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      console.error('[campanhas] salvar Prêmio falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

export const removePrizeAction = withStaffAudit(
  'gamification.prize.remove',
  async (input: { campaignId: string; prizeId: string }): Promise<CampaignActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.campaignId ?? '')) || !UUID.test(String(input.prizeId ?? '')))
      return failure(c, 'prize_not_found');
    try {
      const r = await removePrize(gameDb(), {
        tenantId: c.tenantId,
        campaignId: input.campaignId,
        prizeId: input.prizeId,
      });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      console.error('[campanhas] tirar Prêmio falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

/**
 * Carrega códigos (um por linha) num Prêmio de cupom ou ingresso. Cifra com a mesma KEK dos webhooks. Os códigos vão no
 * segundo argumento: o registro da equipe copia só o primeiro, e código de prêmio nunca fica em texto puro.
 */
export const addPrizeCodesAction = withStaffAudit(
  'gamification.prize.codes',
  async (input: { prizeId: string }, raw: string): Promise<CampaignActionResult & { added?: number }> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.prizeId ?? ''))) return failure(c, 'prize_not_found');
    const box = webhookSecrets();
    if (!box) return { ok: false, error: c.t.errors.noKek };
    const codes = String(raw ?? '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const r = await addPrizeCodes(gameDb(), box, { tenantId: c.tenantId, prizeId: input.prizeId, codes });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true, added: r.added };
    } catch (err) {
      console.error('[campanhas] carregar códigos falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

/** Passo jurídico: a classificação marcada pelo cliente e a declaração de que ele organiza a Campanha. */
export const classifyCampaignAction = withStaffAudit(
  'gamification.campaign.classify',
  async (input: {
    campaignId: string;
    legalClassification: string;
    organizerAccepted: boolean;
  }): Promise<CampaignActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.campaignId ?? ''))) return failure(c, 'campaign_not_found');
    try {
      const r = await classifyCampaign(gameDb(), {
        tenantId: c.tenantId,
        campaignId: input.campaignId,
        legalClassification: String(input.legalClassification ?? ''),
        organizerAccepted: input.organizerAccepted === true,
        actor: c.actor,
      });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      console.error('[campanhas] classificar falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

/** Publica: o regulamento é gerado aqui pelo modelo, a partir da Campanha gravada, nos três idiomas. */
export const publishCampaignAction = withStaffAudit(
  'gamification.campaign.publish',
  async (input: { campaignId: string; confirmed?: string[] }): Promise<CampaignActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.campaignId ?? ''))) return failure(c, 'campaign_not_found');
    const confirmed = Array.isArray(input.confirmed)
      ? input.confirmed.filter((k): k is string => (CAMPAIGN_CHECKS as readonly unknown[]).includes(k))
      : [];
    try {
      const db = gameDb();
      const country = await campaignCountry(c.tenantId, input.campaignId);
      if (!country) return failure(c, 'campaign_not_found');
      const key = { tenantId: c.tenantId, programCountry: country };
      const [policy, sponsors, catalog, leagues] = await Promise.all([
        campaignPolicy(c.tenantId, country),
        sponsorsOf(c.tenantId),
        listGameCatalog(db, key),
        campaignLeagues(c.tenantId),
      ]);
      if (policy.missing) return { ok: false, error: c.t.errors.noPolicy };
      const achievementNames = Object.fromEntries(catalog.map((a) => [a.id, a.name]));
      // o texto sai da Campanha e dos Prêmios travados na transação da publicação, não de uma leitura anterior
      const r = await publishCampaign(db, {
        tenantId: c.tenantId,
        campaignId: input.campaignId,
        actor: c.actor,
        policy,
        confirmed,
        regulation: (campaign) => {
          const league = leagues.find((x) => x.id === campaign.competitionId)?.names ?? null;
          // Campanha com liga sem o nome dela sairia com o regulamento do Ranking geral: não publica (#1962)
          if (campaign.competitionId && !league) return {};
          return regulationTexts({
            campaign,
            organizer: c.tenant.organizationName ?? c.tenant.name,
            sponsor: sponsors.find((s) => s.id === campaign.sponsorId)?.name ?? null,
            league,
            excludedRegions: policy.excludedRegions,
            achievementNames,
          });
        },
      });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      console.error('[campanhas] publicar falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

export const cancelCampaignAction = withStaffAudit(
  'gamification.campaign.cancel',
  async (input: { campaignId: string }): Promise<CampaignActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.campaignId ?? ''))) return failure(c, 'campaign_not_found');
    try {
      const r = await cancelCampaign(gameDb(), { tenantId: c.tenantId, campaignId: input.campaignId });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      console.error('[campanhas] cancelar falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

export const markPrizeDeliveredAction = withStaffAudit(
  'gamification.prize.delivered',
  async (input: { awardId: string }): Promise<CampaignActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.awardId ?? ''))) return failure(c, 'prize_not_found');
    try {
      const r = await markPrizeDelivered(gameDb(), {
        tenantId: c.tenantId,
        awardId: input.awardId,
        actor: c.actor,
      });
      if (!r.ok) return failure(c, r.error);
      revalidateRoute(PATH);
      return { ok: true };
    } catch (err) {
      console.error('[campanhas] marcar entregue falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // aspas sempre; fórmula no começo vira texto (injeção de CSV na planilha)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Vencedores em CSV: o id da Conta do cliente, nunca dado pessoal. */
export const exportAwardsAction = withStaffAudit(
  'gamification.prize.export',
  async (input: { campaignId: string }): Promise<CampaignActionResult & { csv?: string }> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.campaignId ?? ''))) return failure(c, 'campaign_not_found');
    try {
      const rows = await listCampaignAwards(gameDb(), { tenantId: c.tenantId, campaignId: input.campaignId });
      const header = [
        'award_id',
        'prize_id',
        'external_account_id',
        'position',
        'status',
        'delivered_at',
        'created_at',
      ];
      const lines = rows.map((r) =>
        [
          r.awardId,
          r.prizeId,
          r.externalAccountId,
          r.position,
          r.status,
          r.deliveredAt?.toISOString() ?? '',
          r.createdAt.toISOString(),
        ]
          .map(csvCell)
          .join(','),
      );
      return { ok: true, csv: [header.join(','), ...lines].join('\r\n') + '\r\n' };
    } catch (err) {
      console.error('[campanhas] exportar falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);
