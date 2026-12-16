import { describe, expect, it } from 'vitest';

import { emailLongDate as longDate, emailTimeZone } from './email-date';

// 23h30 em São Paulo do dia 14 = 02h30 UTC do dia 15; em Nova York ainda é dia 14, em Lisboa já é 15
const AT = new Date('2026-01-15T02:30:00Z');

describe('data do fim do trial no e-mail de boas-vindas (#2118)', () => {
  it('usa o fuso do país da organização, não o do idioma', () => {
    expect(longDate('en', 'US', AT)).toBe('January 14, 2026');
    expect(longDate('en', 'PT', AT)).toBe('January 15, 2026');
    expect(longDate('es-AR', 'MX', AT)).toContain('14');
    expect(longDate('pt-BR', 'BR', AT)).toContain('14');
  });

  it('sem país conhecido, cai no fuso padrão de São Paulo', () => {
    expect(longDate('pt-BR', null, AT)).toContain('14');
    expect(longDate('en', 'ZZ', AT)).toBe('January 14, 2026');
  });
});

describe('fuso dos e-mails de convite e boas-vindas (#2151)', () => {
  it('sem organização, o país do próprio idioma; o inglês cai no padrão', () => {
    expect(emailTimeZone('es-AR', null)).toBe('America/Argentina/Buenos_Aires');
    expect(emailTimeZone('pt-BR', undefined)).toBe('America/Sao_Paulo');
    expect(emailTimeZone('en', null)).toBe('America/Sao_Paulo');
  });

  it('o país da organização vence o idioma', () => {
    expect(emailTimeZone('es-AR', 'MX')).toBe('America/Mexico_City');
    expect(emailTimeZone('pt-BR', 'PT')).toBe('Europe/Lisbon');
  });
});
