'use server';

/**
 * Patrocínio do Chat ao vivo no painel do cliente (#985 parte 2): escolher o patrocinador do cadastro (#1021), onde
 * ele aparece (todas as salas, uma competição ou um jogo), o período, a mensagem fixada e a cor da marca. O tenant e o
 * cargo saem da sessão; cada gravação entra na auditoria da equipe (`withStaffAudit`). A mensagem fixada passa pela
 * base de regras do cliente nos três idiomas do painel, como a enquete da sala.
 */
import { revalidateRoute } from '@/lib/revalidate-route';

import { can } from '@/lib/client/permissions';
import { withStaffAudit } from '@/lib/client/staff';
import { readClientContext } from '@/lib/client/session';
import { compiledTenantLists } from '@/lib/engage/moderation-lists';
import { getDictionary } from '@/lib/i18n/dictionary';
import { getRequestLocale } from '@/lib/i18n/server';
import { fill } from '@/lib/i18n/text';

import { hasLiveChat } from './access';
import { ChatSponsorshipError, deleteChatSponsorship, saveChatSponsorship } from './sponsorship';
import { pinnedTextRefused } from './sponsorship-screen';
import { MAX_CHAT_SPONSORSHIPS, parseChatSponsorship, type ChatSponsorshipIssue } from './sponsorship-utils';

export interface ChatSponsorshipResult {
  ok: boolean;
  error?: string;
  issues?: ChatSponsorshipIssue[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * A versão que a tela mandou (#1778): `null` quando não mandou (a gravação não confere), `undefined` quando veio
 * inválida.
 */
function versionOf(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null) return null;
  return typeof raw === 'string' && /^\d{1,20}$/.test(raw) ? raw : undefined;
}

async function session() {
  const locale = await getRequestLocale();
  const dict = getDictionary(locale);
  const T = dict.chatPanel.sponsorship;
  const E = dict.chatPanel.errors;
  const ctx = await readClientContext();
  if (!ctx?.tenant) return { T, error: E.forbidden } as const;
  // o patrocínio é cadastro do cliente, como os patrocinadores (#1021): cargo com settings.manage
  if (!can(ctx, 'settings.manage') || !hasLiveChat({ role: ctx.role, tenant: ctx.tenant }))
    return { T, error: E.role } as const;
  return { T, tenantId: ctx.tenant.id, actor: ctx.email } as const;
}

function failure(err: unknown, T: Awaited<ReturnType<typeof session>>['T']): ChatSponsorshipResult {
  if (err instanceof ChatSponsorshipError) {
    if (err.code === 'limit')
      return { ok: false, error: fill(T.errors.limit, { max: MAX_CHAT_SPONSORSHIPS }) };
    // sponsor e target vêm da conferência no banco: devolve o campo para o formulário marcar
    if (err.code === 'sponsor' || err.code === 'target')
      return { ok: false, error: T.errors[err.code], issues: [err.code] };
    return { ok: false, error: T.errors[err.code] };
  }
  console.error('[chat] patrocínio da sala falhou', err);
  return { ok: false, error: T.errors.generic };
}

/** Cria (`id` nulo) ou altera o patrocínio. */
export const saveChatSponsorshipAction = withStaffAudit(
  'chat.sponsorship.save',
  async (input: {
    id: string | null;
    /** Na alteração, a versão que a tela leu (#1778). */
    version?: string | null;
    sponsorship: unknown;
  }): Promise<ChatSponsorshipResult> => {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    if (input.id !== null && !(typeof input.id === 'string' && UUID.test(input.id)))
      return { ok: false, error: s.T.errors.notFound };
    const version = versionOf(input.version);
    if (version === undefined) return { ok: false, error: s.T.errors.stale };
    const parsed = parseChatSponsorship(input.sponsorship);
    if (!parsed.ok) return { ok: false, error: s.T.errors.invalid, issues: parsed.issues };
    const text = parsed.value.pinnedText;
    if (text) {
      const lists = await compiledTenantLists(s.tenantId);
      if (pinnedTextRefused(text, lists))
        return { ok: false, error: s.T.errors.refused, issues: ['textRefused'] };
    }
    try {
      await saveChatSponsorship({
        tenantId: s.tenantId,
        id: input.id,
        version: input.id === null ? null : version,
        value: parsed.value,
        actor: s.actor,
      });
    } catch (err) {
      return failure(err, s.T);
    }
    revalidateRoute('/client/chat', 'layout');
    return { ok: true };
  },
);

/** Apaga o patrocínio; o patrocinador continua no cadastro e as impressões, no relatório. */
export const deleteChatSponsorshipAction = withStaffAudit(
  'chat.sponsorship.delete',
  async (input: { id: string; version?: string | null }): Promise<ChatSponsorshipResult> => {
    const s = await session();
    if ('error' in s) return { ok: false, error: s.error };
    if (!(typeof input.id === 'string' && UUID.test(input.id)))
      return { ok: false, error: s.T.errors.notFound };
    const version = versionOf(input.version);
    if (version === undefined) return { ok: false, error: s.T.errors.stale };
    try {
      await deleteChatSponsorship(s.tenantId, input.id.toLowerCase(), version);
    } catch (err) {
      return failure(err, s.T);
    }
    revalidateRoute('/client/chat', 'layout');
    return { ok: true };
  },
);
