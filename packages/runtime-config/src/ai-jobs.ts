/**
 * Volume dos jobs de IA (#1443): quantas chamadas, itens e páginas cada execução agendada de `services/ai-agents` faz.
 * Cada número vira uma chave do registro (seção `schedule`, Ajustes → Agenda), com mínimo e máximo; o padrão é o que
 * estava fixo nos argumentos do job. O scheduler dos agentes monta os argumentos com o valor efetivo (painel > env >
 * padrão) a cada execução, então a mudança vale na próxima rodada, sem reiniciar.
 *
 * A agenda (cron) de cada job continua em `SCHEDULED_JOBS` (registry.ts), a fonte única que o painel edita.
 */
export interface AiJobVolume {
  key: string;
  /** Job agendado (o nome de `SCHEDULED_JOBS`). */
  job: string;
  /** Opção da CLI que recebe o número. */
  flag: string;
  min: number;
  max: number;
  default: number;
}

export const AI_JOB_VOLUMES: readonly AiJobVolume[] = Object.freeze([
  { key: 'AI_JOB_WTW_RUN_LIMIT', job: 'wtw-run', flag: '--limite', min: 1, max: 1_000, default: 100 },
  { key: 'AI_JOB_WTW_RUN_CALLS', job: 'wtw-run', flag: '--chamadas', min: 1, max: 20, default: 2 },
  { key: 'AI_JOB_WTW_CHANNEL_CALLS', job: 'wtw-channel', flag: '--chamadas', min: 1, max: 20, default: 2 },
  { key: 'AI_JOB_WTW_RIGHTS_CALLS', job: 'wtw-rights', flag: '--chamadas', min: 1, max: 40, default: 4 },
  { key: 'AI_JOB_REVIEW_MAX', job: 'review-suggestions', flag: '--max', min: 1, max: 100, default: 10 },
  {
    key: 'AI_JOB_LINEUPS_REVISIT_DAYS',
    job: 'lineups-revisit',
    flag: '--dias',
    min: 1,
    max: 365,
    default: 30,
  },
  { key: 'AI_JOB_LINEUPS_REVISIT_MAX', job: 'lineups-revisit', flag: '--max', min: 1, max: 50, default: 4 },
  {
    key: 'AI_JOB_LINEUPS_REVISIT_MAX_PAGES',
    job: 'lineups-revisit',
    flag: '--max-paginas',
    min: 1,
    max: 100,
    default: 10,
  },
  {
    key: 'AI_JOB_LINEUPS_PAGES_MAX_PAGES',
    job: 'lineups-pages',
    flag: '--max-paginas',
    min: 1,
    max: 200,
    default: 20,
  },
  { key: 'AI_JOB_CHANNEL_LISTS_MAX', job: 'channel-lists', flag: '--max', min: 1, max: 100, default: 10 },
]);

/**
 * O número efetivo de uma chave de volume no env (o scheduler já aplicou o painel sobre ele): inteiro dentro da faixa,
 * senão o padrão. Env inválido não derruba o job, como no resto do registro.
 */
export function aiJobVolume(key: string, env: Record<string, string | undefined> = {}): number {
  const def = AI_JOB_VOLUMES.find((v) => v.key === key);
  if (!def) throw new Error(`${key} não é um volume de job de IA`);
  const raw = env[key]?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= def.min && n <= def.max ? n : def.default;
}
