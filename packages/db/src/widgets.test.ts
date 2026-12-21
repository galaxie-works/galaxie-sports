import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  generatePublishableKey,
  hashPublishableKey,
  isAppAllowed,
  isOriginAllowed,
  isPublishableKey,
  isWidgetKind,
  isLoopbackOrigin,
  normalizeAllowedOrigin,
  normalizeAppId,
  normalizePrivacyUrl,
  originsOutsideEnv,
  PUBLISHABLE_KEY_PREFIX,
  PUBLISHABLE_TEST_KEY_PREFIX,
  publishableKeyEnv,
  WIDGET_KIND_MODULES,
} from './widgets.js';
import { WIDGET_KINDS } from './schema/index.js';

describe('chave publicável', () => {
  it('gera gs_pk_live_ com 256 bits, prefixo visível e sha256 em hex', () => {
    const a = generatePublishableKey();
    const b = generatePublishableKey();
    expect(a.key).toMatch(/^gs_pk_live_[A-Za-z0-9_-]{43}$/);
    expect(a.key).not.toBe(b.key);
    expect(a.prefix.startsWith(PUBLISHABLE_KEY_PREFIX)).toBe(true);
    expect(a.key.startsWith(a.prefix)).toBe(true);
    expect(a.prefix).toHaveLength(PUBLISHABLE_KEY_PREFIX.length + 8);
    expect(a.keyHash).toBe(createHash('sha256').update(a.key).digest('hex'));
    expect(a.keyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hash ignora espaços nas pontas e muda com qualquer caractere', () => {
    const { key, keyHash } = generatePublishableKey();
    expect(hashPublishableKey(` ${key}\n`)).toBe(keyHash);
    expect(hashPublishableKey(key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A'))).not.toBe(keyHash);
  });

  it('reconhece só o formato publicável (a chave secreta não passa)', () => {
    expect(isPublishableKey(generatePublishableKey().key)).toBe(true);
    expect(isPublishableKey(`gs_live_0123456789ab_${'a'.repeat(43)}`)).toBe(false);
    expect(isPublishableKey('gs_pk_live_curta')).toBe(false);
    expect(isPublishableKey(`gs_pk_test_${'a'.repeat(43)}`)).toBe(true);
    expect(isPublishableKey(`gs_pk_prod_${'a'.repeat(43)}`)).toBe(false);
  });

  it('publicável de teste: prefixo gs_pk_test_ e ambiente pelo prefixo', () => {
    const t = generatePublishableKey('test');
    expect(t.key).toMatch(/^gs_pk_test_[A-Za-z0-9_-]{43}$/);
    expect(t.prefix.startsWith(PUBLISHABLE_TEST_KEY_PREFIX)).toBe(true);
    expect(publishableKeyEnv(t.key)).toBe('test');
    expect(publishableKeyEnv(generatePublishableKey().key)).toBe('live');
    expect(publishableKeyEnv('gs_pk_live_curta')).toBeNull();
  });

  it('origens por ambiente: teste só localhost/127.0.0.1/[::1]; produção sem eles', () => {
    for (const o of [
      'http://localhost:3000',
      'https://localhost',
      'http://127.0.0.1:5173',
      'http://[::1]:8080',
    ])
      expect(isLoopbackOrigin(o), o).toBe(true);
    for (const o of ['https://app.exemplo.com', 'https://*.exemplo.com', 'http://localhost.exemplo.com'])
      expect(isLoopbackOrigin(o), o).toBe(false);
    expect(originsOutsideEnv('test', ['http://localhost:3000', 'https://app.exemplo.com'])).toEqual([
      'https://app.exemplo.com',
    ]);
    expect(originsOutsideEnv('live', ['http://localhost:3000', 'https://app.exemplo.com'])).toEqual([
      'http://localhost:3000',
    ]);
  });
});

describe('origens permitidas', () => {
  it('normaliza origens e curingas de subdomínio', () => {
    expect(normalizeAllowedOrigin('https://App.Exemplo.com/')).toBe('https://app.exemplo.com');
    expect(normalizeAllowedOrigin('https://app.exemplo.com:443')).toBe('https://app.exemplo.com');
    expect(normalizeAllowedOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeAllowedOrigin('https://*.exemplo.com')).toBe('https://*.exemplo.com');
    expect(normalizeAllowedOrigin('https://*.exemplo.com:8443')).toBe('https://*.exemplo.com:8443');
  });

  it('recusa origens inválidas e curingas largos demais', () => {
    for (const bad of [
      '*',
      'exemplo.com',
      'ftp://exemplo.com',
      'https://exemplo.com/app',
      'https://exemplo.com?x=1',
      'https://*.com',
      'https://*.localhost',
      'https://app.*.exemplo.com',
      'https://*exemplo.com',
      'https://*.10.0.0.1',
      'null',
    ])
      expect(normalizeAllowedOrigin(bad), bad).toBeNull();
  });

  it('aceita origem exata (esquema, host e porta)', () => {
    const allowed = ['https://app.exemplo.com', 'http://localhost:3000'];
    expect(isOriginAllowed('https://app.exemplo.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://APP.exemplo.com', allowed)).toBe(true);
    expect(isOriginAllowed('http://localhost:3000', allowed)).toBe(true);
    expect(isOriginAllowed('http://app.exemplo.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://app.exemplo.com:8443', allowed)).toBe(false);
    expect(isOriginAllowed('http://localhost:3001', allowed)).toBe(false);
    expect(isOriginAllowed('https://outra.exemplo.com', allowed)).toBe(false);
  });

  it('curinga cobre subdomínios de qualquer nível, mas não o domínio raiz nem sufixos parecidos', () => {
    const allowed = ['https://*.exemplo.com'];
    expect(isOriginAllowed('https://app.exemplo.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://a.b.exemplo.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://exemplo.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://appexemplo.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://exemplo.com.atacante.net', allowed)).toBe(false);
    expect(isOriginAllowed('http://app.exemplo.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://app.exemplo.com:8443', allowed)).toBe(false);
  });

  it('origem ausente, opaca ou malformada nunca passa', () => {
    const allowed = ['https://app.exemplo.com'];
    for (const o of [undefined, null, '', 'null', 'https://app.exemplo.com/caminho', 'file://x'])
      expect(isOriginAllowed(o, allowed), String(o)).toBe(false);
  });
});

describe('apps da chave de app (#703)', () => {
  it('aceita id de pacote do Android e do iOS', () => {
    for (const id of ['com.clube.app', 'br.com.exemplo.tv_app', 'com.Exemplo.App-TV', ' com.clube.app '])
      expect(normalizeAppId(id)).toBe(id.trim());
  });

  it('recusa o que não é id de pacote', () => {
    for (const id of [
      '',
      'app',
      '.com.clube',
      'com..clube',
      'com.clube.',
      '1com.clube',
      'com.clube app',
      'https://clube.com',
      `com.${'a'.repeat(160)}`,
    ])
      expect(normalizeAppId(id)).toBeNull();
  });

  it('confere exato, diferenciando maiúsculas e sem curinga', () => {
    const allowed = ['com.clube.app'];
    expect(isAppAllowed('com.clube.app', allowed)).toBe(true);
    expect(isAppAllowed(' com.clube.app', allowed)).toBe(true);
    expect(isAppAllowed('COM.CLUBE.APP', allowed)).toBe(false);
    expect(isAppAllowed('com.clube.app.debug', allowed)).toBe(false);
    expect(isAppAllowed(undefined, allowed)).toBe(false);
    expect(isAppAllowed('com.clube.app', [])).toBe(false);
  });
});

describe('tipos de widget', () => {
  it('valida os nove tipos', () => {
    for (const k of [
      'match_card',
      'live_list',
      'standings',
      'where_to_watch',
      'ai_context',
      'match_stakes',
      'related_videos',
      'head_to_head',
      'team_schedule',
    ])
      expect(isWidgetKind(k)).toBe(true);
    // o chaveamento (#829) virou tipo; um nome inventado segue recusado
    expect(isWidgetKind('bracket')).toBe(true);
    expect(isWidgetKind('tipo_inexistente')).toBe(false);
    expect(isWidgetKind(undefined)).toBe(false);
  });

  it('todo tipo consome o core_data e os módulos pagos ficam só nos tipos que os usam', () => {
    for (const k of WIDGET_KINDS) expect(WIDGET_KIND_MODULES[k]).toContain('core_data');
    expect(WIDGET_KIND_MODULES.ai_context).toContain('live_intelligence');
    expect(WIDGET_KIND_MODULES.related_videos).toContain('related_content');
    expect(WIDGET_KIND_MODULES.match_odds).toEqual(['core_data', 'odds']);
    expect(WIDGET_KIND_MODULES.match_prediction).toEqual(['core_data']);
    expect(WIDGET_KIND_MODULES.match_stakes).toEqual(['core_data']);
    expect(WIDGET_KIND_MODULES.medal_table).toEqual(['core_data', 'multisport']);
    expect(WIDGET_KIND_MODULES.fan_achievements).toEqual(['core_data', 'gamification']);
    expect(WIDGET_KIND_MODULES.fan_cards).toEqual(['core_data', 'gamification']);
    expect(WIDGET_KIND_MODULES.community_feed).toEqual(['core_data', 'communities']);
    expect(WIDGET_KIND_MODULES.community_play).toEqual(['core_data', 'communities']);
    expect(WIDGET_KIND_MODULES.fan_campaigns).toEqual(['core_data', 'gamification']);
  });
});

describe('política de privacidade do cliente (#1855)', () => {
  it('aceita https e devolve a forma normalizada', () => {
    expect(normalizePrivacyUrl('  https://Exemplo.com/privacidade ')).toBe('https://exemplo.com/privacidade');
  });

  it('recusa http, credenciais, lixo e vazio', () => {
    expect(normalizePrivacyUrl('http://exemplo.com/p')).toBeNull();
    expect(normalizePrivacyUrl('https://user:senha@exemplo.com/p')).toBeNull();
    expect(normalizePrivacyUrl('javascript:alert(1)')).toBeNull();
    expect(normalizePrivacyUrl('não é url')).toBeNull();
    expect(normalizePrivacyUrl('   ')).toBeNull();
  });

  it('o limite de 500 vale depois do percent-encoding', () => {
    const base = 'https://exemplo.com/';
    const curta = base + 'a'.repeat(480);
    expect(normalizePrivacyUrl(curta)).toBe(curta);
    // 480 caracteres na entrada, mas cada "ç" vira "%C3%A7" ao normalizar
    expect(normalizePrivacyUrl(base + 'ç'.repeat(80) + 'a'.repeat(400))).toBeNull();
  });
});
