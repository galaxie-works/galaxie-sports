/**
 * Correção manual de evento que a reingestão do fornecedor não desfaz (#1372). Motivo e autor são obrigatórios; o
 * histórico fica em `core.event_override` (só acréscimo: desfazer é uma linha nova).
 *   pnpm --filter @galaxie/ingestor events:override --listar [--evento <uuid>]
 *   pnpm --filter @galaxie/ingestor events:override --evento <uuid> --status cancelled --motivo "…" --autor "…"
 *   pnpm --filter @galaxie/ingestor events:override --evento <uuid> --placar 2-1 --motivo "…" --autor "…"
 *   pnpm --filter @galaxie/ingestor events:override --desfazer <id da correção> --motivo "…" --autor "…"
 *   (`--fornecedor api-sports --id 1540213` no lugar de `--evento` acha o evento pelo id do fornecedor)
 *
 * Depois de corrigir um jogo encerrado, rode `standings:recompute --temporada <uuid>` para a tabela refletir.
 */
import { parseArgs } from 'node:util';
import { and, desc, eq } from 'drizzle-orm';
import { closeDb, createDb, event, eventOverride, providerMap } from '@galaxie/db';
import { createEventOverride, revokeEventOverride } from '@galaxie/core-writer';
import { report } from '../logger.js';
import { runCli } from './job-cli.js';

await runCli(async () => {
  const { values } = parseArgs({
    options: {
      listar: { type: 'boolean', default: false },
      evento: { type: 'string' },
      fornecedor: { type: 'string', default: 'api-sports' },
      esporte: { type: 'string', default: 'football' },
      id: { type: 'string' },
      status: { type: 'string' },
      placar: { type: 'string' },
      desfazer: { type: 'string' },
      motivo: { type: 'string' },
      autor: { type: 'string' },
    },
    strict: true,
  });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Defina DATABASE_URL (.env).');
  const db = createDb(url);
  try {
    let eventId = values.evento;
    if (!eventId && values.id) {
      const [m] = await db
        .select({ id: providerMap.entityId })
        .from(providerMap)
        .where(
          and(
            eq(providerMap.provider, values.fornecedor),
            eq(providerMap.sport, values.esporte),
            eq(providerMap.entityType, 'event'),
            eq(providerMap.providerId, values.id),
          ),
        );
      if (!m) throw new Error(`Nenhum evento ${values.fornecedor}/${values.esporte} ${values.id}.`);
      eventId = m.id;
    }

    if (values.listar) {
      const rows = await db
        .select({
          id: eventOverride.id,
          evento: eventOverride.eventId,
          campo: eventOverride.field,
          valor: eventOverride.value,
          desfaz: eventOverride.revokes,
          motivo: eventOverride.reason,
          autor: eventOverride.createdBy,
          quando: eventOverride.createdAt,
          fornecedor_diz: eventOverride.providerValue,
          divergiu_em: eventOverride.divergedAt,
        })
        .from(eventOverride)
        .where(eventId ? eq(eventOverride.eventId, eventId) : undefined)
        .orderBy(desc(eventOverride.createdAt))
        .limit(200);
      report('Correções manuais de evento', rows);
      return;
    }

    const reason = values.motivo ?? '';
    const by = values.autor ?? '';
    if (values.desfazer) {
      const r = await revokeEventOverride(db, { overrideId: values.desfazer, reason, createdBy: by });
      console.log(
        `Correção ${values.desfazer} desfeita (registro ${r.id}). O próximo lote do fornecedor volta a valer.`,
      );
      return;
    }

    if (!eventId) throw new Error('Informe --evento <uuid> ou --id <id do fornecedor>.');
    if (!!values.status === !!values.placar) throw new Error('Informe --status ou --placar (um por vez).');
    const field = values.status ? 'status' : 'score';
    let value: unknown = values.status;
    if (values.placar) {
      const m = /^(\d+)-(\d+)$/.exec(values.placar);
      if (!m) throw new Error('--placar no formato casa-fora, ex.: 2-1.');
      value = { home: Number(m[1]), away: Number(m[2]) };
    }
    const r = await createEventOverride(db, { eventId, field, value, reason, createdBy: by });
    const [e] = await db
      .select({ seasonId: event.seasonId, status: event.status })
      .from(event)
      .where(eq(event.id, eventId));
    console.log(
      `Correção ${r.id} gravada (${field} = ${JSON.stringify(value)}). Evento agora: ${e?.status}.` +
        (e?.seasonId ? ` Para a tabela: standings:recompute --temporada ${e.seasonId}` : ''),
    );
  } finally {
    await closeDb(db);
  }
});
