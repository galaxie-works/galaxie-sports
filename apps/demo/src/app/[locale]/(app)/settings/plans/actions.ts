'use server';

/**
 * Ações de Ajustes › Comercial › Planos e preços (F4 #1638): gravar um preço de lista e tirá-lo de venda. Só o admin
 * da Galaxie (`requireAdmin`), com a autorização antes de qualquer escrita. Preço é dado (`billing.price`), nunca
 * código: a repo é pública.
 */
import { revalidateRoute } from '@/lib/revalidate-route';

import { deactivatePrice, savePrice, validatePriceInput } from '@/lib/admin/prices';
import { requireAdmin } from '@/lib/auth/admin';
import { isUuid } from '@/lib/client/tenants';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

export interface PriceActionResult {
  ok: boolean;
  error?: string;
}

const PATH = '/settings/plans';

export async function savePriceAction(raw: Record<string, unknown>): Promise<PriceActionResult> {
  const me = await requireAdmin();
  const t = getDictionary(await getRequestLocale()).ops.prices;
  const parsed = validatePriceInput(raw);
  if (!parsed.ok) return { ok: false, error: t.errors[parsed.field] };
  try {
    await savePrice(parsed.value, me.email);
  } catch (err) {
    console.error('ajustes/planos: gravação falhou', err instanceof Error ? err.name : 'erro');
    return { ok: false, error: t.generic };
  }
  revalidateRoute(PATH);
  return { ok: true };
}

export async function deactivatePriceAction(id: string): Promise<PriceActionResult> {
  await requireAdmin();
  const t = getDictionary(await getRequestLocale()).ops.prices;
  if (!isUuid(id)) return { ok: false, error: t.generic };
  try {
    await deactivatePrice(id);
  } catch (err) {
    console.error('ajustes/planos: desativação falhou', err instanceof Error ? err.name : 'erro');
    return { ok: false, error: t.generic };
  }
  revalidateRoute(PATH);
  return { ok: true };
}
