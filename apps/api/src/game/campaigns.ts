/**
 * Fechamento das Campanhas da Gamificação (#941, #945) no processo da API: a cada 10 min, as Campanhas publicadas
 * cujo período terminou (no fuso do país, com a folga da correção) congelam o Ranking e atribuem os Prêmios. Várias
 * réplicas podem rodar juntas: cada Campanha é travada e fecha uma vez só.
 */
import { closeDueCampaigns, type Database } from '@galaxie/db';

type Logger = { warn(obj: object, msg?: string): void; info?(obj: object, msg?: string): void };

export const CAMPAIGN_SWEEP_MS = 10 * 60_000;

export function startCampaignSweep(db: Database, log: Logger, everyMs = CAMPAIGN_SWEEP_MS): () => void {
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    closeDueCampaigns(db)
      .then((r) => {
        if (r.closed) log.info?.(r, 'gamificação: Campanhas fechadas e Prêmios atribuídos');
      })
      .catch((err: unknown) => log.warn({ err }, 'gamificação: fechamento das Campanhas falhou'))
      .finally(() => {
        busy = false;
      });
  };
  const first = setTimeout(run, Math.floor(60_000 + Math.random() * 120_000));
  first.unref();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
