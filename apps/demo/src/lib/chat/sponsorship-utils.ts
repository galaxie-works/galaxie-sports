/**
 * Patrocínio do Chat ao vivo no painel (#985 parte 2): o formato do que o navegador manda, conferido antes de
 * gravar. Sem acesso ao banco, para o teste rodar sem servidor. A base de regras (palavrão, aposta, link) e o
 * patrocinador do cliente ficam na ação do servidor.
 */
export const CHAT_SPONSORSHIP_SCOPES = ['tenant', 'competition', 'room'] as const;
export type ChatSponsorshipScope = (typeof CHAT_SPONSORSHIP_SCOPES)[number];

export const PINNED_TEXT_MAX = 200;

/** Patrocínios por cliente (vigentes ou não). Passou disso, apague os antigos. */
export const MAX_CHAT_SPONSORSHIPS = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLOR = /^#[0-9a-f]{6}$/i;
/**
 * Controle (quebra de linha, tab), formatação invisível (zero-width, marcas e isolamentos bidi, hífen suave) e os
 * preenchimentos que parecem espaço. Na faixa da sala, um texto com isso pode inverter a ordem ou esconder letras.
 * O ZWJ e as marcas de tag ficam de fora: compõem emoji (família, bandeira arco-íris, Escócia).
 */
const HIDDEN = /(?![\u200d\u{e0020}-\u{e007f}])[\p{Cc}\p{Cf}\u2028\u2029\u3164\u115f\u1160\u2800\uffa0]/u;

export type ChatSponsorshipIssue =
  | 'sponsor'
  | 'scope'
  | 'target'
  | 'text'
  | 'textHidden'
  /** O texto não passou pela base de regras do chat (marcado pela ação do servidor). */
  | 'textRefused'
  | 'color'
  | 'dates';

export interface ChatSponsorshipInput {
  sponsorId: string;
  scope: ChatSponsorshipScope;
  eventId: string | null;
  competitionId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  pinnedText: string | null;
  brandColor: string | null;
}

const opt = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const date = (v: string | null): Date | null | undefined => {
  if (v === null) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/**
 * O que veio do navegador, limpo, ou os problemas. Espaço nas pontas sai; texto e cor vazios viram null (sem
 * mensagem fixada, sem cor própria). O alvo que não é do escopo some (sala só com jogo, competição só com
 * competição).
 */
export function parseChatSponsorship(
  raw: unknown,
): { ok: true; value: ChatSponsorshipInput } | { ok: false; issues: ChatSponsorshipIssue[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const issues: ChatSponsorshipIssue[] = [];
  const sponsorId = typeof r.sponsorId === 'string' ? r.sponsorId : '';
  if (!UUID.test(sponsorId)) issues.push('sponsor');
  const scope = r.scope as ChatSponsorshipScope;
  if (!CHAT_SPONSORSHIP_SCOPES.includes(scope)) issues.push('scope');
  const eventId = scope === 'room' ? opt(r.eventId) : null;
  const competitionId = scope === 'competition' ? opt(r.competitionId) : null;
  if (scope === 'room' && !(eventId && UUID.test(eventId))) issues.push('target');
  if (scope === 'competition' && !(competitionId && UUID.test(competitionId))) issues.push('target');
  const pinnedText = typeof r.pinnedText === 'string' ? opt(r.pinnedText) : null;
  if (pinnedText !== null) {
    if (HIDDEN.test(pinnedText)) issues.push('textHidden');
    if ([...pinnedText].length > PINNED_TEXT_MAX) issues.push('text');
  }
  const brandColor = typeof r.brandColor === 'string' ? opt(r.brandColor) : null;
  if (brandColor !== null && !COLOR.test(brandColor)) issues.push('color');
  const startsAt = typeof r.startsAt === 'string' ? opt(r.startsAt) : null;
  const endsAt = typeof r.endsAt === 'string' ? opt(r.endsAt) : null;
  const from = date(startsAt);
  const to = date(endsAt);
  if (from === undefined || to === undefined || (from && to && to.getTime() <= from.getTime()))
    issues.push('dates');
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: {
      sponsorId: sponsorId.toLowerCase(),
      scope,
      eventId: eventId?.toLowerCase() ?? null,
      competitionId: competitionId?.toLowerCase() ?? null,
      startsAt: from ? from.toISOString() : null,
      endsAt: to ? to.toISOString() : null,
      pinnedText,
      brandColor: brandColor?.toLowerCase() ?? null,
    },
  };
}
