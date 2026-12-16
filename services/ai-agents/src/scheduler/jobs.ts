import { aiJobVolume, scheduledJob } from '@galaxie/runtime-config';
import { MINUTE, type ScheduledJob } from '@galaxie/scheduler';
import { hasPendingChannelLists } from '../channels/pending.js';
import { hasPendingSuggestions } from '../review/pending.js';

/**
 * Agentes de IA (`services/ai-agents`, docs/07), no perfil `agents` do scheduler: um serviço à parte,
 * que roda mesmo com o ingestor parado. Sem LLM configurado, resumo e cenário gravam o texto
 * determinístico e o Onde Assistir só revalida o que já existe.
 */
/** Agenda padrão do job: a do registro (`SCHEDULED_JOBS`, a que o painel edita), sem repetir aqui (#1443). */
function cronOf(name: string): string {
  const def = scheduledJob(name);
  if (!def || def.service !== 'agents') throw new Error(`${name} fora de SCHEDULED_JOBS (agents)`);
  return def.cron;
}

/**
 * Argumentos com o volume do painel (#1443): `n(chave)` dá o número efetivo de `AI_JOB_*` (ai-jobs.ts). `args` fica com
 * os padrões; o scheduler monta de novo com o env de cada execução (`argsFor`).
 */
function volumeArgs(build: (n: (key: string) => string) => string[]): Pick<ScheduledJob, 'args' | 'argsFor'> {
  return {
    args: build((key) => String(aiJobVolume(key))),
    argsFor: (env) => build((key) => String(aiJobVolume(key, env))),
  };
}

export const AGENT_JOBS: readonly ScheduledJob[] = [
  {
    name: 'recap-run',
    description: 'Resumo pós-jogo (IA) dos encerrados nas últimas 36 h; ≤ 10 min depois do apito final',
    cron: cronOf('recap-run'),
    script: 'dist/cli/recap-run.js',
    args: [],
    timeoutMs: 15 * MINUTE,
  },
  {
    name: 'context-run',
    description: 'Cenário pré-jogo (motor de regras + IA) dos jogos das próximas 72 h',
    cron: cronOf('context-run'),
    script: 'dist/cli/context-run.js',
    args: [],
    timeoutMs: 30 * MINUTE,
  },
  {
    name: 'wtw-run',
    description:
      'Onde Assistir: direitos (T-7d), alocação por rodada (T-48h, só com WTW_ROUND_ALLOCATION=on) e revalidações (T-3h, T-30min)',
    cron: cronOf('wtw-run'),
    script: 'dist/cli/wtw-run.js',
    ...volumeArgs((n) => ['--limite', n('AI_JOB_WTW_RUN_LIMIT'), '--chamadas', n('AI_JOB_WTW_RUN_CALLS')]),
    timeoutMs: 20 * MINUTE,
  },
  {
    name: 'wtw-channel',
    description:
      'Onde Assistir: canal de cada jogo pela escala da rodada — consulta semanal, retentativas só para quem segue sem canal confirmado (3 e 1 dia antes) e pós-jogo dos encerrados sem canal (Gemini com fontes, validador determinístico)',
    // a cada 10 min só para achar o momento devido (WTW_CHANNEL_WEEKLY_CRON, WTW_CHANNEL_RETRY_OFFSETS,
    // WTW_CHANNEL_POST): um grupo (competição × rodada × momento) é pesquisado uma vez; execução sem
    // grupo devido só consulta o banco. Até 2 chamadas por execução, dentro do teto por mercado
    cron: cronOf('wtw-channel'),
    script: 'dist/cli/wtw-channel.js',
    ...volumeArgs((n) => ['--chamadas', n('AI_JOB_WTW_CHANNEL_CALLS')]),
    timeoutMs: 20 * MINUTE,
  },
  {
    name: 'related-run',
    description:
      'Conteúdo relacionado (YouTube): canais oficiais primeiro e busca como complemento, para os jogos encerrados nas últimas 24 h, por prioridade nos mercados e com reserva para os jogos do dia',
    // a cada 10 min o dia todo (decisão do dono em 17/11/2026, antes a cada 3: vídeos relacionados até 10 min depois do
    // fim do jogo). O jogo que acabou entra na fila na frente; execução sem jogo novo não chama o YouTube. A agenda do
    // painel (SCHEDULE_RELATED_RUN) vale por cima
    cron: cronOf('related-run'),
    script: 'dist/cli/related-run.js',
    args: [],
    timeoutMs: 20 * MINUTE,
  },
  {
    name: 'wtw-rights',
    description:
      'Onde Assistir: biblioteca de emissoras, direitos por temporada (uma pesquisa por competição para a América Latina) e reconfirmação mensal',
    // duas vezes por dia, até 4 pesquisas cada (~45 mil tokens e US$ 0,15 em média; até 120 mil e
    // US$ 0,40 com os 8 mercados): uma fila de ~20 competições zera em 2–3 dias; sem fila, custo zero
    cron: cronOf('wtw-rights'),
    script: 'dist/cli/wtw-rights.js',
    ...volumeArgs((n) => ['--chamadas', n('AI_JOB_WTW_RIGHTS_CALLS')]),
    timeoutMs: 30 * MINUTE,
  },
  {
    name: 'review-suggestions',
    description:
      'Revisão semântica: o Gemini decide as sugestões de edição em aberto; a aprovada entra no ar como edição no banco (sem deploy), a recusada fica com o motivo no painel',
    // sem sugestão em aberto, o scheduler nem sobe o processo: a mesma consulta da CLI (review/pending.ts) roda antes
    // no processo dele (idleCheck); a cada 6 h roda completo mesmo assim
    cron: cronOf('review-suggestions'),
    script: 'dist/cli/review-suggestions.js',
    ...volumeArgs((n) => ['--max', n('AI_JOB_REVIEW_MAX')]),
    timeoutMs: 15 * MINUTE,
    idleCheck: { hasWork: (db) => hasPendingSuggestions(db) },
  },
  {
    name: 'lineups-revisit',
    description:
      'Grade de canais e ofertas: revisita, uma vez por semana, o que foi visto há mais de 30 dias pela página oficial de planos (a IA extrai sem busca na web, só se a página mudou); mudanças em itens aprovados vão para revisão no painel',
    // uma vez por semana (segunda), até 4 chamadas ao modelo: a extração da página (~US$ 0,02, sem busca) só roda
    // se a página mudou desde a última; página igual não chama o modelo nem conta no --max. A busca
    // só acha a URL da página de planos de plataforma que ainda não tem (até 3 buscas, uma vez) e
    // descobre as plataformas do país na revisita. Até 10 páginas buscadas por execução (o navegador
    // leva ~90 s por página); o resto fica para a semana seguinte.
    cron: cronOf('lineups-revisit'),
    script: 'dist/cli/lineups-research.js',
    ...volumeArgs((n) => [
      '--revisitar',
      '--dias',
      n('AI_JOB_LINEUPS_REVISIT_DAYS'),
      '--max',
      n('AI_JOB_LINEUPS_REVISIT_MAX'),
      '--max-paginas',
      n('AI_JOB_LINEUPS_REVISIT_MAX_PAGES'),
    ]),
    timeoutMs: 30 * MINUTE,
  },
  {
    name: 'lineups-pages',
    description:
      'Grade de canais e ofertas: confirma a grade, os inclusos e o preço de cada plano pela página oficial, lida do nosso lado (robots.txt, cache de 25 dias, sem LLM); página que mudou vira mudança para revisar',
    // depois da revisita; o cache por URL faz a maior parte das execuções não buscar nada
    cron: cronOf('lineups-pages'),
    script: 'dist/cli/lineups-pages.js',
    ...volumeArgs((n) => ['--max-paginas', n('AI_JOB_LINEUPS_PAGES_MAX_PAGES')]),
    timeoutMs: 30 * MINUTE,
  },
  {
    name: 'curator-run',
    description:
      'Curador semântico: lacunas da base (clubes ausentes, estádios divergentes, IDs sem par) viram YAML em draft com fontes, num PR em rascunho para revisão editorial; sem CURATOR_GITHUB_TOKEN não pesquisa nada',
    // uma vez por semana (segunda), até 10 lacunas pesquisadas (padrão do --limite). O PR nunca altera entrada
    // approved e não é mergeado sozinho: nasce em rascunho, e a revisão é humana (docs/06 §2)
    cron: cronOf('curator-run'),
    script: 'dist/cli/curator-run.js',
    args: ['--pr-api'],
    timeoutMs: 30 * MINUTE,
  },
  {
    name: 'channel-lists',
    description:
      'Lista de canais do cliente: a IA confere só as sobras do casamento por código (índices e enums, com validador depois); falha volta na próxima rodada',
    // sem lista pendente, o scheduler nem sobe o processo: a mesma consulta da CLI (channels/pending.ts, com
    // --repetir-falhas) roda antes no processo dele (idleCheck); a cada 6 h roda completo mesmo assim
    cron: cronOf('channel-lists'),
    script: 'dist/cli/channel-lists.js',
    ...volumeArgs((n) => ['--max', n('AI_JOB_CHANNEL_LISTS_MAX'), '--repetir-falhas']),
    timeoutMs: 15 * MINUTE,
    idleCheck: { hasWork: (db) => hasPendingChannelLists(db) },
  },
];
