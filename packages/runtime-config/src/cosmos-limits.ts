/**
 * Limites operacionais da Cosmos AI (#1442): ritmo por pessoa e por cliente e a parte do teto do dia que um cliente gasta
 * sozinho. Os valores daqui são o padrão das chaves do registro (seção `cosmos`, Ajustes → Cosmos); o pacote
 * `@galaxie/cosmos` lê o valor efetivo (painel > env > padrão) a cada pedido.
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
});
