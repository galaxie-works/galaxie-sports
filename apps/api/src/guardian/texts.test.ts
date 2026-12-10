import { describe, expect, it } from 'vitest';

import { GUARDIAN_LOCALES, guardianEmail, guardianLocale, guardianPageLang, guardianTexts } from './texts.js';

describe('textos do e-mail ao responsável', () => {
  it('escolhe o idioma pelo Perfil; francês vai em fr-CA (#1113) e o resto sem tradução, em inglês', () => {
    expect(guardianLocale('pt-BR')).toBe('pt-BR');
    expect(guardianLocale('es-MX')).toBe('es');
    expect(guardianLocale('fr-CA')).toBe('fr-CA');
    expect(guardianLocale('fr')).toBe('fr-CA');
    expect(guardianLocale('en-US')).toBe('en');
    expect(guardianLocale('de')).toBe('en');
  });

  it('todo idioma tem todos os textos e os quatro recursos', () => {
    for (const locale of GUARDIAN_LOCALES) {
      const t = guardianTexts(locale);
      expect(t.subject('Clube').startsWith('Clube')).toBe(true);
      expect(t.intro('Clube')).toContain('Clube');
      expect(t.expires(7)).toContain('7');
      expect(t.ignore).toContain('30');
      expect(Object.keys(t.features).sort()).toEqual(['earnPoints', 'predict', 'ranking', 'read']);
    }
  });

  it('o e-mail em francês escapa o HTML e leva o link', () => {
    const mail = guardianEmail({
      locale: 'fr-CA',
      client: 'Club <A&B>',
      url: 'https://example.com/guardian#abc',
      days: 7,
    });
    expect(mail.subject).toBe('Club <A&B>\u00a0: un adolescent demande votre autorisation');
    expect(mail.html).toContain('Club &lt;A&amp;B&gt;');
    expect(mail.html).not.toContain('<A&B>');
    expect(mail.text).toContain('https://example.com/guardian#abc');
    expect(mail.text).toContain('7 jours');
  });

  it('espanhol com os termos do país (#1113): MX aficionados e tutor; sem país, os da Colômbia', () => {
    const mx = guardianEmail({
      locale: 'es',
      country: 'mx',
      client: 'Club',
      url: 'https://x.test/#a',
      days: 7,
    });
    expect(mx.text).toContain('funciones para aficionados');
    expect(mx.text).toContain('su madre, padre o tutor');
    // com artigo definido: "su madre" ao lado de "de este adolescente" leria como a mãe do adulto
    expect(mx.text).toContain('Si usted no es la madre, el padre o el tutor de este adolescente');
    const es = guardianEmail({
      locale: 'es',
      country: 'ES',
      client: 'Club',
      url: 'https://x.test/#a',
      days: 7,
    });
    expect(es.text).toContain('patria potestad o tutela');
    const none = guardianEmail({ locale: 'es', client: 'Club', url: 'https://x.test/#a', days: 7 });
    expect(none.text).toContain('su representante legal');
    expect(none.text).toContain('hinchas');
    // tratamento do adulto: sempre usted
    for (const c of ['MX', 'CO', 'CL', 'PE', 'AR', 'UY', 'EC', 'ES', 'PY', 'BO', 'VE']) {
      const text = guardianEmail({
        locale: 'es',
        country: c,
        client: 'C',
        url: 'https://x.test/#a',
        days: 7,
      }).text;
      expect(text).toMatch(/Si usted no es/);
      expect(text).not.toMatch(/Si usted no es su /);
    }
  });
});

describe('idioma da página do responsável (#1983)', () => {
  it('o `?lang=` do link segue o idioma do pedido', () => {
    expect(GUARDIAN_LOCALES.map(guardianPageLang)).toEqual(
      GUARDIAN_LOCALES.map((l) => ({ 'pt-BR': 'pt', en: 'en', es: 'es', 'fr-CA': 'fr' })[l]),
    );
  });
});
