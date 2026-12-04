/**
 * Registro central dos tópicos de webhook (#1023): o único lugar onde um tópico nasce. Cada tópico declara o módulo
 * que o libera, o payload documentado (Zod, que também gera a seção `webhooks` do OpenAPI) e se já é emitido.
 *
 * Convenção: `modulo.entidade.acao`, em snake_case, com o prefixo do módulo (`chat`, `community`, `game`, `shop`,
 * `cosmos`) ou `fan` para a identidade do torcedor, que vale para qualquer módulo de engajamento. Os seis tópicos
 * de dados que já eram públicos antes do registro (`event.score_changed`...) ficam com o nome que têm: clientes já
 * assinam por esse nome. Nenhum tópico novo entra fora da convenção (teste em `webhook-topics.test.ts`).
 *
 * Payload de engajamento nunca leva e-mail, documento, telefone ou nome do torcedor: só o `profile_id` opaco. O
 * worker passa o payload pelo schema antes de enfileirar, então um campo que não está declarado aqui não sai.
 */
import * as z from 'zod';
import { CHANGE_TOPICS, RealtimeChange, type ChangeTopic } from './realtime.js';

/** Módulos do tenant que liberam tópicos (os ids de `API_MODULES` em `@galaxie/db`; conferidos no teste da API). */
export const WEBHOOK_DATA_MODULES = [
  'core_data',
  'where_to_watch',
  'live_intelligence',
  'related_content',
] as const;
export const WEBHOOK_ENGAGE_MODULES = [
  'live_chat',
  'communities',
  'gamification',
  'shopping',
  'cosmos_ai',
] as const;
export type WebhookModule = (typeof WEBHOOK_DATA_MODULES)[number] | (typeof WEBHOOK_ENGAGE_MODULES)[number];

/** Prefixo do tópico → módulo exigido. `fan` vale para qualquer módulo de engajamento ligado. */
export const WEBHOOK_TOPIC_PREFIXES = {
  chat: ['live_chat'],
  community: ['communities'],
  game: ['gamification'],
  shop: ['shopping'],
  cosmos: ['cosmos_ai'],
  fan: WEBHOOK_ENGAGE_MODULES,
} as const satisfies Record<string, readonly WebhookModule[]>;
export type WebhookTopicPrefix = keyof typeof WEBHOOK_TOPIC_PREFIXES;

/** `modulo.entidade.acao`: três partes em snake_case. O prefixo é conferido à parte (`WEBHOOK_TOPIC_PREFIXES`). */
export const WEBHOOK_TOPIC_PATTERN = /^[a-z]+\.[a-z]+(?:_[a-z]+)*\.[a-z]+(?:_[a-z]+)*$/;

/** Tópicos públicos anteriores ao registro, aceitos fora da convenção. A lista é fechada: não cresce. */
export const LEGACY_WEBHOOK_TOPICS: readonly ChangeTopic[] = CHANGE_TOPICS;

type Labels = { pt: string; es: string; en: string };

export interface WebhookTopicDef {
  topic: string;
  /** O tópico aparece e dispara se o tenant tem pelo menos um destes módulos ligado. */
  modules: readonly WebhookModule[];
  /**
   * `live`: já é emitido e o cliente pode assinar no portal. `planned`: documentado, mas o módulo ainda não
   * emite; não aparece no portal nem entra no "todos os tópicos" de um webhook.
   */
  status: 'live' | 'planned';
  /** Nome curto na tela do cliente (Integrações → Webhooks). */
  label: Labels;
  /** Quando dispara (vai para a documentação da API). */
  description: string;
  /** Corpo do POST. */
  payload: z.ZodType;
}

/** Id opaco do Perfil do torcedor: o `profile_id` do token. Nunca e-mail, documento, telefone ou nome. */
const profileId = z.uuid().meta({
  description: "Opaque ID of the fan's Profile (the token's `profile_id`). Never an email or ID document.",
});

/** Corpo comum dos tópicos de engajamento. */
function engageEnvelope<T extends z.ZodRawShape>(id: string, topic: string, data: T) {
  return z
    .object({
      id: z.string().meta({ description: 'Delivery ID (monotonic).', example: '1042' }),
      topic: z.literal(topic),
      occurred_at: z.iso.datetime(),
      data: z.object(data),
    })
    .meta({ id });
}

const ENGAGE_TOPICS: WebhookTopicDef[] = [
  {
    topic: 'chat.room.opened',
    modules: WEBHOOK_TOPIC_PREFIXES.chat,
    status: 'planned',
    label: { pt: 'Sala do jogo aberta', es: 'Sala del partido abierta', en: 'Match room opened' },
    description: 'A match room opened for fans.',
    payload: engageEnvelope('WebhookChatRoomOpened', 'chat.room.opened', {
      room_id: z.uuid(),
      event_id: z.uuid().nullable().meta({ description: "Room's event; `null` for a room without a match." }),
    }),
  },
  {
    topic: 'community.campaign.closed',
    modules: WEBHOOK_TOPIC_PREFIXES.community,
    status: 'planned',
    label: { pt: 'Campanha encerrada', es: 'Campaña cerrada', en: 'Campaign closed' },
    description:
      'Not emitted: the Campaign belongs to the Gamification module and is published as `game.campaign.closed`.',
    payload: engageEnvelope('WebhookCommunityCampaignClosed', 'community.campaign.closed', {
      community_id: z.uuid(),
      campaign_id: z.uuid(),
      participants: z.number().int().nonnegative().meta({ description: 'Profiles that took part.' }),
    }),
  },
  {
    topic: 'game.prediction.scored',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Palpite pontuado', es: 'Pronóstico puntuado', en: 'Prediction scored' },
    description:
      "The match ended and a fan's Prediction received its final Points (zero if wrong). Sent once per " +
      'Prediction, after the result correction window.',
    payload: engageEnvelope('WebhookGamePredictionScored', 'game.prediction.scored', {
      profile_id: profileId,
      program_country: z.string().length(2).meta({ description: 'Program country (ISO 3166-1 alpha-2).' }),
      event_id: z.uuid(),
      kind: z.enum(['exact_score', 'winner', 'quantity']),
      points: z.number().int().nonnegative(),
      full_hit: z.boolean().meta({ description: 'Perfect hit.' }),
    }),
  },
  {
    topic: 'game.prediction.reverted',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Palpite revertido', es: 'Pronóstico revertido', en: 'Prediction reverted' },
    description:
      'During the match, a Prediction that was correct stopped being correct (goal disallowed by VAR, ' +
      'score corrected). The scoring was provisional: no Points are reversed.',
    payload: engageEnvelope('WebhookGamePredictionReverted', 'game.prediction.reverted', {
      profile_id: profileId,
      program_country: z.string().length(2),
      event_id: z.uuid(),
      kind: z.enum(['exact_score', 'winner', 'quantity']),
    }),
  },
  {
    topic: 'game.achievement.step_reached',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: {
      pt: 'Degrau de Conquista alcançado',
      es: 'Escalón de logro alcanzado',
      en: 'Achievement step reached',
    },
    description:
      'A fan reached a Step of an Achievement (lifetime or season). With `completed`, it was the last ' +
      'Step. Use it to deliver the reward your program ties to that Step.',
    payload: engageEnvelope('WebhookGameAchievementStepReached', 'game.achievement.step_reached', {
      profile_id: profileId,
      program_country: z.string().length(2),
      achievement_id: z
        .string()
        .meta({ description: 'Stable ID of the Achievement in the catalog (`predictions.correct`).' }),
      season: z.string().meta({ description: '`all` (lifetime) or the season year.' }),
      step: z.number().int().min(1).max(5),
      completed: z.boolean(),
      card_key: z.string().nullable().meta({ description: 'Card awarded by the Step.' }),
      rule_version: z
        .number()
        .int()
        .positive()
        .optional()
        .meta({
          description:
            'Version of the program rules in force when the fact was counted. Always present from ' +
            '2026-11-19.',
        }),
      source_event: z
        .string()
        .optional()
        .meta({
          description:
            'ID of the real fact that triggered it (the settled Prediction, the match watched), opaque ' +
            'and stable: the same fact never triggers twice.',
        }),
    }),
  },
  {
    topic: 'game.card.granted',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Carta ganha', es: 'Carta ganada', en: 'Card granted' },
    description:
      'A fan earned a Card by reaching an Achievement Step. The Card is guaranteed per Step: no draws, ' +
      'no purchases and no trading. Sent together with the `game.achievement.step_reached` for the same ' +
      'Step.',
    payload: engageEnvelope('WebhookGameCardGranted', 'game.card.granted', {
      profile_id: profileId,
      program_country: z.string().length(2),
      card_key: z
        .string()
        .meta({ description: 'Stable key of the Card in the catalog (`predictions.correct.1`).' }),
      achievement_id: z.string(),
      season: z.string().meta({ description: '`all` (lifetime) or the season year.' }),
      step: z.number().int().min(1).max(5),
      rule_version: z
        .number()
        .int()
        .positive()
        .meta({ description: 'Version of the program rules in force when the fact was counted.' }),
      source_event: z.string().meta({
        description:
          'ID of the real fact that triggered it (the settled Prediction, the match watched), opaque and ' +
          'stable: the same fact never triggers twice.',
      }),
    }),
  },
  {
    topic: 'game.collection.completed',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Coleção completa', es: 'Colección completa', en: 'Collection completed' },
    description:
      'A fan completed a Card Collection and unlocked its cosmetic (frame, background or title). Sent once per ' +
      'Collection and Profile. A Collection with a Card whose Achievement is off does not complete until it comes back.',
    payload: engageEnvelope('WebhookGameCollectionCompleted', 'game.collection.completed', {
      profile_id: profileId,
      program_country: z.string().length(2),
      collection_id: z
        .string()
        .meta({ description: 'Stable Collection ID in the Catalog (`afl.comebacks`).' }),
      cards: z.number().int().positive().meta({ description: 'How many Cards the Collection has.' }),
      unlock: z
        .object({
          kind: z.enum(['frame', 'background', 'title']),
          id: z.string().meta({ description: 'Cosmetic ID in the Catalog (`title.last_quarter_hero`).' }),
        })
        .meta({ description: 'The cosmetic the Collection unlocked.' }),
      rule_version: z.number().int().positive().meta({
        description: 'Version of the program rules in force when the closing Card was earned.',
      }),
      source_event: z.string().meta({
        description:
          'ID of the real-world fact behind the last Card, opaque and stable: a Collection never completes twice.',
      }),
    }),
  },
  {
    topic: 'game.level.reached',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Nível alcançado', es: 'Nivel alcanzado', en: 'Level reached' },
    description:
      "A fan's Points in the program passed the minimum of a new Level. The Level comes from the highest " +
      'Points total the fan has ever had: reversing a corrected Prediction does not remove a Level, and ' +
      'the same Level is never notified twice. Use it to deliver what your program ties to the Level.',
    payload: engageEnvelope('WebhookGameLevelReached', 'game.level.reached', {
      profile_id: profileId,
      program_country: z.string().length(2),
      level: z.number().int().min(2).meta({ description: 'The new Level (1 is the starting level).' }),
      previous_level: z.number().int().min(1),
      points: z.number().int().nonnegative().meta({ description: "Fan's Points after the credit." }),
      min_points: z.number().int().nonnegative().meta({ description: 'Minimum Points of the new Level.' }),
      source_event: z
        .string()
        .meta({ description: 'ID of the Points credit that led to the Level, opaque.' }),
    }),
  },
  {
    topic: 'game.achievement.level_reached',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'planned',
    label: {
      pt: 'Nível de conquista atingido',
      es: 'Nivel de logro alcanzado',
      en: 'Achievement level reached',
    },
    description:
      'Planned under the old term; not emitted. Use `game.achievement.step_reached`, which carries the ' +
      'Step.',
    payload: engageEnvelope('WebhookGameAchievementLevelReached', 'game.achievement.level_reached', {
      profile_id: profileId,
      program_id: z.uuid(),
      achievement_id: z.uuid(),
      level: z.number().int().positive(),
    }),
  },
  {
    topic: 'game.points.expiring',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'planned',
    label: { pt: 'Pontos a vencer', es: 'Puntos por vencer', en: 'Points expiring' },
    description:
      'Will not be emitted: program Points do not expire (program rule). Kept in the registry so you ' +
      'know you do not need to handle expiry.',
    payload: engageEnvelope('WebhookGamePointsExpiring', 'game.points.expiring', {
      profile_id: profileId,
      program_id: z.uuid(),
      points: z.number().int().positive(),
      expires_at: z.iso.datetime(),
    }),
  },
  {
    topic: 'game.prize.awarded',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Prêmio atribuído', es: 'Premio asignado', en: 'Prize awarded' },
    description:
      'An account won a Prize in a Campaign (Ranking position, Level or Achievement Step). You deliver it to the ' +
      'account holder, through your own channel. With `status` = `pending_client`, the account holder was not ' +
      'reported as an adult: resolve that before delivering. Sent once per Prize awarded; a minor account holder ' +
      'triggers no notification (the Ranking Prize passes to the next in line).',
    payload: engageEnvelope('WebhookGamePrizeAwarded', 'game.prize.awarded', {
      award_id: z.uuid(),
      campaign_id: z.uuid(),
      prize_id: z.uuid(),
      program_country: z.string().length(2),
      external_account_id: z
        .string()
        .meta({ description: 'Account ID in your system (the one in the token).' }),
      profile_id: profileId,
      status: z.enum(['awarded', 'pending_client']),
      trigger: z.enum(['rank', 'level', 'achievement_step']),
      position: z
        .number()
        .int()
        .positive()
        .nullable()
        .meta({ description: 'Ranking position; `null` for the other triggers.' }),
      has_code: z
        .boolean()
        .meta({ description: 'A batch code was attached to the Prize (shown only to 18+ Profiles).' }),
    }),
  },
  {
    topic: 'game.campaign.closed',
    modules: WEBHOOK_TOPIC_PREFIXES.game,
    status: 'live',
    label: { pt: 'Campanha encerrada', es: 'Campaña cerrada', en: 'Campaign closed' },
    description:
      "A Campaign's period ended: the Ranking was frozen and the Prizes awarded (each one is also sent in " +
      '`game.prize.awarded`). The full list of winners is in the dashboard and the export.',
    payload: engageEnvelope('WebhookGameCampaignClosed', 'game.campaign.closed', {
      campaign_id: z.uuid(),
      program_country: z.string().length(2),
      basis: z.enum(['ranking_month', 'ranking_year', 'achievements']),
      period: z.string().nullable(),
      awarded: z
        .number()
        .int()
        .nonnegative()
        .meta({ description: 'Prizes awarded (including pending ones).' }),
      pending_client: z.number().int().nonnegative(),
    }),
  },
  {
    topic: 'shop.click.registered',
    modules: WEBHOOK_TOPIC_PREFIXES.shop,
    status: 'planned',
    label: { pt: 'Clique de compra', es: 'Clic de compra', en: 'Shop click' },
    description: 'An outbound click to an offer was recorded. Does not identify the fan.',
    payload: engageEnvelope('WebhookShopClickRegistered', 'shop.click.registered', {
      click_id: z.uuid(),
      offer_id: z.uuid(),
      event_id: z.uuid().nullable(),
      country: z.string().length(2).meta({ example: 'BR' }),
    }),
  },
  {
    topic: 'cosmos.balance.low',
    modules: WEBHOOK_TOPIC_PREFIXES.cosmos,
    status: 'planned',
    label: { pt: 'Saldo da Cosmos AI baixo', es: 'Saldo de Cosmos AI bajo', en: 'Cosmos AI balance low' },
    description: 'Your Cosmos AI credit balance fell below the configured alert.',
    payload: engageEnvelope('WebhookCosmosBalanceLow', 'cosmos.balance.low', {
      balance_credits: z.number().int(),
      threshold_credits: z.number().int().nonnegative(),
    }),
  },
  {
    topic: 'fan.profile.deleted',
    modules: WEBHOOK_TOPIC_PREFIXES.fan,
    status: 'planned',
    label: { pt: 'Perfil excluído', es: 'Perfil eliminado', en: 'Profile deleted' },
    description:
      "A fan's Profile was deleted (anonymized). Delete anything you store associated with this " +
      '`profile_id`.',
    payload: engageEnvelope('WebhookFanProfileDeleted', 'fan.profile.deleted', { profile_id: profileId }),
  },
];

const DATA_LABELS: Record<
  ChangeTopic,
  Labels & { module: (typeof WEBHOOK_DATA_MODULES)[number]; when: string }
> = {
  'event.status_changed': {
    module: 'core_data',
    pt: 'Status do jogo',
    es: 'Estado del partido',
    en: 'Match status',
    when: 'The event status changed (kickoff, half-time, full time, postponement).',
  },
  'event.score_changed': {
    module: 'core_data',
    pt: 'Placar',
    es: 'Marcador',
    en: 'Score',
    when: 'The event score changed.',
  },
  'event.incident_added': {
    module: 'core_data',
    pt: 'Lances',
    es: 'Jugadas',
    en: 'Incidents',
    when: 'New plays in the event timeline (goals, cards, substitutions).',
  },
  'where_to_watch.changed': {
    module: 'where_to_watch',
    pt: 'Onde assistir',
    es: 'Dónde ver',
    en: 'Where to watch',
    when: "The event's where-to-watch options changed in your markets.",
  },
  'event.context_published': {
    module: 'live_intelligence',
    pt: 'Cenário e resumo (IA)',
    es: 'Previa y resumen (IA)',
    en: 'Preview and recap (AI)',
    when: 'An event context text was published.',
  },
  'event.related_content_changed': {
    module: 'related_content',
    pt: 'Vídeos relacionados',
    es: 'Videos relacionados',
    en: 'Related videos',
    when: 'The related videos for the event changed.',
  },
};

const DATA_TOPICS: WebhookTopicDef[] = CHANGE_TOPICS.map((topic) => {
  const d = DATA_LABELS[topic];
  return {
    topic,
    modules: [d.module],
    status: 'live',
    label: { pt: d.pt, es: d.es, en: d.en },
    description: `${d.when} The body is a \`RealtimeChange\`, the same as in SSE.`,
    payload: RealtimeChange,
  };
});

/** Todos os tópicos de webhook, dados primeiro e engajamento depois. */
export const WEBHOOK_TOPICS: readonly WebhookTopicDef[] = [...DATA_TOPICS, ...ENGAGE_TOPICS];

const BY_TOPIC = new Map(WEBHOOK_TOPICS.map((d) => [d.topic, d]));

export function webhookTopic(topic: string): WebhookTopicDef | undefined {
  return BY_TOPIC.get(topic);
}

export const isWebhookTopic = (topic: string): boolean => BY_TOPIC.has(topic);

/** Tópico de engajamento (fora dos seis de dados): é por tenant e vem com `tenant_id` no change feed. */
export const isEngageWebhookTopic = (topic: string): boolean =>
  BY_TOPIC.has(topic) && !(LEGACY_WEBHOOK_TOPICS as readonly string[]).includes(topic);

/** O tenant tem algum módulo que libera o tópico? */
export function webhookTopicEnabled(def: WebhookTopicDef, modules: readonly string[]): boolean {
  return def.modules.some((m) => modules.includes(m));
}

/**
 * Tópicos que o tenant pode assinar: emitidos (`live`) e de um módulo ligado. É o que a tela do cliente lista e o
 * que vale num webhook sem tópico marcado ("todos").
 */
export function webhookTopicsForModules(modules: readonly string[]): WebhookTopicDef[] {
  return WEBHOOK_TOPICS.filter((d) => d.status === 'live' && webhookTopicEnabled(d, modules));
}

/**
 * Por que o nome não serve, ou `undefined` se serve: fora da convenção, prefixo sem módulo, prefixo que não bate
 * com os módulos declarados. Os tópicos legados passam.
 */
export function webhookTopicNameProblem(def: Pick<WebhookTopicDef, 'topic' | 'modules'>): string | undefined {
  if ((LEGACY_WEBHOOK_TOPICS as readonly string[]).includes(def.topic)) return undefined;
  if (!WEBHOOK_TOPIC_PATTERN.test(def.topic)) return `${def.topic}: fora da convenção modulo.entidade.acao`;
  const prefix = def.topic.split('.')[0] as string;
  const expected = (WEBHOOK_TOPIC_PREFIXES as Record<string, readonly WebhookModule[]>)[prefix];
  if (!expected) return `${def.topic}: prefixo "${prefix}" não é de nenhum módulo`;
  const same = expected.length === def.modules.length && expected.every((m) => def.modules.includes(m));
  if (!same) return `${def.topic}: o prefixo "${prefix}" exige ${expected.join(', ')}`;
  return undefined;
}
