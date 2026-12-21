/**
 * Papéis do Postgres por serviço (docs/runbooks/papeis-do-banco.md). O dono do banco (o usuário do
 * `migrate`, POSTGRES_USER, superusuário criado pela imagem do Postgres) cria e altera as tabelas; cada
 * serviço entra com um papel de login próprio, sem superusuário nem DDL, com GRANT por schema:
 *
 * - leitura: USAGE no schema e SELECT em todas as tabelas e sequências;
 * - escrita: também INSERT, UPDATE e DELETE nas tabelas e USAGE nas sequências (sem TRUNCATE nem DDL);
 * - escrita só em algumas tabelas de um schema (`schema.tabela`), com as sequências delas;
 * - poda (`prune`, só `schema.tabela`): SELECT e DELETE, sem INSERT/UPDATE nem sequência (retenção de tabela
 *   que é de outro serviço);
 * - só acréscimo (`append`, só `schema.tabela`): SELECT e INSERT, com as sequências; nada de UPDATE nem DELETE
 *   (extrato, registros de auditoria: o que foi escrito não muda);
 * - acréscimo e atualização (`modify`, só `schema.tabela`): SELECT, INSERT e UPDATE, com as sequências; sem DELETE.
 * - só atualização (`update`, só `schema.tabela`): SELECT e UPDATE; sem INSERT nem DELETE.
 *
 * `applyRoles` roda no `migrate`, depois das migrations, e é idempotente: cria o que falta, revoga e
 * concede de novo a matriz inteira numa transação (tabela nova de migration já sai com o GRANT) e grava os
 * default privileges do dono (tabela criada fora do `migrate` também). A senha de cada papel vem da URL do
 * serviço (`DB_URL_API`…): com o usuário igual ao nome do papel, o papel ganha LOGIN com essa senha; sem
 * a URL, o papel continua sem login e o serviço segue com a URL do dono (troca sem downtime, um serviço por
 * vez).
 *
 * `demo_auth` (login da demo, Better Auth) é do papel da demo: a demo cria e altera as tabelas dela a cada
 * subida. Por isso o schema é criado aqui, já com esse dono, e as tabelas existentes passam para ele.
 */
import postgres from 'postgres';
import { resolveDbTimeouts, sessionParams } from './client.js';

/** Schemas da aplicação (migrations). Schema novo em migration entra aqui e na matriz (o CI confere). */
export const APP_SCHEMAS = [
  'raw',
  'core',
  'semantic',
  'enrich',
  'ops',
  'api',
  'multisport',
  'equestrian',
  'cosmos',
  'engage',
  'fan',
  'chat',
  'community',
  'billing',
  'game',
] as const;

/**
 * Schemas com dado pessoal pseudonimizado do torcedor (#937): só a API lê e escreve (e a demo lê, para a
 * moderação). Agentes de IA e ingestor ficam de fora.
 */
const PERSONAL_SCHEMAS: readonly string[] = ['fan', 'chat', 'game', 'community'];

/**
 * Tabelas que o GRANT do schema inteiro não alcança: só o papel que cita a tabela pelo nome (`schema.tabela`) tem
 * acesso, e só o que a lista dele diz. O registro de acesso do chat (#975: IP e navegador de cada torcedor, obrigação
 * do Marco Civil) não pode ser mudado pela API (ela acrescenta e poda pelo relógio); a demo lê e põe a guarda só para a
 * exportação judicial, e os agentes nem chegam ao schema.
 */
export const PRIVATE_TABLES: readonly string[] = ['chat.access_log'];

/**
 * Colunas que o UPDATE alcança numa tabela privada (o resto fica intocável para todo papel): na do registro de acesso,
 * só a guarda da exportação judicial; IP, navegador, hora e prazo de expurgo nunca mudam depois de gravados.
 */
export const PRIVATE_UPDATE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'chat.access_log': ['legal_hold_until'],
};

/**
 * Históricos e auditoria que moram em schema que o papel escreve inteiro (#2098). O GRANT do schema daria UPDATE e
 * DELETE; aqui eles saem de todo papel, e a leitura e o INSERT continuam vindo do schema. Só volta o que o papel cita
 * pelo nome: `prune` devolve o DELETE (poda por relógio) e `update`/`modify`/`write` devolvem o UPDATE, limitado às
 * colunas de HISTORY_UPDATE_COLUMNS quando a tabela tem entrada lá. Assim uma falha ou injeção na API ou no painel não
 * reescreve o histórico da moderação, das listas, das fichas por país, dos ajustes e da equipe do cliente.
 */
export const HISTORY_TABLES: readonly string[] = [
  'engage.moderation_audit',
  'engage.moderation_list_log',
  'engage.country_policy_log',
  'ops.runtime_setting_log',
  'api.tenant_member_event',
];

/**
 * Colunas que o UPDATE alcança num histórico: na auditoria da moderação, só apagar o conteúdo (expurgo por relógio e
 * exclusão do torcedor; o gatilho da 0095, refeito na 0197, confere o resto). Quem fez, o quê e quando nunca mudam.
 */
export const HISTORY_UPDATE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'engage.moderation_audit': ['content'],
};

/** Tabelas do schema `game` que a API escreve; `game.audit_log` fica fora (só acréscimo). */
const GAME_API_WRITE = [
  'game.program',
  'game.rule_version',
  'game.prediction',
  'game.period_points',
  'game.program_achievement',
  'game.achievement_progress',
  'game.step_grant',
  'game.card_grant',
  'game.participation_daily',
  'game.fraud_signal',
  // antifraude (#934): a API lê o congelamento e a varredura grava o alerta
  'game.profile_freeze',
  // Campanha e Prêmios (#941, #945): o fechamento grava o Ranking congelado, os Prêmios e liga os códigos
  'game.campaign',
  'game.prize',
  'game.prize_code',
  'game.ranking_snapshot',
  'game.prize_award',
  'game.regulation_version',
  // Conquistas de momento (#1277): a varredura marca o Perfil e o jogo avaliados
  'game.moment_counted',
  // contagem distinct (#1280): as chaves vistas de cada Conquista
  'game.achievement_progress_key',
  // Coleções (#1281): a concessão da Carta fecha a Coleção e grava o cosmético destravado
  'game.collection_completed',
  // Cosméticos (#1282): o torcedor equipa e tira, e o apagamento do torcedor leva a escolha
  'game.cosmetic_equip',
] as const;

/** Schema do login da demo (fora das migrations: a demo cria as tabelas na subida). */
export const DEMO_AUTH_SCHEMA = 'demo_auth';

/** Cursor do change feed da demo, lido pelo /metrics da API (packages/observability). */
const DEMO_FEED_CURSOR = 'cache_feed_cursor';

export type RoleService = 'api' | 'demo' | 'ingestor' | 'agents' | 'live' | 'backup' | 'diag';

export interface RoleGrants {
  /** Schemas (ou `schema.tabela`) só de leitura. */
  read: readonly string[];
  /** Schemas (ou `schema.tabela`) com INSERT/UPDATE/DELETE. */
  write: readonly string[];
  /** Tabelas (`schema.tabela`) só para podar: SELECT e DELETE, sem INSERT/UPDATE nem sequência. */
  prune?: readonly string[];
  /** Tabelas (`schema.tabela`) só de acréscimo: SELECT e INSERT, sem UPDATE nem DELETE. */
  append?: readonly string[];
  /** Tabelas (`schema.tabela`) com SELECT, INSERT e UPDATE, sem DELETE. */
  modify?: readonly string[];
  /** Tabelas (`schema.tabela`) só de atualização: SELECT e UPDATE, sem INSERT nem DELETE. */
  update?: readonly string[];
}

/**
 * Matriz por serviço (o que cada um lê e escreve; o levantamento está no runbook). Leitura larga (ler um
 * schema a mais não estraga nada), escrita estreita.
 */
export const ROLE_GRANTS: Record<RoleService, RoleGrants> = {
  // API pública e /internal: chaves, uso, webhooks, onde assistir pelo admin, erros de reprodução e
  // runtime_env/publishable_key/change_feed em ops
  api: {
    read: [...APP_SCHEMAS, `${DEMO_AUTH_SCHEMA}.${DEMO_FEED_CURSOR}`],
    // Gamificação (#905): tabela por tabela, para o registro de auditoria ficar só de acréscimo (abaixo)
    // F4 #1638: os itens da assinatura espelham o Stripe (item removido lá sai daqui)
    write: [
      'api',
      'enrich',
      'ops',
      'fan',
      'engage',
      'chat',
      'community',
      ...GAME_API_WRITE,
      'billing.subscription_item',
      // Explorar (#1889/#1940): sem resumo gravado, a API calcula na hora e grava em segundo plano (saveExploreSnapshot
      // troca o resumo inteiro: SELECT, DELETE e INSERT); sem o GRANT, cada Home fria recalculava e avisava no log
      'core.explore_summary',
    ],
    // Cosmos AI: só o webhook do Stripe (applyStripeEvent: crédito da compra e da recarga automática, #993/#994)
    // Assinatura no Stripe (F4 #1638, applyBillingStripeEvent): o espelho da assinatura e dos itens e o registro dos
    // eventos aplicados
    modify: [
      'cosmos.stripe_event',
      'cosmos.wallet',
      'cosmos.recharge_attempt',
      'billing.subscription',
      'billing.stripe_event',
    ],
    // a compra e a recarga automática já existem quando o pagamento chega: a API só muda o estado. F4: o webhook
    // grava a faixa de capacidade assinada e o cliente do Stripe na organização
    update: [
      'cosmos.purchase_intent',
      'cosmos.auto_recharge',
      'billing.organization',
      // auditoria da moderação (#2098): só a coluna do conteúdo (HISTORY_UPDATE_COLUMNS), no expurgo e na exclusão
      'engage.moderation_audit',
    ],
    // lançamento negativo (estorno) passa por evaluateBalance, que grava alerta e abre tentativa de recarga
    append: [
      'cosmos.ledger',
      'cosmos.balance_alert',
      // plataforma comercial (#1137): a API grava a versão do catálogo que carregou ao subir
      'billing.catalog_version',
      // F4: o pagamento muda o estado do tenant (transitionTenantState grava o evento)
      'billing.tenant_state_event',
      // Gamificação (#905): o registro de auditoria só recebe linha nova; o resto do schema `game` é da API
      'game.audit_log',
      // registro de acesso do chat (#975): o envio grava, ninguém muda
      'chat.access_log',
    ],
    // o apagamento automático (moderation-purge) tira o registro de acesso vencido e a auditoria da moderação vencida
    prune: ['chat.access_log', 'engage.moderation_audit'],
  },
  // demo (painel de Ajustes): revisão semântica, grades e logos, escudos de time e competição, vídeos,
  // operação, widgets e chaves
  demo: {
    // o registro de acesso do chat é privado: a demo lê só para a exportação judicial da equipe Galaxie (#975)
    read: [...APP_SCHEMAS.filter((s) => s !== 'raw'), 'chat.access_log'],
    write: [
      'ops',
      // antifraude da Gamificação (#934): congelar e liberar Perfil no painel do cliente
      'game.profile_freeze',
      // Campanha e Prêmios no painel do cliente (#941, #945): Prêmio e código saem enquanto a Campanha é rascunho
      'game.prize',
      'game.prize_code',
      'semantic',
      'enrich',
      'api',
      'engage',
      'core.asset',
      'core.participant',
      'core.competition',
      // configuração da moderação (#997): remover a exceção de uma sala ou comunidade apaga a linha
      'cosmos.moderation_config',
      // cota da carteira por sala e produto (#1116): tirar a cota de uma sala apaga a linha
      'cosmos.wallet_quota',
      // plataforma comercial F2 (provisionamento, Ajustes › Organizações e marcas, Usuários e cargos, Domínios): a
      // organização e os cargos dela (upsert, convite, remoção) e o domínio comprovado por TXT (apagar remove a linha)
      'billing.organization',
      'billing.organization_member',
      'billing.domain',
      // patrocínio do Chat ao vivo no painel (#985): criar, mudar e apagar o lugar do patrocinador (o cadastro fica)
      'chat.sponsorship',
    ],
    // Cosmos AI (#1064): tabela por tabela e operação por operação, pelo que as funções de @galaxie/cosmos que a
    // demo chama gravam. Sem DELETE em nada da Cosmos (exceto apagar a exceção de moderação de uma sala e a cota de uma
    // sala, #1116) e sem nenhuma escrita no registro de eventos do Stripe (cosmos.stripe_event), que é só da API.
    // - ligar e desligar, assistente (reserve/settle/release) e ações da equipe Galaxie: carteira e reservas;
    // - Funções e Pacotes da equipe Galaxie (#1002, #1088); compra, recarga automática, pedido de créditos (#996);
    // - uso do assistente pela equipe (#1100).
    modify: [
      'cosmos.wallet',
      'cosmos.reservation',
      'cosmos.function_def',
      'cosmos.package',
      'cosmos.purchase_intent',
      'cosmos.auto_recharge',
      'cosmos.recharge_attempt',
      'cosmos.credit_request',
      'cosmos.staff_usage',
      // plataforma comercial (#1137): preço muda por linha nova (a antiga sai com active = false) e a exceção do
      // tenant é revogada com revoked_at, nunca apagada
      'billing.price',
      'billing.tenant_override',
      // F3: o registro dos e-mails (gravado antes do envio, preenchido depois; a falha do envio apaga a linha)
      'billing.tenant_notification',
      // guia de tom do cliente (#1009)
      'cosmos.brand_voice',
      // painel do Chat ao vivo do cliente (#973): congelar, modo lento e o padrão das salas (sem apagar sala)
      'chat.room',
      'chat.tenant_config',
      // exportação judicial (#975): o Dono pede, a equipe Galaxie entrega ou recusa; o pedido nunca é apagado aqui
      'chat.legal_export',
      // destaques do anfitrião (#968): publicar e tirar do ar (removed_at); nada é apagado
      'chat.room_highlight',
      // painel da Gamificação do cliente (#917): ligar ou desligar Conquistas no programa
      'game.program_achievement',
      // Comunidades no painel do cliente (#939): escopo, configuração, convites e a fila de aprovação. A Comunidade
      // nunca é apagada (sair do escopo arquiva), nem o membro (tirar muda o estado)
      'community.scope_rule',
      'community.community',
      'community.invite',
      'community.join_request',
      'community.membership',
      // Feed das Comunidades (#946): o post da equipe é criado pela demo (#2678); fixar, tirar do ar e devolver são
      // UPDATE. Nada é apagado aqui
      'community.post',
      // enquete da equipe na Comunidade e na Sala (#947, #2678): criar e fechar (closed_at); nada é apagado
      'community.poll',
      // correção manual de evento (#1690): grava a correção e trava a linha para desfazer; nunca apaga
      'core.event_override',
    ],
    // painel do Chat ao vivo (#973): tirar do ar e devolver mensagem (a visibilidade); a mensagem nunca é apagada aqui.
    // Exportação judicial (#975): o pedido preserva o registro de acesso (guarda), sem apagar nem criar linha
    update: [
      'chat.access_log',
      // antifraude da Gamificação (#934): revisar o alerta (confirmar ou descartar); o alerta nunca é apagado
      'game.fraud_signal',
      // Prêmio atribuído (#945): o cliente marca a entrega; a atribuição é do fechamento, na API
      'game.prize_award',
      'chat.message',
      // Feed das Comunidades (#946): fixar, tirar do ar e devolver comentário; nada é apagado aqui (o post está em `modify`)
      'community.comment',
      // correção manual de evento (#1690): aplica o status ou o placar corrigido na hora; nunca cria nem apaga jogo
      'core.event',
      // curadoria do Catálogo em Ajustes (#910): texto, ligar ou desligar e o limite do Degrau; nada é criado aqui
      'game.catalog_achievement',
      'game.catalog_step',
    ],
    // o que foi escrito não muda: extrato, alertas de saldo, ações da equipe e o histórico da moderação
    append: [
      'cosmos.ledger',
      'cosmos.balance_alert',
      'cosmos.staff_action',
      'cosmos.moderation_config_log',
      // termos da Comunidade por versão (#939): versão nova é linha nova
      'community.terms_version',
      // plataforma comercial F3: histórico da máquina de estados (transitionTenantState) e o teste por módulo
      // (startModuleTrial): linha nova, nunca alterada
      'billing.tenant_state_event',
      'billing.module_trial',
      // toda ação da equipe Galaxie sobre organização ou marca (PL17): só cresce
      'billing.staff_action',
      // vetores da base de conhecimento do assistente (#1118; sem a tabela, o GRANT é pulado)
      'cosmos.doc_embedding',
      // Gamificação (#917): ativar o programa (só cria, nunca muda), a versão de regra que nasce com ele e a
      // auditoria do que o cliente muda
      'game.program',
      'game.rule_version',
      'game.audit_log',
      // regulamento por versão e idioma (#945): versão nova é linha nova
      'game.regulation_version',
      // correção manual de evento (#1690): a transição registrada como `correction`
      'core.event_state_log',
      // histórico da curadoria do Catálogo em Ajustes (#910)
      'game.catalog_revision',
      // opções da enquete da equipe (#947, #2678): nascem com a enquete e não mudam
      'community.poll_option',
    ],
  },
  // ingestor (agendador e CLIs manuais, inclusive o seed semântico do pós-deploy); o cursor do cache da demo é
  // piso da poda do change feed (change-feed-prune). Em `api`, só a poda das entregas de webhook e dos erros de acesso (data-retention,
  // ops-retention.ts): DELETE sem INSERT/UPDATE, para o ingestor não forjar entrega que o worker assina e envia
  // Plataforma comercial F3 (tarefas tenant.lifecycle e tenant.verify_domain, worker da fila no mesmo papel): o relógio
  // muda o estado do tenant (api.tenant, só UPDATE) e grava o evento (billing.tenant_state_event, só acréscimo); os
  // e-mails do ciclo de vida gravam, preenchem e apagam billing.tenant_notification e leem os destinatários em
  // billing.organization_member e demo_auth."user" (billing já entra na leitura larga, com module_trial e domain); a
  // conferência do TXT atualiza billing.domain (verified_at, last_checked_at, last_error) e as origens em
  // ops.publishable_key (ops já é escrita)
  ingestor: {
    read: [
      ...APP_SCHEMAS.filter((s) => !PERSONAL_SCHEMAS.includes(s)),
      `${DEMO_AUTH_SCHEMA}.${DEMO_FEED_CURSOR}`,
      `${DEMO_AUTH_SCHEMA}.user`,
    ],
    write: [
      'raw',
      'core',
      'ops',
      'semantic',
      'enrich',
      'multisport',
      'equestrian',
      'billing.tenant_notification',
      // total do dia dos cliques da Loja com mais de 13 meses (#2090, data-retention)
      'engage.shop_click_daily',
    ],
    // Cosmos AI: manutenção da carteira (cosmos-upkeep: reservas vencidas, teste vencido, recarga automática);
    // fechamento do mês (billing.close_month, #1138): grava o extrato e marca o envio ao Stripe, sem apagar
    modify: ['cosmos.wallet', 'cosmos.recharge_attempt', 'billing.usage_statement'],
    // reservas vencidas e recarga automática: só muda o estado do que a demo criou; o estado do tenant e a
    // conferência do domínio (F3) também são só UPDATE
    // importação da arte das Cartas (#1838, `game:cartas-arte`): lê a Carta do Catálogo e liga a arte (art_asset_id).
    // Só essa tabela do schema `game`, sem dado de torcedor; o asset vai em core (já é escrita)
    update: [
      'cosmos.reservation',
      'cosmos.auto_recharge',
      'api.tenant',
      'billing.domain',
      'game.catalog_collection_card',
    ],
    append: ['cosmos.ledger', 'cosmos.balance_alert', 'billing.tenant_state_event'],
    // #2090 (data-retention): participação diária e avaliação de momento depois da janela das varreduras (sem dado do
    // torcedor além do id), auditoria da Gamificação com mais de 5 anos e cliques da Loja com mais de 13 meses (o total
    // do dia fica em shop_click_daily)
    prune: [
      'api.webhook_delivery',
      'api.access_error_daily',
      'game.participation_daily',
      'game.moment_counted',
      'game.audit_log',
      'engage.shop_click',
    ],
  },
  // agentes de IA (mesma imagem do ingestor, perfil agents)
  agents: {
    read: APP_SCHEMAS.filter((s) => !PERSONAL_SCHEMAS.includes(s)),
    write: ['enrich', 'semantic', 'ops', 'core.asset', 'api.tenant_channel_list'],
  },
  // ao vivo (live-run, live-sports, live-reconcile, events-clock; serviço próprio da mesma imagem do ingestor). Levantamento
  // pelo código, não pela issue: o cliente da api-sports grava TODA resposta em raw.api_response (retention
  // `live`, com o UPDATE de last_seen_at/seen_count quando o corpo se repete), então o raw entra na escrita.
  // - core: upsertBatch (eventos, incidentes, participantes, detalhe, tabelas, catálogo que o lote traz),
  //   advanceEventClock (event_state_log) e recomputeStandings (core.standing);
  // - ops: change_feed (publishChange e os triggers do core.event), job_run, sync_cursor (estado do ao vivo e
  //   cursores do detalhe/reconciliação) e o Quota Governor (quota_ledger, quota_snapshot, quota_budget);
  // - leitura: core, ops (sobrescritas do painel, uso da cota), raw (cache do cliente) e semantic (os pares de
  //   clássico do createDerbyLookup). Sem escrita em semantic, enrich, api, multisport e equestrian;
  // - o scheduler do serviço (perfil `live`, #535): relata o env ao painel (ops.runtime_env, que também é o sinal de
  //   vida) e atende o "rodar agora" do live-reconcile e do events-clock (ops.job_request).
  live: {
    read: ['core', 'ops', 'raw', 'semantic'],
    write: [
      'core',
      'raw.api_response',
      'ops.change_feed',
      'ops.job_run',
      'ops.job_request',
      'ops.runtime_env',
      'ops.sync_cursor',
      'ops.quota_ledger',
      'ops.quota_snapshot',
      'ops.quota_budget',
    ],
  },
  // pg_dump lê tudo pelo pg_read_all_data (inclusive demo_auth e drizzle); grava o próprio ops.job_run e
  // cria/apaga o banco do ensaio de restauração (CREATEDB)
  backup: { read: [], write: ['ops.job_run'] },
  // diagnóstico de alerta (infra/vps-telemetry/diagnostico.sh, #2271): só leitura em `ops` e `core` (execuções de
  // jobs, cursores, ajustes, jogos) e pg_monitor (query e state das sessões alheias em pg_stat_activity); sem URL,
  // então sem login (o limite de conexões abaixo só valeria com login; fica pelo padrão da matriz): o script
  // entra como dono e faz `set role` para cá, e assim nenhuma consulta do diagnóstico roda como superusuário
  diag: { read: ['ops', 'core'], write: [] },
};

export const ROLE_SERVICES = Object.keys(ROLE_GRANTS) as RoleService[];

/** Variável de ambiente com a URL do serviço (usuário = papel, senha = a do papel). */
export const ROLE_URL_ENV: Record<RoleService, string> = {
  api: 'DB_URL_API',
  demo: 'DB_URL_DEMO',
  ingestor: 'DB_URL_INGESTOR',
  agents: 'DB_URL_AGENTS',
  live: 'DB_URL_LIVE',
  backup: 'DB_URL_BACKUP',
  diag: 'DB_URL_DIAG',
};

/**
 * `CONNECTION LIMIT` de cada papel (o Postgres recusa a conexão que passa disso com 53300; o postgres.js 4 não rejeita
 * na hora: enfileira nas conexões já abertas ou, sem nenhuma, tenta de novo até o `connect_timeout`). É o teto do vazamento: um
 * serviço com pool sem freio ou em laço de reconexão para no limite dele e não esgota o `max_connections` (130, 3
 * reservadas ao superusuário) que a API também usa. A soma dos tetos passa do `max_connections` de propósito: o
 * teto não reserva vaga, só contém um papel; o que tem de caber é o pico real (README da infra › Conexões).
 *
 * Conta de cada um, com `DB_POOL_MAX` (client.ts) e uma conexão de trava (advisory lock) por processo de job:
 * - api: pool 10 × 3 (no ar, o novo durante a troca e o candidato do deploy) + worker de webhooks 5 × 2 + 5 de CLI = 45;
 * - demo (a imagem roda como `site` e `console`, #546): site = login 5 + Builder 3 + change feed 2 = 10; console =
 *   login 5 + Builder 3 + tarefas 2 = 10. No pior momento do deploy ficam no ar os dois e os dois candidatos (40; na
 *   troca, um deles em duas cópias, 30; na primeira troca, a demo antiga ao lado dos dois, 30), mais folga para CLI: 60;
 * - ingestor: scheduler 2 + `SCHEDULER_MAX_JOBS` 1 × (4 + 1) = 7 (a stack passa 1: o trabalho longo foi para o worker),
 *   mais o ao vivo quando ele roda aqui (`SCHEDULER_LIVE=internal`: o dev e a volta para uma versão anterior ao serviço
 *   `live`, que não refaz o teto do papel: 3 × (4 + 1) = 15) = 22; o worker da fila (#542), no mesmo papel: pai 2 +
 *   `WORKER_MAX_TASKS` 2 × (2 do `runTask` + 4 do contexto do job) = 14, duas cópias durante a troca do deploy = 28;
 *   mais CLI à mão: 55. Com o `live` no ar (#535) o pico aqui é 7 + 28; o teto só cai quando a volta para antes dele
 *   deixar de ser opção;
 * - agents: scheduler 2 + `AGENTS_MAX_JOBS` 3 × (4 + 1) = 17, mais CLI: 25;
 * - live: 2 cópias sempre, mais a nova durante a troca (#537). Cada cópia: scheduler 2 + live-run (4 + trava da cópia
 *   + trava `live:leader`) = 8; `live-sports`, `live-reconcile` e `events-clock` (4 + 1 cada) rodam numa cópia
 *   por vez em todo o banco: 3 × 8 + 15 = 39, mais as travas tentadas e soltas na hora e folga: 45;
 * - backup: pg_dump 1, ensaio de restauração 1, psql da verificação 1: 6 com folga.
 * - diag: o psql do diagnóstico, um por execução do workflow (concorrência por alerta): 3.
 * O dono do banco (migrate, CLI de manutenção, sincronização) é superusuário e não tem limite.
 */
export const ROLE_CONNECTION_LIMITS: Record<RoleService, number> = {
  api: 45,
  demo: 60,
  ingestor: 55,
  agents: 25,
  live: 45,
  backup: 6,
  diag: 3,
};

/**
 * `statement_timeout` padrão de cada papel (#2286): vale para a sessão que não pede o dela (psql, biblioteca sem perfil). Os
 * serviços pedem na conexão (`DB_TIMEOUTS`, client.ts), e o da conexão ganha deste, inclusive o 0 (sem teto). O
 * backup fica de fora: o dump lê tabelas grandes por minutos.
 */
export const ROLE_STATEMENT_TIMEOUT_MS: Partial<Record<RoleService, number>> = {
  api: 15_000,
  demo: 30_000,
  ingestor: 10 * 60_000,
  agents: 10 * 60_000,
  live: 30_000,
};

/**
 * `work_mem` dos papéis de jobs (#2284): ordenam e agregam mais que a API, e com os 8 MB do servidor iam para arquivo
 * temporário. Vale por operação de cada consulta (o hash usa o dobro), e o contêiner do Postgres não usa swap: 16 MB
 * cabem mesmo com todos os jobs no pico. A API atende muita consulta ao mesmo tempo e fica com o do servidor.
 */
export const ROLE_WORK_MEM: Partial<Record<RoleService, string>> = {
  ingestor: '16MB',
  agents: '16MB',
};

export const roleName = (service: RoleService, prefix = 'galaxie_'): string => `${prefix}${service}`;

export interface ApplyRolesOptions {
  /** Prefixo dos papéis (padrão `galaxie_`; os testes usam um aleatório: papel é do cluster inteiro). */
  prefix?: string;
  /** Senha por serviço (LOGIN); sem senha, o papel fica sem login. */
  passwords?: Partial<Record<RoleService, string>>;
}

export interface ApplyRolesResult {
  roles: string[];
  /** Papéis que ganharam (ou renovaram) LOGIN com senha nesta execução. */
  login: string[];
}

/**
 * Senhas dos papéis a partir das URLs dos serviços (`DB_URL_API`…). Só vale a URL cujo usuário é o nome do
 * papel: a URL do dono (antes da troca) é ignorada. Usuário de papel com URL sem senha é erro (o serviço
 * não entraria).
 */
export function rolePasswordsFromEnv(
  env: NodeJS.ProcessEnv,
  prefix = 'galaxie_',
): Partial<Record<RoleService, string>> {
  const out: Partial<Record<RoleService, string>> = {};
  for (const service of ROLE_SERVICES) {
    const raw = env[ROLE_URL_ENV[service]]?.trim();
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`${ROLE_URL_ENV[service]} não é uma URL válida`);
    }
    if (decodeURIComponent(url.username) !== roleName(service, prefix)) continue;
    const password = decodeURIComponent(url.password);
    if (password.length < 16)
      throw new Error(`${ROLE_URL_ENV[service]}: senha do papel ausente ou curta (mínimo 16 caracteres)`);
    // o backup lê a senha da mesma URL em shell, sem decodificar (infra/backup/lib.sh): só letras e números
    if (!/^[A-Za-z0-9]+$/.test(password))
      throw new Error(
        `${ROLE_URL_ENV[service]}: senha do papel só com letras e números (openssl rand -hex 32)`,
      );
    out[service] = password;
  }
  return out;
}

/** O que um papel tem numa tabela privada: só o que as listas dele citam pelo nome. */
export function privateTablePrivileges(grants: RoleGrants, scope: string): string[] {
  const has = (list: readonly string[] | undefined) => (list ?? []).includes(scope);
  const out = new Set<string>();
  if (has(grants.read)) out.add('select');
  if (has(grants.write)) for (const p of ['select', 'insert', 'update', 'delete']) out.add(p);
  if (has(grants.append)) for (const p of ['select', 'insert']) out.add(p);
  if (has(grants.modify)) for (const p of ['select', 'insert', 'update']) out.add(p);
  if (has(grants.update)) for (const p of ['select', 'update']) out.add(p);
  if (has(grants.prune)) for (const p of ['select', 'delete']) out.add(p);
  return ['select', 'insert', 'update', 'delete'].filter((p) => out.has(p));
}

const splitScope = (scope: string): { schema: string; table: string | null } => {
  const [schema, table] = scope.split('.');
  return { schema: schema!, table: table ?? null };
};

/** Cria/atualiza os papéis e aplica a matriz de GRANTs no banco da URL (conectado como o dono). */
export async function applyRoles(url: string, options: ApplyRolesOptions = {}): Promise<ApplyRolesResult> {
  const prefix = options.prefix ?? 'galaxie_';
  if (!/^[a-z][a-z0-9_]*$/.test(prefix)) throw new Error(`prefixo de papel inválido: ${prefix}`);
  // perfil migrate (lock_timeout curto): o ALTER OWNER do demo_auth não enfileira a demo atrás de um job longo
  const sql = postgres(url, {
    max: 1,
    onnotice: () => {},
    connection: sessionParams(resolveDbTimeouts('migrate'), 'galaxie-migrate-roles'),
  });
  const role = (s: RoleService) => sql(roleName(s, prefix));
  const login: string[] = [];
  try {
    const [me] = await sql<{ owner: string }[]>`select current_user as owner`;
    const owner = me!.owner;
    if (ROLE_SERVICES.some((s) => roleName(s, prefix) === owner))
      throw new Error(`o migrate não pode rodar com um papel de serviço (${owner}): use o dono do banco`);

    // papéis: cluster inteiro, fora da transação (CREATE ROLE concorrente de dois bancos do mesmo cluster)
    for (const service of ROLE_SERVICES) {
      const name = roleName(service, prefix);
      await sql`
        do $$ begin
          create role ${sql.unsafe(`"${name}"`)} nologin;
        exception when duplicate_object then null;
        end $$`;
      await sql`alter role ${role(service)} nosuperuser nocreaterole noreplication nobypassrls`;
      await sql`alter role ${role(service)} connection limit ${sql.unsafe(String(ROLE_CONNECTION_LIMITS[service]))}`;
      await sql`alter role ${role(service)} ${sql.unsafe(service === 'backup' ? 'createdb' : 'nocreatedb')}`;
      const timeout = ROLE_STATEMENT_TIMEOUT_MS[service];
      await (timeout
        ? sql`alter role ${role(service)} set statement_timeout = ${sql.unsafe(String(timeout))}`
        : sql`alter role ${role(service)} reset statement_timeout`);
      const workMem = ROLE_WORK_MEM[service];
      await (workMem
        ? sql`alter role ${role(service)} set work_mem = ${sql.unsafe(`'${workMem}'`)}`
        : sql`alter role ${role(service)} reset work_mem`);
    }
    await sql`grant pg_read_all_data to ${role('backup')}`;
    await sql`grant pg_monitor to ${role('diag')}`;

    const existing = new Set(
      (
        await sql<{ nspname: string }[]>`
          select nspname from pg_namespace where nspname in ${sql([...APP_SCHEMAS, DEMO_AUTH_SCHEMA])}`
      ).map((r) => r.nspname),
    );

    await sql.begin(async (tx) => {
      // demo_auth: schema e tabelas da demo
      const demo = roleName('demo', prefix);
      if (!existing.has(DEMO_AUTH_SCHEMA))
        await tx`create schema ${tx(DEMO_AUTH_SCHEMA)} authorization ${tx(demo)}`;
      else await tx`alter schema ${tx(DEMO_AUTH_SCHEMA)} owner to ${tx(demo)}`;
      await tx`
        create table if not exists ${tx(DEMO_AUTH_SCHEMA)}.${tx(DEMO_FEED_CURSOR)} (
          name text primary key,
          last_change_id bigint not null,
          updated_at timestamptz not null default now()
        )`;
      const demoObjects = await tx<{ kind: string; name: string }[]>`
        select case when c.relkind = 'S' then 'sequence' when c.relkind = 'v' then 'view' else 'table' end as kind,
               c.relname as name
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = ${DEMO_AUTH_SCHEMA} and c.relkind in ('r', 'p', 'v', 'S')
           and pg_get_userbyid(c.relowner) <> ${demo}
           -- sequência de coluna serial muda de dono junto com a tabela
           and not (c.relkind = 'S' and exists (
             select 1 from pg_depend d where d.objid = c.oid and d.deptype in ('a', 'i')))`;
      for (const o of demoObjects)
        await tx`alter ${tx.unsafe(o.kind)} ${tx(DEMO_AUTH_SCHEMA)}.${tx(o.name)} owner to ${tx(demo)}`;

      for (const service of ROLE_SERVICES) {
        const r = role(service);
        // começa do zero em cada schema da aplicação (a matriz pode ter encolhido)
        for (const schema of APP_SCHEMAS) {
          if (!existing.has(schema)) continue;
          await tx`revoke all on all tables in schema ${tx(schema)} from ${r}`;
          await tx`revoke all on all sequences in schema ${tx(schema)} from ${r}`;
          await tx`revoke all on schema ${tx(schema)} from ${r}`;
          await tx`alter default privileges in schema ${tx(schema)} revoke all on tables from ${r}`;
          await tx`alter default privileges in schema ${tx(schema)} revoke all on sequences from ${r}`;
        }
        if (service !== 'demo') {
          await tx`revoke all on all tables in schema ${tx(DEMO_AUTH_SCHEMA)} from ${r}`;
          await tx`revoke all on schema ${tx(DEMO_AUTH_SCHEMA)} from ${r}`;
        }

        const { read, write, prune = [], append = [], modify = [], update = [] } = ROLE_GRANTS[service];
        const schemas = new Set(
          [...read, ...write, ...prune, ...append, ...modify, ...update].map((s) => splitScope(s).schema),
        );
        for (const schema of schemas) {
          if (!existing.has(schema) && schema !== DEMO_AUTH_SCHEMA) continue;
          await tx`grant usage on schema ${tx(schema)} to ${r}`;
        }
        for (const scope of read) {
          const { schema, table } = splitScope(scope);
          if (!existing.has(schema) && schema !== DEMO_AUTH_SCHEMA) continue;
          if (table) {
            // tabela que ainda não existe (demo_auth."user" antes da primeira subida da demo): o GRANT sai na próxima
            // rodada do migrate
            const exists = await tx<
              { ok: boolean }[]
            >`select to_regclass(${`${schema}.${table}`}) is not null as ok`;
            if (exists[0]!.ok) await tx`grant select on ${tx(schema)}.${tx(table)} to ${r}`;
            continue;
          }
          await tx`grant select on all tables in schema ${tx(schema)} to ${r}`;
          await tx`grant select on all sequences in schema ${tx(schema)} to ${r}`;
          await tx`alter default privileges in schema ${tx(schema)} grant select on tables to ${r}`;
          await tx`alter default privileges in schema ${tx(schema)} grant select on sequences to ${r}`;
        }
        // uma tabela com os privilégios pedidos e as sequências das colunas dela (tabela que não existe: pula)
        const grantTable = async (schema: string, table: string, privileges: string) => {
          const target = `${schema}.${table}`;
          const exists = await tx<{ ok: boolean }[]>`select to_regclass(${target}) is not null as ok`;
          if (!exists[0]!.ok) return;
          await tx`grant ${tx.unsafe(privileges)} on ${tx(schema)}.${tx(table)} to ${r}`;
          // sem INSERT, a sequência não serve para nada (só atualização)
          if (!privileges.includes('insert')) return;
          const seqs = await tx<{ seq: string }[]>`
            select pg_get_serial_sequence(${target}, a.attname) as seq
              from pg_attribute a
             where a.attrelid = to_regclass(${target}) and a.attnum > 0 and not a.attisdropped
               and pg_get_serial_sequence(${target}, a.attname) is not null`;
          for (const { seq } of seqs) await tx`grant usage, select on sequence ${tx.unsafe(seq)} to ${r}`;
        };
        for (const scope of write) {
          const { schema, table } = splitScope(scope);
          if (!existing.has(schema)) continue;
          if (table) {
            await grantTable(schema, table, 'select, insert, update, delete');
            continue;
          }
          await tx`grant select, insert, update, delete on all tables in schema ${tx(schema)} to ${r}`;
          await tx`grant usage, select on all sequences in schema ${tx(schema)} to ${r}`;
          await tx`alter default privileges in schema ${tx(schema)} grant select, insert, update, delete on tables to ${r}`;
          await tx`alter default privileges in schema ${tx(schema)} grant usage, select on sequences to ${r}`;
        }
        for (const [kind, scopes, privileges] of [
          ['append', append, 'select, insert'],
          ['modify', modify, 'select, insert, update'],
          ['update', update, 'select, update'],
        ] as const) {
          for (const scope of scopes) {
            const { schema, table } = splitScope(scope);
            if (!table) throw new Error(`${kind} de ${service} precisa de schema.tabela: ${scope}`);
            if (!existing.has(schema)) continue;
            await grantTable(schema, table, privileges);
          }
        }
        for (const scope of prune) {
          const { schema, table } = splitScope(scope);
          if (!table) throw new Error(`prune de ${service} precisa de schema.tabela: ${scope}`);
          if (!existing.has(schema)) continue;
          const exists = await tx<{ ok: boolean }[]>`select to_regclass(${scope}) is not null as ok`;
          if (!exists[0]!.ok) continue;
          await tx`grant select, delete on ${tx(schema)}.${tx(table)} to ${r}`;
        }
        // tabela privada: tira o que veio pelo schema inteiro e devolve só o que a lista do papel cita pelo nome
        for (const scope of PRIVATE_TABLES) {
          const { schema, table } = splitScope(scope);
          const exists = await tx<{ ok: boolean }[]>`select to_regclass(${scope}) is not null as ok`;
          if (!exists[0]!.ok) continue;
          await tx`revoke all on ${tx(schema)}.${tx(table!)} from ${r}`;
          const privileges = privateTablePrivileges(ROLE_GRANTS[service], scope);
          const columns = PRIVATE_UPDATE_COLUMNS[scope];
          const tableWide = columns ? privileges.filter((p) => p !== 'update') : privileges;
          if (tableWide.length) await grantTable(schema, table!, tableWide.join(', '));
          if (columns && privileges.includes('update'))
            await tx`grant update (${tx(columns as string[])}) on ${tx(schema)}.${tx(table!)} to ${r}`;
        }
        // histórico (#2098): tira o UPDATE e o DELETE que vieram pelo schema e devolve só o que o papel cita pelo nome
        for (const scope of HISTORY_TABLES) {
          const { schema, table } = splitScope(scope);
          const exists = await tx<{ ok: boolean }[]>`select to_regclass(${scope}) is not null as ok`;
          if (!exists[0]!.ok) continue;
          await tx`revoke update, delete, truncate on ${tx(schema)}.${tx(table!)} from ${r}`;
          const named = privateTablePrivileges(ROLE_GRANTS[service], scope);
          if (named.includes('delete')) await tx`grant delete on ${tx(schema)}.${tx(table!)} to ${r}`;
          if (!named.includes('update')) continue;
          const columns = HISTORY_UPDATE_COLUMNS[scope];
          if (columns)
            await tx`grant update (${tx(columns as string[])}) on ${tx(schema)}.${tx(table!)} to ${r}`;
          else await tx`grant update on ${tx(schema)}.${tx(table!)} to ${r}`;
        }
      }
      // tabela que a demo criar depois no demo_auth: o cursor do change feed já foi criado acima
    });

    for (const service of ROLE_SERVICES) {
      const password = options.passwords?.[service];
      if (!password) continue;
      const name = roleName(service, prefix);
      // a senha vira literal no servidor (format %L); nunca entra em log
      const [stmt] = await sql<{ q: string }[]>`
        select format('alter role %I with login password %L', ${name}::text, ${password}::text) as q`;
      await sql.unsafe(stmt!.q);
      login.push(name);
    }
    return { roles: ROLE_SERVICES.map((s) => roleName(s, prefix)), login };
  } finally {
    await sql.end({ timeout: 5 });
  }
}
