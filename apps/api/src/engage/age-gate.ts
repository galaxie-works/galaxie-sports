/**
 * Portão de idade no servidor (#1106): toda rota do torcedor declara em `config.age` a capacidade que usa, e o hook
 * do token (`fan-auth.ts`) chama o portão antes do handler. Rota com `config.fan` sem `config.age` nem sobe.
 *
 * O portão relê o Perfil e a ficha do país do token a cada ação, com um cache de poucos segundos por processo: a
 * revogação da autorização, a mudança da ficha e a faixa congelada valem na próxima ação, sem esperar o token
 * vencer. O pedido de token (`POST /v1/fans/tokens`) e a exclusão limpam o cache do Perfil neste processo; nos
 * outros, o prazo do cache é o teto (5 segundos, bem abaixo do 1 minuto do #1106).
 *
 * País: vale o do token (o que o servidor do cliente informou), nunca o do IP. O torcedor que viaja continua na
 * ficha do país dele.
 */
import { fanProfile, type Database } from '@galaxie/db';
import {
  ageGate,
  isGalaxieConsentId,
  type AgeCapability,
  type AgeGateResult,
  type FanAgeFacts,
} from '@galaxie/engage';
import type { CountryPolicy } from '@galaxie/engage';
import { and, eq, isNull } from 'drizzle-orm';
import { localDayMinute, type DailyUsage } from './daily-usage.js';
import type { FanTokenClaims } from './fan-token.js';
import { profileAgeFacts } from './fans.js';
import { policyForFan } from './moderation-routes.js';

/** Prazo do cache do Perfil e da ficha (ms). A revogação chega aos outros processos neste prazo. */
export const AGE_GATE_CACHE_MS = 5_000;
const MAX_ENTRIES = 50_000;

export interface AgeGateDenial {
  reason: AgeGateResult['reason'];
  capability: AgeCapability;
  country: string;
}

export interface FanAgeGateOptions {
  cacheMs?: number;
  now?: () => number;
  /** Cada recusa, sem identificar o torcedor: métrica por motivo, capacidade e país. */
  onDenied?: (d: AgeGateDenial) => void;
  /** Uso do dia, para o limite que o responsável escolheu no painel (#1111). Sem ele, o limite não é medido. */
  usage?: DailyUsage;
  /** Falha ao medir o uso (o portão deixa passar: o limite não derruba o produto). */
  onUsageError?: (err: unknown) => void;
}

/** Ao bater o limite do dia, só o que é leitura (e a segurança: denunciar, bloquear) segue. */
const WITHIN_DAILY_LIMIT: readonly AgeCapability[] = ['read', 'safety'];

interface ProfileGateFacts {
  facts: FanAgeFacts;
  /** Limite de uso por dia (minutos) escolhido pelo responsável; null = sem limite. */
  dailyMinutes: number | null;
}

/** Perfil excluído ou inexistente: o hook responde como token inválido. */
export class AgeGateProfileGone extends Error {
  constructor() {
    super('Perfil excluído.');
    this.name = 'AgeGateProfileGone';
  }
}

interface Cached<T> {
  value: T;
  at: number;
}

export class FanAgeGate {
  private readonly profiles = new Map<string, Cached<ProfileGateFacts | null>>();
  private readonly policies = new Map<string, Cached<CountryPolicy | null>>();
  /** Quando cada Perfil foi limpo: leitura iniciada antes disso não entra no cache. */
  private readonly invalidated = new Map<string, number>();
  private readonly cacheMs: number;
  private readonly now: () => number;

  constructor(
    private readonly db: Database,
    private readonly options: FanAgeGateOptions = {},
  ) {
    this.cacheMs = options.cacheMs ?? AGE_GATE_CACHE_MS;
    this.now = options.now ?? Date.now;
  }

  /** O Perfil mudou neste processo (token pedido de novo, exclusão): a próxima ação relê. */
  invalidate(tenantId: string, profileId: string): void {
    const key = `${tenantId}:${profileId}`;
    this.profiles.delete(key);
    // leitura que começou antes da limpeza (e pode ter visto a linha antiga) não volta para o cache
    if (this.invalidated.size >= MAX_ENTRIES) this.invalidated.clear();
    this.invalidated.set(key, this.now());
  }

  async check(fan: Pick<FanTokenClaims, 'tenantId' | 'profileId' | 'country'>, capability: AgeCapability) {
    const [profile, policy] = await Promise.all([
      this.cached(this.profiles, `${fan.tenantId}:${fan.profileId}`, () =>
        this.readFacts(fan.tenantId, fan.profileId),
      ),
      this.cached(this.policies, `${fan.tenantId}:${fan.country}`, () =>
        policyForFan(this.db, fan.tenantId, fan.country),
      ),
    ]);
    if (!profile) throw new AgeGateProfileGone();
    let result = ageGate({ policy, fan: profile.facts, capability });
    if (result.allowed && profile.dailyMinutes !== null && this.options.usage) {
      const used = await this.usedToday(fan, policy?.timeZone ?? 'UTC');
      if (used !== null && used > profile.dailyMinutes && !WITHIN_DAILY_LIMIT.includes(capability))
        result = { allowed: false, reason: 'daily_limit' };
    }
    if (!result.allowed) this.denied({ reason: result.reason, capability, country: fan.country });
    return result;
  }

  /**
   * O limite do dia para o `/me` (#1111): os minutos que o responsável escolheu, os já usados (null se o Valkey falhar)
   * e se acabou. Não marca o minuto de agora. null quando o Perfil não tem limite.
   */
  async dailyLimit(
    fan: Pick<FanTokenClaims, 'tenantId' | 'profileId' | 'country'>,
  ): Promise<{ minutes: number; used: number | null; reached: boolean } | null> {
    const [profile, policy] = await Promise.all([
      this.cached(this.profiles, `${fan.tenantId}:${fan.profileId}`, () =>
        this.readFacts(fan.tenantId, fan.profileId),
      ),
      this.cached(this.policies, `${fan.tenantId}:${fan.country}`, () =>
        policyForFan(this.db, fan.tenantId, fan.country),
      ),
    ]);
    if (!profile || profile.dailyMinutes === null) return null;
    let used: number | null = null;
    let next: number | null = null;
    if (this.options.usage) {
      const { day, minute } = localDayMinute(this.now(), policy?.timeZone ?? 'UTC');
      try {
        ({ used, next } = await this.options.usage.used(fan.tenantId, fan.profileId, day, minute));
      } catch (err) {
        this.options.onUsageError?.(err);
      }
    }
    // a mesma regra do portão: a próxima ação (que marca este minuto) passa do limite
    return { minutes: profile.dailyMinutes, used, reached: next !== null && next > profile.dailyMinutes };
  }

  /** Marca o minuto de agora e devolve os minutos usados hoje; null se o Valkey falhar. */
  private async usedToday(
    fan: Pick<FanTokenClaims, 'tenantId' | 'profileId'>,
    timeZone: string,
  ): Promise<number | null> {
    const { day, minute } = localDayMinute(this.now(), timeZone);
    try {
      return await this.options.usage!.touch(fan.tenantId, fan.profileId, day, minute);
    } catch (err) {
      this.options.onUsageError?.(err);
      return null;
    }
  }

  /** Conta a recusa na métrica (também as que o hook decide sem o banco, como o menor de 13 no token). */
  denied(d: AgeGateDenial): void {
    this.options.onDenied?.(d);
  }

  private async cached<T>(map: Map<string, Cached<T>>, key: string, load: () => Promise<T>): Promise<T> {
    const now = this.now();
    const hit = map.get(key);
    if (hit && now - hit.at < this.cacheMs) return hit.value;
    const value = await load();
    const cleared = map === this.profiles ? this.invalidated.get(key) : undefined;
    if (cleared !== undefined && cleared >= now) return value;
    if (map.size >= MAX_ENTRIES) map.clear();
    map.set(key, { value, at: now });
    return value;
  }

  private async readFacts(tenantId: string, profileId: string): Promise<ProfileGateFacts | null> {
    const [row] = await this.db
      .select({
        ageBand: fanProfile.ageBand,
        ageBandDetail: fanProfile.ageBandDetail,
        ageAssurance: fanProfile.ageAssurance,
        guardianStatus: fanProfile.guardianStatus,
        guardianFeatures: fanProfile.guardianFeatures,
        guardianDailyMinutes: fanProfile.guardianDailyMinutes,
        guardianLinked: fanProfile.guardianLinked,
        guardianConsentId: fanProfile.guardianConsentId,
        ageFrozenAt: fanProfile.ageFrozenAt,
      })
      .from(fanProfile)
      .where(
        and(eq(fanProfile.tenantId, tenantId), eq(fanProfile.id, profileId), isNull(fanProfile.deletedAt)),
      )
      .limit(1);
    if (!row) return null;
    const facts = profileAgeFacts(row);
    // o limite só vale para o menor com a autorização da Galaxie em vigor (o painel é dela): sobra de uma autorização
    // que caiu não prende ninguém a um limite que ninguém mais administra. Adulto nunca tem limite
    const managed =
      facts.band !== '18plus' &&
      row.guardianStatus === 'granted' &&
      isGalaxieConsentId(row.guardianConsentId);
    return { facts, dailyMinutes: managed ? row.guardianDailyMinutes : null };
  }
}
