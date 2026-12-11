/**
 * Verificação de idade feita pela Galaxie (#1109): abrir a sessão no provedor e aplicar a decisão que chega pelo
 * webhook. A rota fica em `routes.ts`; a leitura da decisão em `@galaxie/engage` (`diditOutcome`).
 *
 * Aplicar a decisão, numa transação com a linha da sessão travada:
 * 1. grava estado, caminho e faixa na `fan.age_verification` (idempotente pelo `event_id` do provedor);
 * 2. aprovada: sobe a comprovação do Perfil (`age_assurance`) para `estimated` ou `verified`, com o provedor
 *    `galaxie:didit`, mas só em Perfil adulto e não congelado (destravar a faixa congelada é o #1110) e nunca para
 *    baixo (quem já mandou `verified` continua `verified`);
 * 3. cobrável e ainda não medida: marca `metered_at`; a soma no medidor vai depois do commit.
 *
 * Decidida de vez (não `review`), os dados saem do provedor na hora (`purge`); falhou, fica para a varredura.
 */
import { AGE_CHECK_MIN_AGE, diditOutcome, type AgeCheckOutcome, type AgeCheckPath } from '@galaxie/engage';
import {
  auditFanEvent,
  closeAgeDowngradeCases,
  fanAgeVerification,
  fanGuardianRequest,
  fanProfile,
  type AgeVerificationStatus,
  type AgeVerificationWorkflow,
  type Database,
  type FanAgeAssurance,
} from '@galaxie/db';
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { ModuleUsageMeter } from '../engage/module-usage.js';
import { clocksFrom, policyForFan } from '../engage/moderation-routes.js';
import type { DiditClient, DiditWebhookEvent } from './didit.js';

/** Nome do provedor gravado no Perfil: o prefixo `galaxie:` diz que a verificação é nossa (o cliente não o usa). */
export const GALAXIE_DIDIT_PROVIDER = 'galaxie:didit';
/** Verificações abertas por Perfil em 24 h (o provedor cobra cada uma que o torcedor faz). */
export const AGE_VERIFICATION_DAILY_LIMIT = 5;

const RANK: Record<FanAgeAssurance, number> = { self: 0, estimated: 1, verified: 2 };

export interface AgeVerificationRow {
  id: string;
  status: string;
  path: AgeCheckPath | null;
  resultBand: string | null;
  method: 'estimated' | 'verified' | null;
  decidedAt: Date | null;
  createdAt: Date;
}

/**
 * Abre a sessão no provedor e grava a linha. Um Perfil de cada vez (trava consultiva): o limite do dia vale mesmo com
 * pedidos em paralelo. Passou do limite: `null`.
 */
export async function startAgeVerification(
  db: Database,
  client: DiditClient,
  input: {
    tenantId: string;
    profileId: string;
    language: string;
    returnUrl: string;
    /** Caminho escolhido (#1842); o do rosto pede o consentimento biométrico. */
    workflow?: AgeVerificationWorkflow;
    consent?: { givenAt: Date; textVersion: string } | undefined;
    now: Date;
  },
): Promise<{ id: string; url: string; expiresAt: Date; createdAt: Date } | null> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`fan.age_verification:${input.tenantId}:${input.profileId}`}, 0))`,
    );
    const [opened] = await tx
      .select({ n: count() })
      .from(fanAgeVerification)
      .where(
        and(
          eq(fanAgeVerification.tenantId, input.tenantId),
          eq(fanAgeVerification.profileId, input.profileId),
          isNull(fanAgeVerification.guardianRequestId),
          gte(fanAgeVerification.createdAt, new Date(input.now.getTime() - 86_400_000)),
        ),
      );
    if ((opened?.n ?? 0) >= AGE_VERIFICATION_DAILY_LIMIT) return null;
    // a referência que vai ao provedor é o id da linha: nada do torcedor sai daqui
    const id = randomUUID();
    const session = await client.createSession(
      {
        ref: id,
        language: input.language,
        returnUrl: input.returnUrl,
        workflow: input.workflow ?? 'adaptive',
        consent: input.consent,
      },
      input.now,
    );
    const [row] = await tx
      .insert(fanAgeVerification)
      .values({
        tenantId: input.tenantId,
        id,
        profileId: input.profileId,
        provider: 'didit',
        providerSessionId: session.sessionId,
        workflow: input.workflow ?? 'adaptive',
        expiresAt: session.expiresAt,
      })
      .returning({ createdAt: fanAgeVerification.createdAt });
    return { id, url: session.url, expiresAt: session.expiresAt, createdAt: row!.createdAt };
  });
}

/** Estimativas abertas por pedido do responsável (cada uma é cobrada do cliente). */
export const GUARDIAN_VERIFICATION_LIMIT = 3;

/**
 * Abre a estimativa de idade do responsável legal (#1108) para um pedido ainda aberto e sem idade confirmada. A sessão
 * fica no Perfil do adolescente, marcada com o pedido; a referência ao provedor é o id da linha. Passou do limite do
 * pedido: `'limit'`. O pedido deixou de estar aberto ou já tem a idade confirmada (conferido dentro da trava): `'closed'`.
 */
export async function startGuardianVerification(
  db: Database,
  client: DiditClient,
  input: {
    tenantId: string;
    requestId: string;
    profileId: string;
    language: string;
    returnUrl: string;
    /** Caminho escolhido (#1842); o do rosto pede o consentimento biométrico. */
    workflow?: AgeVerificationWorkflow;
    consent?: { givenAt: Date; textVersion: string } | undefined;
    now: Date;
  },
): Promise<{ id: string; url: string; expiresAt: Date } | 'limit' | 'closed'> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`fan.age_verification:guardian:${input.tenantId}:${input.requestId}`}, 0))`,
    );
    // o webhook ou a decisão podem ter chegado entre a leitura do link e a trava: não abre sessão paga à toa
    const [open] = await tx
      .select({ id: fanGuardianRequest.id })
      .from(fanGuardianRequest)
      .where(
        and(
          eq(fanGuardianRequest.tenantId, input.tenantId),
          eq(fanGuardianRequest.id, input.requestId),
          eq(fanGuardianRequest.status, 'pending'),
          isNull(fanGuardianRequest.verifiedAt),
        ),
      )
      .for('share');
    if (!open) return 'closed';
    const [opened] = await tx
      .select({ n: count() })
      .from(fanAgeVerification)
      .where(
        and(
          eq(fanAgeVerification.tenantId, input.tenantId),
          eq(fanAgeVerification.guardianRequestId, input.requestId),
        ),
      );
    if ((opened?.n ?? 0) >= GUARDIAN_VERIFICATION_LIMIT) return 'limit';
    const id = randomUUID();
    const session = await client.createSession(
      {
        ref: id,
        language: input.language,
        returnUrl: input.returnUrl,
        workflow: input.workflow ?? 'adaptive',
        consent: input.consent,
      },
      input.now,
    );
    await tx.insert(fanAgeVerification).values({
      tenantId: input.tenantId,
      id,
      profileId: input.profileId,
      guardianRequestId: input.requestId,
      provider: 'didit',
      providerSessionId: session.sessionId,
      workflow: input.workflow ?? 'adaptive',
      expiresAt: session.expiresAt,
    });
    return { id, url: session.url, expiresAt: session.expiresAt };
  });
}

/**
 * Como vai a estimativa do responsável num pedido (#1751): quantas sessões abriu e como terminou a última. A página
 * mostra o botão só com tentativa sobrando, e espera a decisão enquanto alguma está `pending` ou em `review` (essa vem
 * como `last` mesmo que haja uma tentativa mais nova já decidida).
 */
export async function guardianVerificationAttempts(
  db: Database,
  tenantId: string,
  requestId: string,
): Promise<{ used: number; last: AgeVerificationStatus | null }> {
  const rows = await db
    .select({ status: fanAgeVerification.status })
    .from(fanAgeVerification)
    .where(
      and(eq(fanAgeVerification.tenantId, tenantId), eq(fanAgeVerification.guardianRequestId, requestId)),
    )
    .orderBy(desc(fanAgeVerification.createdAt), desc(fanAgeVerification.id));
  // uma decisão ainda a caminho (sessão antiga em `pending` ou `review`) vale mais que uma recusa mais nova: o webhook
  // ainda pode aprovar, e a página não deve dizer que acabou
  const open = rows.find((r) => r.status === 'pending' || r.status === 'review');
  return { used: rows.length, last: (open ?? rows[0])?.status ?? null };
}

/** Última verificação do Perfil (null sem nenhuma). */
export async function latestAgeVerification(
  db: Database,
  tenantId: string,
  profileId: string,
): Promise<AgeVerificationRow | null> {
  const [row] = await db
    .select({
      id: fanAgeVerification.id,
      status: fanAgeVerification.status,
      path: fanAgeVerification.path,
      resultBand: fanAgeVerification.resultBand,
      decidedAt: fanAgeVerification.decidedAt,
      createdAt: fanAgeVerification.createdAt,
    })
    .from(fanAgeVerification)
    .where(
      and(
        eq(fanAgeVerification.tenantId, tenantId),
        eq(fanAgeVerification.profileId, profileId),
        // a estimativa do responsável (#1108) não é a do torcedor
        isNull(fanAgeVerification.guardianRequestId),
      ),
    )
    .orderBy(desc(fanAgeVerification.createdAt))
    .limit(1);
  if (!row) return null;
  const method = row.status === 'approved' ? (row.path === 'document' ? 'verified' : 'estimated') : null;
  return { ...row, method };
}

export type ApplyResult =
  | { outcome: 'unknown' | 'duplicate' | 'final' }
  | {
      outcome: 'applied';
      status: AgeCheckOutcome['status'];
      profileUpdated: boolean;
      /** Estimativa do responsável aprovada e marcada no pedido (#1108). */
      guardianVerified: boolean;
      purge: boolean;
      meterFailed: boolean;
    };

/**
 * Aplica um evento do webhook. A decisão vem sempre da API do provedor, nunca do corpo do webhook. Sessão que não é
 * nossa (ou com a referência trocada) é ignorada; evento repetido também.
 */
export async function applyDiditEvent(
  db: Database,
  client: DiditClient,
  event: DiditWebhookEvent,
  opts: { meter?: ModuleUsageMeter | undefined; now: Date },
): Promise<ApplyResult> {
  const [found] = await db
    .select({
      tenantId: fanAgeVerification.tenantId,
      id: fanAgeVerification.id,
      status: fanAgeVerification.status,
      lastEventId: fanAgeVerification.lastEventId,
      workflow: fanAgeVerification.workflow,
    })
    .from(fanAgeVerification)
    .where(
      and(
        eq(fanAgeVerification.provider, 'didit'),
        eq(fanAgeVerification.providerSessionId, event.sessionId),
      ),
    )
    .limit(1);
  if (!found || (event.vendorData !== null && event.vendorData !== found.id)) return { outcome: 'unknown' };
  if (found.lastEventId === event.eventId) return { outcome: 'duplicate' };
  // decidida de vez: só `pending` e `review` ainda mudam
  if (found.status !== 'pending' && found.status !== 'review') return { outcome: 'final' };

  // o workflow esperado é o do caminho que a sessão abriu (#1842): decisão de outro workflow não vale
  // caminho que deixou de estar configurado: falha fechada (nenhum id confere, a aprovação vai para revisão)
  const workflowId = client.workflowIdOf(found.workflow) ?? `unconfigured:${found.workflow}`;
  const outcome = diditOutcome(await client.decision(event.sessionId), { workflowId, now: opts.now });

  const done = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        status: fanAgeVerification.status,
        lastEventId: fanAgeVerification.lastEventId,
        meteredAt: fanAgeVerification.meteredAt,
        profileId: fanAgeVerification.profileId,
        guardianRequestId: fanAgeVerification.guardianRequestId,
        createdAt: fanAgeVerification.createdAt,
      })
      .from(fanAgeVerification)
      .where(and(eq(fanAgeVerification.tenantId, found.tenantId), eq(fanAgeVerification.id, found.id)))
      .for('update');
    if (!row || row.lastEventId === event.eventId) return null;
    if (row.status !== 'pending' && row.status !== 'review') return null;

    // a decisão foi lida antes da trava: um evento atrasado não devolve `review` para `pending`
    if (outcome.status === 'pending' && row.status === 'review') return null;
    const decided = outcome.status !== 'pending';
    const meter = outcome.billable && row.meteredAt === null && outcome.path !== null ? outcome.path : null;
    await tx
      .update(fanAgeVerification)
      .set({
        status: outcome.status,
        path: outcome.path,
        resultBand: outcome.band,
        lastEventId: event.eventId,
        decidedAt: decided ? opts.now : null,
        ...(meter ? { meteredAt: opts.now } : {}),
        updatedAt: sql`now()`,
      })
      .where(and(eq(fanAgeVerification.tenantId, found.tenantId), eq(fanAgeVerification.id, found.id)));

    let profileUpdated = false;
    let guardianVerified = false;
    if (row.guardianRequestId !== null) {
      // estimativa do responsável (#1108): aprovada confirma a idade dele no pedido ainda aberto; o Perfil do
      // adolescente não muda
      if (outcome.status === 'approved' && outcome.method && outcome.band === '18plus') {
        const marked = await tx
          .update(fanGuardianRequest)
          .set({ verifiedAt: opts.now, verifiedMethod: outcome.method, updatedAt: sql`now()` })
          .where(
            and(
              eq(fanGuardianRequest.tenantId, found.tenantId),
              eq(fanGuardianRequest.id, row.guardianRequestId),
              eq(fanGuardianRequest.status, 'pending'),
              isNull(fanGuardianRequest.verifiedAt),
            ),
          )
          .returning({ country: fanGuardianRequest.country });
        guardianVerified = marked.length > 0;
        const policy = marked[0] ? await policyForFan(db, found.tenantId, marked[0].country) : null;
        if (policy)
          await auditFanEvent(tx, {
            tenantId: found.tenantId,
            actor: { id: 'galaxie:guardian-consent', kind: 'system' },
            action: 'guardian.verified',
            clocks: clocksFrom(policy, opts.now),
            subjectProfileId: row.profileId,
            reason: 'idade do responsável confirmada (fluxo da Galaxie)',
            rules: {
              requestId: row.guardianRequestId,
              method: outcome.method,
              provider: GALAXIE_DIDIT_PROVIDER,
              minAge: AGE_CHECK_MIN_AGE,
            },
          });
      }
    } else if (outcome.status === 'approved' && outcome.method && outcome.band === '18plus') {
      const [profile] = await tx
        .select({
          ageBand: fanProfile.ageBand,
          ageBandDetail: fanProfile.ageBandDetail,
          ageFrozenAt: fanProfile.ageFrozenAt,
          ageAssurance: fanProfile.ageAssurance,
          ageProofRequestedAt: fanProfile.ageProofRequestedAt,
          country: fanProfile.country,
        })
        .from(fanProfile)
        .where(
          and(
            eq(fanProfile.tenantId, found.tenantId),
            eq(fanProfile.id, row.profileId),
            isNull(fanProfile.deletedAt),
          ),
        )
        .for('update');
      // só a sessão aberta depois da decisão da equipe responde a ela (#1376): a aprovada antes, com o webhook atrasado,
      // é comprovação de antes, como no `unfreezesWith` e no `provesAgeSince` do token do cliente
      const after = (at: Date | null | undefined) => at != null && row.createdAt.getTime() > at.getTime();
      // o cliente declara adulto e a faixa está presa (decisão da equipe no #1376, ou adulto declarado de novo depois
      // da descida do #1110): a verificação feita agora é a comprovação que solta
      const unfreeze =
        profile?.ageFrozenAt != null && profile.ageBandDetail === '18plus' && after(profile.ageFrozenAt);
      const adult = profile?.ageFrozenAt === null && profile.ageBand === '18plus';
      // a verificação aberta depois do pedido da equipe responde a ele, mesmo quando o Perfil já tem um documento
      // (que fica, por valer mais)
      const answers = adult && after(profile.ageProofRequestedAt);
      // adulto solto: nunca rebaixa a comprovação que o Perfil já tem; respondendo ao pedido, o mesmo nível também vale
      const assure =
        adult &&
        (RANK[outcome.method] > RANK[profile.ageAssurance] ||
          (answers && RANK[outcome.method] >= RANK[profile.ageAssurance]));
      if (profile && (unfreeze || assure || answers)) {
        await tx
          .update(fanProfile)
          .set({
            ...(unfreeze ? { ageBand: '18plus' as const, ageFrozenAt: null } : {}),
            ...(unfreeze || assure
              ? {
                  ageAssurance: outcome.method,
                  ageAssuranceAt: opts.now,
                  ageAssuranceProvider: GALAXIE_DIDIT_PROVIDER,
                }
              : {}),
            ...(unfreeze || answers ? { ageProofRequestedAt: null } : {}),
            updatedAt: sql`now()`,
          })
          .where(and(eq(fanProfile.tenantId, found.tenantId), eq(fanProfile.id, row.profileId)));
        profileUpdated = true;
        const policy = await policyForFan(db, found.tenantId, profile.country);
        if (policy) {
          const actor = { id: 'galaxie:age-verification', kind: 'system' } as const;
          const clocks = clocksFrom(policy, opts.now);
          await auditFanEvent(tx, {
            tenantId: found.tenantId,
            actor,
            action: unfreeze ? 'age.unfrozen' : 'age.assured',
            clocks,
            subjectProfileId: row.profileId,
            reason: unfreeze ? 'age.reassured' : 'verificação de idade da Galaxie',
            rules: { method: outcome.method, provider: GALAXIE_DIDIT_PROVIDER, minAge: AGE_CHECK_MIN_AGE },
          });
          if (unfreeze)
            await closeAgeDowngradeCases(tx, {
              tenantId: found.tenantId,
              profileId: row.profileId,
              actor,
              clocks,
              now: opts.now,
            });
        }
      }
    }
    return { meter, profileUpdated, guardianVerified };
  });
  if (!done) return { outcome: 'duplicate' };

  let meterFailed = false;
  if (done.meter) {
    // a decisão já está gravada: medidor fora não vira 503 (o reenvio cairia em `final`). `metered_at` volta a
    // null e a varredura soma depois (`meterPending`)
    meterFailed = !(await meterOne(db, opts.meter, found.tenantId, found.id, done.meter, opts.now));
  }
  const purge = outcome.status !== 'pending' && outcome.status !== 'review';
  return {
    outcome: 'applied',
    status: outcome.status,
    profileUpdated: done.profileUpdated,
    guardianVerified: done.guardianVerified,
    purge,
    meterFailed,
  };
}

const metricOf = (path: AgeCheckPath) =>
  path === 'document' ? 'age_checks_document' : 'age_checks_estimate';

/**
 * Soma uma verificação já marcada com `metered_at` no medidor. Falhou: desmarca (só se a marca ainda é a nossa) para
 * a varredura tentar de novo, e devolve false.
 */
async function meterOne(
  db: Database,
  meter: ModuleUsageMeter | undefined,
  tenantId: string,
  id: string,
  path: AgeCheckPath,
  at: Date,
  billAt: Date = at,
): Promise<boolean> {
  try {
    if (!meter) throw new Error('medidor indisponível');
    await meter.add(tenantId, 'age_verification', metricOf(path), 1, billAt);
    return true;
  } catch {
    await db
      .update(fanAgeVerification)
      .set({ meteredAt: null, updatedAt: sql`now()` })
      .where(
        and(
          eq(fanAgeVerification.tenantId, tenantId),
          eq(fanAgeVerification.id, id),
          eq(fanAgeVerification.meteredAt, at),
        ),
      )
      .catch(() => {});
    return false;
  }
}

/**
 * Soma no medidor as verificações cobráveis que ficaram sem soma (medidor fora na hora do webhook). Cada linha é
 * reservada com `metered_at` antes de somar, para duas varreduras não somarem a mesma. O mês é o da decisão.
 */
export async function meterPending(
  db: Database,
  meter: ModuleUsageMeter | undefined,
  now: Date,
): Promise<{ metered: number; failed: number }> {
  if (!meter) return { metered: 0, failed: 0 };
  const claimed = await db
    .update(fanAgeVerification)
    .set({ meteredAt: now, updatedAt: sql`now()` })
    .where(
      inArray(
        fanAgeVerification.id,
        db
          .select({ id: fanAgeVerification.id })
          .from(fanAgeVerification)
          .where(
            and(
              isNull(fanAgeVerification.meteredAt),
              isNotNull(fanAgeVerification.path),
              inArray(fanAgeVerification.status, ['approved', 'declined', 'review']),
            ),
          )
          .limit(SWEEP_BATCH),
      ),
    )
    .returning({
      tenantId: fanAgeVerification.tenantId,
      id: fanAgeVerification.id,
      path: fanAgeVerification.path,
      decidedAt: fanAgeVerification.decidedAt,
    });
  // as somas saem juntas, não uma por vez (#2018); cada uma desfaz só a própria marca se falhar
  const results = await Promise.all(
    claimed.map((c) =>
      c.path
        ? meterOne(db, meter, c.tenantId, c.id, c.path as AgeCheckPath, now, c.decidedAt ?? now)
        : Promise.resolve(false),
    ),
  );
  const metered = results.filter(Boolean).length;
  return { metered, failed: claimed.length - metered };
}

/** Apaga a sessão no provedor e marca `purged_at`. Falhou ou ficou para depois: devolve false (a varredura tenta). */
export async function purgeAgeVerification(
  db: Database,
  client: DiditClient,
  sessionId: string,
  now: Date,
): Promise<boolean> {
  if (!(await client.purge(sessionId))) return false;
  await db
    .update(fanAgeVerification)
    .set({ purgedAt: now, updatedAt: sql`now()` })
    .where(
      and(eq(fanAgeVerification.provider, 'didit'), eq(fanAgeVerification.providerSessionId, sessionId)),
    );
  return true;
}

/** Sessões por rodada da varredura. */
const SWEEP_BATCH = 50;

/**
 * Varredura (de hora em hora): apaga no provedor o que já foi decidido e ficou sem apagar (provedor fora, processo
 * caiu depois da resposta) e fecha como `expired` a sessão aberta que venceu sem decisão, apagando também. `review`
 * espera: a revisão manual do provedor precisa dos dados.
 */
export async function sweepAgeVerifications(
  db: Database,
  client: DiditClient,
  now: Date,
): Promise<{ expired: number; purged: number; pending: number }> {
  const expired = await db
    .update(fanAgeVerification)
    .set({ status: 'expired', decidedAt: now, updatedAt: sql`now()` })
    .where(and(eq(fanAgeVerification.status, 'pending'), lt(fanAgeVerification.expiresAt, now)))
    .returning({ id: fanAgeVerification.id });
  const rows = await db
    .select({ sessionId: fanAgeVerification.providerSessionId })
    .from(fanAgeVerification)
    .where(
      and(
        isNull(fanAgeVerification.purgedAt),
        isNotNull(fanAgeVerification.decidedAt),
        ne(fanAgeVerification.status, 'review'),
      ),
    )
    .orderBy(fanAgeVerification.decidedAt)
    .limit(SWEEP_BATCH);
  let purged = 0;
  for (const r of rows) {
    try {
      if (await purgeAgeVerification(db, client, r.sessionId, now)) purged += 1;
    } catch {
      // 409 (relatório regulatório) ou outro erro: fica para a próxima e aparece em `pending`
    }
  }
  return { expired: expired.length, purged, pending: rows.length - purged };
}
