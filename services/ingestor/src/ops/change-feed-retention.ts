/**
 * Retenção do `ops.change_feed` (follow-up do #35): apaga mudanças com mais de N dias, mas mantém a
 * mais recente de cada entidade (`entity_type`, `entity_id`) — quem consulta "a última mudança de X"
 * continua achando — e nunca apaga o que um consumidor com cursor ainda não leu: o enfileirador de webhooks
 * (`api.webhook_cursor`, sempre) e o piso do GapCursor do cache da demo (`demo_auth.cache_feed_cursor`) e do purge
 * do cache da API (`api.change_feed_cursor`), enquanto eles ainda retomariam dali (atualizados nas últimas
 * CURSOR_RESUME_HOURS). O SSE só retoma pelo
 * `Last-Event-ID` dentro da janela de retenção: o maior id
 * apagado fica em `ops.change_feed_prune`, e quem retoma de antes dele recebe `replay_truncated`.
 * Apaga em lotes curtos para não segurar locks; rode uma vez por dia (job `change-feed-prune`).
 */
import { sql } from 'drizzle-orm';
import type { Database } from '@galaxie/db';

export const DEFAULT_CHANGE_FEED_RETENTION_DAYS = 7;

/**
 * O cache da demo (`resumeMaxAgeMs` em apps/demo/src/lib/cache/follower.ts) e o purge da API só retomam de um cursor
 * salvo há até 24 h; mais velho que isso, recomeçam do fim do feed e não precisam do que ficou para trás.
 */
export const CURSOR_RESUME_HOURS = 24;

export interface ChangeFeedRetentionOptions {
  /** Idade mínima (dias) para apagar. Padrão 7. */
  retentionDays?: number;
  /** Linhas por DELETE. Padrão 5000. */
  batchSize?: number;
  now?: Date;
  /** Só conta o que seria apagado. */
  dryRun?: boolean;
}

export interface ChangeFeedRetentionReport {
  cutoff: Date;
  /** Apagadas (ou que seriam apagadas, no `dryRun`). */
  deleted: number;
  /**
   * Menor piso entre os consumidores com cursor (webhooks, cache da demo, purge da API): limite superior do que pode ser
   * apagado; null = sem consumidor.
   */
  webhookCursor: number | null;
  dryRun: boolean;
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Grava (sem regredir) o maior id já apagado em `ops.change_feed_prune`. */
export async function markPruned(tx: Database | Tx, maxDeletedId: number): Promise<void> {
  await tx.execute(sql`
    insert into ops.change_feed_prune (name, max_deleted_id) values ('default', ${maxDeletedId})
    on conflict (name) do update
      set max_deleted_id = greatest(ops.change_feed_prune.max_deleted_id, excluded.max_deleted_id),
          updated_at = now()`);
}

export async function pruneChangeFeed(
  db: Database,
  options: ChangeFeedRetentionOptions = {},
): Promise<ChangeFeedRetentionReport> {
  const days = options.retentionDays ?? DEFAULT_CHANGE_FEED_RETENTION_DAYS;
  if (!Number.isFinite(days) || days < 1)
    throw new Error('A retenção do change feed precisa ser de ≥ 1 dia.');
  const batch = options.batchSize ?? 5000;
  const cutoff = new Date((options.now ?? new Date()).getTime() - days * 86_400_000);
  // cursores que só existem depois da demo (demo_auth) e do purge da API (lote 5) terem rodado uma vez
  const [has] = await db.execute<{ demo: boolean; purge: boolean }>(sql`
    select to_regclass('demo_auth.cache_feed_cursor') is not null as demo,
           to_regclass('api.change_feed_cursor') is not null as purge`);
  const resumable = sql`updated_at > now() - make_interval(hours => ${CURSOR_RESUME_HOURS}::int)`;
  const [cur] = await db.execute<{ id: string | null }>(sql`
    select min(id)::text as id from (
      select last_change_id as id from api.webhook_cursor
      ${has?.demo ? sql`union all select last_change_id from demo_auth.cache_feed_cursor where ${resumable}` : sql``}
      ${has?.purge ? sql`union all select last_change_id from api.change_feed_cursor where ${resumable}` : sql``}
    ) c`);
  const webhookCursor = cur?.id == null ? null : Number(cur.id);
  const report: ChangeFeedRetentionReport = {
    cutoff,
    deleted: 0,
    webhookCursor,
    dryRun: options.dryRun ?? false,
  };
  const victims = sql`
    select cf.id from ops.change_feed cf
     where cf.created_at < ${cutoff.toISOString()}::timestamptz
       ${webhookCursor === null ? sql`` : sql`and cf.id <= ${webhookCursor}`}
       -- a última linha de cada entidade fica: sai só quem tem linha mais nova da mesma entidade (índice
       -- change_feed_entity_idx; antes, not in com o max(id) agrupado da tabela inteira a cada lote)
       and exists (
         select 1 from ops.change_feed l
          where l.entity_type = cf.entity_type and l.entity_id = cf.entity_id and l.id > cf.id)`;

  if (report.dryRun) {
    const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from (${victims}) v`);
    report.deleted = Number(row?.n ?? 0);
    return report;
  }
  for (;;) {
    // marca da poda (o SSE avisa replay_truncated a quem retoma de um Last-Event-ID abaixo dela) na mesma
    // transação de cada lote: se o processo cair entre lotes, nada some sem a marca cobrir
    const deleted = await db.transaction(async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        delete from ops.change_feed
         where id in (${victims} order by cf.id limit ${batch})
         returning id`);
      const max = rows.reduce((m, r) => Math.max(m, Number(r.id)), 0);
      if (max > 0) await markPruned(tx, max);
      return rows.length;
    });
    report.deleted += deleted;
    if (deleted < batch) break;
  }
  return report;
}
