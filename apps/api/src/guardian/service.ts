/**
 * Fluxo hospedado da autorização do responsável legal (#1108, épico #1103).
 *
 * 1. O adolescente (token `gft_`) informa o e-mail do responsável; o Galaxie grava o pedido com o hash do link e um
 *    HMAC do e-mail, e manda o link de uso único. O e-mail em claro nunca é gravado.
 * 2. O responsável abre a página (PR seguinte, `apps/demo`), que lê o pedido pelo segredo do link e mostra o que o
 *    adolescente poderá fazer.
 * 3. O responsável declara ser o responsável legal e maior de idade (ou, onde a ficha pede, passa pela estimativa de
 *    idade) e autoriza recurso a recurso, ou nega.
 * 4. Autorizou: a prova vai para `fan.guardian_consent` (só inserção), o Perfil passa a `granted` com o id
 *    `galaxie:<prova>` e os recursos, e o portão (#1106) libera só esses recursos.
 *
 * Revogação, exportação e prazo de guarda da prova: #1112. Painel do responsável: #1111.
 */
import {
  GALAXIE_CONSENT_PREFIX,
  GUARDIAN_DAILY_MINUTES_DEFAULT,
  GUARDIAN_FEATURES,
  GUARDIAN_LIMITS,
  GUARDIAN_LINK_TTL_MS,
  GUARDIAN_STALE_PURGE_MS,
  GUARDIAN_TEXT_VERSION,
  grantedFeatures,
  guardianMethodFor,
  guardianRequestCheck,
  isGalaxieConsentId,
  type GuardianFeature,
  type GuardianMethod,
  type GuardianRequestRefusal,
  type MinorVoice,
} from '@galaxie/engage';
import {
  auditFanEvent,
  fanGuardianConsent,
  fanGuardianRequest,
  fanGuardianRevocation,
  fanGuardianSetting,
  fanProfile,
  tenant as tenantTable,
  type Database,
  type GuardianRevoker,
  type GuardianRequestStatus,
} from '@galaxie/db';
import { and, asc, count, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { clocksFrom, policyForFan } from '../engage/moderation-routes.js';

const MIN_CONTACT_KEY = 32;

/** HMAC do contato: com a chave fora do banco, um dump não revela os e-mails (nem por dicionário). */
export class GuardianContactHasher {
  private readonly key: Buffer;

  constructor(key: string) {
    if (key.length < MIN_CONTACT_KEY)
      throw new Error(`GUARDIAN_CONTACT_KEY precisa de ao menos ${MIN_CONTACT_KEY} caracteres`);
    this.key = Buffer.from(key, 'utf8');
  }

  hash(email: string): string {
    return createHmac('sha256', this.key).update(`guardian-contact:v1:${email}`).digest('hex');
  }
}

export const hashGuardianToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

/** Segredo do link: 32 bytes aleatórios em base64url (43 caracteres). */
export const newGuardianToken = (): string => randomBytes(32).toString('base64url');
export const isGuardianToken = (v: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(v);

export type RequestOutcome =
  | {
      ok: true;
      requestId: string;
      token: string;
      expiresAt: Date;
      locale: string;
      country: string;
      client: string;
    }
  | { ok: false; reason: GuardianRequestRefusal; retryAt?: Date }
  | { ok: false; reason: 'rate_limited'; retryAfterSec: number }
  | { ok: false; reason: 'no_profile' };

/**
 * Abre o pedido (sem mandar o e-mail: quem chama manda depois do commit e, se falhar, `abandonRequest`). Um pedido
 * pendente por Perfil: o novo expira o anterior, e só o link mais recente vale.
 */
export async function openGuardianRequest(
  db: Database,
  hasher: GuardianContactHasher,
  input: {
    tenantId: string;
    profileId: string;
    email: string;
    minorVoice: MinorVoice | null;
    now: Date;
  },
): Promise<RequestOutcome> {
  return db.transaction(async (tx) => {
    // um pedido por Perfil de cada vez, e o contato contado com todos os Perfis do cliente
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`fan.guardian_request:${input.tenantId}`}, 0))`,
    );
    // o Perfil lido e travado aqui dentro: a decisão do responsável trava a mesma linha antes do pedido (sem corrida
    // entre um pedido novo e uma autorização que acabou de entrar)
    await tx
      .select({ id: fanProfile.id })
      .from(fanProfile)
      .where(and(eq(fanProfile.tenantId, input.tenantId), eq(fanProfile.id, input.profileId)))
      .for('update');
    const [profile] = await tx
      .select({
        band: fanProfile.ageBand,
        bandDetail: fanProfile.ageBandDetail,
        frozenAt: fanProfile.ageFrozenAt,
        guardianStatus: fanProfile.guardianStatus,
        guardianConsentId: fanProfile.guardianConsentId,
        country: fanProfile.country,
        locale: fanProfile.locale,
        client: tenantTable.name,
      })
      .from(fanProfile)
      .innerJoin(tenantTable, eq(tenantTable.id, fanProfile.tenantId))
      .where(
        and(
          eq(fanProfile.tenantId, input.tenantId),
          eq(fanProfile.id, input.profileId),
          isNull(fanProfile.deletedAt),
        ),
      )
      .limit(1);
    if (!profile) return { ok: false, reason: 'no_profile' } as const;
    const policy = await policyForFan(db, input.tenantId, profile.country);
    const [denied] = await tx
      .select({ at: fanGuardianRequest.decidedAt })
      .from(fanGuardianRequest)
      .where(
        and(
          eq(fanGuardianRequest.tenantId, input.tenantId),
          eq(fanGuardianRequest.profileId, input.profileId),
          eq(fanGuardianRequest.status, 'denied'),
        ),
      )
      .orderBy(desc(fanGuardianRequest.decidedAt))
      .limit(1);
    const check = guardianRequestCheck({
      policy,
      // congelada vale a larga gravada (a de menor); senão a fina, ou a larga de antes do #1105
      band: profile.frozenAt !== null ? profile.band : (profile.bandDetail ?? profile.band),
      grantedByGalaxie: profile.guardianStatus === 'granted' && isGalaxieConsentId(profile.guardianConsentId),
      minorVoice: input.minorVoice,
      lastDeniedAt: denied?.at ?? null,
      now: input.now,
    });
    if (!check.ok) return check;
    const method: GuardianMethod = guardianMethodFor(policy!);
    const contactHash = hasher.hash(input.email);
    const token = newGuardianToken();
    const expiresAt = new Date(input.now.getTime() + GUARDIAN_LINK_TTL_MS);
    const day = new Date(input.now.getTime() - 86_400_000);
    const hour = new Date(input.now.getTime() - 3_600_000);
    const [[perProfile], [perContact], [perTenant]] = await Promise.all([
      tx
        .select({ n: count() })
        .from(fanGuardianRequest)
        .where(
          and(
            eq(fanGuardianRequest.tenantId, input.tenantId),
            eq(fanGuardianRequest.profileId, input.profileId),
            gte(fanGuardianRequest.createdAt, day),
          ),
        ),
      tx
        .select({ n: count() })
        .from(fanGuardianRequest)
        .where(
          and(
            eq(fanGuardianRequest.tenantId, input.tenantId),
            eq(fanGuardianRequest.contactHash, contactHash),
            gte(fanGuardianRequest.createdAt, day),
          ),
        ),
      tx
        .select({ n: count() })
        .from(fanGuardianRequest)
        .where(and(eq(fanGuardianRequest.tenantId, input.tenantId), gte(fanGuardianRequest.createdAt, hour))),
    ]);
    if ((perTenant?.n ?? 0) >= GUARDIAN_LIMITS.perTenantHour)
      return { ok: false, reason: 'rate_limited', retryAfterSec: 3_600 } as const;
    if (
      (perProfile?.n ?? 0) >= GUARDIAN_LIMITS.perProfileDay ||
      (perContact?.n ?? 0) >= GUARDIAN_LIMITS.perContactDay
    )
      return { ok: false, reason: 'rate_limited', retryAfterSec: 86_400 } as const;
    // o link anterior deixa de valer: nunca duas autorizações abertas para o mesmo Perfil
    await tx
      .update(fanGuardianRequest)
      .set({ status: 'expired', decidedAt: input.now, updatedAt: sql`now()` })
      .where(
        and(
          eq(fanGuardianRequest.tenantId, input.tenantId),
          eq(fanGuardianRequest.profileId, input.profileId),
          eq(fanGuardianRequest.status, 'pending'),
        ),
      );
    const [row] = await tx
      .insert(fanGuardianRequest)
      .values({
        tenantId: input.tenantId,
        profileId: input.profileId,
        country: profile.country,
        locale: profile.locale,
        tokenHash: hashGuardianToken(token),
        contactHash,
        method,
        // a manifestação do menor só fica onde a ficha pede para ouvi-lo
        minorVoice: policy!.hearMinor ? input.minorVoice : null,
        expiresAt,
      })
      .returning({ id: fanGuardianRequest.id });
    return {
      ok: true,
      requestId: row!.id,
      token,
      expiresAt,
      locale: profile.locale,
      country: profile.country,
      client: profile.client,
    } as const;
  });
}

/** O e-mail não saiu: o pedido não vale (nem conta como negativa). */
export async function abandonGuardianRequest(
  db: Database,
  tenantId: string,
  requestId: string,
  now: Date,
): Promise<void> {
  await db
    .update(fanGuardianRequest)
    .set({ status: 'expired', decidedAt: now, updatedAt: sql`now()` })
    .where(
      and(
        eq(fanGuardianRequest.tenantId, tenantId),
        eq(fanGuardianRequest.id, requestId),
        eq(fanGuardianRequest.status, 'pending'),
      ),
    );
}

export interface GuardianRequestState {
  requestId: string;
  /** `revoked`: o pedido foi autorizado, mas a autorização já não vale (revogada pelo link ou pelo adolescente). */
  status: GuardianRequestStatus | 'revoked';
  expiresAt: Date;
  decidedAt: Date | null;
  createdAt: Date;
}

/**
 * Último pedido do Perfil (o adolescente acompanha); pendente vencido aparece como `expired`, e autorizado cuja
 * autorização já não vale no Perfil (revogada, caída com a troca de país ou trocada pela do cliente, #1112/#1909)
 * aparece como `revoked`.
 */
export async function latestGuardianRequest(
  db: Database,
  tenantId: string,
  profileId: string,
  now: Date,
): Promise<GuardianRequestState | null> {
  const [row] = await db
    .select({
      requestId: fanGuardianRequest.id,
      status: fanGuardianRequest.status,
      expiresAt: fanGuardianRequest.expiresAt,
      decidedAt: fanGuardianRequest.decidedAt,
      createdAt: fanGuardianRequest.createdAt,
      consentId: fanGuardianRequest.consentId,
      profileStatus: fanProfile.guardianStatus,
      profileConsentId: fanProfile.guardianConsentId,
    })
    .from(fanGuardianRequest)
    .innerJoin(
      fanProfile,
      and(
        eq(fanProfile.tenantId, fanGuardianRequest.tenantId),
        eq(fanProfile.id, fanGuardianRequest.profileId),
      ),
    )
    .where(and(eq(fanGuardianRequest.tenantId, tenantId), eq(fanGuardianRequest.profileId, profileId)))
    .orderBy(desc(fanGuardianRequest.createdAt))
    .limit(1);
  if (!row) return null;
  const { consentId, profileStatus, profileConsentId, ...state } = row;
  if (state.status === 'pending' && state.expiresAt <= now) return { ...state, status: 'expired' };
  // a autorização que vale no Perfil tem de ser a deste pedido: revogada, caída com a troca de país ou trocada pela
  // do cliente, o pedido não vale mais
  const current =
    profileStatus === 'granted' &&
    consentId !== null &&
    profileConsentId === `${GALAXIE_CONSENT_PREFIX}${consentId}`;
  if (state.status === 'granted' && !current) return { ...state, status: 'revoked' };
  return state;
}

export interface GuardianPageData {
  tenantId: string;
  requestId: string;
  client: string;
  /** Política de privacidade do cliente (#1855); null = não informada. */
  privacyUrl: string | null;
  country: string;
  locale: string;
  method: GuardianMethod;
  /** Idade do responsável já confirmada pela estimativa (só conta onde `method` é `estimated`). */
  verified: boolean;
  textVersion: string;
  expiresAt: Date;
  /** Autorização em vigor dada por este link (#1112): a página vira a de revogar. `null` enquanto o pedido está aberto. */
  granted: {
    /** O Perfil do adolescente, para o resumo do painel. Nunca sai na resposta. */
    profileId: string;
    at: Date;
    features: GuardianFeature[];
    /** O que o responsável autorizou no texto aceito: o painel liga e desliga só dentro disso. */
    authorized: GuardianFeature[];
    dailyMinutes: number | null;
  } | null;
}

export type ViewOutcome =
  | { ok: true; page: GuardianPageData }
  /** Link desconhecido, já usado ou vencido: a página não diz qual (o segredo não vira oráculo). */
  | { ok: false; reason: 'invalid_link' }
  /**
   * Pedido autorizado cuja autorização deixou de valer (o adolescente ou o responsável revogou, o país mudou, o cliente
   * mandou outra): quem tem o link é o responsável, que precisa saber que acabou, e não ler "link inválido" (#1983).
   */
  | { ok: false; reason: 'consent_ended' };

async function pendingByToken(
  db: Database | Parameters<Parameters<Database['transaction']>[0]>[0],
  token: string,
) {
  return db
    .select({
      tenantId: fanGuardianRequest.tenantId,
      id: fanGuardianRequest.id,
      profileId: fanGuardianRequest.profileId,
      country: fanGuardianRequest.country,
      locale: fanGuardianRequest.locale,
      contactHash: fanGuardianRequest.contactHash,
      method: fanGuardianRequest.method,
      minorVoice: fanGuardianRequest.minorVoice,
      status: fanGuardianRequest.status,
      expiresAt: fanGuardianRequest.expiresAt,
      verifiedAt: fanGuardianRequest.verifiedAt,
      client: tenantTable.name,
      privacyUrl: tenantTable.privacyUrl,
    })
    .from(fanGuardianRequest)
    .innerJoin(tenantTable, eq(tenantTable.id, fanGuardianRequest.tenantId))
    .where(eq(fanGuardianRequest.tokenHash, hashGuardianToken(token)))
    .limit(1);
}

/** O que a página do responsável mostra. Não mexe no pedido (abrir o link não o consome). */
export async function viewGuardianRequest(db: Database, token: string, now: Date): Promise<ViewOutcome> {
  if (!isGuardianToken(token)) return { ok: false, reason: 'invalid_link' };
  const [row] = await pendingByToken(db, token);
  if (!row) return { ok: false, reason: 'invalid_link' };
  let granted: GuardianPageData['granted'] = null;
  if (row.status === 'granted') {
    // depois de autorizar, o link só serve para revogar, e só enquanto a autorização vale no Perfil
    const active = await activeConsentByToken(db, token);
    if (!active) return { ok: false, reason: 'consent_ended' };
    granted = {
      profileId: active.profileId,
      at: active.grantedAt,
      features: active.features,
      authorized: active.authorized,
      dailyMinutes: active.dailyMinutes,
    };
  } else if (row.status !== 'pending' || row.expiresAt <= now) return { ok: false, reason: 'invalid_link' };
  return {
    ok: true,
    page: {
      tenantId: row.tenantId,
      requestId: row.id,
      client: row.client,
      privacyUrl: row.privacyUrl,
      country: row.country,
      locale: row.locale,
      method: row.method,
      verified: row.verifiedAt !== null,
      textVersion: GUARDIAN_TEXT_VERSION,
      expiresAt: row.expiresAt,
      granted,
    },
  };
}

/**
 * Pedido que pode abrir a estimativa de idade do responsável: aberto, no prazo, onde a ficha pede `estimated` e ainda
 * sem idade confirmada. Senão `null` (a rota responde como link inválido ou conflito).
 */
export async function guardianVerificationTarget(
  db: Database,
  token: string,
  now: Date,
): Promise<
  | { ok: true; tenantId: string; requestId: string; profileId: string; locale: string; country: string }
  | { ok: false; reason: 'invalid_link' | 'not_needed' }
> {
  if (!isGuardianToken(token)) return { ok: false, reason: 'invalid_link' };
  const [row] = await pendingByToken(db, token);
  if (!row || row.status !== 'pending' || row.expiresAt <= now) return { ok: false, reason: 'invalid_link' };
  if (row.method !== 'estimated' || row.verifiedAt !== null) return { ok: false, reason: 'not_needed' };
  return {
    ok: true,
    tenantId: row.tenantId,
    requestId: row.id,
    profileId: row.profileId,
    locale: row.locale,
    country: row.country,
  };
}

export type DecideOutcome =
  | {
      ok: true;
      decision: 'granted';
      consentId: string;
      tenantId: string;
      profileId: string;
      features: GuardianFeature[];
    }
  | { ok: true; decision: 'denied'; tenantId: string; profileId: string }
  | {
      ok: false;
      reason:
        | 'invalid_link'
        /** A página mostrou outra versão do texto: recarregar. */
        | 'text_changed'
        /** Faltou declarar ser o responsável legal e maior de idade. */
        | 'declaration_required'
        /** Sem `read`, nada vale. */
        | 'features_required'
        /** A ficha pede a estimativa de idade do responsável (Brasil) e ela ainda não foi aprovada. */
        | 'verification_required';
    };

/**
 * Decisão do responsável. Só o pedido pendente e no prazo; a linha fica travada, então dois cliques no mesmo link dão
 * uma decisão só.
 */
export async function decideGuardianRequest(
  db: Database,
  token: string,
  input: {
    decision: 'grant' | 'deny';
    features: readonly GuardianFeature[];
    declaration: { legalGuardian: boolean; adult: boolean };
    textVersion: string;
    now: Date;
  },
): Promise<DecideOutcome> {
  if (!isGuardianToken(token)) return { ok: false, reason: 'invalid_link' };
  return db.transaction(async (tx) => {
    const [row] = await pendingByToken(tx, token);
    if (!row) return { ok: false, reason: 'invalid_link' } as const;
    // Perfil antes do pedido, na mesma ordem do `openGuardianRequest` (sem deadlock e sem corrida com um pedido novo).
    // Excluído enquanto o link esperava: nada a autorizar
    const [profile] = await tx
      .select({ id: fanProfile.id, country: fanProfile.country })
      .from(fanProfile)
      .where(
        and(
          eq(fanProfile.tenantId, row.tenantId),
          eq(fanProfile.id, row.profileId),
          isNull(fanProfile.deletedAt),
        ),
      )
      .for('update');
    const [locked] = await tx
      .select({ status: fanGuardianRequest.status })
      .from(fanGuardianRequest)
      .where(and(eq(fanGuardianRequest.tenantId, row.tenantId), eq(fanGuardianRequest.id, row.id)))
      .for('update');
    if (locked?.status !== 'pending' || row.expiresAt <= input.now)
      return { ok: false, reason: 'invalid_link' } as const;
    const policy = await policyForFan(db, row.tenantId, row.country);
    const clocks = policy ? clocksFrom(policy, input.now) : null;
    const audit = async (action: string, rules: Record<string, unknown>) => {
      if (!clocks) return;
      await auditFanEvent(tx, {
        tenantId: row.tenantId,
        actor: { id: 'galaxie:guardian-consent', kind: 'system' },
        action,
        clocks,
        subjectProfileId: row.profileId,
        reason: 'autorização do responsável (fluxo da Galaxie)',
        rules,
      });
    };

    if (input.decision === 'deny') {
      await tx
        .update(fanGuardianRequest)
        .set({ status: 'denied', decidedAt: input.now, updatedAt: sql`now()` })
        .where(and(eq(fanGuardianRequest.tenantId, row.tenantId), eq(fanGuardianRequest.id, row.id)));
      await audit('guardian.denied', { requestId: row.id });
      return { ok: true, decision: 'denied', tenantId: row.tenantId, profileId: row.profileId } as const;
    }

    if (input.textVersion !== GUARDIAN_TEXT_VERSION) return { ok: false, reason: 'text_changed' } as const;
    if (!input.declaration.legalGuardian || !input.declaration.adult)
      return { ok: false, reason: 'declaration_required' } as const;
    const features = grantedFeatures(input.features);
    if (!features) return { ok: false, reason: 'features_required' } as const;
    if (row.method === 'estimated' && row.verifiedAt === null)
      return { ok: false, reason: 'verification_required' } as const;

    // sem Perfil, ou o país mudou depois do pedido (a ficha e o método do link eram os do país antigo)
    if (!profile || profile.country !== row.country) {
      await tx
        .update(fanGuardianRequest)
        .set({ status: 'expired', decidedAt: input.now, updatedAt: sql`now()` })
        .where(and(eq(fanGuardianRequest.tenantId, row.tenantId), eq(fanGuardianRequest.id, row.id)));
      return { ok: false, reason: 'invalid_link' } as const;
    }

    const [consent] = await tx
      .insert(fanGuardianConsent)
      .values({
        tenantId: row.tenantId,
        profileId: row.profileId,
        requestId: row.id,
        country: row.country,
        locale: row.locale,
        textVersion: GUARDIAN_TEXT_VERSION,
        features,
        method: row.method,
        // a estimativa é da Galaxie (`fan.age_verification` com o pedido); a sessão no provedor já foi apagada
        methodProvider: row.method === 'estimated' ? 'galaxie:didit' : null,
        contactHash: row.contactHash,
        minorVoice: row.minorVoice,
        grantedAt: input.now,
      })
      .returning({ id: fanGuardianConsent.id });
    await tx
      .update(fanGuardianRequest)
      .set({ status: 'granted', consentId: consent!.id, decidedAt: input.now, updatedAt: sql`now()` })
      .where(and(eq(fanGuardianRequest.tenantId, row.tenantId), eq(fanGuardianRequest.id, row.id)));
    await tx
      .update(fanProfile)
      .set({
        guardianStatus: 'granted',
        guardianConsentId: `${GALAXIE_CONSENT_PREFIX}${consent!.id}`,
        guardianFeatures: features,
        guardianDailyMinutes: GUARDIAN_DAILY_MINUTES_DEFAULT,
        updatedAt: sql`now()`,
      })
      .where(and(eq(fanProfile.tenantId, row.tenantId), eq(fanProfile.id, row.profileId)));
    // o ajuste inicial também fica no histórico da prova: o limite padrão vale desde a autorização
    await tx.insert(fanGuardianSetting).values({
      tenantId: row.tenantId,
      profileId: row.profileId,
      consentId: consent!.id,
      features,
      dailyMinutes: GUARDIAN_DAILY_MINUTES_DEFAULT,
      changedAt: input.now,
    });
    await audit('guardian.granted', {
      consentId: consent!.id,
      features,
      method: row.method,
      ...(row.method === 'estimated' ? { provider: 'galaxie:didit' } : {}),
      textVersion: GUARDIAN_TEXT_VERSION,
    });
    return {
      ok: true,
      decision: 'granted',
      consentId: consent!.id,
      tenantId: row.tenantId,
      profileId: row.profileId,
      features,
    } as const;
  });
}

/** Pedidos pendentes vencidos viram `expired` (a varredura de hora em hora). */
export async function expireGuardianRequests(db: Database, now: Date): Promise<number> {
  const rows = await db
    .update(fanGuardianRequest)
    .set({ status: 'expired', decidedAt: now, updatedAt: sql`now()` })
    .where(and(eq(fanGuardianRequest.status, 'pending'), lt(fanGuardianRequest.expiresAt, now)))
    .returning({ id: fanGuardianRequest.id });
  return rows.length;
}

/**
 * Apaga os pedidos vencidos há mais de 30 dias (`GUARDIAN_STALE_PURGE_MS`, #1113): o pedido e o HMAC do e-mail de quem
 * ignorou o link não ficam guardados. Em lotes, para a varredura de hora em hora não segurar a tabela. A estimativa
 * do responsável ligada ao pedido (`fan.age_verification`) cai junto pelo cascade, por isso o pedido só sai depois que
 * ela foi apagada na Didit e medida.
 */
export async function purgeStaleGuardianRequests(db: Database, now: Date, batch = 1000): Promise<number> {
  const cutoff = new Date(now.getTime() - GUARDIAN_STALE_PURGE_MS);
  let total = 0;
  for (let n = 0; n < 50; n++) {
    const rows = await db.execute<{ id: string }>(sql`
      delete from ${fanGuardianRequest}
      where (tenant_id, id) in (
        select tenant_id, id from ${fanGuardianRequest}
        -- conta do vencimento do link, não de quando a varredura marcou (com a API parada, o prazo do e-mail valeria)
        where status = 'expired' and expires_at < ${cutoff.toISOString()}::timestamptz
          -- a estimativa ligada cai pelo cascade: só depois de apagada na Didit e medida (a varredura da
          -- verificação e o medidor acham a sessão pela linha; sem ela, a selfie ficaria lá e a cobrança sumiria)
          and not exists (
            select 1 from fan.age_verification v
            where v.tenant_id = guardian_request.tenant_id and v.guardian_request_id = guardian_request.id
              and (
                v.purged_at is null
                or (v.metered_at is null and v.path is not null and v.status in ('approved', 'declined', 'review'))
              )
          )
        limit ${batch}
      )
      returning id`);
    const deleted = rows.length;
    total += deleted;
    if (deleted < batch) break;
  }
  return total;
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Grava a revogação (#1112) de uma autorização da Galaxie: um registro novo, uma vez por autorização. Devolve false se
 * ela já estava revogada. Não mexe no Perfil (quem chama decide: o upsert do token já grava o `revoked` do cliente).
 */
export async function recordGuardianRevocation(
  tx: Tx,
  input: { tenantId: string; profileId: string; consentId: string; by: GuardianRevoker; now: Date },
): Promise<boolean> {
  const inserted = await tx
    .insert(fanGuardianRevocation)
    .values({
      tenantId: input.tenantId,
      profileId: input.profileId,
      consentId: input.consentId,
      revokedBy: input.by,
      revokedAt: input.now,
    })
    .onConflictDoNothing({ target: [fanGuardianRevocation.tenantId, fanGuardianRevocation.consentId] })
    .returning({ id: fanGuardianRevocation.id });
  return inserted.length > 0;
}

export interface ActiveGuardianConsent {
  tenantId: string;
  profileId: string;
  consentId: string;
  client: string;
  locale: string;
  features: GuardianFeature[];
  /** O que foi autorizado no texto aceito (a prova); o painel não passa disso. */
  authorized: GuardianFeature[];
  /** Limite de uso por dia (minutos) escolhido no painel; null = sem limite. */
  dailyMinutes: number | null;
  grantedAt: Date;
}

/**
 * A autorização que o link do e-mail deu e que ainda vale (o Perfil aponta para ela). O mesmo link serve para revogar
 * depois (#1112), sem prazo: revogar só tira acesso. Senão `null`.
 */
export async function activeConsentByToken(
  db: Database | Tx,
  token: string,
): Promise<ActiveGuardianConsent | null> {
  if (!isGuardianToken(token)) return null;
  const [row] = await db
    .select({
      tenantId: fanGuardianConsent.tenantId,
      profileId: fanGuardianConsent.profileId,
      consentId: fanGuardianConsent.id,
      features: fanProfile.guardianFeatures,
      authorized: fanGuardianConsent.features,
      dailyMinutes: fanProfile.guardianDailyMinutes,
      grantedAt: fanGuardianConsent.grantedAt,
      locale: fanGuardianConsent.locale,
      client: tenantTable.name,
      profileConsent: fanProfile.guardianConsentId,
      profileStatus: fanProfile.guardianStatus,
    })
    .from(fanGuardianRequest)
    .innerJoin(
      fanGuardianConsent,
      and(
        eq(fanGuardianConsent.tenantId, fanGuardianRequest.tenantId),
        eq(fanGuardianConsent.id, fanGuardianRequest.consentId),
      ),
    )
    .innerJoin(
      fanProfile,
      and(
        eq(fanProfile.tenantId, fanGuardianRequest.tenantId),
        eq(fanProfile.id, fanGuardianRequest.profileId),
      ),
    )
    .innerJoin(tenantTable, eq(tenantTable.id, fanGuardianRequest.tenantId))
    .where(
      and(
        eq(fanGuardianRequest.tokenHash, hashGuardianToken(token)),
        eq(fanGuardianRequest.status, 'granted'),
        isNull(fanProfile.deletedAt),
      ),
    )
    .limit(1);
  if (
    !row ||
    row.profileStatus !== 'granted' ||
    row.profileConsent !== `${GALAXIE_CONSENT_PREFIX}${row.consentId}`
  )
    return null;
  return {
    tenantId: row.tenantId,
    profileId: row.profileId,
    consentId: row.consentId,
    client: row.client,
    locale: row.locale,
    // o que vale hoje: o Perfil guarda o último ajuste do painel (#1111); a prova guarda o que foi autorizado
    features: (row.features ?? ['read']) as GuardianFeature[],
    authorized: row.authorized as GuardianFeature[],
    dailyMinutes: row.dailyMinutes,
    grantedAt: row.grantedAt,
  };
}

/**
 * O responsável ajusta no painel (#1111) os recursos e o limite diário. O link é a credencial e não tem prazo, então
 * os recursos ficam dentro do que ele autorizou no texto aceito (a prova): desligar e religar vale; um recurso novo
 * pede uma autorização nova, com a declaração e o texto em vigor. Cada ajuste é um registro novo, ligado à
 * autorização (o histórico vai na prova); o Perfil passa a valer na hora. Ajuste igual ao que vale não grava nada.
 */
export async function changeGuardianSettings(
  db: Database,
  active: Pick<ActiveGuardianConsent, 'tenantId' | 'profileId' | 'consentId' | 'authorized'>,
  input: { features: GuardianFeature[]; dailyMinutes: number | null; now: Date },
): Promise<'changed' | 'unchanged' | 'beyond' | 'closed'> {
  if (input.features.some((f) => !active.authorized.includes(f))) return 'beyond';
  const features = GUARDIAN_FEATURES.filter((f) => f === 'read' || input.features.includes(f));
  return db.transaction(async (tx) => {
    const [profile] = await tx
      .select({
        status: fanProfile.guardianStatus,
        consentId: fanProfile.guardianConsentId,
        country: fanProfile.country,
        features: fanProfile.guardianFeatures,
        dailyMinutes: fanProfile.guardianDailyMinutes,
      })
      .from(fanProfile)
      .where(
        and(
          eq(fanProfile.tenantId, active.tenantId),
          eq(fanProfile.id, active.profileId),
          isNull(fanProfile.deletedAt),
        ),
      )
      .for('update');
    if (
      !profile ||
      profile.status !== 'granted' ||
      profile.consentId !== `${GALAXIE_CONSENT_PREFIX}${active.consentId}`
    )
      return 'closed';
    const current = profile.features ?? ['read'];
    if (
      profile.dailyMinutes === input.dailyMinutes &&
      current.length === features.length &&
      features.every((f) => current.includes(f))
    )
      return 'unchanged';
    // A hora do ajuste é tomada depois da trava do Perfil e sempre depois do último ajuste: dois pedidos
    // ao mesmo tempo ficam na prova na ordem em que valeram, e o último da lista é o que vale.
    const [last] = await tx
      .select({
        at: sql<Date | null>`max(${fanGuardianSetting.changedAt})`.mapWith((v) => (v ? new Date(v) : null)),
      })
      .from(fanGuardianSetting)
      .where(
        and(
          eq(fanGuardianSetting.tenantId, active.tenantId),
          eq(fanGuardianSetting.profileId, active.profileId),
        ),
      );
    const changedAt =
      last?.at && last.at.getTime() >= input.now.getTime() ? new Date(last.at.getTime() + 1) : input.now;
    await tx.insert(fanGuardianSetting).values({
      tenantId: active.tenantId,
      profileId: active.profileId,
      consentId: active.consentId,
      features,
      dailyMinutes: input.dailyMinutes,
      changedAt,
    });
    await tx
      .update(fanProfile)
      .set({ guardianFeatures: features, guardianDailyMinutes: input.dailyMinutes, updatedAt: input.now })
      .where(and(eq(fanProfile.tenantId, active.tenantId), eq(fanProfile.id, active.profileId)));
    const policy = await policyForFan(db, active.tenantId, profile.country);
    if (policy)
      await auditFanEvent(tx, {
        tenantId: active.tenantId,
        actor: { id: 'galaxie:guardian-consent:guardian', kind: 'system' },
        action: 'guardian.changed',
        clocks: clocksFrom(policy, input.now),
        subjectProfileId: active.profileId,
        reason: 'ajuste do responsável no painel',
        rules: { consentId: active.consentId, features, dailyMinutes: input.dailyMinutes },
      });
    return 'changed';
  });
}

/**
 * Revoga a autorização da Galaxie que vale no Perfil (#1112): grava o registro, devolve o Perfil a `revoked` (o portão
 * relê em segundos) e deixa a trilha de auditoria. Com `consentId`, confere que é a mesma autorização que o link deu;
 * sem ele (o próprio torcedor), vale a autorização da Galaxie que estiver no Perfil. Devolve o id revogado, ou `null`
 * se não havia autorização da Galaxie em vigor.
 */
export async function revokeGuardianConsent(
  db: Database,
  input: { tenantId: string; profileId: string; consentId?: string; by: GuardianRevoker; now: Date },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [profile] = await tx
      .select({
        status: fanProfile.guardianStatus,
        consentId: fanProfile.guardianConsentId,
        country: fanProfile.country,
      })
      .from(fanProfile)
      .where(
        and(
          eq(fanProfile.tenantId, input.tenantId),
          eq(fanProfile.id, input.profileId),
          isNull(fanProfile.deletedAt),
        ),
      )
      .for('update');
    if (!profile || profile.status !== 'granted' || !isGalaxieConsentId(profile.consentId)) return null;
    const consentId = profile.consentId!.slice(GALAXIE_CONSENT_PREFIX.length);
    if (input.consentId && input.consentId !== consentId) return null;
    await recordGuardianRevocation(tx, { ...input, consentId });
    await tx
      .update(fanProfile)
      .set({
        guardianStatus: 'revoked',
        guardianConsentId: null,
        guardianFeatures: null,
        guardianDailyMinutes: null,
        updatedAt: input.now,
      })
      .where(and(eq(fanProfile.tenantId, input.tenantId), eq(fanProfile.id, input.profileId)));
    const policy = await policyForFan(db, input.tenantId, profile.country);
    if (policy)
      await auditFanEvent(tx, {
        tenantId: input.tenantId,
        actor: { id: `galaxie:guardian-consent:${input.by}`, kind: 'system' },
        action: 'guardian.revoked',
        clocks: clocksFrom(policy, input.now),
        subjectProfileId: input.profileId,
        reason: 'autorização do responsável revogada',
        rules: { consentId, by: input.by },
      });
    return consentId;
  });
}

/**
 * A prova da autorização do Perfil (#1112), para o cliente mostrar a quem pedir (o titular, o responsável ou a
 * autoridade): cada autorização com a versão do texto, os recursos, como a maioridade do responsável foi confirmada e a
 * revogação, se houve; e as negativas. Nunca o e-mail nem o código dele, nem o segredo do link.
 */
export async function guardianProof(db: Database, tenantId: string, profileId: string) {
  const consents = await db
    .select({
      id: fanGuardianConsent.id,
      requestId: fanGuardianConsent.requestId,
      country: fanGuardianConsent.country,
      locale: fanGuardianConsent.locale,
      textVersion: fanGuardianConsent.textVersion,
      features: fanGuardianConsent.features,
      method: fanGuardianConsent.method,
      methodProvider: fanGuardianConsent.methodProvider,
      minorVoice: fanGuardianConsent.minorVoice,
      grantedAt: fanGuardianConsent.grantedAt,
      requestedAt: fanGuardianRequest.createdAt,
      verifiedAt: fanGuardianRequest.verifiedAt,
      revokedAt: fanGuardianRevocation.revokedAt,
      revokedBy: fanGuardianRevocation.revokedBy,
    })
    .from(fanGuardianConsent)
    .innerJoin(
      fanGuardianRequest,
      and(
        eq(fanGuardianRequest.tenantId, fanGuardianConsent.tenantId),
        eq(fanGuardianRequest.id, fanGuardianConsent.requestId),
      ),
    )
    .leftJoin(
      fanGuardianRevocation,
      and(
        eq(fanGuardianRevocation.tenantId, fanGuardianConsent.tenantId),
        eq(fanGuardianRevocation.consentId, fanGuardianConsent.id),
      ),
    )
    .where(and(eq(fanGuardianConsent.tenantId, tenantId), eq(fanGuardianConsent.profileId, profileId)))
    .orderBy(desc(fanGuardianConsent.grantedAt));
  const denials = await db
    .select({
      requestId: fanGuardianRequest.id,
      country: fanGuardianRequest.country,
      requestedAt: fanGuardianRequest.createdAt,
      decidedAt: fanGuardianRequest.decidedAt,
    })
    .from(fanGuardianRequest)
    .where(
      and(
        eq(fanGuardianRequest.tenantId, tenantId),
        eq(fanGuardianRequest.profileId, profileId),
        eq(fanGuardianRequest.status, 'denied'),
      ),
    )
    .orderBy(desc(fanGuardianRequest.decidedAt));
  // em vigor só a autorização para onde o Perfil aponta: a troca de país derruba a da Galaxie sem revogação
  const [profile] = await db
    .select({ consentId: fanProfile.guardianConsentId })
    .from(fanProfile)
    .where(and(eq(fanProfile.tenantId, tenantId), eq(fanProfile.id, profileId)));
  const current = profile?.consentId ?? null;
  // os ajustes do painel (#1111), do mais antigo ao mais novo, junto de cada autorização
  const settings = await db
    .select({
      consentId: fanGuardianSetting.consentId,
      features: fanGuardianSetting.features,
      dailyMinutes: fanGuardianSetting.dailyMinutes,
      changedAt: fanGuardianSetting.changedAt,
    })
    .from(fanGuardianSetting)
    .where(and(eq(fanGuardianSetting.tenantId, tenantId), eq(fanGuardianSetting.profileId, profileId)))
    .orderBy(asc(fanGuardianSetting.changedAt));
  return {
    consents: consents.map((c) => ({
      ...c,
      active: current === `${GALAXIE_CONSENT_PREFIX}${c.id}`,
      settings: settings.filter((s) => s.consentId === c.id),
    })),
    denials,
  };
}
