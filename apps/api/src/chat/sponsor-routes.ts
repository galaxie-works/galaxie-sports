/**
 * Patrocínio da Sala do Jogo (#985):
 *
 * - `GET /v1/chat/rooms/{jogo}/sponsor`: para quem não entrou (chave publicável). Sem saber a idade, vale a regra
 *   mais restrita: como menor, no país principal do cliente (decisão do produto: na dúvida, trata como menor);
 * - `GET /v1/chat/rooms/{jogo}/sponsor/me`: pela faixa e pelo país do torcedor do token `gft_`.
 *
 * O patrocinador vem do cadastro único do cliente (#1021); `sponsorVisible` decide quem vê (idade, país, período,
 * bebida). Cada resposta com patrocinador conta uma impressão na sala, somada em memória e gravada de tempos em
 * tempos no relatório de #1021 (só contagem, sem torcedor).
 */
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { ChatRoomParams, type ChatSponsor } from '@galaxie/contracts';
import {
  chatSponsorshipCandidates,
  recordSponsorImpressions,
  tenantCountry,
  type ChatSponsorshipCandidate,
  type Database,
  type SponsorImpression,
} from '@galaxie/db';
import { sponsorVisible, type CountryPolicy, type SponsorCategory } from '@galaxie/engage';
import { problems } from '../errors.js';
import { parseInput } from '../util.js';
import { policyForFan } from '../engage/moderation-routes.js';
import { readChatEvent, tenantHasLiveChat } from './rooms.js';

export interface ChatSponsorRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
  /** Grava as impressões a cada `ms`. Padrão 30 s. */
  flushMs?: number | undefined;
}

/** Janela em que a mesma pessoa conta uma impressão só por sala e patrocinador. */
const IMPRESSION_WINDOW_MS = 5 * 60_000;

type Viewer = { country: string; ageBand: 'under13' | '13_17' | '18plus' };

/** Impressões da sala somadas em memória até a próxima gravação. */
export class ChatSponsorImpressions {
  private pending = new Map<string, SponsorImpression>();

  constructor(
    private readonly db: Database,
    private readonly now: () => Date = () => new Date(),
  ) {}

  add(tenantId: string, sponsorId: string, fixtureId: string): void {
    const day = this.now().toISOString().slice(0, 10);
    const k = `${tenantId}:${sponsorId}:${fixtureId}:${day}`;
    const cur = this.pending.get(k);
    if (cur) cur.count += 1;
    else
      this.pending.set(k, { tenantId, sponsorId, surface: 'chat_room', surfaceId: fixtureId, day, count: 1 });
  }

  /**
   * Grava o que juntou. Patrocinador (ou cliente) apagado no meio do caminho (chave estrangeira, 23503): grava linha
   * a linha e descarta só a dele, senão o lote travaria todos os outros. Outra falha: devolve à fila para a próxima
   * vez (o número só cresce).
   */
  async flush(): Promise<void> {
    if (!this.pending.size) return;
    const batch = [...this.pending.values()];
    this.pending = new Map();
    try {
      await recordSponsorImpressions(this.db, batch);
    } catch (err) {
      if (pgCode(err) === '23503') {
        for (const r of batch)
          await recordSponsorImpressions(this.db, [r]).catch((e: unknown) => {
            if (pgCode(e) !== '23503') this.requeue([r]);
          });
        return;
      }
      this.requeue(batch);
      throw err;
    }
  }

  private requeue(rows: SponsorImpression[]) {
    for (const r of rows) {
      const k = `${r.tenantId}:${r.sponsorId}:${r.surfaceId}:${r.day}`;
      const cur = this.pending.get(k);
      if (cur) cur.count += r.count;
      else this.pending.set(k, { ...r });
    }
  }
}

/** Código do Postgres no erro (o drizzle embrulha o do driver em `cause`). */
function pgCode(err: unknown): string | undefined {
  for (let e: unknown = err, i = 0; e && i < 4; e = (e as { cause?: unknown }).cause, i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

export async function chatSponsorRoutes(app: FastifyInstance, deps: ChatSponsorRoutesDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const db = () => {
    if (!deps.db) throw problems.degraded('Banco de dados não configurado.');
    return deps.db;
  };
  const impressions = deps.db ? new ChatSponsorImpressions(deps.db, now) : null;
  if (impressions) {
    const timer = setInterval(() => {
      impressions.flush().catch((err: unknown) => app.log.warn({ err }, 'chat: impressões do patrocínio'));
    }, deps.flushMs ?? 30_000);
    timer.unref();
    app.addHook('onClose', async () => {
      clearInterval(timer);
      await impressions
        .flush()
        .catch((err: unknown) => app.log.warn({ err }, 'chat: impressões do patrocínio'));
    });
  }

  // leitura quente (cada torcedor que abre a sala): cache curto por instância
  const cache = <T>(ttlMs: number, load: (k: string) => Promise<T>) => {
    const map = new Map<string, { at: number; value: Promise<T> }>();
    return (k: string): Promise<T> => {
      const hit = map.get(k);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value;
      const value = load(k);
      value.catch(() => map.delete(k));
      if (map.size > 10_000) map.clear();
      map.set(k, { at: Date.now(), value });
      return value;
    };
  };
  const liveChat = cache(30_000, (tenantId) => tenantHasLiveChat(db(), tenantId));
  const eventExists = cache(30_000, async (fixtureId) => (await readChatEvent(db(), fixtureId)) !== null);
  const candidates = cache(15_000, (k) => {
    const [tenantId, fixtureId] = k.split(':') as [string, string];
    return chatSponsorshipCandidates(db(), tenantId, fixtureId, now());
  });
  const policy = cache(60_000, (k) => {
    const [tenantId, country] = k.split(':') as [string, string];
    return policyForFan(db(), tenantId, country);
  });
  const primaryCountry = cache(60_000, async (tenantId) => {
    const [row] = await db()
      .select({ country: tenantCountry.country })
      .from(tenantCountry)
      .where(and(eq(tenantCountry.tenantId, tenantId), eq(tenantCountry.isPrimary, true)))
      .limit(1);
    return row?.country ?? null;
  });

  function view(c: ChatSponsorshipCandidate): NonNullable<ChatSponsor['data']> {
    return {
      scope: c.scope,
      sponsor: {
        id: c.sponsor.id,
        name: c.sponsor.name,
        link_url: c.sponsor.linkUrl,
        logo_light_url: c.sponsor.logoLightUrl,
        logo_dark_url: c.sponsor.logoDarkUrl,
      },
      pinned_text: c.pinnedText,
      brand_color: c.brandColor,
    };
  }

  // uma impressão por pessoa (torcedor, ou chave e IP sem login), sala e patrocinador a cada 5 minutos nesta
  // instância: recarregar a página em série não infla o número do patrocinador
  const seen = new Map<string, number>();
  const firstView = (k: string) => {
    const t = Date.now();
    const at = seen.get(k);
    if (at !== undefined && t - at < IMPRESSION_WINDOW_MS) return false;
    if (seen.size > 100_000) seen.clear();
    seen.set(k, t);
    return true;
  };

  async function answer(
    tenantId: string,
    fixtureId: string,
    viewer: Viewer | null,
    viewerKey: string,
  ): Promise<ChatSponsor> {
    if (!(await liveChat(tenantId))) throw problems.moduleNotInPlan('live_chat');
    if (!(await eventExists(fixtureId))) throw problems.notFound('Jogo');
    const list = await candidates(`${tenantId}:${fixtureId}`);
    if (!list.length || !viewer) return { data: null };
    const p: CountryPolicy | null = await policy(`${tenantId}:${viewer.country}`);
    const at = now();
    const pick = list.find((c) =>
      sponsorVisible(
        {
          category: c.sponsor.category as SponsorCategory,
          countries: c.sponsor.countries,
          startsAt: c.sponsor.startsAt?.toISOString() ?? null,
          endsAt: c.sponsor.endsAt?.toISOString() ?? null,
        },
        { country: viewer.country, ageBand: viewer.ageBand, now: at },
        p,
      ),
    );
    if (!pick) return { data: null };
    if (firstView(`${tenantId}:${fixtureId}:${pick.sponsor.id}:${viewerKey}`))
      impressions?.add(tenantId, pick.sponsor.id, fixtureId);
    return { data: view(pick) };
  }

  app.get(
    '/v1/chat/rooms/:fixtureId/sponsor',
    { config: { module: 'live_chat' } },
    async (request, reply) => {
      const { fixtureId } = parseInput(ChatRoomParams, request.params);
      const tenantId = request.tenant!.tenantId;
      const country = await primaryCountry(tenantId);
      // sem login a idade é desconhecida: trata como menor (a regra mais restrita)
      const body = await answer(
        tenantId,
        fixtureId,
        country ? { country, ageBand: '13_17' } : null,
        `k:${request.tenant!.keyId}:${request.ip}`,
      );
      reply.header('cache-control', 'no-store');
      return body;
    },
  );

  app.get(
    '/v1/chat/rooms/:fixtureId/sponsor/me',
    { config: { fan: true, age: 'read' } },
    async (request, reply) => {
      const fan = request.fan!;
      const { fixtureId } = parseInput(ChatRoomParams, request.params);
      const body = await answer(
        fan.tenantId,
        fixtureId,
        { country: fan.country, ageBand: fan.ageBand },
        `p:${fan.profileId}`,
      );
      reply.header('cache-control', 'private, no-store');
      return body;
    },
  );
}
