import type { FastifyInstance } from 'fastify';
import { ScreenParams, type PublicScreen } from '@galaxie/contracts';
import { getPublicScreen, type Database, type PublicScreen as LoadedScreen } from '@galaxie/db';
import { requireDb, type AppContext } from '../../context.js';
import { problems } from '../../errors.js';
import { parseInput } from '../../util.js';

const MODULE = { module: 'core_data' } as const;

/** Screens publicadas lidas do banco, memoizadas por 60 s (como a configuração pública `/s/<id>.json`). */
class ScreenMemo {
  private readonly memo = new Map<string, { value: LoadedScreen; expiresAt: number }>();
  constructor(private readonly now: () => number) {}

  async get(db: Database, id: string): Promise<LoadedScreen | null> {
    const hit = this.memo.get(id);
    if (hit && hit.expiresAt > this.now()) return hit.value;
    const value = await getPublicScreen(db, id);
    if (this.memo.size > 10_000) this.memo.clear();
    // "não existe" não fica guardado: a Screen publicada logo depois aparece no pedido seguinte
    if (value) this.memo.set(id, { value, expiresAt: this.now() + 60_000 });
    else this.memo.delete(id);
    return value;
  }
}

/**
 * GET /v1/screens/{id} (#2540, docs/17 §10 etapa 5): a versão publicada de uma Screen do próprio cliente, para o app
 * nativo desenhar com os widgets dele. O mesmo conteúdo do `/s/<id>.json` do embed, mas pela chave: Screen de outro
 * cliente, arquivada ou nunca publicada = 404, sem dizer qual.
 */
export async function screenRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const screens = new ScreenMemo(() => ctx.now().getTime());

  app.get('/v1/screens/:id', { config: MODULE }, async (request, reply) => {
    const params = parseInput(ScreenParams, request.params);
    const tenant = request.tenant;
    if (!tenant) throw problems.invalidKey();
    // chave presa a um widget salvo: Screen nenhuma existe para ela
    if (tenant.widgetId) throw problems.notFound('Screen');
    const db = requireDb(ctx);

    // chave presa a uma Screen (#2539): ela e a Screen de jogo que ela abre (#2545), nada mais
    if (tenant.screenId && tenant.screenId !== params.id) {
      const bound = await screens.get(db, tenant.screenId);
      if (bound?.document.eventScreenId !== params.id) throw problems.notFound('Screen');
    }

    const loaded = await screens.get(db, params.id);
    if (!loaded || loaded.screen.tenantId !== tenant.tenantId) throw problems.notFound('Screen');

    reply.header('cache-control', 'private, max-age=60');
    const body: PublicScreen = {
      id: loaded.screen.id,
      version: loaded.version.version,
      theme: (loaded.brandTheme as Record<string, unknown> | null) ?? null,
      ref_kinds: loaded.refKinds,
      screen: loaded.document,
    };
    return body;
  });
}
