import { describe, expect, it } from 'vitest';
import { INITIAL_COUNTRY_POLICIES } from './country-policy.js';
import { ageGate } from './age-gate.js';
import type { FanAgeFacts } from './fan-age.js';
import {
  GUARDIAN_DENIED_COOLDOWN_MS,
  grantedFeatures,
  guardianCovers,
  guardianMethodFor,
  guardianRequestCheck,
  isGalaxieConsentId,
  normalizeGuardianEmail,
} from './guardian-consent.js';

const P = INITIAL_COUNTRY_POLICIES;
const now = new Date('2026-12-02T12:00:00Z');
const base = { grantedByGalaxie: false, minorVoice: null, lastDeniedAt: null, now };

describe('guardianRequestCheck', () => {
  it('só o menor que precisa da autorização pede', () => {
    expect(guardianRequestCheck({ ...base, policy: P.MX!, band: '14_15' })).toEqual({ ok: true });
    expect(guardianRequestCheck({ ...base, policy: P.MX!, band: '18plus' })).toMatchObject({
      reason: 'not_minor',
    });
    expect(guardianRequestCheck({ ...base, policy: P.MX!, band: 'under13' })).toMatchObject({
      reason: 'under_min_age',
    });
    // Chile pede autorização abaixo de 14: aos 14 não há o que pedir
    expect(guardianRequestCheck({ ...base, policy: P.CL!, band: '14_15' })).toMatchObject({
      reason: 'not_required',
    });
    expect(guardianRequestCheck({ ...base, policy: P.CL!, band: '13' })).toEqual({ ok: true });
    // sem ficha, só o adulto participa: não se pede nada
    expect(guardianRequestCheck({ ...base, policy: null, band: '16_17' })).toMatchObject({
      reason: 'not_required',
    });
  });

  it('já autorizado pela Galaxie não pede de novo', () => {
    expect(
      guardianRequestCheck({ ...base, policy: P.MX!, band: '16_17', grantedByGalaxie: true }),
    ).toMatchObject({ reason: 'already_granted' });
  });

  it('Colômbia ouve o menor antes', () => {
    expect(guardianRequestCheck({ ...base, policy: P.CO!, band: '16_17' })).toMatchObject({
      reason: 'minor_voice_required',
    });
    expect(
      guardianRequestCheck({
        ...base,
        policy: P.CO!,
        band: '16_17',
        minorVoice: { wants: 'yes', note: null },
      }),
    ).toEqual({ ok: true });
  });

  it('negou: espera 30 dias', () => {
    const lastDeniedAt = new Date(now.getTime() - GUARDIAN_DENIED_COOLDOWN_MS + 60_000);
    const r = guardianRequestCheck({ ...base, policy: P.MX!, band: '16_17', lastDeniedAt });
    expect(r).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(
      guardianRequestCheck({
        ...base,
        policy: P.MX!,
        band: '16_17',
        lastDeniedAt: new Date(now.getTime() - GUARDIAN_DENIED_COOLDOWN_MS),
      }),
    ).toEqual({ ok: true });
  });
});

describe('método do responsável', () => {
  it('declaração onde a ficha aceita; estimativa no Brasil e na DEFAULT', () => {
    expect(guardianMethodFor(P.MX!)).toBe('self_declared');
    expect(guardianMethodFor(P.CO!)).toBe('self_declared');
    expect(guardianMethodFor(P.BR!)).toBe('estimated');
    expect(guardianMethodFor(P.DEFAULT!)).toBe('estimated');
  });
});

describe('recursos autorizados', () => {
  it('sem ler não vale', () => {
    expect(grantedFeatures(['predict'])).toBeNull();
    expect(grantedFeatures(['predict', 'read', 'read'])).toEqual(['read', 'predict']);
  });

  it('o portão só libera o que o responsável marcou', () => {
    const fan: FanAgeFacts = {
      band: '16_17',
      assurance: 'self',
      guardianStatus: 'granted',
      guardianLinked: false,
      frozen: false,
      guardianFeatures: ['read'],
    };
    const policy = P.MX!;
    expect(ageGate({ policy, fan, capability: 'read' }).allowed).toBe(true);
    expect(ageGate({ policy, fan, capability: 'react' }).allowed).toBe(true);
    expect(ageGate({ policy, fan, capability: 'predict' })).toEqual({
      allowed: false,
      reason: 'guardian_consent',
      next: 'guardian_consent',
    });
    // denunciar e se defender nunca dependem do responsável
    expect(ageGate({ policy, fan, capability: 'safety' }).allowed).toBe(true);
    // autorização do cliente (sem lista) cobre o que a faixa permite
    expect(ageGate({ policy, fan: { ...fan, guardianFeatures: null }, capability: 'predict' }).allowed).toBe(
      true,
    );
    expect(guardianCovers(['read', 'predict'], 'earnPoints')).toBe(false);
  });
});

describe('contato e id', () => {
  it('normaliza o e-mail e recusa o que não é e-mail', () => {
    expect(normalizeGuardianEmail('  Mae.Silva@Exemplo.COM ')).toBe('mae.silva@exemplo.com');
    expect(normalizeGuardianEmail('mae@exemplo')).toBeNull();
    expect(normalizeGuardianEmail('a b@exemplo.com')).toBeNull();
    expect(normalizeGuardianEmail('<x>@exemplo.com')).toBeNull();
  });

  it('id da Galaxie tem prefixo', () => {
    expect(isGalaxieConsentId('galaxie:abc')).toBe(true);
    expect(isGalaxieConsentId('cliente-123')).toBe(false);
    expect(isGalaxieConsentId(null)).toBe(false);
  });
});
