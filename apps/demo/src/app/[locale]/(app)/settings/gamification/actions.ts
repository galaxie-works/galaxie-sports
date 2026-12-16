'use server';

/**
 * Ações de Ajustes → Engajamento → Gamificação (#910), só admin da Galaxie: o texto de uma Conquista do Catálogo,
 * ligar ou desligar e o limite de um Degrau. A sessão de admin é conferida de novo no servidor; as regras (origem do
 * desligamento, Degrau já concedido, limites crescentes, versão lida) ficam em `@galaxie/db/game`.
 */
import {
  CatalogCurationFailure,
  setCatalogActive,
  setCatalogStepThreshold,
  updateCatalogText,
} from '@galaxie/db/game';
import { revalidateRoute } from '@/lib/revalidate-route';

import { requireAdmin } from '@/lib/auth/admin';
import { gameDb } from '@/lib/client/gamification';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';

export interface CurationActionResult {
  ok: boolean;
  error?: string;
  /** Versão nova da Conquista, para a próxima gravação na mesma tela. */
  updatedAt?: string;
}

const PATH = '/settings/gamification';

type I18nInput = { pt?: unknown; es?: unknown; en?: unknown };
const i18n = (v: I18nInput | null | undefined) => ({
  pt: typeof v?.pt === 'string' ? v.pt : '',
  es: typeof v?.es === 'string' ? v.es : '',
  en: typeof v?.en === 'string' ? v.en : '',
});

function base(input: { achievementId?: unknown; expectedUpdatedAt?: unknown; reason?: unknown }) {
  const expected = new Date(String(input?.expectedUpdatedAt ?? ''));
  return {
    achievementId: String(input?.achievementId ?? '').slice(0, 80),
    expectedUpdatedAt: Number.isNaN(expected.getTime()) ? new Date(0) : expected,
    reason: typeof input?.reason === 'string' ? input.reason : '',
  };
}

async function run(fn: (actor: string) => Promise<{ updatedAt: Date }>): Promise<CurationActionResult> {
  const me = await requireAdmin();
  const t = getDictionary(await getRequestLocale()).catalogCuration.errors;
  try {
    const r = await fn(`galaxie:${me.id}`);
    revalidateRoute(PATH);
    return { ok: true, updatedAt: r.updatedAt.toISOString() };
  } catch (err) {
    if (err instanceof CatalogCurationFailure) return { ok: false, error: t[err.code] };
    console.error('ajustes/gamificacao: curadoria falhou', err);
    return { ok: false, error: t.generic };
  }
}

export async function saveCatalogTextAction(input: {
  achievementId: string;
  expectedUpdatedAt: string;
  name: { pt: string; es: string; en: string };
  description: { pt: string; es: string; en: string };
  reason: string;
}): Promise<CurationActionResult> {
  return run((actor) =>
    updateCatalogText(gameDb(), {
      ...base(input),
      name: i18n(input?.name),
      description: i18n(input?.description),
      actor,
    }),
  );
}

export async function setCatalogActiveAction(input: {
  achievementId: string;
  expectedUpdatedAt: string;
  active: boolean;
  reason: string;
}): Promise<CurationActionResult> {
  return run((actor) =>
    setCatalogActive(gameDb(), { ...base(input), active: input?.active === true, actor }),
  );
}

export async function saveStepThresholdAction(input: {
  achievementId: string;
  expectedUpdatedAt: string;
  step: number;
  threshold: number;
  reason: string;
}): Promise<CurationActionResult> {
  return run((actor) =>
    setCatalogStepThreshold(gameDb(), {
      ...base(input),
      step: Number(input?.step),
      threshold: Number(input?.threshold),
      actor,
    }),
  );
}
