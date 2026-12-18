/**
 * Seed mínimo da onda 0 (docs/qa/README.md, "Dados de teste"), gravado no banco descartável antes de a API e a demo
 * subirem:
 *
 * - a organização da própria Galaxie (cliente zero) com uma marca `enterprise` ativa: a chave dela é a
 *   `GALAXIE_DEMO_KEY` da demo, como em produção;
 * - a organização e a marca de referência do cliente (`marca-e2e`), no plano do cadastro (Fan Experience), em `trial`,
 *   com uma chave secreta `gs_test_…`;
 * - o cadastro em autoatendimento ligado em `ops.runtime_setting` (`SIGNUP_ENABLED=on`, `SIGNUP_TERMS_VERSION=e2e`),
 *   para as ondas seguintes; nunca no ambiente de produção.
 *
 * As pessoas (admin e cliente) não entram aqui: o schema `demo_auth` é criado pela demo na subida, que também cria o
 * primeiro admin (`DEMO_ADMIN_EMAIL`); o cliente é criado pelo admin no projeto `setup`, pela rota do produto.
 *
 * Mesmos caminhos do produto, pelos pacotes (o teste não importa `apps/*`): o catálogo e a máquina de estados de
 * `@galaxie/billing` (`recordTenantCreated` + `transitionTenantState`, como o provisionamento da demo faz) e a emissão de
 * chave de `@galaxie/db/api-keys`. O texto das chaves só existe no retorno: vai para o processo do Playwright por
 * variável de ambiente, nunca para arquivo nem para log.
 */
import {
  loadCatalog,
  recordCatalogVersion,
  recordTenantCreated,
  transitionTenantState,
  type Catalog,
} from '@galaxie/billing';
import {
  apiKey,
  closeDb,
  createDb,
  organization,
  tenant,
  tenantCountry,
  type ApiModule,
  type ApiPlan,
  type Database,
} from '@galaxie/db';
import { createApiKey } from '@galaxie/db/api-keys';
import type { TenantState } from '@galaxie/db/schema';
import { createPublishableKey, saveWidget, type WidgetConfig } from '@galaxie/db/widgets';
import { eq } from 'drizzle-orm';
import { recordKeyEvent } from '@galaxie/db/key-events';
import { writeRuntimeSetting } from '@galaxie/db/runtime-settings';

import { CLIENT_TENANT_SLUG, DEMO_URL } from './env.ts';
import { seedSports, type SportsSeed } from './sports.ts';

/** Quem grava (created_by, actor dos eventos). */
const ACTOR = 'cli:e2e-seed';

/**
 * Origem do "portal" do cliente no cenário do widget no ar (#1324): o teste sobe um servidor http nela só durante o
 * arquivo. É loopback porque a chave publicável de teste só aceita localhost, 127.0.0.1 e [::1].
 */
export const PORTAL_ORIGIN = 'http://127.0.0.1:4555';

/** Prazo do trial da marca de referência. */
const TRIAL_DAYS = 14;

export interface SeedResult {
  /** Marca de referência do cliente. */
  clientTenantId: string;
  /** Chave secreta `gs_test_…` da marca de referência. */
  clientApiKey: string;
  /** Chave da marca da Galaxie, que a demo usa para chamar a API. */
  demoApiKey: string;
  /** Chave secreta da marca de referência já revogada. */
  revokedApiKey: string;
  /** Chave publicável `gs_pk_test_…` da marca de referência, com a origem da demo permitida. */
  publishableKey: string;
  /** Marca só do cenário do console (#1322), em trial no Fan Experience: o teste muda chaves, módulos e equipe dela. */
  consoleTenantId: string;
  /** Chave secreta `gs_test_…` dessa marca (o passo "Primeira chamada" do checklist). */
  consoleApiKey: string;
  /** Marca do cenário de Campanhas e Prêmios (#941, #945), com o módulo Gamificação e o Brasil como país-alvo. */
  campaignTenantId: string;
  /** Marca do cenário do widget no ar (#1324), com a chave publicável presa à origem do portal de teste. */
  widget: { tenantId: string; publishableKey: string; portalOrigin: string; visualWidgetId: string };
  /** Marcas do cenário do painel da equipe (#1323), cada uma levada pelo teste por um caminho do ciclo de vida. */
  lifecycle: LifecycleSeed;
  /** Chave de uma marca ativa que só contratou futebol (esporte fora do plano). */
  footballOnlyApiKey: string;
  /** Chave de uma marca em cada estado sem acesso (ou com acesso restrito) da máquina de estados. */
  stateKeys: Record<StateCase, string>;
  sports: SportsSeed;
}

/** Marcas do painel da equipe: duas na fila de revisão, uma em trial para o ciclo e outra para estender o prazo. */
export interface LifecycleSeed {
  /** Em revisão, sem chave: a equipe aprova e as chaves nascem. */
  approve: { tenantId: string; name: string };
  /** Em revisão, com chave de teste: a equipe recusa e a chave passa a ouvir 401 `TENANT_REJECTED`. */
  reject: { tenantId: string; name: string; key: string };
  /** Em trial: suspender, reativar e cancelar. */
  cycle: { tenantId: string; name: string; key: string };
  /** Em trial: estender o prazo. */
  extend: { tenantId: string; name: string; key: string };
}

/** Estados da máquina (F3) que o cenário da API confere, cada um numa marca própria. */
export const STATE_CASES = [
  'pending_review',
  'rejected',
  'trial_expired',
  'suspended',
  'cancelled',
  'past_due',
] as const;
export type StateCase = (typeof STATE_CASES)[number];

/** Caminho de `draft` até cada estado, pelas transições permitidas (`TENANT_TRANSITIONS`). */
const STATE_PATH: Record<StateCase | 'trial' | 'active', TenantState[]> = {
  trial: ['trial'],
  active: ['active'],
  pending_review: ['pending_review'],
  rejected: ['pending_review', 'rejected'],
  trial_expired: ['trial', 'trial_expired'],
  suspended: ['active', 'suspended'],
  cancelled: ['active', 'cancelled'],
  past_due: ['active', 'past_due'],
};

interface BrandInput {
  slug: string;
  name: string;
  isGalaxie: boolean;
  plan: ApiPlan;
  /** Estado final; `trial` tem prazo (como no cadastro), `active` é a jornada assistida (contrato). */
  state: keyof typeof STATE_PATH;
  /** Esportes contratados; vazio = todos. */
  sports?: string[];
  /** Revisão do cadastro da organização (`pending` = na fila da equipe). */
  reviewStatus?: 'none' | 'pending';
  /** false = nasce sem chave, como o cadastro que ficou em revisão (a aprovação emite). */
  withKey?: boolean;
  /** Módulos além dos do plano (ex.: Gamificação, que nenhum plano traz). */
  extraModules?: ApiModule[];
  /** Países-alvo do cliente (`engage.tenant_country`), o primeiro é o principal. */
  countries?: string[];
}

/** Organização + marca (draft → estado final, com os eventos da máquina de estados) + uma chave `test`. */
async function createBrand(db: Database, catalog: Catalog, input: BrandInput, now: Date) {
  const plan = catalog.plans[input.plan];
  if (!plan) throw new Error(`Plano ${input.plan} fora do catálogo.`);
  const tenantId = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(organization)
      .values({
        slug: input.slug,
        name: input.name,
        country: 'BR',
        currency: 'brl',
        billingEntity: 'ltda',
        capacityTier: 'C1',
        reviewStatus: input.reviewStatus ?? 'none',
        locale: 'pt-BR',
        isGalaxie: input.isGalaxie,
        createdBy: ACTOR,
      })
      .returning({ id: organization.id });
    const [row] = await tx
      .insert(tenant)
      .values({
        slug: input.slug,
        name: input.name,
        plan: input.plan,
        modules: [...new Set([...plan.modules, ...(input.extraModules ?? [])])],
        markets: input.state === 'trial' ? ['BR'] : [],
        sports: input.sports ?? [],
        rateLimitPerMinute: plan.rateLimitPerMinute,
        dailyRequestQuota: plan.dailyRequestQuota,
        trialEndsAt: STATE_PATH[input.state].includes('trial')
          ? new Date(now.getTime() + TRIAL_DAYS * 86_400_000)
          : null,
        catalogVersion: catalog.version,
        organizationId: org!.id,
        // a máquina de estados (F3): nasce em draft e muda logo abaixo, na mesma transação
        state: 'draft',
        stateSince: now,
      })
      .returning({ id: tenant.id });
    const id = row!.id;
    for (const [i, country] of (input.countries ?? []).entries())
      await tx.insert(tenantCountry).values({ tenantId: id, country, isPrimary: i === 0, updatedBy: ACTOR });
    await recordTenantCreated(tx, id, { cause: 'provision', actor: ACTOR, now });
    for (const to of STATE_PATH[input.state])
      await transitionTenantState(tx, id, to, { cause: 'provision', actor: ACTOR, now });
    return id;
  });
  if (input.withKey === false) return { tenantId, key: '' };
  const key = await createApiKey(db, tenantId, { env: 'test', label: 'e2e' });
  await recordKeyEvent(db, {
    tenantId,
    keyKind: 'secret',
    keyId: key.id,
    prefix: key.prefix,
    action: 'issued',
    actor: ACTOR,
    detail: { env: 'test', label: 'e2e' },
  });
  return { tenantId, key: key.key };
}

export async function seed(url: string, now = new Date()): Promise<SeedResult> {
  const db = createDb(url, { profile: 'job', applicationName: 'galaxie-e2e-seed' });
  try {
    const catalog = loadCatalog();
    await recordCatalogVersion(db, catalog.version);
    const galaxie = await createBrand(
      db,
      catalog,
      { slug: 'galaxie-e2e', name: 'Galaxie (E2E)', isGalaxie: true, plan: 'enterprise', state: 'active' },
      now,
    );
    const client = await createBrand(
      db,
      catalog,
      {
        slug: CLIENT_TENANT_SLUG,
        name: 'Marca E2E',
        isGalaxie: false,
        plan: 'fan_experience',
        state: 'trial',
      },
      now,
    );
    const revoked = await createApiKey(db, client.tenantId, { env: 'test', label: 'e2e revogada' });
    await db.update(apiKey).set({ revokedAt: now }).where(eq(apiKey.id, revoked.id));
    const publishable = await createPublishableKey(db, {
      tenantId: client.tenantId,
      name: 'e2e',
      env: 'test',
      allowedOrigins: [DEMO_URL],
      actor: ACTOR,
    });
    const consoleBrand = await createBrand(
      db,
      catalog,
      {
        slug: 'marca-e2e-console',
        name: 'Marca E2E Console',
        isGalaxie: false,
        plan: 'fan_experience',
        state: 'trial',
      },
      now,
    );
    const footballOnly = await createBrand(
      db,
      catalog,
      {
        slug: 'marca-e2e-futebol',
        name: 'Marca E2E Futebol',
        isGalaxie: false,
        plan: 'fan_experience',
        state: 'active',
        sports: ['football'],
      },
      now,
    );
    const stateKeys = {} as Record<StateCase, string>;
    for (const state of STATE_CASES) {
      const brand = await createBrand(
        db,
        catalog,
        {
          slug: `marca-e2e-${state.replace('_', '-')}`,
          name: `Marca E2E ${state}`,
          isGalaxie: false,
          plan: 'fan_experience',
          state,
        },
        now,
      );
      stateKeys[state] = brand.key;
    }
    const widgetBrand = await createBrand(
      db,
      catalog,
      {
        slug: 'marca-e2e-widget',
        name: 'Marca E2E Widget',
        isGalaxie: false,
        plan: 'fan_experience',
        state: 'trial',
      },
      now,
    );
    const portal = await createPublishableKey(db, {
      tenantId: widgetBrand.tenantId,
      name: 'portal e2e',
      env: 'test',
      allowedOrigins: [PORTAL_ORIGIN],
      actor: ACTOR,
    });
    const lifecycleBrand = async (
      slug: string,
      name: string,
      state: 'pending_review' | 'trial',
      withKey = true,
    ) => {
      const brand = await createBrand(
        db,
        catalog,
        {
          slug,
          name,
          isGalaxie: false,
          plan: 'fan_experience',
          state,
          withKey,
          ...(state === 'pending_review' ? { reviewStatus: 'pending' as const } : {}),
        },
        now,
      );
      return { tenantId: brand.tenantId, name, key: brand.key };
    };
    // Campanhas e Prêmios (#941, #945): marca com Gamificação e o Brasil como país-alvo; o Dono e o programa nascem no teste
    const campaignBrand = await createBrand(
      db,
      catalog,
      {
        slug: 'marca-e2e-campanhas',
        name: 'Marca E2E Campanhas',
        isGalaxie: false,
        plan: 'fan_experience',
        state: 'active',
        extraModules: ['gamification'],
        countries: ['BR'],
      },
      now,
    );
    const approve = await lifecycleBrand('marca-e2e-aprovar', 'Marca E2E Aprovar', 'pending_review', false);
    const lifecycle: LifecycleSeed = {
      approve: { tenantId: approve.tenantId, name: approve.name },
      reject: await lifecycleBrand('marca-e2e-recusar', 'Marca E2E Recusar', 'pending_review'),
      cycle: await lifecycleBrand('marca-e2e-ciclo', 'Marca E2E Ciclo', 'trial'),
      extend: await lifecycleBrand('marca-e2e-prazo', 'Marca E2E Prazo', 'trial'),
    };
    const sports = await seedSports(db, now);
    // Teste visual (#1325): o placar do jogo encerrado, fixo, no portal da marca do widget e no Builder da marca de
    // referência (o widget do Builder não muda entre execuções, ao contrário dos que os cenários criam)
    const visualConfig = (eventId: string): WidgetConfig => ({
      theme: {
        mode: 'dark',
        primary: '#e11d48',
        background: '#0b0d12',
        surface: '#131722',
        foreground: '#f3f5fa',
        mutedForeground: '#8d95a8',
        border: '#252b39',
        radius: 12,
        density: 'comfortable',
        fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      },
      locale: 'pt-BR',
      market: 'BR',
      defaults: { sport: 'football', eventId },
    });
    const visualWidget = await saveWidget(db, {
      tenantId: widgetBrand.tenantId,
      kind: 'match_card',
      name: 'Placar visual',
      config: visualConfig(sports.finishedEventId),
      createdBy: ACTOR,
    });
    await saveWidget(db, {
      tenantId: client.tenantId,
      kind: 'match_card',
      name: 'Placar da marca',
      config: visualConfig(sports.finishedEventId),
      createdBy: ACTOR,
    });
    await writeRuntimeSetting(db, { key: 'SIGNUP_ENABLED', value: 'on', valueType: 'enum', by: ACTOR });
    await writeRuntimeSetting(db, {
      key: 'SIGNUP_TERMS_VERSION',
      value: 'e2e',
      valueType: 'text',
      by: ACTOR,
    });
    return {
      clientTenantId: client.tenantId,
      clientApiKey: client.key,
      demoApiKey: galaxie.key,
      revokedApiKey: revoked.key,
      publishableKey: publishable.key,
      footballOnlyApiKey: footballOnly.key,
      consoleTenantId: consoleBrand.tenantId,
      consoleApiKey: consoleBrand.key,
      campaignTenantId: campaignBrand.tenantId,
      lifecycle,
      widget: {
        tenantId: widgetBrand.tenantId,
        publishableKey: portal.key,
        portalOrigin: PORTAL_ORIGIN,
        visualWidgetId: visualWidget.id,
      },
      stateKeys,
      sports,
    };
  } finally {
    await closeDb(db);
  }
}
