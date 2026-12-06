/**
 * Ações sobre um membro da Comunidade no console (#951), parte pura: o degrau da Escada (#997) de cada botão e os
 * prazos que a tela oferece. O servidor (`member-actions.ts`) confere o cargo, a ficha do país e grava.
 */
import type { SanctionLevel } from '@galaxie/engage';

/** Silêncio na Comunidade, visível ou invisível, em horas (o Voluntário só até 1 h: o teto do cargo vale no servidor). */
export const MEMBER_MUTE_HOURS = [1, 6, 24, 72] as const;
/** Suspensão no cliente inteiro, em dias (os prazos do painel do chat). */
export const MEMBER_SUSPEND_DAYS = [1, 7, 30] as const;

export const COMMUNITY_MEMBER_ACTIONS = ['warn', 'mute', 'shadow_mute', 'suspend', 'expel', 'ban'] as const;
export type CommunityMemberAction = (typeof COMMUNITY_MEMBER_ACTIONS)[number];

export const isCommunityMemberAction = (v: unknown): v is CommunityMemberAction =>
  typeof v === 'string' && (COMMUNITY_MEMBER_ACTIONS as readonly string[]).includes(v);

/** Degrau da Escada e se é o silêncio invisível. */
export function memberSanctionOf(action: CommunityMemberAction): { level: SanctionLevel; hidden: boolean } {
  switch (action) {
    case 'warn':
      return { level: 'warning', hidden: false };
    case 'mute':
      return { level: 'mute', hidden: false };
    case 'shadow_mute':
      return { level: 'mute', hidden: true };
    case 'suspend':
      return { level: 'suspension', hidden: false };
    case 'expel':
      return { level: 'expulsion', hidden: false };
    case 'ban':
      return { level: 'ban', hidden: false };
  }
}

/** Duração em segundos (0 = sem prazo), ou `null` quando o prazo não é um dos que a tela oferece. */
export function memberActionSeconds(
  action: CommunityMemberAction,
  amount: number | undefined,
): number | null {
  if (action === 'mute' || action === 'shadow_mute')
    return (MEMBER_MUTE_HOURS as readonly number[]).includes(amount ?? -1) ? amount! * 3600 : null;
  if (action === 'suspend')
    return (MEMBER_SUSPEND_DAYS as readonly number[]).includes(amount ?? -1) ? amount! * 86_400 : null;
  return 0;
}
