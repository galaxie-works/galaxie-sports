import { SANCTION_SCOPE } from '@galaxie/engage';
import { describe, expect, it } from 'vitest';

import {
  COMMUNITY_MEMBER_ACTIONS,
  isCommunityMemberAction,
  memberActionSeconds,
  memberSanctionOf,
} from './community-member-utils';

describe('ações sobre membro da Comunidade (#951)', () => {
  it('cada botão vira um degrau da Escada, com o escopo certo', () => {
    const scopes = Object.fromEntries(
      COMMUNITY_MEMBER_ACTIONS.map((a) => {
        const { level, hidden } = memberSanctionOf(a);
        return [a, `${level}${hidden ? '+hidden' : ''}@${SANCTION_SCOPE[level]}`];
      }),
    );
    expect(scopes).toEqual({
      warn: 'warning@place',
      mute: 'mute@place',
      shadow_mute: 'mute+hidden@place',
      suspend: 'suspension@tenant',
      expel: 'expulsion@community',
      ban: 'ban@tenant',
    });
  });

  it('só os prazos que a tela oferece; banimento, aviso e Expulsão sem prazo', () => {
    expect(memberActionSeconds('mute', 1)).toBe(3600);
    expect(memberActionSeconds('shadow_mute', 72)).toBe(72 * 3600);
    expect(memberActionSeconds('suspend', 7)).toBe(7 * 86_400);
    expect(memberActionSeconds('mute', 2)).toBeNull();
    expect(memberActionSeconds('shadow_mute', undefined)).toBeNull();
    expect(memberActionSeconds('suspend', 365)).toBeNull();
    expect(memberActionSeconds('ban', 5)).toBe(0);
    expect(memberActionSeconds('warn', undefined)).toBe(0);
    expect(memberActionSeconds('expel', undefined)).toBe(0);
  });

  it('recusa ação que a tela não tem', () => {
    expect(isCommunityMemberAction('shadow_mute')).toBe(true);
    expect(isCommunityMemberAction('delete')).toBe(false);
    expect(isCommunityMemberAction(undefined)).toBe(false);
  });
});
