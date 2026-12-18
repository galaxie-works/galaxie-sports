import { describe, expect, it } from 'vitest';

import {
  apiLocale,
  apiTimeZone,
  contentLocale,
  isLocale,
  isTimeZone,
  LOCALES,
  negotiateLocale,
  relevanceMarket,
  resolveLocale,
  contentLocaleNeedsCountry,
  toLocale,
  watchMarket,
} from './config';
import {
  createFormatters,
  formatLocale,
  formatMoney,
  numberFormat,
  FORMATTERS_CACHE_MAX,
  formattersCacheSize,
  hourOptions,
  numericDatePattern,
  weekStartsOn,
} from './format';
import { fill, localized, ordinal, plural, rich } from './text';

describe('idioma da requisição', () => {
  it('negocia pelo Accept-Language, respeitando os pesos; todo espanhol vira es (#2207)', () => {
    expect(negotiateLocale('es-AR,es;q=0.9,en;q=0.8')).toBe('es');
    expect(negotiateLocale('es-MX')).toBe('es');
    expect(negotiateLocale('es-CO')).toBe('es');
    expect(negotiateLocale('es')).toBe('es');
    expect(negotiateLocale('en-US,en;q=0.9')).toBe('en');
    expect(negotiateLocale('pt-PT')).toBe('pt-BR');
    expect(negotiateLocale('fr-FR, en;q=0.5, es;q=0.8')).toBe('es');
    expect(negotiateLocale(null)).toBe('pt-BR');
    expect(negotiateLocale('')).toBe('pt-BR');
  });

  it('idioma pedido que a plataforma não fala cai no inglês, não no português (#2212)', () => {
    expect(negotiateLocale('de-DE')).toBe('en');
    expect(negotiateLocale('fr-FR,fr;q=0.9,it;q=0.8')).toBe('en');
    expect(negotiateLocale('*')).toBe('pt-BR');
  });

  it('o cookie vale mais que o navegador; cookie inválido é ignorado', () => {
    expect(resolveLocale('en', 'es-AR')).toBe('en');
    expect(resolveLocale('fr', 'es-AR')).toBe('es');
    expect(resolveLocale('fr', 'fr-FR')).toBe('en');
    expect(resolveLocale(undefined, undefined)).toBe('pt-BR');
  });

  it('cookie ou preferência salva em es-AR (antes da #2207) é lida como es', () => {
    expect(resolveLocale('es-AR', 'en')).toBe('es');
    expect(toLocale('es-AR')).toBe('es');
    expect(toLocale('es')).toBe('es');
    expect(toLocale('pt-BR')).toBe('pt-BR');
    expect(toLocale('es-MX')).toBeNull();
    expect(toLocale(null)).toBeNull();
    expect(toLocale(42)).toBeNull();
    // propriedade herdada do objeto não é idioma antigo (cookie forjado)
    for (const forged of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(toLocale(forged), forged).toBeNull();
      expect(resolveLocale(forged, 'en'), forged).toBe('en');
      expect(resolveLocale(forged, null), forged).toBe('pt-BR');
    }
    expect(LOCALES).toEqual(['pt-BR', 'en', 'es']);
    expect(isLocale('es-AR')).toBe(false);
  });

  it('a API recebe o idioma da tela; o espanhol neutro pede o conteúdo em es-AR', () => {
    expect(apiLocale('pt-BR')).toBe('pt-BR');
    expect(apiLocale('es')).toBe('es-AR');
    expect(apiLocale('en')).toBe('en');
  });

  it('o conteúdo vem na voz do país do time, com a interface no idioma escolhido', () => {
    // site em espanhol: Universidad Católica na voz chilena, Boca na argentina
    expect(contentLocale('es', 'MX')).toBe('es-MX');
    expect(contentLocale('es', 'uy')).toBe('es-UY');
    expect(contentLocale('es', 'CL')).toBe('es-CL');
    // fora dos mercados em espanhol (ou sem país): o espanhol padrão
    expect(contentLocale('es', 'BR')).toBe('es-AR');
    expect(contentLocale('es', null)).toBe('es-AR');
    // em português, tudo em português; em inglês, tudo em inglês (a voz do país só vale para o espanhol)
    expect(contentLocale('pt-BR', 'CL')).toBe('pt-BR');
    expect(contentLocale('en', 'CL')).toBe('en');
    expect(contentLocale('en', 'BR')).toBe('en');
  });

  it('o fuso da API acompanha o mercado do conteúdo', () => {
    expect(apiTimeZone('es-CL')).toBe('America/Santiago');
    expect(apiTimeZone('es-MX')).toBe('America/Mexico_City');
    expect(apiTimeZone('en')).toBe('America/Argentina/Buenos_Aires');
    expect(apiTimeZone('pt-BR')).toBe('America/Sao_Paulo');
  });

  it('país destacado na relevância: o do idioma; inglês, nenhum', () => {
    expect(relevanceMarket('pt-BR')).toBe('BR');
    expect(relevanceMarket('es')).toBe('AR');
    expect(relevanceMarket('en')).toBeNull();
  });

  it('só aceita fuso IANA válido', () => {
    expect(isTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isTimeZone('Marte/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});

describe('textos', () => {
  it('preenche variáveis', () => {
    expect(fill('Olá, {name}!', { name: 'Ana' })).toBe('Olá, Ana!');
    expect(fill('{a} e {b}', { a: 1 })).toBe('1 e {b}');
  });

  it('escolhe o plural', () => {
    const forms = { one: '{count} jogo', other: '{count} jogos' };
    expect(plural('pt-BR', 1, forms)).toBe('1 jogo');
    expect(plural('pt-BR', 3, forms)).toBe('3 jogos');
    expect(plural('en', 0, { one: '{count} match', other: '{count} matches' })).toBe('0 matches');
  });

  it('marca trechos com tags', () => {
    const out = rich('Use <c>?locale=</c> na query', { c: (s) => `[${s}]` }) as unknown[];
    expect(out).toHaveLength(3);
    expect(out[0]).toBe('Use ');
    expect(out[2]).toBe(' na query');
    expect(rich('sem tags', {})).toBe('sem tags');
  });

  it('pega o texto da API no idioma certo', () => {
    expect(localized({ 'es-AR': 'En la pelea' }, 'es')).toBe('En la pelea');
    expect(localized({ 'es-AR': 'En la pelea' }, 'en')).toBe('En la pelea');
    expect(localized({ 'pt-BR': 'Na briga', en: 'In the race' }, 'en')).toBe('In the race');
    expect(localized({ 'pt-BR': 'Na briga' }, 'pt-BR')).toBe('Na briga');
    expect(localized({ es: 'Final' }, 'es')).toBe('Final');
    expect(localized(null, 'pt-BR')).toBe('');
  });

  it('escreve a posição em cada idioma', () => {
    expect(ordinal('pt-BR', 2)).toBe('2º');
    expect(ordinal('es', 2)).toBe('2.º');
    expect(['1st', '2nd', '3rd', '4th', '11th', '22nd'].join()).toBe(
      [1, 2, 3, 4, 11, 22].map((n) => ordinal('en', n)).join(),
    );
  });
});

describe('datas e números', () => {
  const iso = '2026-10-24T19:00:00Z';

  it('formata no idioma e no fuso de quem vê', () => {
    expect(createFormatters('pt-BR', 'America/Sao_Paulo').time(iso)).toBe('16:00');
    expect(createFormatters('es', 'America/Argentina/Buenos_Aires').time(iso)).toBe('16:00');
    expect(createFormatters('en', 'Europe/London').time(iso)).toMatch(/^8:00\sPM$/);
  });

  it('data de calendário não muda com o fuso', () => {
    expect(createFormatters('pt-BR', 'Pacific/Kiritimati').calendarDate('1990-05-01')).toBe('01/05/1990');
    expect(createFormatters('en', 'Pacific/Midway').calendarDate('1990-05-01')).toBe('05/01/1990');
  });

  it('separa milhares no idioma', () => {
    expect(createFormatters('pt-BR', 'UTC').number(45000)).toBe('45.000');
    expect(createFormatters('en', 'UTC').number(45000)).toBe('45,000');
  });
});

describe('cache dos formatadores (#2150)', () => {
  it('uma entrada por fuso, qualquer que seja a grafia do cookie', () => {
    const a = createFormatters('pt-BR', 'America/Sao_Paulo');
    expect(createFormatters('pt-BR', 'america/sao_paulo')).toBe(a);
    expect(createFormatters('pt-BR', 'AMERICA/SAO_PAULO').timeZone).toBe('America/Sao_Paulo');
  });

  it('não passa do teto, mesmo com muitos fusos diferentes', () => {
    const zones = Intl.supportedValuesOf('timeZone');
    for (const tz of zones) createFormatters('en', tz);
    expect(zones.length).toBeGreaterThan(FORMATTERS_CACHE_MAX);
    expect(formattersCacheSize()).toBeLessThanOrEqual(FORMATTERS_CACHE_MAX);
  });
});

describe('formato regional do espanhol (#2207)', () => {
  it('texto em es, números e moeda pelo mercado; sem mercado, es-419; nunca es puro', () => {
    expect(formatLocale('es', 'AR')).toBe('es-AR');
    expect(formatLocale('es', 'es-MX')).toBe('es-MX');
    expect(formatLocale('es', 'co')).toBe('es-CO');
    expect(formatLocale('es', null)).toBe('es-419');
    expect(formatLocale('es', 'ZZ')).toBe('es-419');
    expect(formatLocale('es', 'x"><')).toBe('es-419');
    expect(formatLocale('pt-BR', 'AR')).toBe('pt-BR');
    expect(formatLocale('en', 'MX')).toBe('en');
  });

  it('Argentina, México e sem mercado', () => {
    expect(numberFormat({ locale: 'es', region: 'AR' }).format(1200)).toBe('1.200');
    expect(formatMoney(5, 'usd', { locale: 'es', region: 'AR' })).toBe('US$\u00a05,00');
    expect(numberFormat({ locale: 'es', region: 'MX' }).format(1200)).toBe('1,200');
    expect(formatMoney(5, 'USD', { locale: 'es', region: 'MX' })).toBe(
      new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'USD' }).format(5),
    );
    expect(formatMoney(5, 'USD', 'es')).toBe(
      new Intl.NumberFormat('es-419', { style: 'currency', currency: 'USD' }).format(5),
    );
    expect(numberFormat('es').resolvedOptions().locale).toBe('es-419');
  });

  it('os formatadores da página seguem o mercado', () => {
    expect(createFormatters('es', 'UTC', 'AR').number(1200)).toBe('1.200');
    expect(createFormatters('es', 'UTC', 'es-MX').number(1200)).toBe('1,200');
    expect(createFormatters('es', 'UTC').intlLocale).toBe('es-419');
    expect(createFormatters('es', 'UTC', 'AR').money(5, 'USD')).toBe('US$\u00a05,00');
  });
});

describe('formatos tirados do Intl (#2170)', () => {
  it('padrão de data numérica e início da semana por idioma', () => {
    expect(numericDatePattern('pt-BR')).toBe('dd/MM/yyyy');
    expect(numericDatePattern('es')).toBe('dd/MM/yyyy');
    expect(numericDatePattern('en')).toBe('MM/dd/yyyy');
    expect(weekStartsOn('en')).toBe(0);
    expect(weekStartsOn('pt-BR')).toBe(0);
    expect(weekStartsOn('es')).toBe(1);
  });

  it('ciclo de hora: 12 h em inglês, 24 h nos outros', () => {
    expect(hourOptions('en').hourCycle).toBe('h12');
    expect(hourOptions('es').hourCycle).toBe('h23');
  });
});

describe('página do evento (#2145, #2147)', () => {
  it('só o espanhol busca o país do time para a voz do conteúdo', () => {
    expect(contentLocaleNeedsCountry('pt-BR')).toBe(false);
    expect(contentLocaleNeedsCountry('en')).toBe(false);
    expect(contentLocaleNeedsCountry('es')).toBe(true);
  });

  it('?country= só aceita os mercados atendidos; o resto cai no do idioma', () => {
    expect(watchMarket('mx', 'pt-BR')).toBe('MX');
    expect(watchMarket(' ar ', 'pt-BR')).toBe('AR');
    expect(watchMarket('ZZ', 'pt-BR')).toBe('BR');
    expect(watchMarket('ZZ', 'es')).toBe('AR');
    expect(watchMarket('x'.repeat(500), 'en')).toBe('BR');
    expect(watchMarket(['MX'], 'pt-BR')).toBe('BR');
    expect(watchMarket(undefined, 'es')).toBe('AR');
  });
});
