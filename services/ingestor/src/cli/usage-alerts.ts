/**
 * Avisos de uso do mês contra a faixa (job `usage-alerts`, #1138): a mesma rodada da tarefa `billing.usage_alerts` da
 * fila, direto no banco (QUEUE_MODE=run, ou um ensaio na mão). Avisa, nunca desliga.
 *   pnpm --filter @galaxie/ingestor usage:alerts [--agora 2026-12-05T14:00:00Z]
 */
import { parseArgs } from 'node:util';
import { closeDb, createDb } from '@galaxie/db';
import { report } from '../logger.js';
import { pgUsageAlertDeps, sendUsageAlerts } from '../mail/usage-alerts.js';
import { runCli } from './job-cli.js';

await runCli(async () => {
  const { values } = parseArgs({ options: { agora: { type: 'string' } }, strict: true });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Defina DATABASE_URL (.env).');
  const now = values.agora ? new Date(values.agora) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--agora precisa ser uma data ISO 8601.');
  const db = createDb(url, { max: 2, applicationName: 'galaxie-usage-alerts' });
  try {
    const r = await sendUsageAlerts(db, now, pgUsageAlertDeps());
    report('Avisos de uso do mês', [
      {
        mês: r.month,
        marcas: r.examined,
        enviados: r.sent.map((n) => `${n.tenant}: ${n.kind} ${n.ref}`).join('; ') || '—',
        'registrados sem entrega': r.registered.length,
        falhas: r.failed.map((n) => `${n.tenant}: ${n.error}`).join('; ') || '—',
      },
    ]);
  } finally {
    await closeDb(db);
  }
});
