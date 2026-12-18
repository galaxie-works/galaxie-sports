'use server';

/**
 * Ações da Gamificação no painel do cliente (#917). O tenant sai sempre da sessão (`readClientContext`), nunca do
 * navegador. Configurar exige `settings.manage` (#1019) e o módulo ligado.
 */
import {
  ensureGameProgram,
  gameCountryAllowed,
  releaseProfileFreeze,
  reviewFraudSignal,
  setGameAchievementEnabled,
} from '@galaxie/db/game';
import { DEFAULT_POINTS_SCALE, countryTimeZone } from '@galaxie/game-rules';
import { revalidateRoute } from '@/lib/revalidate-route';

import { isStaffRole } from '@/lib/auth/roles';
import { gameDb } from '@/lib/client/gamification';
import { can } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { withStaffAudit } from '@/lib/client/staff';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

export interface GamificationActionResult {
  ok: boolean;
  error?: string;
}

const PATH = '/client/gamification';
const COUNTRY = /^[A-Z]{2}$/;
const ACHIEVEMENT = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

async function context() {
  const dict = getDictionary(await getRequestLocale());
  const t = dict.gamification;
  const ctx = await readClientContext();
  if (!ctx) return { t, error: dict.client.errors.forbidden } as const;
  if (!ctx.tenant) return { t, error: dict.client.errors.noTenant } as const;
  if (!can(ctx, 'settings.manage')) return { t, error: dict.client.errors.role } as const;
  // equipe Galaxie entra em toda área de qualquer cliente, com ou sem o módulo (regra do dono, 19/11, #1392)
  if (!(isStaffRole(ctx.role) || ctx.tenant.modules.includes('gamification')))
    return { t, error: t.errors.module } as const;
  const staff = isStaffRole(ctx.role);
  return {
    t,
    tenantId: ctx.tenant.id,
    staff,
    staffReason: ctx.staffReason,
    actor: staff ? `galaxie:${ctx.userId}` : `panel:${ctx.userId}`,
  } as const;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Revisão de um alerta antifraude (#934): descartar fecha; confirmar fecha e congela os Perfis do alerta no programa
 * (decisão do Wagner, 19/11). Quem revisa: o cliente com `settings.manage` ou a equipe Galaxie.
 */
export const reviewFraudSignalAction = withStaffAudit(
  'gamification.fraud.review',
  async (input: {
    signalId: string;
    decision: 'confirmed' | 'dismissed';
  }): Promise<GamificationActionResult & { frozen?: number }> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    if (!UUID.test(String(input.signalId ?? ''))) return { ok: false, error: c.t.errors.notFound };
    if (input.decision !== 'confirmed' && input.decision !== 'dismissed')
      return { ok: false, error: c.t.errors.generic };
    try {
      const r = await reviewFraudSignal(gameDb(), {
        tenantId: c.tenantId,
        signalId: input.signalId,
        decision: input.decision,
        actor: c.actor,
      });
      if (!r) return { ok: false, error: c.t.fraud.gone };
      revalidateRoute(PATH);
      return { ok: true, frozen: r.frozen.length };
    } catch (err) {
      console.error('[gamificação] revisão de alerta falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);

/** Libera um Perfil congelado pelo antifraude no programa do país. */
export const releaseFreezeAction = withStaffAudit(
  'gamification.fraud.release',
  async (input: { country: string; profileId: string }): Promise<GamificationActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    const country = String(input.country ?? '').toUpperCase();
    if (!COUNTRY.test(country) || !UUID.test(String(input.profileId ?? '')))
      return { ok: false, error: c.t.errors.notFound };
    try {
      const ok = await releaseProfileFreeze(gameDb(), {
        tenantId: c.tenantId,
        programCountry: country,
        profileId: input.profileId,
        actor: c.actor,
      });
      if (!ok) return { ok: false, error: c.t.errors.notFound };
    } catch (err) {
      console.error('[gamificação] liberar Perfil falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
    revalidateRoute(PATH);
    return { ok: true };
  },
);

/** Ativa o programa do país, com a escala de Pontos da Galaxie em vigor. */
export const activateProgramAction = withStaffAudit(
  'gamification.program.activate',
  async (input: { country: string }): Promise<GamificationActionResult> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    const country = String(input.country ?? '').toUpperCase();
    if (!COUNTRY.test(country)) return { ok: false, error: c.t.errors.country };
    try {
      // só um país-alvo do cliente vira programa (a API nunca usaria outro)
      if (!(await gameCountryAllowed(gameDb(), c.tenantId, country)))
        return { ok: false, error: c.t.errors.country };
      await ensureGameProgram(gameDb(), {
        tenantId: c.tenantId,
        programCountry: country,
        timeZone: countryTimeZone(country),
        rules: { scale: { ...DEFAULT_POINTS_SCALE } },
        changedBy: c.actor,
      });
    } catch (err) {
      console.error('[gamificação] ativar programa falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
    revalidateRoute(PATH);
    return { ok: true };
  },
);

/**
 * Liga ou desliga uma Conquista do Catálogo no programa do país. Desligar fica agendado para 30 dias depois, com
 * aviso ao torcedor (#1726); `immediate` só vale para a equipe Galaxie, com o motivo da sessão na auditoria.
 */
export const setAchievementEnabledAction = withStaffAudit(
  'gamification.achievement.toggle',
  async (input: {
    country: string;
    achievementId: string;
    enabled: boolean;
    immediate?: boolean;
  }): Promise<GamificationActionResult & { disableAt?: string | null }> => {
    const c = await context();
    if ('error' in c) return { ok: false, error: c.error };
    const country = String(input.country ?? '').toUpperCase();
    if (!COUNTRY.test(country) || !ACHIEVEMENT.test(String(input.achievementId ?? '')))
      return { ok: false, error: c.t.errors.notFound };
    const immediate = input.immediate === true;
    if (immediate && !c.staff) return { ok: false, error: c.t.errors.generic };
    try {
      const r = await setGameAchievementEnabled(gameDb(), {
        tenantId: c.tenantId,
        programCountry: country,
        achievementId: input.achievementId,
        enabled: input.enabled === true,
        changedBy: c.actor,
        ...(immediate ? { immediate: true, reason: c.staffReason ?? 'galaxie' } : {}),
      });
      if (!r) return { ok: false, error: c.t.errors.notFound };
      revalidateRoute(PATH);
      return { ok: true, disableAt: r.disableAt?.toISOString() ?? null };
    } catch (err) {
      console.error('[gamificação] ligar ou desligar Conquista falhou', err);
      return { ok: false, error: c.t.errors.generic };
    }
  },
);
