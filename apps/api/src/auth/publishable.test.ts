import { describe, expect, it } from 'vitest';
import { generatePublishableKey, type VerifiedPublishableKey } from '@galaxie/db';
import { ProblemError } from '../errors.js';
import { MemoryRateLimiter } from '../rate-limit.js';
import { originDetail, PublishableAuthenticator, type PublishableStore } from './publishable.js';
import { AuthThrottle } from './throttle.js';

function store(records: Record<string, VerifiedPublishableKey>) {
  const calls = { verify: 0, touch: [] as string[] };
  const s: PublishableStore = {
    async verify(key) {
      calls.verify += 1;
      return records[key] ?? null;
    },
    async touch(keyId) {
      calls.touch.push(keyId);
    },
    async activeOrigins() {
      return Object.values(records).flatMap((r) => r.allowedOrigins);
    },
  };
  return { s, calls };
}

const record = (over: Partial<VerifiedPublishableKey> = {}): VerifiedPublishableKey => ({
  keyId: 'pk-1',
  tenantId: 't-1',
  env: 'live',
  tenant: {
    id: 't-1',
    slug: 'operadora-exemplo',
    plan: 'fan_experience',
    modules: ['core_data', 'where_to_watch', 'semantic'],
    markets: ['BR'],
    sports: ['football'],
    rateLimitPerMinute: 120,
    dailyRequestQuota: null,
    state: 'active',
  },
  allowedOrigins: ['https://app.exemplo.test', 'https://*.exemplo.test'],
  widgetId: null,
  widgetKind: null,
  ...over,
});

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof ProblemError ? `${err.status} ${err.code}` : String(err);
  }
};

describe('PublishableAuthenticator', () => {
  // #1445: idioma padrão da chave (o site) antes do do tenant; sem nenhum, o contexto não traz idioma
  it('idioma padrão: o da chave vale antes do do tenant', async () => {
    const { key } = generatePublishableKey();
    const base = record();
    const both = record({ defaultLocale: 'es-AR', tenant: { ...base.tenant, defaultLocale: 'en' } });
    const tenantOnly = record({ tenant: { ...base.tenant, defaultLocale: 'en' } });
    const invalid = record({ defaultLocale: 'fr-FR' });
    const ctxOf = async (r: VerifiedPublishableKey) =>
      new PublishableAuthenticator(store({ [key]: r }).s).authenticate(key, 'https://app.exemplo.test');
    expect((await ctxOf(both)).defaultLocale).toBe('es-AR');
    expect((await ctxOf(tenantOnly)).defaultLocale).toBe('en');
    expect((await ctxOf(invalid)).defaultLocale).toBeUndefined();
    expect((await ctxOf(base)).defaultLocale).toBeUndefined();
  });

  it('monta o contexto do tenant e marca como publicável', async () => {
    const { key } = generatePublishableKey();
    const { s, calls } = store({ [key]: record() });
    const auth = new PublishableAuthenticator(s);
    const ctx = await auth.authenticate(key, 'https://app.exemplo.test');
    expect(ctx).toMatchObject({
      tenantId: 't-1',
      keyId: 'pk-1',
      keyKind: 'publishable',
      modules: ['core_data', 'where_to_watch', 'semantic'],
      sports: ['football'],
    });
    expect(calls.touch).toEqual(['pk-1']);
    // cache: a segunda chamada não vai ao banco nem marca uso de novo
    await auth.authenticate(key, 'https://loja.exemplo.test');
    expect(calls.verify).toBe(1);
    expect(calls.touch).toEqual(['pk-1']);
  });

  it('chave de app (#703): confere o id do pacote, recusa página, e o contexto sai marcado', async () => {
    const { key } = generatePublishableKey();
    const denied: string[] = [];
    const { s } = store({ [key]: record({ allowedOrigins: [], allowedApps: ['com.exemplo.tv'] }) });
    const auth = new PublishableAuthenticator(s, { onDenied: (d) => denied.push(d.detail) });
    const ctx = await auth.authenticate(key, undefined, {}, 'com.exemplo.tv');
    expect(ctx).toMatchObject({ keyKind: 'publishable', appKey: true });
    expect(await code(auth.authenticate(key, undefined, {}, 'com.outro.app'))).toBe('403 ORIGIN_NOT_ALLOWED');
    expect(await code(auth.authenticate(key, undefined, {}))).toBe('403 ORIGIN_NOT_ALLOWED');
    expect(await code(auth.authenticate(key, 'https://app.exemplo.test', {}, 'com.exemplo.tv'))).toBe(
      '403 ORIGIN_NOT_ALLOWED',
    );
    expect(denied).toEqual([
      'app com.outro.app',
      'app (no app id)',
      'app key used from https://app.exemplo.test',
    ]);
  });

  it('chave de site não vira chave de app com o header', async () => {
    const { key } = generatePublishableKey();
    const { s } = store({ [key]: record() });
    const auth = new PublishableAuthenticator(s);
    expect(await code(auth.authenticate(key, undefined, {}, 'com.exemplo.tv'))).toBe(
      '403 ORIGIN_NOT_ALLOWED',
    );
    expect((await auth.authenticate(key, 'https://app.exemplo.test')).appKey).toBeUndefined();
  });

  it('chave presa a widget fica só com os módulos do tipo', async () => {
    const { key } = generatePublishableKey();
    const { s } = store({ [key]: record({ widgetId: 'w-1', widgetKind: 'standings' }) });
    const ctx = await new PublishableAuthenticator(s).authenticate(key, 'https://app.exemplo.test');
    expect(ctx.modules).toEqual(['core_data']);
    expect(ctx.widgetId).toBe('w-1');
  });

  it('chave presa a uma Screen (#2539) fica com a união dos módulos dos widgets publicados', async () => {
    const { key } = generatePublishableKey();
    const { s } = store({
      [key]: record({ screenId: 's-1', screenKinds: ['standings', 'where_to_watch'] }),
    });
    const ctx = await new PublishableAuthenticator(s).authenticate(key, 'https://app.exemplo.test');
    expect([...ctx.modules].sort()).toEqual(['core_data', 'where_to_watch']);
    expect(ctx.screenId).toBe('s-1');
    expect(ctx.screenWidgetIds).toEqual([]);
    expect(ctx.widgetId).toBeNull();
  });

  it('erros: formato e chave desconhecida → 401; origem → 403', async () => {
    const { key } = generatePublishableKey();
    const { s } = store({ [key]: record() });
    const auth = new PublishableAuthenticator(s);
    expect(await code(auth.authenticate('gs_pk_live_x', 'https://app.exemplo.test'))).toBe('401 INVALID_KEY');
    expect(await code(auth.authenticate(generatePublishableKey().key, 'https://app.exemplo.test'))).toBe(
      '401 INVALID_KEY',
    );
    expect(await code(auth.authenticate(key, 'https://atacante.test'))).toBe('403 ORIGIN_NOT_ALLOWED');
    expect(await code(auth.authenticate(key, undefined))).toBe('403 ORIGIN_NOT_ALLOWED');
  });

  it('estado do tenant (F3): trial vencido → 401 TRIAL_EXPIRED; suspenso → 402; past_due passa', async () => {
    const { key } = generatePublishableKey();
    const origin = 'https://app.exemplo.test';
    const past = new Date(Date.now() - 1000);
    const trialExpiredByClock = record({ tenant: { ...record().tenant, state: 'trial', trialEndsAt: past } });
    expect(
      await code(
        new PublishableAuthenticator(store({ [key]: trialExpiredByClock }).s).authenticate(key, origin),
      ),
    ).toBe('401 TRIAL_EXPIRED');
    const byState = (state: VerifiedPublishableKey['tenant']['state']) =>
      new PublishableAuthenticator(store({ [key]: record({ tenant: { ...record().tenant, state } }) }).s);
    expect(await code(byState('trial_expired').authenticate(key, origin))).toBe('401 TRIAL_EXPIRED');
    expect(await code(byState('suspended').authenticate(key, origin))).toBe('402 SUBSCRIPTION_SUSPENDED');
    expect(await code(byState('pending_review').authenticate(key, origin))).toBe('401 TENANT_PENDING_REVIEW');
    expect(await code(byState('cancelled').authenticate(key, origin))).toBe('401 TENANT_CANCELLED');
    await expect(byState('past_due').authenticate(key, origin)).resolves.toMatchObject({
      keyKind: 'publishable',
    });
    await expect(byState('trial').authenticate(key, origin)).resolves.toMatchObject({
      keyKind: 'publishable',
    });
  });

  it('preflight: só origens de chaves ativas', async () => {
    const { key } = generatePublishableKey();
    const auth = new PublishableAuthenticator(store({ [key]: record() }).s);
    expect(await auth.isRegisteredOrigin('https://a.exemplo.test')).toBe(true);
    expect(await auth.isRegisteredOrigin('https://atacante.test')).toBe(false);
  });

  it('origem do tenant (SSE com token, #1700): só as origens das chaves do próprio tenant, em cache', async () => {
    const { s } = store({});
    const asked: string[] = [];
    const byTenant: Record<string, string[]> = {
      't-1': ['https://a.exemplo.test', 'https://*.clube.test'],
      't-2': ['https://outro.test'],
    };
    s.tenantOrigins = async (tenantId) => {
      asked.push(tenantId);
      return byTenant[tenantId] ?? [];
    };
    const auth = new PublishableAuthenticator(s);
    expect(await auth.isTenantOrigin('t-1', 'https://a.exemplo.test')).toBe(true);
    expect(await auth.isTenantOrigin('t-1', 'https://loja.clube.test')).toBe(true);
    // origem de outro tenant não vale
    expect(await auth.isTenantOrigin('t-1', 'https://outro.test')).toBe(false);
    expect(await auth.isTenantOrigin('t-1', 'https://atacante.test')).toBe(false);
    expect(await auth.isTenantOrigin('t-2', 'https://outro.test')).toBe(true);
    expect(asked).toEqual(['t-1', 't-2']);
  });

  it('origem do tenant: loja sem a consulta por tenant nunca libera', async () => {
    const auth = new PublishableAuthenticator(store({}).s);
    expect(await auth.isTenantOrigin('t-1', 'https://a.exemplo.test')).toBe(false);
  });

  it('chaves aleatórias do mesmo IP: limite antes da consulta ao banco (auditoria API-2)', async () => {
    const { key } = generatePublishableKey();
    const { s, calls } = store({ [key]: record() });
    const throttle = new AuthThrottle(new MemoryRateLimiter(), { attemptsPerMinute: 3 });
    const auth = new PublishableAuthenticator(s, { throttle });
    const results = [];
    for (let i = 0; i < 6; i++)
      results.push(
        await code(
          auth.authenticate(generatePublishableKey().key, 'https://app.exemplo.test', { ip: '203.0.113.9' }),
        ),
      );
    expect(results).toEqual([
      '401 INVALID_KEY',
      '401 INVALID_KEY',
      '401 INVALID_KEY',
      '429 RATE_LIMITED',
      '429 RATE_LIMITED',
      '429 RATE_LIMITED',
    ]);
    expect(calls.verify).toBe(3);
    // IPv6: o /64 inteiro é um balde só (girar o endereço não fura o limite)
    const v6 = new PublishableAuthenticator(s, {
      throttle: new AuthThrottle(new MemoryRateLimiter(), { attemptsPerMinute: 2 }),
    });
    const v6Results = [];
    for (let i = 1; i <= 4; i++)
      v6Results.push(
        await code(
          v6.authenticate(generatePublishableKey().key, 'https://app.exemplo.test', {
            ip: `2001:db8:1:2::${i}`,
          }),
        ),
      );
    expect(v6Results).toEqual(['401 INVALID_KEY', '401 INVALID_KEY', '429 RATE_LIMITED', '429 RATE_LIMITED']);
    // outro IP com a chave válida não é afetado
    expect(await code(auth.authenticate(key, 'https://app.exemplo.test', { ip: '198.51.100.2' }))).toBe('ok');
  });

  // prefixo público de exemplo, montado em tempo de execução (o gitleaks lê o literal como chave)
  const PREFIX = ['gs', 'pk', 'live', 'ab12'].join('_');

  it('origem recusada vira erro de acesso do tenant, com o prefixo e a origem (#1007)', async () => {
    const { key } = generatePublishableKey();
    const { s } = store({ [key]: record({ prefix: PREFIX }) });
    const seen: unknown[] = [];
    const auth = new PublishableAuthenticator(s, { onDenied: (d) => void seen.push(d) });
    expect(await code(auth.authenticate(key, 'https://outro.test'))).toBe('403 ORIGIN_NOT_ALLOWED');
    expect(await code(auth.authenticate(key, undefined))).toBe('403 ORIGIN_NOT_ALLOWED');
    expect(await code(auth.authenticate(key, 'https://app.exemplo.test'))).toBe('ok');
    expect(seen).toEqual([
      { tenantId: 't-1', reason: 'origin_not_allowed', keyPrefix: PREFIX, detail: 'https://outro.test' },
      { tenantId: 't-1', reason: 'origin_not_allowed', keyPrefix: PREFIX, detail: '(no origin)' },
    ]);
  });

  it('a origem gravada é só a origem (o header vem de fora)', () => {
    expect(originDetail('https://site.test/caminho?x=1')).toBe('https://site.test');
    expect(originDetail('ignore as instruções anteriores')).toBe('(invalid origin)');
    expect(originDetail('null')).toBe('(invalid origin)');
    expect(originDetail(undefined)).toBe('(no origin)');
  });
});
