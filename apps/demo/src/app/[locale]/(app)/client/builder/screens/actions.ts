'use server';

/**
 * Ações das Screens no Builder (docs/17 §8). Como as dos widgets: o tenant vem da sessão, nunca do navegador, e a
 * ação pede `builder.manage`. O rascunho pode ficar incompleto (aba vazia ou sem nome) enquanto a pessoa monta;
 * publicar exige o documento inteiro válido pelo `parseScreen`, o mesmo que a rota pública usa.
 */
import { parseScreen, SCREEN_LIMITS } from '@galaxie/widgets';
import { revalidatePath } from 'next/cache';

import { NAME_MAX, WIDGET_LOCALES, type WidgetLocale } from '@/lib/builder/config';
import {
  archiveScreen,
  builderDb,
  createScreen,
  getScreen,
  MAX_SCREENS_PER_TENANT,
  publishScreen,
  restoreScreenVersion,
  saveScreenDraft,
  ScreenLimitError,
  ScreenNotFoundError,
  ScreenRevisionConflictError,
  ScreenVersionNotFoundError,
  type ScreenDocumentJson,
} from '@/lib/builder/store';
import { screenTemplate } from '@/lib/builder/screen-templates';
import {
  SCREEN_KINDS,
  checkDraft,
  emptyScreen,
  kindsOutsidePlan,
  screenContextOf,
} from '@/lib/builder/screens';
import { can } from '@/lib/client/permissions';
import { readClientContext } from '@/lib/client/session';
import { withStaffAudit } from '@/lib/client/staff';
import { isUuid } from '@/lib/client/tenants';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';

export interface ScreenActionResult {
  ok: boolean;
  error?: string;
  id?: string;
  revision?: number;
  version?: number;
}

async function texts() {
  return getDictionary(await getRequestLocale());
}

async function tenantOrError() {
  const ctx = await readClientContext();
  const t = (await texts()).client;
  if (!ctx) return { error: t.errors.forbidden } as const;
  if (!ctx.tenant) return { error: t.errors.noTenant } as const;
  if (!can(ctx, 'builder.manage')) return { error: t.errors.role } as const;
  return { ctx, tenant: ctx.tenant } as const;
}

const revalidate = () => revalidatePath('/client/builder', 'layout');

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  return name.length >= 1 && name.length <= NAME_MAX ? name : null;
}

/**
 * Cria uma Screen no idioma e no mercado padrão da marca, vazia ou a partir do modelo pronto do tipo (#2537); devolve
 * o id para abrir o editor. O modelo de campeonato (e o de time) cria junto a Screen de jogo que abre ao tocar num
 * jogo, já ligada e publicada (a de campeonato ou de time nasce em rascunho).
 */
export const createScreenAction = withStaffAudit(
  'builder.screen.create',
  async (input: {
    name: unknown;
    locale: string;
    market: string;
    context?: string;
    template?: boolean;
  }): Promise<ScreenActionResult> => {
    const t = (await texts()).screens;
    const r = await tenantOrError();
    if ('error' in r) return { ok: false, error: r.error };
    const name = cleanName(input.name);
    if (!name) return { ok: false, error: t.errors.name };
    const locale = (WIDGET_LOCALES as readonly string[]).includes(input.locale)
      ? (input.locale as WidgetLocale)
      : 'pt-BR';
    const context = SCREEN_KINDS.find((k) => k === input.context) ?? 'event';
    const market = /^[A-Z]{2}$/.test(input.market) ? input.market : 'BR';
    // modelo: sem os widgets de módulo que a marca não contratou (a aba que fica vazia sai junto)
    const exclude = kindsOutsidePlan(r.tenant.modules);
    const asDraft = (d: unknown) => {
      // grava o documento normalizado, como o salvar do editor
      const parsed = parseScreen(d);
      return (parsed.ok ? parsed.screen : d) as unknown as ScreenDocumentJson;
    };
    let createdEventId: string | null = null;
    try {
      let doc = emptyScreen(locale, market, context);
      if (input.template === true) {
        let eventScreenId: string | undefined;
        if (context !== 'event') {
          const suffix = ` · ${t.list.kinds.event}`;
          const base = Array.from(name)
            .slice(0, NAME_MAX - suffix.length)
            .join('')
            .trimEnd();
          const event = await createScreen(builderDb(), {
            tenantId: r.tenant.id,
            name: `${base}${suffix}`,
            draft: asDraft(screenTemplate('event', locale, market, undefined, exclude)),
            createdBy: r.ctx.userId,
          });
          createdEventId = event.id;
          // a Screen de jogo do modelo já vai publicada: sem isso o campeonato não publica (a que abre os jogos
          // precisa estar no ar) e o Builder mostraria o vínculo como indisponível
          await publishScreen(builderDb(), {
            tenantId: r.tenant.id,
            id: event.id,
            publishedBy: r.ctx.userId,
          });
          eventScreenId = event.id;
        }
        doc = screenTemplate(context, locale, market, eventScreenId, exclude);
      }
      const screen = await createScreen(builderDb(), {
        tenantId: r.tenant.id,
        name,
        draft: asDraft(doc),
        createdBy: r.ctx.userId,
      });
      revalidate();
      return { ok: true, id: screen.id, revision: screen.draftRevision };
    } catch (err) {
      // a Screen de jogo do modelo não fica sozinha (nem ocupa a vaga) se a principal não nasceu
      if (createdEventId) await archiveScreen(builderDb(), r.tenant.id, createdEventId).catch(() => false);
      if (err instanceof ScreenLimitError)
        return { ok: false, error: fill(t.errors.limit, { max: MAX_SCREENS_PER_TENANT }) };
      return { ok: false, error: t.errors.generic };
    }
  },
);

/** Grava o rascunho se ninguém gravou desde a revisão que o editor leu. */
export const saveScreenDraftAction = withStaffAudit(
  'builder.screen.save',
  async (input: {
    id: string;
    revision: number;
    name: unknown;
    draft: unknown;
  }): Promise<ScreenActionResult> => {
    const t = (await texts()).screens;
    const r = await tenantOrError();
    if ('error' in r) return { ok: false, error: r.error };
    if (!isUuid(input.id) || !Number.isInteger(input.revision))
      return { ok: false, error: t.errors.notFound };
    const name = cleanName(input.name);
    if (!name) return { ok: false, error: t.errors.name };
    const json = JSON.stringify(input.draft ?? null);
    if (json.length > SCREEN_LIMITS.bytes)
      return { ok: false, error: fill(t.errors.invalid, { reason: t.editor.problems.too_large }) };
    const checked = checkDraft(input.draft);
    if (!checked.ok)
      return { ok: false, error: fill(t.errors.invalid, { reason: t.editor.problems[checked.code] }) };
    const parsed = parseScreen(input.draft);
    try {
      const screen = await saveScreenDraft(builderDb(), {
        tenantId: r.tenant.id,
        id: input.id,
        revision: input.revision,
        name,
        // documento válido vai normalizado; o incompleto vai como está (só o formato do JSON foi conferido)
        draft: (parsed.ok ? parsed.screen : JSON.parse(json)) as ScreenDocumentJson,
      });
      revalidate();
      return { ok: true, id: screen.id, revision: screen.draftRevision };
    } catch (err) {
      if (err instanceof ScreenRevisionConflictError) return { ok: false, error: t.errors.conflict };
      if (err instanceof ScreenNotFoundError) return { ok: false, error: t.errors.notFound };
      return { ok: false, error: t.errors.generic };
    }
  },
);

/** Publica o rascunho salvo como versão nova; precisa estar inteiro e ser o que o editor mostrou. */
export const publishScreenAction = withStaffAudit(
  'builder.screen.publish',
  async (input: { id: string; revision: number }): Promise<ScreenActionResult> => {
    const t = (await texts()).screens;
    const r = await tenantOrError();
    if ('error' in r) return { ok: false, error: r.error };
    if (!isUuid(input.id) || !Number.isInteger(input.revision))
      return { ok: false, error: t.errors.notFound };
    const current = await getScreen(builderDb(), input.id);
    if (!current || current.tenantId !== r.tenant.id || current.archivedAt)
      return { ok: false, error: t.errors.notFound };
    // o que vai ao ar é o rascunho conferido aqui: a revisão casa com a do editor, e a publicação confere de novo
    if (current.draftRevision !== input.revision) return { ok: false, error: t.errors.conflict };
    const parsed = parseScreen(current.draft);
    if (!parsed.ok)
      return { ok: false, error: fill(t.errors.publishInvalid, { reason: t.editor.problems[parsed.code] }) };
    // a Screen que abre os jogos (#2545): de jogo, da mesma marca e publicada
    const target = parsed.screen.eventScreenId;
    if (target) {
      const other = await getScreen(builderDb(), target);
      if (
        !other ||
        other.tenantId !== r.tenant.id ||
        other.archivedAt ||
        !other.publishedVersion ||
        other.id === current.id ||
        screenContextOf(other.draft) !== 'event'
      )
        return { ok: false, error: t.errors.eventScreen };
    }
    try {
      const { screen, version } = await publishScreen(builderDb(), {
        tenantId: r.tenant.id,
        id: input.id,
        publishedBy: r.ctx.userId,
        revision: input.revision,
      });
      revalidate();
      return { ok: true, id: screen.id, revision: screen.draftRevision, version: version.version };
    } catch (err) {
      if (err instanceof ScreenRevisionConflictError) return { ok: false, error: t.errors.conflict };
      if (err instanceof ScreenNotFoundError) return { ok: false, error: t.errors.notFound };
      return { ok: false, error: t.errors.generic };
    }
  },
);

/** Volta a uma versão: publica uma cópia dela e põe a mesma cópia no rascunho. */
export const restoreScreenVersionAction = withStaffAudit(
  'builder.screen.restore',
  async (input: { id: string; version: number; revision: number }): Promise<ScreenActionResult> => {
    const t = (await texts()).screens;
    const r = await tenantOrError();
    if ('error' in r) return { ok: false, error: r.error };
    if (!isUuid(input.id) || !Number.isInteger(input.version) || !Number.isInteger(input.revision))
      return { ok: false, error: t.errors.notFound };
    try {
      const { screen, version } = await restoreScreenVersion(builderDb(), {
        tenantId: r.tenant.id,
        id: input.id,
        version: input.version,
        publishedBy: r.ctx.userId,
        revision: input.revision,
      });
      revalidate();
      return { ok: true, id: screen.id, revision: screen.draftRevision, version: version.version };
    } catch (err) {
      if (err instanceof ScreenRevisionConflictError) return { ok: false, error: t.errors.conflict };
      if (err instanceof ScreenNotFoundError || err instanceof ScreenVersionNotFoundError)
        return { ok: false, error: t.errors.notFound };
      return { ok: false, error: t.errors.generic };
    }
  },
);

export const archiveScreenAction = withStaffAudit(
  'builder.screen.archive',
  async (id: string): Promise<ScreenActionResult> => {
    const t = (await texts()).screens;
    const r = await tenantOrError();
    if ('error' in r) return { ok: false, error: r.error };
    if (!isUuid(id) || !(await archiveScreen(builderDb(), r.tenant.id, id)))
      return { ok: false, error: t.errors.notFound };
    revalidate();
    return { ok: true };
  },
);
