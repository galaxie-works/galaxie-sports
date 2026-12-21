/**
 * Galaxie Sports Builder: widgets salvos pela operadora e chaves publicáveis (docs/05 §1.3).
 *
 * A chave publicável vai no código do navegador, então não é segredo de verdade: o que a protege é
 * a lista de origens, o escopo só de leitura e o rate limit próprio na API. O banco guarda só o
 * sha256 da chave; o texto puro aparece uma única vez, no retorno de `createPublishableKey`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { recordKeyEvent } from './key-events.js';
import {
  publishableKey,
  screen,
  screenVersion,
  tenant,
  widget,
  WIDGET_KINDS,
  widgetTheme,
  type ApiModule,
  type ApiPlan,
  type TenantState,
  type WidgetConfig,
  type WidgetKind,
  type WidgetTheme,
} from './schema/index.js';

export type {
  WidgetConfig,
  WidgetDefaults,
  WidgetKind,
  WidgetShopConfig,
  WidgetShopStore,
  WidgetTheme,
} from './schema/index.js';

export type Widget = typeof widget.$inferSelect;

/** Módulos que cada tipo de widget consome. Uma chave presa a um widget só alcança estes módulos. */
export const WIDGET_KIND_MODULES: Record<WidgetKind, readonly ApiModule[]> = {
  match_card: ['core_data', 'where_to_watch'],
  match_timeline: ['core_data'],
  live_list: ['core_data'],
  score_ticker: ['core_data'],
  standings: ['core_data'],
  where_to_watch: ['core_data', 'where_to_watch'],
  ai_context: ['core_data', 'live_intelligence'],
  match_stakes: ['core_data'],
  related_videos: ['core_data', 'related_content'],
  head_to_head: ['core_data'],
  team_schedule: ['core_data'],
  team_card: ['core_data'],
  race_result: ['core_data'],
  race_weekend: ['core_data'],
  season_calendar: ['core_data'],
  athlete_profile: ['core_data'],
  fight_card: ['core_data'],
  equestrian_results: ['core_data'],
  equestrian_ranking: ['core_data'],
  equestrian_calendar: ['core_data'],
  rider_profile: ['core_data'],
  horse_profile: ['core_data'],
  medal_table: ['core_data', 'multisport'],
  country_today: ['core_data', 'multisport'],
  games_schedule: ['core_data', 'multisport'],
  country_athletes: ['core_data', 'multisport'],
  medal_history: ['core_data', 'multisport'],
  sidelined: ['core_data'],
  champions_gallery: ['core_data'],
  competition_leaders: ['core_data'],
  countdown: ['core_data', 'where_to_watch'],
  team_squad: ['core_data'],
  player_profile: ['core_data'],
  lineups: ['core_data'],
  match_prediction: ['core_data'],
  match_odds: ['core_data', 'odds'],
  team_stats: ['core_data'],
  transfer_market: ['core_data'],
  bracket: ['core_data'],
  channel_guide: ['core_data', 'where_to_watch'],
  match_stats: ['core_data'],
  // clássicos (base semântica) com o retrospecto e onde assistir de cada jogo
  upcoming_derbies: ['core_data', 'semantic', 'where_to_watch'],
  // Shopping (#925): produtos oficiais das entidades da página, por afiliado
  shop_the_game: ['core_data', 'shopping'],
  // chat ao vivo da sala do jogo (#976): ler a sala e o stream
  live_chat: ['core_data', 'live_chat'],
  // estante de Conquistas e Ranking do torcedor (#919)
  fan_achievements: ['core_data', 'gamification'],
  // álbum de Cartas do torcedor (#926)
  fan_cards: ['core_data', 'gamification'],
  // Feed da Comunidade (#939)
  community_feed: ['core_data', 'communities'],
  // Enquetes e trivia da Comunidade (#1936)
  community_play: ['core_data', 'communities'],
  // Campanhas e Prêmios do torcedor (#941, #945)
  fan_campaigns: ['core_data', 'gamification'],
  // Jogos do campeonato rodada a rodada (#2552)
  competition_fixtures: ['core_data'],
};

export function isWidgetKind(value: unknown): value is WidgetKind {
  return typeof value === 'string' && (WIDGET_KINDS as readonly string[]).includes(value);
}

// ─── widgets ────────────────────────────────────────────────────────────────────────────────────

/** Widgets ativos (não arquivados) do tenant, do mais recente ao mais antigo. */
export async function listWidgets(db: Database, tenantId: string): Promise<Widget[]> {
  return db
    .select()
    .from(widget)
    .where(and(eq(widget.tenantId, tenantId), isNull(widget.archivedAt)))
    .orderBy(desc(widget.updatedAt), desc(widget.id));
}

/** Widget pelo id, arquivado ou não (quem chama confere `tenantId` e `archivedAt`); null se não existe. */
export async function getWidget(db: Database, id: string): Promise<Widget | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db.select().from(widget).where(eq(widget.id, id)).limit(1);
  return row ?? null;
}

export interface SaveWidgetInput {
  tenantId: string;
  /** Ausente = cria; presente = atualiza (e incrementa `version`). */
  id?: string;
  kind: WidgetKind;
  name: string;
  config: WidgetConfig;
  /** Autor; só é gravado na criação. */
  createdBy: string;
}

/**
 * Cria ou atualiza um widget. Na atualização, `version` sobe 1 e `created_by` não muda.
 * Lança erro se o widget não existe, é de outro tenant ou está arquivado.
 */
export async function saveWidget(db: Database, input: SaveWidgetInput): Promise<Widget> {
  if (!isWidgetKind(input.kind)) throw new Error(`Tipo de widget inválido: ${String(input.kind)}`);
  const name = input.name.trim();
  if (!name) throw new Error('Nome do widget obrigatório.');

  const config = await withBrandTheme(db, input.tenantId, input.config);

  if (!input.id) {
    const [created] = await db
      .insert(widget)
      .values({
        tenantId: input.tenantId,
        kind: input.kind,
        name,
        config,
        createdBy: input.createdBy,
      })
      .returning();
    return created!;
  }

  const [updated] = UUID_RE.test(input.id)
    ? await db
        .update(widget)
        .set({
          kind: input.kind,
          name,
          config,
          version: sql`${widget.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(widget.id, input.id), eq(widget.tenantId, input.tenantId), isNull(widget.archivedAt)))
        .returning()
    : [];
  if (!updated) throw new Error(`Widget ${input.id} não encontrado para este tenant.`);
  return updated;
}

/**
 * Arquiva o widget (some da lista) e, na mesma transação, revoga as chaves publicáveis presas a ele:
 * elas já paravam de valer, e assim o painel também as mostra como revogadas. false se não havia o que
 * arquivar.
 */
export async function archiveWidget(db: Database, tenantId: string, id: string): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  return db.transaction(async (tx) => {
    const now = new Date();
    const rows = await tx
      .update(widget)
      .set({ archivedAt: now })
      .where(and(eq(widget.id, id), eq(widget.tenantId, tenantId), isNull(widget.archivedAt)))
      .returning({ id: widget.id });
    if (rows.length === 0) return false;
    const revoked = await tx
      .update(publishableKey)
      .set({ revokedAt: now })
      .where(
        and(
          eq(publishableKey.widgetId, id),
          eq(publishableKey.tenantId, tenantId),
          isNull(publishableKey.revokedAt),
        ),
      )
      .returning({ id: publishableKey.id, prefix: publishableKey.prefix });
    for (const k of revoked)
      await recordKeyEvent(tx, {
        tenantId,
        keyKind: 'publishable',
        keyId: k.id,
        prefix: k.prefix,
        action: 'revoked',
        actor: 'widget',
        detail: { widgetId: id, reason: 'widget arquivado' },
      });
    return true;
  });
}

// ─── temas da marca ─────────────────────────────────────────────────────────────────────────────

export type WidgetBrandTheme = typeof widgetTheme.$inferSelect;

/** Tema da marca com quantos widgets ativos o seguem. */
export interface WidgetBrandThemeSummary extends WidgetBrandTheme {
  widgetCount: number;
}

/** Temas da marca por tenant: padrão da faixa `core_data.widget_themes` (#1449); vale o `max` dos direitos. */
export const MAX_WIDGET_THEMES_PER_TENANT = 50;

/** O widget aponta para um tema da marca que não existe (apagado ou de outro tenant). */
export class BrandThemeNotFoundError extends Error {
  constructor(id: string) {
    super(`Tema da marca ${id} não encontrado para este tenant.`);
    this.name = 'BrandThemeNotFoundError';
  }
}

/** Já existe um tema da marca com este nome no tenant. */
export class BrandThemeNameTakenError extends Error {
  constructor(name: string) {
    super(`Já existe um tema da marca chamado "${name}".`);
    this.name = 'BrandThemeNameTakenError';
  }
}

/** O tenant chegou ao limite de temas da marca. */
export class BrandThemeLimitError extends Error {
  constructor(readonly max = MAX_WIDGET_THEMES_PER_TENANT) {
    super(`Limite de ${max} temas da marca por tenant.`);
    this.name = 'BrandThemeLimitError';
  }
}

/** Tema efetivo: o da marca com os ajustes do widget por cima (só as chaves conhecidas). */
export function applyThemeOverrides(base: WidgetTheme, overrides?: Partial<WidgetTheme> | null): WidgetTheme {
  const out = { ...base };
  if (!overrides) return out;
  for (const key of Object.keys(base) as (keyof WidgetTheme)[]) {
    const v = overrides[key];
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

/** Só os ajustes (chaves conhecidas) que diferem do tema da marca. */
function overridesAgainst(base: WidgetTheme, overrides?: Partial<WidgetTheme> | null): Partial<WidgetTheme> {
  const out: Partial<WidgetTheme> = {};
  for (const key of Object.keys(base) as (keyof WidgetTheme)[]) {
    const v = overrides?.[key];
    if (v !== undefined && v !== base[key]) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

/**
 * Com `brandThemeId`, recalcula o tema efetivo a partir do tema da marca (o banco manda, não o navegador)
 * e guarda só os ajustes que diferem dele. Lança `BrandThemeNotFoundError` se o tema não é do tenant.
 */
async function withBrandTheme(db: Database, tenantId: string, config: WidgetConfig): Promise<WidgetConfig> {
  const { brandThemeId, themeOverrides, ...rest } = config;
  if (!brandThemeId) return rest;
  const brand = await getWidgetTheme(db, tenantId, brandThemeId);
  if (!brand) throw new BrandThemeNotFoundError(brandThemeId);
  const overrides = overridesAgainst(brand.theme, themeOverrides);
  return {
    ...rest,
    theme: applyThemeOverrides(brand.theme, overrides),
    brandThemeId: brand.id,
    ...(Object.keys(overrides).length ? { themeOverrides: overrides } : {}),
  };
}

/** Temas da marca do tenant, por nome, com a contagem de widgets ativos que seguem cada um. */
export async function listWidgetThemes(db: Database, tenantId: string): Promise<WidgetBrandThemeSummary[]> {
  const themes = await db
    .select()
    .from(widgetTheme)
    .where(eq(widgetTheme.tenantId, tenantId))
    .orderBy(asc(widgetTheme.name));
  if (!themes.length) return [];
  const counts = await db
    .select({ id: sql<string>`${widget.config}->>'brandThemeId'`, n: sql<number>`count(*)::int` })
    .from(widget)
    .where(
      and(eq(widget.tenantId, tenantId), isNull(widget.archivedAt), sql`${widget.config} ? 'brandThemeId'`),
    )
    .groupBy(sql`${widget.config}->>'brandThemeId'`);
  const byId = new Map(counts.map((c) => [c.id, c.n]));
  return themes.map((t) => ({ ...t, widgetCount: byId.get(t.id) ?? 0 }));
}

/** Tema da marca do tenant, ou null. */
export async function getWidgetTheme(
  db: Database,
  tenantId: string,
  id: string,
): Promise<WidgetBrandTheme | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db
    .select()
    .from(widgetTheme)
    .where(and(eq(widgetTheme.id, id), eq(widgetTheme.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export interface SaveWidgetThemeInput {
  tenantId: string;
  /** Ausente = cria; presente = atualiza. */
  id?: string;
  name: string;
  theme: WidgetTheme;
  createdBy: string;
  /** Teto de temas do tenant (faixa `core_data.widget_themes` dos direitos, #1449); padrão `MAX_WIDGET_THEMES_PER_TENANT`. */
  max?: number;
}

export interface SaveWidgetThemeResult {
  theme: WidgetBrandTheme;
  /** Widgets regravados com o tema novo (sobem uma versão). */
  widgetsUpdated: number;
}

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code === '23505' ||
    (err as { cause?: { code?: string } }).cause?.code === '23505');

/**
 * Cria ou atualiza um tema da marca. Na atualização, na mesma transação, regrava o tema efetivo de todos
 * os widgets do tenant ligados a ele (tema da marca + ajustes de cada widget) e sobe a versão deles: o
 * embed, o registry e a prévia passam a desenhar o tema novo sem que a operadora salve widget por widget.
 */
export async function saveWidgetTheme(
  db: Database,
  input: SaveWidgetThemeInput,
): Promise<SaveWidgetThemeResult> {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Nome do tema obrigatório.');
  try {
    return await db.transaction(async (tx) => {
      if (!input.id) {
        // trava o tenant antes de contar: dois "criar" ao mesmo tempo não passam do limite
        await tx.select({ id: tenant.id }).from(tenant).where(eq(tenant.id, input.tenantId)).for('update');
        const [{ n } = { n: 0 }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(widgetTheme)
          .where(eq(widgetTheme.tenantId, input.tenantId));
        const max = input.max ?? MAX_WIDGET_THEMES_PER_TENANT;
        if (n >= max) throw new BrandThemeLimitError(max);
        const [created] = await tx
          .insert(widgetTheme)
          .values({ tenantId: input.tenantId, name, theme: input.theme, createdBy: input.createdBy })
          .returning();
        return { theme: created!, widgetsUpdated: 0 };
      }
      const [updated] = UUID_RE.test(input.id)
        ? await tx
            .update(widgetTheme)
            .set({ name, theme: input.theme, updatedAt: new Date() })
            .where(and(eq(widgetTheme.id, input.id), eq(widgetTheme.tenantId, input.tenantId)))
            .returning()
        : [];
      if (!updated) throw new BrandThemeNotFoundError(input.id);
      const linked = await tx
        .select({ id: widget.id, config: widget.config })
        .from(widget)
        .where(
          and(eq(widget.tenantId, input.tenantId), sql`${widget.config}->>'brandThemeId' = ${updated.id}`),
        );
      let widgetsUpdated = 0;
      for (const w of linked) {
        // ajuste que ficou igual ao tema novo deixa de ser ajuste (senão a chave para de seguir o tema)
        const overrides = overridesAgainst(updated.theme, w.config.themeOverrides);
        const theme = applyThemeOverrides(updated.theme, overrides);
        const { themeOverrides: _old, ...rest } = w.config;
        const config: WidgetConfig = {
          ...rest,
          theme,
          ...(Object.keys(overrides).length ? { themeOverrides: overrides } : {}),
        };
        if (JSON.stringify(config) === JSON.stringify(w.config)) continue;
        const visual = JSON.stringify(theme) !== JSON.stringify(w.config.theme);
        await tx
          .update(widget)
          .set({
            config,
            // só o que muda o desenho sobe versão (o embed e o registry usam a versão)
            ...(visual ? { version: sql`${widget.version} + 1`, updatedAt: new Date() } : {}),
          })
          .where(eq(widget.id, w.id));
        if (visual) widgetsUpdated += 1;
      }
      return { theme: updated, widgetsUpdated };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new BrandThemeNameTakenError(name);
    throw err;
  }
}

/**
 * Apaga o tema da marca. Os widgets ligados a ele ficam com o visual que tinham (o tema efetivo já está
 * gravado neles) e passam a ter tema próprio. Devolve quantos widgets foram desligados, ou null se o tema
 * não existe no tenant.
 */
export async function deleteWidgetTheme(db: Database, tenantId: string, id: string): Promise<number | null> {
  if (!UUID_RE.test(id)) return null;
  return db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(widgetTheme)
      .where(and(eq(widgetTheme.id, id), eq(widgetTheme.tenantId, tenantId)))
      .returning({ id: widgetTheme.id });
    if (!removed) return null;
    const linked = await tx
      .select({ id: widget.id, config: widget.config })
      .from(widget)
      .where(and(eq(widget.tenantId, tenantId), sql`${widget.config}->>'brandThemeId' = ${id}`));
    for (const w of linked) {
      const { brandThemeId: _b, themeOverrides: _o, ...config } = w.config;
      await tx
        .update(widget)
        .set({ config, version: sql`${widget.version} + 1`, updatedAt: new Date() })
        .where(eq(widget.id, w.id));
    }
    return linked.length;
  });
}

// ─── chaves publicáveis ─────────────────────────────────────────────────────────────────────────

export const PUBLISHABLE_KEY_PREFIX = 'gs_pk_live_';
/** Publicável de teste: só vale em localhost/127.0.0.1/[::1] (docs/politica-de-chaves.md §1). */
export const PUBLISHABLE_TEST_KEY_PREFIX = 'gs_pk_test_';
/** `gs_pk_<live|test>_` + 32 bytes aleatórios em base64url (43 caracteres). */
const PUBLISHABLE_KEY_RE = /^gs_pk_(live|test)_[A-Za-z0-9_-]{43}$/;
/** Chaves publicáveis ativas por tenant: padrão da faixa `core_data.publishable_keys` (#1449); vale o `max` dos direitos. */
export const MAX_PUBLISHABLE_KEYS_PER_TENANT = 20;

export type PublishableKeyEnv = 'live' | 'test';

/** Teto de chaves publicáveis ativas do tenant atingido. */
export class PublishableKeyLimitError extends Error {
  constructor(readonly max = MAX_PUBLISHABLE_KEYS_PER_TENANT) {
    super(`O tenant já tem ${max} chaves publicáveis ativas; revogue as que não usa.`);
    this.name = 'PublishableKeyLimitError';
  }
}
/** Caracteres do segredo exibidos no prefixo (só para a operadora reconhecer a chave). */
const PREFIX_VISIBLE = 8;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Formato válido de chave publicável (não diz se ela existe). */
export function isPublishableKey(key: string): boolean {
  return PUBLISHABLE_KEY_RE.test(key.trim());
}

/** Ambiente pelo prefixo (`gs_pk_test_` = teste); null se o formato for inválido. */
export function publishableKeyEnv(key: string): PublishableKeyEnv | null {
  const m = PUBLISHABLE_KEY_RE.exec(key.trim());
  return m ? (m[1] as PublishableKeyEnv) : null;
}

/** sha256 da chave em hex — o que o banco guarda em `key_hash`. */
export function hashPublishableKey(key: string): string {
  return createHash('sha256').update(key.trim()).digest('hex');
}

/** Gera uma chave nova: o texto puro, o prefixo visível e o hash. */
export function generatePublishableKey(env: PublishableKeyEnv = 'live'): {
  key: string;
  prefix: string;
  keyHash: string;
} {
  const secret = randomBytes(32).toString('base64url');
  const head = env === 'test' ? PUBLISHABLE_TEST_KEY_PREFIX : PUBLISHABLE_KEY_PREFIX;
  const key = `${head}${secret}`;
  return {
    key,
    prefix: `${head}${secret.slice(0, PREFIX_VISIBLE)}`,
    keyHash: hashPublishableKey(key),
  };
}

/**
 * Normaliza uma origem permitida: `scheme://host[:porta]` em minúsculas, sem barra final. Aceita
 * curinga só no primeiro rótulo e com ao menos dois rótulos depois (`https://*.exemplo.com`).
 * Inválida → null.
 */
export function normalizeAllowedOrigin(pattern: string): string | null {
  const raw = pattern.trim().toLowerCase().replace(/\/+$/, '');
  const wildcard = /^(https?):\/\/\*\.(.+)$/.exec(raw);
  if (wildcard) {
    const rest = normalizeOrigin(`${wildcard[1]}://${wildcard[2]}`);
    if (!rest) return null;
    const host = new URL(rest).hostname;
    // `*.com`, `*.localhost` e IPs não fazem sentido como curinga
    if (host.split('.').length < 2 || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
    return rest.replace('://', '://*.');
  }
  return normalizeOrigin(raw);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A origem (ou o padrão de origem) é da máquina local: localhost, 127.0.0.1 ou [::1], em qualquer porta. */
export function isLoopbackOrigin(origin: string): boolean {
  const n = normalizeAllowedOrigin(origin);
  if (!n || n.includes('://*.')) return false;
  return LOOPBACK_HOSTS.has(new URL(n).hostname);
}

/** Origem concreta (`Origin` do navegador) normalizada; `null`, caminhos e esquemas não-http → null. */
export function normalizeOrigin(origin: string): string | null {
  try {
    const u = new URL(origin.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password)
      return null;
    if (u.hostname.includes('*')) return null;
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * A origem bate com a lista? Exata (esquema, host e porta) ou por curinga de subdomínio:
 * `https://*.exemplo.com` aceita `https://app.exemplo.com` e `https://a.b.exemplo.com`, mas não
 * `https://exemplo.com` nem `http://app.exemplo.com`.
 */
export function isOriginAllowed(origin: string | null | undefined, allowed: readonly string[]): boolean {
  if (!origin) return false;
  const o = normalizeOrigin(origin);
  if (!o) return false;
  const target = new URL(o);
  for (const pattern of allowed) {
    const p = normalizeAllowedOrigin(pattern);
    if (!p) continue;
    if (!p.includes('://*.')) {
      if (p === o) return true;
      continue;
    }
    const base = new URL(p.replace('://*.', '://'));
    if (base.protocol !== target.protocol || base.port !== target.port) continue;
    if (target.hostname.endsWith(`.${base.hostname}`)) return true;
  }
  return false;
}

/** Máximo de apps numa chave de app (#703): o mesmo app em Android, iOS e TV cabe com folga. */
export const MAX_APPS_PER_KEY = 10;
/** Id de pacote: nome reverso de domínio, com ao menos um ponto (`com.clube.app`); Android e iOS cabem aqui. */
const APP_ID_RE = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_][A-Za-z0-9_-]*)+$/;

/** Id de app normalizado (só sem os espaços: o Android diferencia maiúsculas); inválido → null. */
export function normalizeAppId(appId: string): string | null {
  const id = appId.trim();
  return id.length <= 155 && APP_ID_RE.test(id) ? id : null;
}

/** O id que o app mandou está na lista da chave? Comparação exata, sem curinga. */
export function isAppAllowed(appId: string | null | undefined, allowed: readonly string[]): boolean {
  const id = appId ? normalizeAppId(appId) : null;
  return !!id && allowed.includes(id);
}

export interface CreatePublishableKeyInput {
  tenantId: string;
  name: string;
  /** Chave de site: as origens das páginas. Vazia (ou ausente) quando a chave é de app. */
  allowedOrigins: string[];
  /** Chave de app (#703): os ids dos pacotes (`com.clube.app`). Não vale junto com `allowedOrigins`. */
  allowedApps?: string[];
  /** Restringe a chave a um widget do mesmo tenant. */
  widgetId?: string | null;
  /** Restringe a chave a uma Screen do mesmo tenant (#2539); não vale junto com `widgetId`. */
  screenId?: string | null;
  /** `live` (padrão): origens públicas; `test`: só localhost/127.0.0.1/[::1]. */
  env?: PublishableKeyEnv;
  /** Idioma padrão das respostas desta chave (#1445); null/ausente = o do tenant. */
  defaultLocale?: string | null;
  /** Quem criou, para a auditoria (`panel:<id do usuário>`, `cli:...`). Padrão `panel`. */
  actor?: string;
  /** Teto de chaves ativas (faixa `core_data.publishable_keys` dos direitos, #1449); padrão `MAX_PUBLISHABLE_KEYS_PER_TENANT`. */
  max?: number;
}

/** Origens que não servem ao ambiente: produção sem localhost, teste só com localhost. */
export function originsOutsideEnv(env: PublishableKeyEnv, origins: readonly string[]): string[] {
  return origins.filter((o) => (env === 'test') !== isLoopbackOrigin(o));
}

/**
 * Cria a chave e devolve o texto puro **só agora** (o banco fica com o sha256). Valida as origens
 * (ao menos uma, e do ambiente: produção sem localhost, teste só com localhost), o teto de
 * `MAX_PUBLISHABLE_KEYS_PER_TENANT` ativas (PublishableKeyLimitError) e, se houver `widgetId`, que o
 * widget é do tenant e está ativo.
 */
export async function createPublishableKey(
  db: Database,
  input: CreatePublishableKeyInput,
): Promise<{ id: string; key: string }> {
  const name = input.name.trim();
  if (!name) throw new Error('Nome da chave obrigatório.');
  const origins: string[] = [];
  for (const o of input.allowedOrigins) {
    const n = normalizeAllowedOrigin(o);
    if (!n) throw new Error(`Origem inválida: "${o}" (use https://app.exemplo.com ou https://*.exemplo.com)`);
    if (!origins.includes(n)) origins.push(n);
  }
  const apps: string[] = [];
  for (const a of input.allowedApps ?? []) {
    const n = normalizeAppId(a);
    if (!n) throw new Error(`Id de app inválido: "${a}" (use o id do pacote, como com.clube.app)`);
    if (!apps.includes(n)) apps.push(n);
  }
  if (origins.length && apps.length)
    throw new Error('A chave é de site (origens) ou de app (pacotes), não das duas coisas.');
  if (!origins.length && !apps.length) throw new Error('Informe ao menos uma origem permitida ou um app.');
  if (apps.length > MAX_APPS_PER_KEY) throw new Error(`Uma chave aceita até ${MAX_APPS_PER_KEY} apps.`);
  const env = input.env ?? 'live';
  // chave de app: o app não tem origem, então o ambiente só separa as chaves (teste não serve à produção)
  const outside = originsOutsideEnv(env, origins);
  if (outside.length)
    throw new Error(
      env === 'test'
        ? `Chave de teste só aceita localhost, 127.0.0.1 ou [::1]: ${outside.join(', ')}`
        : `Chave de produção não aceita localhost (use uma chave de teste): ${outside.join(', ')}`,
    );
  if (input.widgetId) {
    const w = await getWidget(db, input.widgetId);
    if (!w || w.tenantId !== input.tenantId || w.archivedAt)
      throw new Error(`Widget ${input.widgetId} não encontrado para este tenant.`);
  }
  if (input.screenId) {
    if (input.widgetId) throw new Error('A chave fica presa a um widget ou a uma Screen, não aos dois.');
    const [sc] = await db
      .select({ tenantId: screen.tenantId, archivedAt: screen.archivedAt })
      .from(screen)
      .where(eq(screen.id, input.screenId))
      .limit(1);
    if (!sc || sc.tenantId !== input.tenantId || sc.archivedAt)
      throw new Error(`Screen ${input.screenId} não encontrada para este tenant.`);
  }
  const generated = generatePublishableKey(env);
  return db.transaction(async (tx) => {
    // trava o tenant: duas criações simultâneas não furam o teto
    await tx.select({ id: tenant.id }).from(tenant).where(eq(tenant.id, input.tenantId)).for('update');
    const [active] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(publishableKey)
      .where(and(eq(publishableKey.tenantId, input.tenantId), isNull(publishableKey.revokedAt)));
    const max = input.max ?? MAX_PUBLISHABLE_KEYS_PER_TENANT;
    if ((active?.n ?? 0) >= max) throw new PublishableKeyLimitError(max);
    const [row] = await tx
      .insert(publishableKey)
      .values({
        tenantId: input.tenantId,
        name,
        env,
        prefix: generated.prefix,
        keyHash: generated.keyHash,
        allowedOrigins: origins,
        allowedApps: apps,
        widgetId: input.widgetId ?? null,
        screenId: input.screenId ?? null,
        defaultLocale: input.defaultLocale ?? null,
      })
      .returning({ id: publishableKey.id });
    await recordKeyEvent(tx, {
      tenantId: input.tenantId,
      keyKind: 'publishable',
      keyId: row!.id,
      prefix: generated.prefix,
      action: 'issued',
      actor: input.actor ?? 'panel',
      detail: {
        env,
        name,
        ...(apps.length ? { apps } : {}),
        ...(input.widgetId ? { widgetId: input.widgetId } : {}),
        ...(input.screenId ? { screenId: input.screenId } : {}),
      },
    });
    return { id: row!.id, key: generated.key };
  });
}

/** Chave publicável como listada no painel: sem o hash. */
export interface PublishableKeySummary {
  id: string;
  name: string;
  env: PublishableKeyEnv;
  prefix: string;
  allowedOrigins: string[];
  /** Chave de app (#703): os ids dos pacotes; vazia = chave de site. */
  allowedApps: string[];
  widgetId: string | null;
  /** Screen a que a chave está presa (#2539); null = nenhuma. */
  screenId: string | null;
  /** Idioma padrão das respostas desta chave (#1445); null = o do tenant. */
  defaultLocale: string | null;
  createdAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

const summaryColumns = {
  id: publishableKey.id,
  name: publishableKey.name,
  env: publishableKey.env,
  prefix: publishableKey.prefix,
  allowedOrigins: publishableKey.allowedOrigins,
  allowedApps: publishableKey.allowedApps,
  widgetId: publishableKey.widgetId,
  screenId: publishableKey.screenId,
  defaultLocale: publishableKey.defaultLocale,
  createdAt: publishableKey.createdAt,
  revokedAt: publishableKey.revokedAt,
  lastUsedAt: publishableKey.lastUsedAt,
};

/** Idioma padrão das respostas das chaves do tenant (#1445); null = o padrão da API (pt-BR). */
export async function getTenantDefaultLocale(db: Database, tenantId: string): Promise<string | null> {
  const [row] = await db
    .select({ locale: tenant.defaultLocale })
    .from(tenant)
    .where(eq(tenant.id, tenantId))
    .limit(1);
  return row?.locale ?? null;
}

/** Grava o idioma padrão do tenant (#1445); null volta ao padrão da API. A API lê o novo valor em até 60 s. */
export async function setTenantDefaultLocale(
  db: Database,
  tenantId: string,
  locale: string | null,
): Promise<void> {
  await db
    .update(tenant)
    .set({ defaultLocale: locale, updatedAt: sql`now()` })
    .where(eq(tenant.id, tenantId));
}

/** Política de privacidade do tenant (#1855), citada no aviso da verificação de idade; null = não informada. */
export async function getTenantPrivacyUrl(db: Database, tenantId: string): Promise<string | null> {
  const [row] = await db
    .select({ url: tenant.privacyUrl })
    .from(tenant)
    .where(eq(tenant.id, tenantId))
    .limit(1);
  return row?.url ?? null;
}

/**
 * Normaliza a URL da política de privacidade (#1855): só https, sem credenciais, até 500 caracteres. null = inválida.
 */
export function normalizePrivacyUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 500) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    // o limite vale para a forma gravada: percent-encoding e punycode podem alongar a URL
    const normalized = u.toString();
    return normalized.length > 500 ? null : normalized;
  } catch {
    return null;
  }
}

/** Grava a política de privacidade do tenant (#1855); null apaga. */
export async function setTenantPrivacyUrl(db: Database, tenantId: string, url: string | null): Promise<void> {
  await db
    .update(tenant)
    .set({ privacyUrl: url, updatedAt: sql`now()` })
    .where(eq(tenant.id, tenantId));
}

/**
 * Troca o idioma padrão de uma chave ativa do tenant (#1445); null volta a herdar o do tenant. A API lê o
 * novo valor em até 60 s. false se a chave não é do tenant ou já foi revogada.
 */
export async function setPublishableKeyLocale(
  db: Database,
  tenantId: string,
  id: string,
  locale: string | null,
): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const rows = await db
    .update(publishableKey)
    .set({ defaultLocale: locale })
    .where(
      and(eq(publishableKey.id, id), eq(publishableKey.tenantId, tenantId), isNull(publishableKey.revokedAt)),
    )
    .returning({ id: publishableKey.id });
  return rows.length > 0;
}

/** Todas as chaves do tenant (inclusive revogadas), das mais novas às mais antigas. */
export async function listPublishableKeys(db: Database, tenantId: string): Promise<PublishableKeySummary[]> {
  return db
    .select(summaryColumns)
    .from(publishableKey)
    .where(eq(publishableKey.tenantId, tenantId))
    .orderBy(desc(publishableKey.createdAt), desc(publishableKey.id));
}

/** Revoga a chave (vale na API em até 60 s, o cache da verificação). false se não havia o que revogar. */
export async function revokePublishableKey(
  db: Database,
  tenantId: string,
  id: string,
  actor = 'panel',
): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(publishableKey)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(publishableKey.id, id),
          eq(publishableKey.tenantId, tenantId),
          isNull(publishableKey.revokedAt),
        ),
      )
      .returning({ id: publishableKey.id, prefix: publishableKey.prefix });
    if (!row) return false;
    await recordKeyEvent(tx, {
      tenantId,
      keyKind: 'publishable',
      keyId: row.id,
      prefix: row.prefix,
      action: 'revoked',
      actor,
    });
    return true;
  });
}

/** Resultado de uma verificação bem-sucedida: o bastante para a API montar o contexto do tenant. */
export interface VerifiedPublishableKey {
  keyId: string;
  /** Prefixo público gravado da chave (o que o painel mostra); para o diagnóstico de erros de acesso. */
  prefix?: string;
  tenantId: string;
  env: PublishableKeyEnv;
  tenant: {
    id: string;
    slug: string;
    plan: ApiPlan;
    modules: ApiModule[];
    markets: string[];
    sports: string[];
    rateLimitPerMinute: number;
    /** Cota diária de produção; null = sem cota. */
    dailyRequestQuota: number | null;
    /** Estado do ciclo de vida (F3): quem decide a recusa por estado é a API (`tenantStateProblem`). */
    state: TenantState;
    /** Prazo do estado `trial`; a API o usa como fallback até o job `tenant.lifecycle` rodar. */
    trialEndsAt?: Date | null;
    /** Idioma padrão do tenant (#1445); null = o da API. */
    defaultLocale?: string | null;
  };
  allowedOrigins: string[];
  /** Chave de app (#703): ids dos pacotes aceitos no header `x-galaxie-app-id`; vazia ou ausente = chave de site. */
  allowedApps?: string[];
  /** Idioma padrão desta chave (o site dela, #1445); vale antes do do tenant. null = o do tenant. */
  defaultLocale?: string | null;
  /** Widget a que a chave está presa (null = qualquer). */
  widgetId: string | null;
  /** Tipo do widget preso, para a API restringir os módulos (`WIDGET_KIND_MODULES`). */
  widgetKind: WidgetKind | null;
  /** Screen a que a chave está presa (#2539); null = nenhuma. */
  screenId?: string | null;
  /**
   * Tipos de widget da versão publicada da Screen presa (os blocos e os widgets salvos que ela usa), para a API
   * restringir os módulos à união dos deles. null = a chave não está presa a uma Screen.
   */
  screenKinds?: WidgetKind[] | null;
  /** Widgets salvos ativos que a versão publicada da Screen presa usa (rotas por widget só abrem esses). */
  screenWidgetIds?: string[] | null;
}

const UUID_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Tipos de widget e ids de widgets salvos de um documento de Screen (sem depender do parser do pacote de widgets). */
function screenDocumentRefs(doc: unknown): { kinds: string[]; refs: string[] } {
  const kinds = new Set<string>();
  const refs = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return void node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const b = node as Record<string, unknown>;
    if (b.type === 'widget' && typeof b.kind === 'string') kinds.add(b.kind);
    if (b.type === 'widget_ref' && typeof b.widgetId === 'string') refs.add(b.widgetId);
    for (const key of ['blocks', 'columns', 'tabs']) if (key in b) visit(b[key]);
  };
  visit((doc as { blocks?: unknown } | null)?.blocks);
  return { kinds: [...kinds], refs: [...refs] };
}

/**
 * Verifica a chave pelo sha256. null se o formato é inválido, a chave não existe ou foi revogada, ou o widget a que
 * ela está presa foi arquivado. O estado do tenant vem no resultado: a API responde por ele (F3), com o código certo.
 */
export async function verifyPublishableKey(
  db: Database,
  key: string,
): Promise<VerifiedPublishableKey | null> {
  if (!isPublishableKey(key)) return null;
  const [row] = await db
    .select({
      keyId: publishableKey.id,
      prefix: publishableKey.prefix,
      env: publishableKey.env,
      revokedAt: publishableKey.revokedAt,
      allowedOrigins: publishableKey.allowedOrigins,
      allowedApps: publishableKey.allowedApps,
      keyLocale: publishableKey.defaultLocale,
      widgetId: publishableKey.widgetId,
      screenId: publishableKey.screenId,
      widgetKind: widget.kind,
      widgetArchivedAt: widget.archivedAt,
      widgetTenantId: widget.tenantId,
      tenant,
    })
    .from(publishableKey)
    .innerJoin(tenant, eq(tenant.id, publishableKey.tenantId))
    .leftJoin(widget, eq(widget.id, publishableKey.widgetId))
    .where(eq(publishableKey.keyHash, hashPublishableKey(key)))
    .limit(1);
  if (!row || row.revokedAt) return null;
  // o prefixo vale: o ambiente gravado precisa ser o do prefixo
  if (row.env !== publishableKeyEnv(key)) return null;
  if (row.widgetId && (row.widgetArchivedAt || row.widgetTenantId !== row.tenant.id)) return null;
  // chave presa a uma Screen (#2539): os tipos de widget da versão publicada; arquivada ou de outro tenant não vale
  let screenKinds: WidgetKind[] | null = null;
  let screenWidgetIds: string[] | null = null;
  if (row.screenId) {
    const [sc] = await db
      .select({ tenantId: screen.tenantId, archivedAt: screen.archivedAt, document: screenVersion.document })
      .from(screen)
      .leftJoin(
        screenVersion,
        and(eq(screenVersion.screenId, screen.id), eq(screenVersion.version, screen.publishedVersion)),
      )
      .where(eq(screen.id, row.screenId))
      .limit(1);
    if (!sc || sc.archivedAt || sc.tenantId !== row.tenant.id) return null;
    const { kinds, refs } = screenDocumentRefs(sc.document);
    // campeonato e time abrem a Screen de jogo ligada (eventScreenId) com a mesma chave: os widgets dela também contam
    const target = (sc.document as { eventScreenId?: unknown } | null)?.eventScreenId;
    if (typeof target === 'string' && UUID_REF.test(target) && target !== row.screenId) {
      const [ev] = await db
        .select({ document: screenVersion.document })
        .from(screen)
        .innerJoin(
          screenVersion,
          and(eq(screenVersion.screenId, screen.id), eq(screenVersion.version, screen.publishedVersion)),
        )
        .where(and(eq(screen.id, target), eq(screen.tenantId, row.tenant.id), isNull(screen.archivedAt)))
        .limit(1);
      if (ev) {
        const linked = screenDocumentRefs(ev.document);
        kinds.push(...linked.kinds);
        refs.push(...linked.refs);
      }
    }
    const refKinds = refs.some((r) => UUID_REF.test(r))
      ? await db
          .select({ id: widget.id, kind: widget.kind })
          .from(widget)
          .where(
            and(
              eq(widget.tenantId, row.tenant.id),
              isNull(widget.archivedAt),
              inArray(
                widget.id,
                refs.filter((r) => UUID_REF.test(r)),
              ),
            ),
          )
      : [];
    screenWidgetIds = refKinds.map((r) => r.id);
    const known = new Set<string>(WIDGET_KINDS);
    screenKinds = [...new Set([...kinds, ...refKinds.map((r) => r.kind)])].filter((k): k is WidgetKind =>
      known.has(k),
    );
  }
  return {
    keyId: row.keyId,
    prefix: row.prefix,
    tenantId: row.tenant.id,
    env: row.env,
    tenant: {
      id: row.tenant.id,
      slug: row.tenant.slug,
      plan: row.tenant.plan,
      modules: row.tenant.modules,
      markets: row.tenant.markets,
      sports: row.tenant.sports,
      rateLimitPerMinute: row.tenant.rateLimitPerMinute,
      dailyRequestQuota: row.tenant.dailyRequestQuota,
      state: row.tenant.state,
      trialEndsAt: row.tenant.trialEndsAt,
      defaultLocale: row.tenant.defaultLocale,
    },
    allowedOrigins: row.allowedOrigins,
    allowedApps: row.allowedApps,
    defaultLocale: row.keyLocale,
    widgetId: row.widgetId,
    widgetKind: row.widgetId ? (row.widgetKind ?? null) : null,
    screenId: row.screenId,
    screenKinds,
    screenWidgetIds,
  };
}

/** Marca o uso da chave (a API chama com throttle; best effort). */
export async function touchPublishableKey(db: Database, id: string, at = new Date()): Promise<void> {
  await db.update(publishableKey).set({ lastUsedAt: at }).where(eq(publishableKey.id, id));
}

/** Origens de todas as chaves ativas — a API usa para responder ao preflight CORS (que não traz chave). */
export async function listActivePublishableOrigins(db: Database, tenantId?: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ origin: sql<string>`unnest(${publishableKey.allowedOrigins})` })
    .from(publishableKey)
    .where(
      tenantId
        ? and(isNull(publishableKey.revokedAt), eq(publishableKey.tenantId, tenantId))
        : isNull(publishableKey.revokedAt),
    );
  return rows.map((r) => r.origin);
}
