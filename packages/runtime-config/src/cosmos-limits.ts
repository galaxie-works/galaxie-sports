/**
 * Limites operacionais da Cosmos AI (#1442): ritmo por pessoa e por cliente, a parte do teto do dia que um cliente gasta
 * sozinho e o tamanho dos lotes e das esperas da moderação do chat e das Comunidades. Os valores daqui são o padrão
 * das chaves do registro (seção `cosmos`, Ajustes → Cosmos); o pacote `@galaxie/cosmos` lê o valor efetivo (painel >
 * env > padrão) a cada pedido.
 *
 * Ficam no código: o que é limite do provedor (tamanho de anexo, tokens) e os prazos que precisam ser coerentes entre
 * si (a reserva vive mais que a chamada), e "uma pergunta por vez por pessoa", que é a trava contra pedido duplicado.
 */
export interface CosmosLimits {
  /** Perguntas ao assistente por pessoa por minuto. */
  askUserPerMinute: number;
  /** Perguntas ao assistente por cliente por minuto (todas as pessoas). */
  askTenantPerMinute: number;
  /** Parte (%) do teto diário da Cosmos que um cliente pode gastar sozinho no assistente. */
  askTenantDailyPercent: number;
  /** Leituras de brandbook por pessoa por hora. */
  brandbookUserPerHour: number;
  /** Leituras de brandbook por cliente por hora. */
  brandbookTenantPerHour: number;
  /** Leituras sem tema (não era um manual, a Galaxie paga) por cliente no dia. */
  brandbookWaivedPerDay: number;
  /** Parte (%) do teto diário da Cosmos que um cliente pode gastar sozinho em brandbooks. */
  brandbookTenantDailyPercent: number;
  /** Tarefas de uma chamada (widget, integração, perguntas sobre os dados…) por pessoa por minuto, em cada função. */
  taskUserPerMinute: number;
  /** Estimativas de custo do assistente por pessoa por minuto (não chamam o provedor, mas leem o banco). */
  estimatesPerMinute: number;
  /** Testes da moderação ("testar com uma mensagem") por pessoa por minuto. */
  previewsPerMinute: number;
  /** Moderação do chat e das Comunidades: mensagens por lote (uma chamada ao modelo). */
  moderationBatchItems: number;
  /** Moderação: espera máxima para juntar um lote, em ms (quanto a mensagem demora a ser avaliada no pior caso). */
  moderationBatchWaitMs: number;
  /** Moderação: lotes ao mesmo tempo em cada processo da API. */
  moderationConcurrentBatches: number;
  /** Moderação: mensagens esperando em cada processo; acima disso, o excedente vai direto para a fila humana. */
  moderationPendingMax: number;
  /** Moderação: mensagens esperando de um mesmo cliente, para um jogo grande não ocupar o lugar dos outros. */
  moderationTenantPendingMax: number;
  /** Moderação: excedente esperando a fila humana; acima disso, descartado com registro no log. */
  moderationOverflowMax: number;
}

export const COSMOS_LIMIT_DEFAULTS: Readonly<CosmosLimits> = Object.freeze({
  askUserPerMinute: 10,
  askTenantPerMinute: 60,
  askTenantDailyPercent: 25,
  brandbookUserPerHour: 5,
  brandbookTenantPerHour: 15,
  brandbookWaivedPerDay: 3,
  brandbookTenantDailyPercent: 10,
  taskUserPerMinute: 6,
  estimatesPerMinute: 30,
  previewsPerMinute: 6,
  moderationBatchItems: 25,
  moderationBatchWaitMs: 1500,
  moderationConcurrentBatches: 4,
  moderationPendingMax: 2000,
  moderationTenantPendingMax: 500,
  moderationOverflowMax: 2000,
});

/** Chave do registro de cada limite, com a faixa aceita no painel. */
export const COSMOS_LIMIT_KEYS: Readonly<
  Record<keyof CosmosLimits, { key: string; min: number; max: number; services: readonly ('demo' | 'api')[] }>
> = Object.freeze({
  askUserPerMinute: { key: 'COSMOS_ASK_USER_PER_MINUTE', min: 1, max: 120, services: ['demo'] },
  askTenantPerMinute: { key: 'COSMOS_ASK_TENANT_PER_MINUTE', min: 1, max: 5_000, services: ['demo'] },
  askTenantDailyPercent: { key: 'COSMOS_ASK_TENANT_DAILY_PERCENT', min: 1, max: 100, services: ['demo'] },
  brandbookUserPerHour: { key: 'COSMOS_BRANDBOOK_USER_PER_HOUR', min: 1, max: 100, services: ['demo'] },
  brandbookTenantPerHour: { key: 'COSMOS_BRANDBOOK_TENANT_PER_HOUR', min: 1, max: 1_000, services: ['demo'] },
  brandbookWaivedPerDay: { key: 'COSMOS_BRANDBOOK_WAIVED_PER_DAY', min: 1, max: 100, services: ['demo'] },
  brandbookTenantDailyPercent: {
    key: 'COSMOS_BRANDBOOK_TENANT_DAILY_PERCENT',
    min: 1,
    max: 100,
    services: ['demo'],
  },
  taskUserPerMinute: { key: 'COSMOS_TASK_USER_PER_MINUTE', min: 1, max: 120, services: ['demo'] },
  estimatesPerMinute: { key: 'COSMOS_ESTIMATES_PER_MINUTE', min: 1, max: 600, services: ['demo'] },
  previewsPerMinute: { key: 'COSMOS_PREVIEWS_PER_MINUTE', min: 1, max: 60, services: ['demo'] },
  // o juntador da moderação roda na API (chat e Comunidades) e relê estes valores a cada 30 s
  // teto 50: o prazo da chamada (ENGINE_LIMITS.batchTimeoutMs, 20 s) fica no código, e a saída cresce com o lote
  moderationBatchItems: { key: 'COSMOS_MODERATION_BATCH_ITEMS', min: 1, max: 50, services: ['api'] },
  moderationBatchWaitMs: { key: 'COSMOS_MODERATION_BATCH_WAIT_MS', min: 100, max: 10_000, services: ['api'] },
  moderationConcurrentBatches: {
    key: 'COSMOS_MODERATION_CONCURRENT_BATCHES',
    min: 1,
    max: 32,
    services: ['api'],
  },
  moderationPendingMax: { key: 'COSMOS_MODERATION_PENDING_MAX', min: 100, max: 50_000, services: ['api'] },
  moderationTenantPendingMax: {
    key: 'COSMOS_MODERATION_TENANT_PENDING_MAX',
    min: 10,
    max: 50_000,
    services: ['api'],
  },
  moderationOverflowMax: { key: 'COSMOS_MODERATION_OVERFLOW_MAX', min: 100, max: 50_000, services: ['api'] },
});
