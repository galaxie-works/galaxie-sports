'use server';

/**
 * Ações de Ajustes → Correções de jogos (só admin, #1690): corrigir o status ou o placar de um jogo e desfazer uma
 * correção. A correção vale na hora e a reingestão do fornecedor não a desfaz (#1372); o autor vem da sessão e o
 * motivo é obrigatório. Desfazer grava uma linha nova: o histórico fica.
 */
import {
  createEventOverride,
  EventOverrideError,
  revokeEventOverride,
} from '@galaxie/core-writer/event-overrides';
import { revalidatePath } from 'next/cache';

import { requireAdmin } from '@/lib/auth/admin';
import {
  CORRECTION_REASON_MAX,
  isCorrectionField,
  isCorrectionScore,
  isCorrectionStatus,
} from '@/lib/event-overrides/types';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { lineupDb } from '@/lib/lineup/store';

export interface CorrectionActionResult {
  ok: boolean;
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function texts() {
  return getDictionary(await getRequestLocale()).eventCorrections.errors;
}

const cleanReason = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, CORRECTION_REASON_MAX) : '');

export async function createCorrection(input: {
  eventId: string;
  field: string;
  value: unknown;
  reason: string;
}): Promise<CorrectionActionResult> {
  const me = await requireAdmin();
  const t = await texts();
  const { eventId, field, value } = input ?? {};
  const reason = cleanReason(input?.reason);
  if (typeof eventId !== 'string' || !UUID.test(eventId)) return { ok: false, error: t.notFound };
  if (!isCorrectionField(field)) return { ok: false, error: t.invalid };
  if (field === 'status' ? !isCorrectionStatus(value) : !isCorrectionScore(value))
    return { ok: false, error: field === 'status' ? t.invalidStatus : t.invalidScore };
  if (!reason) return { ok: false, error: t.reason };
  try {
    await createEventOverride(lineupDb(), {
      eventId,
      field,
      value,
      reason,
      createdBy: me.email,
    });
  } catch (err) {
    if (err instanceof EventOverrideError)
      return { ok: false, error: err.code === 'not_found' ? t.notFound : t.invalid };
    console.error('[ajustes] falha ao gravar a correção do jogo', err);
    return { ok: false, error: t.generic };
  }
  revalidatePath('/settings/corrections');
  return { ok: true };
}

export async function revokeCorrection(input: {
  overrideId: string;
  reason: string;
}): Promise<CorrectionActionResult> {
  const me = await requireAdmin();
  const t = await texts();
  const overrideId = input?.overrideId;
  const reason = cleanReason(input?.reason);
  if (typeof overrideId !== 'string' || !UUID.test(overrideId)) return { ok: false, error: t.notFound };
  if (!reason) return { ok: false, error: t.reason };
  try {
    await revokeEventOverride(lineupDb(), { overrideId, reason, createdBy: me.email });
  } catch (err) {
    if (err instanceof EventOverrideError)
      return {
        ok: false,
        error:
          err.code === 'already_revoked'
            ? t.alreadyRevoked
            : err.code === 'not_found'
              ? t.notFound
              : t.invalid,
      };
    // dois "desfazer" ao mesmo tempo: o índice único em `revokes` barra o segundo
    if ((err as { code?: string })?.code === '23505') return { ok: false, error: t.alreadyRevoked };
    console.error('[ajustes] falha ao desfazer a correção do jogo', err);
    return { ok: false, error: t.generic };
  }
  revalidatePath('/settings/corrections');
  return { ok: true };
}
