/**
 * Fechamento do mês (job `close-month`, #1138): a mesma rodada da tarefa `billing.close_month` da fila, direto no
 * banco (QUEUE_MODE=run, ou um ensaio na mão). Fecha o mês anterior a `--agora`. Nunca apaga nem desliga.
 *   pnpm --filter @galaxie/ingestor close:month [--agora 2026-12-01T02:10:00Z] [--ensaio]
 */
import { parseArgs } from 'node:util';
import { closeDb, createDb } from '@galaxie/db';
import { report } from '../logger.js';
import { pgCloseMonthDeps, runCloseMonth } from '../tasks/close-month.js';
import { runCli } from './job-cli.js';

await runCli(async () => {
  const { values } = parseArgs({
    options: { agora: { type: 'string' }, ensaio: { type: 'boolean' } },
    strict: true,
  });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Defina DATABASE_URL (.env).');
  const now = values.agora ? new Date(values.agora) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--agora precisa ser uma data ISO 8601.');
  const db = createDb(url, { max: 2, applicationName: 'galaxie-close-month' });
  try {
    const r = await runCloseMonth(db, pgCloseMonthDeps(), now, { dryRun: values.ensaio === true });
    report('Fechamento do mês', [
      {
        mês: values.ensaio ? `${r.month} (ensaio: nada gravado nem enviado)` : r.month,
        extratos: r.closed.join(', ') || '—',
        'faixas com excedente': r.overages,
        'cobrados no Stripe': r.reported.length,
        pendentes: r.pending.map((p) => `${p.identifier}: ${p.error}`).join('; ') || '—',
        falhas: r.failed.map((f) => `${f.tenant}: ${f.error}`).join('; ') || '—',
      },
    ]);
  } finally {
    await closeDb(db);
  }
});
