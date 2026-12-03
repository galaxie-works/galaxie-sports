/**
 * Flags da Cosmos no registro do painel (@galaxie/runtime-config, seção `cosmos`), lidas do banco a cada
 * reserva: precedência banco > env > padrão, com a mesma validação do painel.
 */
// subcaminhos, não o índice: o índice traz o migrator (pasta drizzle/), que o bundler do Next não resolve
import type { Database } from '@galaxie/db/client';
import { readRuntimeOverrides } from '@galaxie/db/runtime-settings';
import {
  COSMOS_LIMIT_DEFAULTS,
  COSMOS_LIMIT_KEYS,
  resolveSetting,
  settingDef,
  validateSettingKey,
  type CosmosLimits,
} from '@galaxie/runtime-config';
import { AUTONOMY_STEPS, type AutonomyStep, type ModerationCeiling } from './moderation-rules.js';

export interface CosmosSettings {
  /** Teto de segurança do dia em US$ (custo real somado de todos os tenants); null = sem teto. */
  dailyUsdCeiling: number | null;
  /** US$ de custo que valem 1 crédito; null = não configurado (cada chamada cobra o mínimo). */
  creditUsd: number | null;
  /**
   * Limites operacionais (#1442), lidos junto com o teto. Opcional para quem monta as flags à mão (testes, jobs): sem
   * eles valem os padrões (`cosmosLimits`).
   */
  limits?: CosmosLimits;
}

export type { CosmosLimits };

/** Os limites efetivos: os lidos do painel ou, sem eles, os padrões. */
export const cosmosLimits = (settings?: Pick<CosmosSettings, 'limits'> | null): CosmosLimits =>
  settings?.limits ?? COSMOS_LIMIT_DEFAULTS;

type Env = Record<string, string | undefined>;

function value(key: string, overrides: ReadonlyMap<string, string>, env: Env): string | null {
  const def = settingDef(key);
  if (!def) throw new Error(`${key} fora do registro de runtime settings`);
  const resolved = resolveSetting(def, {
    overrides,
    env: (k) => {
      // env inválido não vale: o painel não aceitaria o mesmo valor
      // e vale normalizado como o painel grava ('0,01' vira '0.01'), senão o Number() de depois dá NaN
      const raw = env[k]?.trim();
      if (!raw) return undefined;
      const checked = validateSettingKey(k, raw);
      return checked.ok ? checked.value : undefined;
    },
  });
  return resolved.value;
}

/** Interpreta as flags já resolvidas (texto). */
export function parseCosmosSettings(raw: {
  ceiling: string | null;
  creditUsd: string | null;
}): CosmosSettings {
  const ceiling = raw.ceiling === null || raw.ceiling === 'unlimited' ? null : Number(raw.ceiling);
  const credit = raw.creditUsd === null ? null : Number(raw.creditUsd);
  return {
    dailyUsdCeiling: ceiling !== null && Number.isFinite(ceiling) ? ceiling : null,
    creditUsd: credit !== null && Number.isFinite(credit) && credit > 0 ? credit : null,
  };
}

export async function readCosmosSettings(
  db: Pick<Database, 'select'>,
  env: Env = process.env,
): Promise<CosmosSettings> {
  const overrides = await readRuntimeOverrides(db);
  return {
    ...parseCosmosSettings({
      ceiling: value('COSMOS_DAILY_USD_CEILING', overrides, env),
      creditUsd: value('COSMOS_CREDIT_USD', overrides, env),
    }),
    limits: parseCosmosLimits((key) => value(key, overrides, env)),
  };
}

/** Interpreta os limites já resolvidos (texto); fora da faixa ou ilegível, fica o padrão. */
export function parseCosmosLimits(read: (key: string) => string | null): CosmosLimits {
  const out = { ...COSMOS_LIMIT_DEFAULTS };
  for (const id of Object.keys(COSMOS_LIMIT_KEYS) as (keyof CosmosLimits)[]) {
    const { key, min, max } = COSMOS_LIMIT_KEYS[id];
    const raw = read(key)?.trim();
    if (!raw) continue;
    const n = Number(raw);
    if (Number.isInteger(n) && n >= min && n <= max) out[id] = n;
  }
  return out;
}

/** Só os limites (estimativa e teste da moderação, que não precisam do resto). */
export async function readCosmosLimits(
  db: Pick<Database, 'select'>,
  env: Env = process.env,
): Promise<CosmosLimits> {
  const overrides = await readRuntimeOverrides(db);
  return parseCosmosLimits((key) => value(key, overrides, env));
}

const asStep = (raw: string | null, fallback: AutonomyStep): AutonomyStep =>
  (AUTONOMY_STEPS as readonly string[]).includes(raw ?? '') ? (raw as AutonomyStep) : fallback;

export function parseModerationCeiling(raw: {
  hide: string | null;
  mute: string | null;
  muteHours: string | null;
}): ModerationCeiling {
  const hours = Number(raw.muteHours);
  return {
    hide: asStep(raw.hide, 'flag'),
    mute: asStep(raw.mute, 'flag'),
    muteHours: Number.isInteger(hours) && hours >= 1 ? Math.min(hours, 24) : 24,
  };
}

export async function readModerationCeiling(
  db: Pick<Database, 'select'>,
  env: Env = process.env,
): Promise<ModerationCeiling> {
  const overrides = await readRuntimeOverrides(db);
  return parseModerationCeiling({
    hide: value('COSMOS_MOD_HIDE_MAX', overrides, env),
    mute: value('COSMOS_MOD_MUTE_MAX', overrides, env),
    muteHours: value('COSMOS_MOD_MUTE_MAX_HOURS', overrides, env),
  });
}

export const EMBEDDINGS_SETTINGS = ['auto', 'openai', 'gemini', 'off'] as const;
export type EmbeddingsSetting = (typeof EMBEDDINGS_SETTINGS)[number];

/** Provedor dos embeddings da busca por significado do assistente (COSMOS_EMBEDDINGS_PROVIDER). */
export async function readEmbeddingsSetting(
  db: Pick<Database, 'select'>,
  env: Env = process.env,
): Promise<EmbeddingsSetting> {
  const raw = value('COSMOS_EMBEDDINGS_PROVIDER', await readRuntimeOverrides(db), env);
  return (EMBEDDINGS_SETTINGS as readonly string[]).includes(raw ?? '') ? (raw as EmbeddingsSetting) : 'auto';
}
