import type { AgeCapability } from '@galaxie/engage';
import type { AdminGuard } from './admin/guard.js';
import type { CustomLogos } from './assets/custom-logos.js';
import type { MediaDenylist } from '@galaxie/apisports-client';
import type { ApiModule, Database } from '@galaxie/db';
import type { WtwConfig } from '@galaxie/where-to-watch';
import type { TenantContext } from './auth/authenticator.js';
import type { FanTokenClaims } from './engage/fan-token.js';
import type { Lineup } from './lineup/availability.js';
import type { ClientChannelLists } from './channel-list/lists.js';
import type { ResponseCache } from './cache/store.js';
import type { RulesRegistry } from './events/rules-registry.js';
import { problems } from './errors.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Módulo exigido pela rota; rotas sem módulo são públicas (health, docs). */
    module?: ApiModule;
    /** Exige chave de tenant válida sem exigir módulo (ex.: /v1/account). */
    authenticated?: boolean;
    /**
     * Sinal de medição do widget (`/v1/widgets/views`, #1138): fica fora da cota diária e do uso por rota (medir não
     * pode gastar a cota que mede), mas no rate limit da chave.
     */
    meterBeacon?: boolean;
    /** Rota administrativa (/internal/admin), protegida pelo AdminGuard. */
    admin?: boolean;
    /** Rota pública declarada explicitamente (auditoria de autenticação). */
    public?: boolean;
    /** Rota do torcedor: exige o token `gft_` em Authorization: Bearer (#937). */
    fan?: boolean;
    /**
     * Capacidade que a rota do torcedor usa, conferida pelo portão de idade antes do handler (#1106). Obrigatória
     * com `fan`; `exempt` só para o que o torcedor precisa ver mesmo sem poder participar (o próprio estado).
     */
    age?: AgeCapability | 'exempt';
    /**
     * Balde próprio no limite por torcedor, fora do geral (120/min de todas as rotas do torcedor): para rota de
     * toque repetido que já tem limite fino no Valkey (reação do chat, #967), sem gastar a cota de escrever.
     */
    fanBucket?: { name: string; perMinute: number };
  }
  interface FastifyRequest {
    /** Torcedor do token `gft_`, nas rotas com `config.fan`. */
    fan: FanTokenClaims | null;
    tenant: TenantContext | null;
    /**
     * Repete a autenticação da requisição com a mesma chave (conexões longas, como o SSE); `maxAgeMs` limita
     * a idade do contexto em cache.
     */
    reauthenticate: ((maxAgeMs?: number) => Promise<TenantContext>) | null;
  }
}

/** Dependências compartilhadas pelas rotas. */
export interface AppContext {
  db: Database | undefined;
  cache: ResponseCache;
  /** ASSETS_PUBLIC_BASE_URL — base pública do nosso storage de assets. */
  assetsBaseUrl: string | undefined;
  /** Flag ASSETS_CUSTOM_LOGOS: logo do acervo customizado no lugar do logo do fornecedor (assets/custom-logos.ts). */
  logos: CustomLogos;
  /** Guard das rotas internas (/internal/...): ADMIN_KEY_HASHES + ADMIN_IP_ALLOWLIST; ausente → 503. */
  adminGuard?: AdminGuard | undefined;
  /** Dicionários/política do onde assistir (carregados sob demanda de config/). */
  wtwConfig?: () => WtwConfig;
  /** Regulamentos (config/rules) para stakes e contexto competitivo. */
  rules: RulesRegistry;
  /** Lista de bloqueio de mídia (config/assets/denylist.yaml) aplicada na reescrita do espelho. */
  mediaDenylist: MediaDenylist | undefined;
  /** Relógio (testes). */
  now: () => Date;
  /** Camada semântica: piso editorial e pasta da base (glossário). */
  semantic?: SemanticConfig;
  /** Grade de canais e ofertas: consultas, piso editorial (LINEUP_MIN_REVIEW_STATUS) e operadora do tenant. */
  lineup: Lineup;
  /** Lista de canais confirmada de cada tenant (`client_channels` no onde assistir). */
  channelLists: ClientChannelLists;
  /** Rota `/mirror` ligada (só uso interno, #1845); desligada, `mirror` sai null em `/v1/sports` e `/v1/navigation`. */
  mirrorRoute?: boolean;
}

/** Status editoriais da base semântica, do menos ao mais revisado. */
export type ReviewStatus = 'draft' | 'reviewed' | 'approved';

export interface SemanticConfig {
  /**
   * Status editorial mínimo servido pela API (SEMANTIC_MIN_REVIEW_STATUS). Padrão `approved` (produção);
   * em desenvolvimento local use `draft` para ver a base inteira. O cliente pode endurecer, nunca afrouxar.
   */
  minReviewStatus?: ReviewStatus;
  /** Pasta data/knowledge (KNOWLEDGE_DIR); padrão: a do repositório. */
  knowledgeDir?: string;
}

export function requireDb(ctx: AppContext): Database {
  if (!ctx.db) throw problems.degraded('Database not configured.');
  return ctx.db;
}
