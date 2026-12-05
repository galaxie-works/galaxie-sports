import { check } from '@galaxie/engage';
import { describe, expect, it } from 'vitest';

import {
  AUTHOR_ACTION_RULE,
  authorActionSeconds,
  authorActionTarget,
  isAuthorAction,
  isSlowModeOption,
  roomTitle,
  sanctionOf,
} from './panel-utils';

describe('painel do chat', () => {
  it('só aceita as durações que a tela oferece', () => {
    expect(authorActionSeconds('mute', 5)).toBe(300);
    expect(authorActionSeconds('shadow_mute', 60)).toBe(3_600);
    expect(authorActionSeconds('mute', 7)).toBeNull();
    expect(authorActionSeconds('suspend', 7)).toBe(7 * 86_400);
    expect(authorActionSeconds('suspend', 2)).toBeNull();
    expect(authorActionSeconds('ban', undefined)).toBe(0);
  });

  it('cada botão vira um degrau da Escada', () => {
    expect(sanctionOf('shadow_mute')).toEqual({ level: 'mute', hidden: true });
    expect(sanctionOf('suspend')).toEqual({ level: 'suspension', hidden: false });
    expect(isAuthorAction('ban')).toBe(true);
    expect(isAuthorAction('expel')).toBe(false);
  });

  it('suspensão e banimento valem no cliente inteiro: o moderador de algumas salas não os aplica (#1994)', () => {
    const room = '0190f1c0-0000-7000-8000-000000000001';
    const tenantId = 't1';
    const scoped = { kind: 'member' as const, tenantId, role: 'admin' as const, scope: { rooms: [room] } };
    const whole = { ...scoped, scope: null };
    const can = (actor: typeof scoped | typeof whole, action: 'mute' | 'suspend' | 'ban') =>
      check(actor, AUTHOR_ACTION_RULE[action], {
        tenantId,
        ...authorActionTarget(action, room, action === 'mute' ? 300 : undefined),
      }).ok;
    expect(authorActionTarget('mute', room, 300)).toEqual({ room, durationSec: 300 });
    expect(authorActionTarget('ban', room)).toEqual({});
    expect(can(scoped, 'mute')).toBe(true);
    expect(can(scoped, 'suspend')).toBe(false);
    expect(can(scoped, 'ban')).toBe(false);
    expect(can(whole, 'suspend')).toBe(true);
    expect(can(whole, 'ban')).toBe(true);
  });

  it('modo lento só nas opções, e null volta ao padrão', () => {
    expect(isSlowModeOption(10)).toBe(true);
    expect(isSlowModeOption(null)).toBe(true);
    expect(isSlowModeOption(7)).toBe(false);
  });

  it('nome da sala pelos times', () => {
    expect(roomTitle({ home: 'Palmeiras', away: 'Botafogo', fixtureId: 'x' })).toBe('Palmeiras x Botafogo');
    expect(roomTitle({ home: null, away: null, fixtureId: '0190f1c0-aaaa' })).toBe('#0190f1c0');
    expect(roomTitle({ home: 'Boca', away: 'River', fixtureId: 'x' }, '{home} vs {away}')).toBe(
      'Boca vs River',
    );
  });
});
