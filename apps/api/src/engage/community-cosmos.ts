/**
 * Adaptador da Cosmos para as Comunidades (#1665, parte de #956). O motor é o da base (#998), o mesmo do chat (#981):
 * lote por Comunidade, uma chamada por lote, reserva e extrato com o escopo `community:<id>` (cota por Comunidade de
 * #992), escada do cliente e fila humana única.
 *
 * Só vale para o cliente com a função de moderação da Cosmos ligada para as Comunidades (`features.communities`, com
 * exceção por Comunidade em Ajustes). Os outros seguem como hoje: regras fixas e fila. Sem saldo, o lote segue as
 * regras e o que pedia a Cosmos vai para a fila (regra do motor).
 *
 * Vai ao motor: o post e o comentário que as regras marcaram (`suspect`), o denunciado e, com a Leitura total, o que o
 * classificador não acha limpo. O que a Cosmos esconde sai do ar (`visibility = 'hidden'`, como o "tirar do ar" do
 * painel); o que a equipe já decidiu (`moderated_by`) não é desfeito por uma decisão atrasada.
 */
import {
  classify,
  createModerationBatcher,
  loadModerationConfig,
  readModerationCeiling,
  type ModerationBatcher,
  type ModerationOutcome,
} from '@galaxie/cosmos';
import type { Database } from '@galaxie/db';
import type { ModerationClocks } from '@galaxie/db/moderation-queue';
import type { ScreenResult } from '@galaxie/engage';
import { sql } from 'drizzle-orm';

const CONFIG_TTL_MS = 60_000;
const CONFIG_ERROR_TTL_MS = 5_000;
const CONFIG_CACHE_MAX = 10_000;
const SENT_TTL_MS = 6 * 3_600_000;
const SENT_MAX = 50_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CommunityContentKind = 'post' | 'comment';

export interface CommunityCosmosContent {
  tenantId: string;
  communityId: string;
  kind: CommunityContentKind;
  contentId: string;
  profileId: string;
  text: string;
  locale: string;
  rules: Pick<ScreenResult, 'action' | 'reasons' | 'categories' | 'suspect' | 'evasion'>;
  /** Relógios da ficha do país do autor: só calculados quando o texto vai mesmo ao motor. */
  clocks: () => Promise<ModerationClocks>;
  /** `report`: denunciado (já está na fila); `filter`: marcado pelas regras. */
  source: 'filter' | 'report';
}

export interface CommunityReportInput {
  tenantId: string;
  kind: CommunityContentKind;
  contentId: string;
}

interface CommunityConfig {
  on: boolean;
  fullRead: boolean;
}

export interface CommunityCosmosOptions {
  batcher?: Pick<ModerationBatcher, 'submit' | 'drain'>;
  now?: () => number;
  /** Relógios da ficha pelo país do autor (a denúncia usa o do autor, não o de quem denunciou). */
  clocksFor?: (tenantId: string, country: string, at: Date) => Promise<ModerationClocks>;
}

export class CommunityCosmos {
  private readonly configs = new Map<string, { at: number; ttl: number; value: Promise<CommunityConfig> }>();
  private readonly sent = new Map<string, number>();
  private readonly batcher: Pick<ModerationBatcher, 'submit' | 'drain'>;
  private readonly now: () => number;
  private readonly clocksFor: CommunityCosmosOptions['clocksFor'];

  constructor(
    private readonly db: Database,
    options: CommunityCosmosOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.clocksFor = options.clocksFor;
    this.batcher =
      options.batcher ?? createModerationBatcher(db, { onDecision: (o) => this.applyDecision(o) });
  }

  /** A função da Cosmos para as Comunidades vale nesta Comunidade? (cache curto: o envio é o caminho quente) */
  communityConfig(tenantId: string, communityId: string): Promise<CommunityConfig> {
    const key = `${tenantId}:${communityId}`;
    const hit = this.configs.get(key);
    if (hit && this.now() - hit.at < hit.ttl) return hit.value;
    const entry = {
      at: this.now(),
      ttl: CONFIG_TTL_MS,
      value: Promise.resolve<CommunityConfig>({ on: false, fullRead: false }),
    };
    entry.value = (async () => {
      const ceiling = await readModerationCeiling(this.db);
      const { effective } = await loadModerationConfig(this.db, tenantId, ceiling, {
        kind: 'community',
        id: communityId,
      });
      return {
        on: effective.features.communities === true,
        fullRead: effective.features.full_read === true,
      };
    })().catch((err: unknown) => {
      // erro na leitura não liga nada: a Comunidade segue com as regras e a fila (e tenta de novo daqui a pouco)
      entry.ttl = CONFIG_ERROR_TTL_MS;
      console.error('[comunidades] configuração da Cosmos indisponível', { tenantId, err });
      return { on: false, fullRead: false };
    });
    if (this.configs.size > CONFIG_CACHE_MAX) this.configs.clear();
    this.configs.set(key, entry);
    return entry.value;
  }

  /** Já foi ao motor? Marca, se não foi. */
  private firstTime(tenantId: string, kind: CommunityContentKind, id: string): boolean {
    const key = `${tenantId}:${kind}:${id}`;
    const at = this.sent.get(key);
    const now = this.now();
    if (at !== undefined && now - at < SENT_TTL_MS) return false;
    if (this.sent.size >= SENT_MAX) {
      for (const [k, t] of this.sent) if (now - t >= SENT_TTL_MS) this.sent.delete(k);
      if (this.sent.size >= SENT_MAX) this.sent.delete(this.sent.keys().next().value!);
    }
    this.sent.set(key, now);
    return true;
  }

  /** Manda o texto ao lote quando cabe (nunca espera o modelo): a publicação já aconteceu. Devolve se foi. */
  async submit(c: CommunityCosmosContent): Promise<boolean> {
    const cfg = await this.communityConfig(c.tenantId, c.communityId);
    if (!cfg.on) return false;
    const marked = c.source === 'report' || c.rules.suspect;
    const send =
      marked || (cfg.fullRead && c.rules.action === 'allow' && classify(c.text, c.rules).outcome !== 'clean');
    if (!send || !this.firstTime(c.tenantId, c.kind, c.contentId)) return false;
    const clocks = await c.clocks();
    this.batcher.submit({
      tenantId: c.tenantId,
      kind: 'wall_post',
      text: c.text,
      targetType: c.kind,
      targetId: c.contentId,
      targetProfileId: c.profileId,
      module: 'communities',
      room: null,
      community: c.communityId,
      locale: c.locale,
      source: c.source,
      rules: c.rules,
      clocks,
    });
    return true;
  }

  /**
   * Post ou comentário denunciado: vai ao lote da Comunidade com a origem `report` (o caso já está na fila), uma vez
   * só. O texto, o autor e o país vêm da Comunidade, nunca de quem denunciou; o que já saiu do ar não vai.
   */
  async submitReport(r: CommunityReportInput): Promise<boolean> {
    if (!UUID.test(r.contentId) || !this.clocksFor) return false;
    const id = r.contentId.toLowerCase();
    const rows = await this.db.execute<{
      community_id: string;
      profile_id: string | null;
      body: string;
      visibility: string;
      flags: string[];
      moderated_by: string | null;
      locale: string | null;
      country: string | null;
    }>(
      r.kind === 'post'
        ? sql`select x.community_id, x.profile_id, x.body, x.visibility, x.flags, x.moderated_by, p.locale, p.country
                from community.post x
                left join fan.profile p on p.tenant_id = x.tenant_id and p.id = x.profile_id
               where x.tenant_id = ${r.tenantId} and x.id = ${id} limit 1`
        : sql`select po.community_id, x.profile_id, x.body, x.visibility, x.flags, x.moderated_by, p.locale, p.country
                from community.comment x
                join community.post po on po.tenant_id = x.tenant_id and po.id = x.post_id
                left join fan.profile p on p.tenant_id = x.tenant_id and p.id = x.profile_id
               where x.tenant_id = ${r.tenantId} and x.id = ${id} limit 1`,
    );
    const row = rows[0];
    // post da equipe (sem Perfil) não vai: a Cosmos modera o torcedor
    // o que o limite de denúncias tirou até a revisão ainda vai: a Cosmos decide punição e gravidade (#1815)
    const byReports = row?.visibility === 'hidden' && row.moderated_by === 'reports';
    if (!row || (row.visibility === 'hidden' && !byReports) || !row.profile_id || !row.country) return false;
    const country = row.country;
    const shadow = row.visibility === 'shadow' || (byReports && row.flags.includes('was_shadow'));
    return this.submit({
      tenantId: r.tenantId,
      communityId: row.community_id,
      kind: r.kind,
      contentId: id,
      profileId: row.profile_id,
      text: row.body,
      locale: row.locale ?? 'pt-BR',
      // o retido (só o autor vê) chega ao motor como retido, não como publicado
      rules: {
        action: shadow ? 'shadow' : 'allow',
        reasons: [],
        categories: [],
        suspect: shadow,
        evasion: false,
      },
      clocks: () => this.clocksFor!(r.tenantId, country, new Date(this.now())),
      source: 'report',
    });
  }

  /** O que a Cosmos escondeu (fora do "só sugere") sai do ar e deixa de estar fixado. */
  async applyDecision(o: ModerationOutcome): Promise<void> {
    if (o.item.module !== 'communities' || !o.plan || o.plan.allow) return;
    if (o.item.targetType !== 'post' && o.item.targetType !== 'comment') return;
    if (!o.plan.actions.some((a) => a.action === 'hide' && a.step !== 'flag')) return;
    if (!UUID.test(o.item.targetId)) return;
    const table = o.item.targetType === 'post' ? 'community.post' : 'community.comment';
    const unpin = o.item.targetType === 'post' ? sql`, pinned_at = null, pinned_by = null` : sql``;
    await this.db.execute(sql`
      update ${sql.raw(table)}
         set flags = case when visibility = 'shadow' and not ('was_shadow' = any(flags))
                          then array_append(flags, 'was_shadow') else flags end,
             visibility = 'hidden',
             moderated_by = 'cosmos'${unpin}
       where tenant_id = ${o.item.tenantId} and id = ${o.item.targetId.toLowerCase()}::uuid
         and visibility <> 'hidden' and moderated_by is null`);
  }

  /** Desligamento: manda o que está juntando, sem passar do prazo do processo. */
  async drain(timeoutMs = 8_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), timeoutMs);
      timer.unref?.();
    });
    const result = await Promise.race([this.batcher.drain().then(() => 'done' as const), late]);
    if (timer) clearTimeout(timer);
    if (result === 'late') console.error('[comunidades] lotes da Cosmos ainda em andamento no desligamento');
  }
}
