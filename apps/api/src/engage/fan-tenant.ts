/**
 * O cliente de um torcedor (#2005, #2014): o token do torcedor não traz os módulos nem o estado do tenant, então as
 * rotas do torcedor perguntam aqui. Vale o mesmo que a chave do cliente vê: os módulos dos direitos do acordo
 * (exceções concedidas ou retiradas, #1137), sem os módulos fechados, e o estado do tenant (trial vencido, suspenso,
 * cancelado). Guardado em memória por pouco tempo, para que o chat de um jogo ao vivo não vá ao banco a cada mensagem.
 */
import { tenant, type ApiModule, type Database } from '@galaxie/db';
import { eq } from 'drizzle-orm';
import type { ProblemError } from '../errors.js';
import { tenantStateProblem, withoutClosedModules } from '../auth/authenticator.js';
import type { ResolveRights } from '../auth/entitlements.js';

/** Quanto tempo o cliente do torcedor fica na memória (ms): ligar ou desligar um módulo vale em até 30 s. */
export const FAN_TENANT_MEMO_MS = 30_000;
/** Com os direitos indisponíveis (valem as colunas), a memória dura bem menos: o acordo volta a valer logo. */
export const FAN_TENANT_FALLBACK_MEMO_MS = 5_000;

interface Snapshot {
  /** Montado com as colunas porque os direitos falharam: guardado por pouco tempo. */
  fallback: boolean;
  state: string;
  trialEndsAt: Date | null;
  modules: readonly ApiModule[];
  /** Esportes do plano (`api.tenant.sports`); lista vazia = todos (como na chave, `assertSport`). */
  sports: readonly string[];
}

export interface FanTenantOptions {
  /** Direitos do tenant (os mesmos da chave). Sem eles, ou se falharem, valem os módulos das colunas do tenant. */
  rights?: ResolveRights | undefined;
  memoMs?: number | undefined;
  now?: (() => Date) | undefined;
}

export class FanTenantAccess {
  private readonly memo = new Map<string, { at: number; value: Promise<Snapshot | null> }>();
  private readonly memoMs: number;
  private readonly now: () => Date;

  constructor(
    private readonly db: Database,
    private readonly options: FanTenantOptions = {},
  ) {
    this.memoMs = options.memoMs ?? FAN_TENANT_MEMO_MS;
    this.now = options.now ?? (() => new Date());
  }

  /** A recusa que o estado do tenant impõe (a mesma da chave), ou null com acesso. Tenant inexistente: recusado. */
  async stateProblem(tenantId: string): Promise<ProblemError | null> {
    return this.problemOf(await this.snapshot(tenantId));
  }

  private problemOf(snap: Snapshot | null): ProblemError | null {
    if (!snap) return tenantStateProblem({ state: 'cancelled', trialEndsAt: null }, this.now());
    return tenantStateProblem(
      {
        state: snap.state as Parameters<typeof tenantStateProblem>[0]['state'],
        trialEndsAt: snap.trialEndsAt,
      },
      this.now(),
    );
  }

  /** O cliente tem o módulo pelos direitos (sem os fechados) e está em estado com acesso? */
  async hasModule(tenantId: string, module: ApiModule): Promise<boolean> {
    const snap = await this.snapshot(tenantId);
    if (!snap) return false;
    if (this.problemOf(snap) !== null) return false;
    return snap.modules.includes(module);
  }

  /**
   * O esporte está no plano do cliente? (#2499, decisão do Wagner: Palpite e pick'em só nos esportes contratados.)
   * Lista vazia no tenant = todos os esportes, a mesma regra da chave. Tenant inexistente: não.
   */
  async sportAllowed(tenantId: string, sport: string): Promise<boolean> {
    const snap = await this.snapshot(tenantId);
    if (!snap) return false;
    return snap.sports.length === 0 || snap.sports.includes(sport);
  }

  /** Esquece o cliente (depois de mudar plano, módulos ou estado). */
  forget(tenantId: string): void {
    this.memo.delete(tenantId);
  }

  private snapshot(tenantId: string): Promise<Snapshot | null> {
    const t = Date.now();
    const hit = this.memo.get(tenantId);
    if (hit && t - hit.at < this.memoMs) return hit.value;
    if (this.memo.size >= 10_000) this.memo.clear();
    const value = this.load(tenantId);
    const entry = { at: t, value };
    const mine = () => this.memo.get(tenantId) === entry;
    // falha do banco não fica guardada: a próxima requisição tenta de novo
    value.then(
      (snap) => {
        // com os direitos fora, as colunas valem só pelo prazo curto
        if (snap?.fallback && mine()) entry.at = Date.now() - this.memoMs + FAN_TENANT_FALLBACK_MEMO_MS;
      },
      () => {
        if (mine()) this.memo.delete(tenantId);
      },
    );
    this.memo.set(tenantId, entry);
    return value;
  }

  private async load(tenantId: string): Promise<Snapshot | null> {
    const [row] = await this.db
      .select({
        slug: tenant.slug,
        state: tenant.state,
        trialEndsAt: tenant.trialEndsAt,
        modules: tenant.modules,
        sports: tenant.sports,
      })
      .from(tenant)
      .where(eq(tenant.id, tenantId))
      .limit(1);
    if (!row) return null;
    let modules: readonly ApiModule[] = row.modules as ApiModule[];
    let fallback = false;
    if (this.options.rights) {
      try {
        const ent = await this.options.rights(tenantId);
        if (ent) modules = ent.modules;
      } catch {
        // direitos indisponíveis: segue com as colunas do tenant (fail-open, como a chave)
        fallback = true;
      }
    }
    // o torcedor chega pela chave publicável do site (ou sem chave): os módulos fechados não passam
    return {
      fallback,
      state: row.state,
      trialEndsAt: row.trialEndsAt,
      modules: withoutClosedModules(modules, row.slug, 'publishable'),
      sports: row.sports ?? [],
    };
  }
}

const registry = new WeakMap<Database, FanTenantAccess>();

/** O acesso do cliente do torcedor para este banco (o servidor configura os direitos na subida). */
export function fanTenantAccess(db: Database): FanTenantAccess {
  let access = registry.get(db);
  if (!access) {
    access = new FanTenantAccess(db);
    registry.set(db, access);
  }
  return access;
}

/** Liga os direitos do acordo ao acesso do cliente do torcedor deste banco (chamado pelo servidor na subida). */
export function configureFanTenantAccess(db: Database, options: FanTenantOptions): FanTenantAccess {
  const access = new FanTenantAccess(db, options);
  registry.set(db, access);
  return access;
}
