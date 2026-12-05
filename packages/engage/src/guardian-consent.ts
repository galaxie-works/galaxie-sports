/**
 * Autorização do responsável legal pelo fluxo hospedado da Galaxie (#1108, épico #1103). Regras puras: quem pode pedir,
 * o que o responsável autoriza, como ele confirma a maioridade e os limites contra abuso. As rotas ficam em
 * `apps/api/src/guardian`; a prova (tabela `fan.guardian_consent`) e a revogação, no #1112.
 *
 * O cliente com fluxo próprio continua mandando `guardian.status` no token; este fluxo é para o site e o app Galaxie
 * (#1020) e para o cliente que não tem o seu.
 */
import { ageBandFloor, type AgeBand, type CountryPolicy } from './country-policy.js';
import type { AgeCapability } from './age-gate.js';

/**
 * Recursos que o responsável autoriza um a um (passo 4 do #1108). `ranking` (aparecer no Ranking) não é um recurso do
 * portão: o Ranking lê a lista para esconder quem não foi autorizado.
 */
export const GUARDIAN_FEATURES = ['read', 'predict', 'earnPoints', 'ranking'] as const;
export type GuardianFeature = (typeof GUARDIAN_FEATURES)[number];

export const isGuardianFeature = (v: unknown): v is GuardianFeature =>
  (GUARDIAN_FEATURES as readonly unknown[]).includes(v);

/**
 * Que recurso da autorização cada ação do portão pede. Ação fora do mapa não depende da lista: ou é só de adulto
 * (o portão já barra), ou é `safety` (denunciar e se defender nunca dependem do responsável).
 */
export const GUARDIAN_FEATURE_OF: Partial<Record<AgeCapability, GuardianFeature>> = {
  read: 'read',
  react: 'read',
  predict: 'predict',
  earnPoints: 'earnPoints',
};

/** Link de uso único ao responsável: vale 7 dias. Depois disso, o pedido expira e o contato nunca foi guardado. */
export const GUARDIAN_LINK_TTL_MS = 7 * 86_400_000;
/**
 * Pedido ignorado ou vencido (status `expired`) é apagado 30 dias depois de vencer, com o HMAC do e-mail (Wagner,
 * 05/12/2026, #1113). Negado e autorizado ficam: são decisão do responsável e vão na prova (#1112).
 */
export const GUARDIAN_STALE_PURGE_MS = 30 * 86_400_000;
/** Negou: o adolescente só pede de novo depois de 30 dias. */
export const GUARDIAN_DENIED_COOLDOWN_MS = 30 * 86_400_000;

/** Limites contra o uso do fluxo para mandar e-mail a terceiros (#1108, casos difíceis). */
export const GUARDIAN_LIMITS = {
  /** Pedidos por Perfil em 24 h. */
  perProfileDay: 3,
  /** E-mails ao mesmo contato em 24 h, somando todos os Perfis do cliente. */
  perContactDay: 3,
  /** Pedidos por cliente em 1 h. */
  perTenantHour: 200,
} as const;

/** Versão do texto mostrado ao responsável; a prova guarda a versão. Texto ainda sem o aval do advogado (#1113). */
export const GUARDIAN_TEXT_VERSION = '2026-12-rascunho-4';

/**
 * Como o responsável confirma a própria maioridade (cartão do Wagner, 02/12/2026): o mínimo da ficha do país.
 * - `self_declared`: declara ser maior e responsável legal (a ficha aceita autodeclaração);
 * - `estimated`: estimativa facial pelo provedor da verificação de idade (#1109), onde a ficha pede ao menos
 *   `estimated` (Brasil, ECA Digital).
 */
export const GUARDIAN_METHODS = ['self_declared', 'estimated'] as const;
export type GuardianMethod = (typeof GUARDIAN_METHODS)[number];

export const guardianMethodFor = (policy: CountryPolicy): GuardianMethod =>
  policy.ageAssuranceMin.social === 'self' ? 'self_declared' : 'estimated';

/** O que o adolescente diz, com as próprias palavras, quando a ficha pede para ouvir o menor (`hearMinor`). */
export const MINOR_VOICE_WANTS = ['yes', 'unsure'] as const;
export type MinorVoiceWants = (typeof MINOR_VOICE_WANTS)[number];
export interface MinorVoice {
  wants: MinorVoiceWants;
  /** Texto livre opcional (até 500 caracteres); fica na prova, nunca vai ao cliente. */
  note: string | null;
}

export type GuardianRequestRefusal =
  /** Adulto, ou abaixo da idade para participar: não há o que autorizar. */
  | 'not_minor'
  | 'under_min_age'
  /** A ficha não pede autorização para esta faixa. */
  | 'not_required'
  /** Já autorizado pelo fluxo da Galaxie. */
  | 'already_granted'
  /** A ficha pede ouvir o menor e ele não disse nada. */
  | 'minor_voice_required'
  /** O responsável negou há menos de 30 dias. */
  | 'cooldown';

/** Sem ficha, nada se pede: sem ficha só o adulto participa (o portão já responde `no_policy`). */
export function guardianRequestCheck(input: {
  policy: CountryPolicy | null;
  band: AgeBand;
  /** Já há uma autorização da Galaxie valendo (`guardian_consent_id` com o prefixo `galaxie:`). */
  grantedByGalaxie: boolean;
  minorVoice: MinorVoice | null;
  /** Última negativa do responsável para este Perfil. */
  lastDeniedAt: Date | null;
  now: Date;
}): { ok: true } | { ok: false; reason: GuardianRequestRefusal; retryAt?: Date } {
  const floor = ageBandFloor(input.band);
  if (floor >= 18) return { ok: false, reason: 'not_minor' };
  if (!input.policy) return { ok: false, reason: 'not_required' };
  if (floor < Math.max(13, input.policy.minAgeParticipate)) return { ok: false, reason: 'under_min_age' };
  if (floor >= input.policy.parentalConsentUnder) return { ok: false, reason: 'not_required' };
  if (input.grantedByGalaxie) return { ok: false, reason: 'already_granted' };
  if (input.lastDeniedAt) {
    const retryAt = new Date(input.lastDeniedAt.getTime() + GUARDIAN_DENIED_COOLDOWN_MS);
    if (retryAt > input.now) return { ok: false, reason: 'cooldown', retryAt };
  }
  if (input.policy.hearMinor && !input.minorVoice) return { ok: false, reason: 'minor_voice_required' };
  return { ok: true };
}

/**
 * Limite de uso por dia que o painel do responsável já traz marcado (#1111), em minutos: 2 horas, decisão do Wagner
 * (03/12/2026). Cobre um jogo inteiro; ao bater, o adolescente fica só lendo até o dia seguinte.
 */
export const GUARDIAN_DAILY_MINUTES_DEFAULT = 120;
/** Limites que o painel oferece (minutos); null = sem limite. */
export const GUARDIAN_DAILY_MINUTES_OPTIONS = [30, 60, 120, 180, 240] as const;

/** Prefixo do `guardian_consent_id` quando a prova está no Galaxie: o token do cliente não o desfaz. */
export const GALAXIE_CONSENT_PREFIX = 'galaxie:';
export const isGalaxieConsentId = (id: string | null | undefined): boolean =>
  typeof id === 'string' && id.startsWith(GALAXIE_CONSENT_PREFIX);

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

/** E-mail normalizado do responsável (minúsculo, sem espaço) ou null quando não é um e-mail. */
export function normalizeGuardianEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length < 6 || email.length > 254 || !EMAIL.test(email)) return null;
  return email;
}

/**
 * Recursos autorizados que valem: a lista vem do responsável, mas `read` é a base (palpitar sem poder ler não faz
 * sentido), então autorizar qualquer outro sem `read` não vale como autorização.
 */
export function grantedFeatures(features: readonly GuardianFeature[]): GuardianFeature[] | null {
  const unique = GUARDIAN_FEATURES.filter((f) => features.includes(f));
  return unique.includes('read') ? unique : null;
}

/**
 * A autorização cobre a ação? Lista null = autorização sem lista (declarada pelo cliente, que responde por ela no
 * contrato B11): cobre tudo o que a faixa permite.
 */
export function guardianCovers(features: readonly string[] | null, capability: AgeCapability): boolean {
  if (features === null) return true;
  const needed = GUARDIAN_FEATURE_OF[capability];
  return needed === undefined || features.includes(needed);
}
