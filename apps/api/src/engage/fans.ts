/**
 * Conta e Perfil do torcedor (#937): o que o pedido de token grava, o que o torcedor lê e muda, e a exclusão.
 * Tudo filtrado pelo tenant; o Perfil aponta para a Conta por chave composta (o banco recusa mistura).
 */
import {
  erasePresence,
  eraseGame,
  eraseModerationContent,
  fanAccount,
  fanErasureLog,
  fanGuardianRevocation,
  fanPointsRevokedEvent,
  fanProfile,
  fanWallet,
  coarseAgeBand,
  type Database,
  type FanAgeAssurance,
  type FanAgeBand,
  type FanAgeBandDetail,
  type FanAvatarStatus,
  type FanGuardianStatus,
  type FanHolderAdult,
  type FanVisibility,
} from '@galaxie/db';
import { GALAXIE_CONSENT_PREFIX, isGalaxieConsentId, type FanAgeFacts } from '@galaxie/engage';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { planAvatar, type AvatarPlan } from './fan-avatar.js';

export interface FanUpsert {
  tenantId: string;
  externalAccountId: string;
  externalProfileId: string;
  nickname: string;
  avatarUrl?: string | undefined;
  /** Faixa fina (#1105); a larga sai dela. */
  ageBand: FanAgeBandDetail;
  /** `dateOnly`: o cliente mandou só a data (`2026-12-03`), sem a hora; `at` é a meia-noite UTC desse dia. */
  ageAssurance: { method: FanAgeAssurance; at: Date | null; provider: string | null; dateOnly?: boolean };
  guardian: { status: FanGuardianStatus; consentId: string | null; linked: boolean };
  country: string;
  locale: string;
  holderAdult: FanHolderAdult;
  favoriteTeamId?: string | undefined;
  /** Piloto ou lutador do coração (#1286). */
  favoritePersonId?: string | undefined;
  /** Fuso IANA do torcedor (#1286); sem ele, vale o do programa. */
  timeZone?: string | undefined;
}

export interface FanUpsertResult {
  accountId: string;
  profileId: string;
  /** Faixa larga que vale para o token: a congelada não volta a `18plus` até a correção (#1110). */
  ageBand: FanAgeBand;
  /** A faixa desceu de `18plus` agora: congela e vai para a fila de moderação. */
  downgradedFrom: FanAgeBand | null;
  /** A autorização passou a valer agora, declarada pelo cliente (sem `consentId`). */
  guardianDeclared: boolean;
  /** Foto que precisa passar pela moderação de imagem depois da resposta (#1025); null = nenhuma. */
  avatarCheck: AvatarPlan['check'];
  /** A faixa congelada voltou a adulto agora, com uma comprovação nova (#1110). */
  unfrozen: boolean;
  /** A faixa fina mudou (aniversário, correção): de qual para qual. Null no primeiro token e quando não mudou. */
  bandChange: { from: FanAgeBandDetail; to: FanAgeBandDetail } | null;
}

/** Comprovação que destrava a faixa congelada: estimativa ou verificação feita depois do congelamento (#1110). */
const UNFREEZE_METHODS: readonly FanAgeAssurance[] = ['estimated', 'verified'];

export function unfreezesWith(
  frozenAt: Date | null,
  requested: FanAgeBandDetail,
  assurance: FanUpsert['ageAssurance'],
  now: Date = new Date(),
): boolean {
  return (
    frozenAt !== null &&
    requested === '18plus' &&
    UNFREEZE_METHODS.includes(assurance.method) &&
    assurance.at !== null &&
    assurance.at.getTime() > frozenAt.getTime() &&
    // uma data no futuro não é comprovação feita depois do congelamento (folga de relógio de 5 minutos)
    assurance.at.getTime() <= now.getTime() + 5 * 60_000
  );
}

/**
 * Comprovação que fecha o pedido da equipe (#1376): estimativa ou verificação feita depois do pedido, e não no futuro
 * (folga de 5 minutos). Com só a data, vale a do mesmo dia do pedido: o cliente não disse a hora.
 */
export function provesAgeSince(
  requestedAt: Date,
  assurance: FanUpsert['ageAssurance'],
  now: Date = new Date(),
): boolean {
  if (!UNFREEZE_METHODS.includes(assurance.method) || assurance.at === null) return false;
  if (assurance.at.getTime() > now.getTime() + 5 * 60_000) return false;
  const since = assurance.dateOnly
    ? Date.UTC(requestedAt.getUTCFullYear(), requestedAt.getUTCMonth(), requestedAt.getUTCDate())
    : requestedAt.getTime() + 1;
  return assurance.at.getTime() >= since;
}

export interface FanProfileView {
  profileId: string;
  accountId: string;
  nickname: string;
  avatarUrl: string | null;
  /** A foto na moderação de imagem (#1025); só o próprio torcedor vê a foto que não está `visible`. */
  avatarStatus: FanAvatarStatus | null;
  ageBand: FanAgeBand;
  ageBandDetail: FanAgeBandDetail | null;
  ageAssurance: FanAgeAssurance;
  ageAssuranceAt: Date | null;
  guardianStatus: FanGuardianStatus;
  /** Recursos que o responsável autorizou no fluxo da Galaxie (#1108); null = sem lista. */
  guardianFeatures: string[] | null;
  guardianLinked: boolean;
  ageFrozenAt: Date | null;
  /** Comprovação de idade pedida pela equipe (#1376). */
  ageProofRequestedAt: Date | null;
  country: string;
  locale: string;
  favoriteTeamId: string | null;
  favoritePersonId: string | null;
  timeZone: string | null;
  visibility: FanVisibility;
  holderAdult: FanHolderAdult;
}

/**
 * Fatos de idade do Perfil para o `age_status` e o portão (#1106). Perfil de antes do #1105 só tem a faixa larga
 * (`13_17` vale como 13); congelado vale a larga gravada, a de menor.
 */
export function profileAgeFacts(
  p: Pick<
    FanProfileView,
    'ageBand' | 'ageBandDetail' | 'ageAssurance' | 'guardianStatus' | 'guardianLinked' | 'ageFrozenAt'
  > &
    Partial<Pick<FanProfileView, 'guardianFeatures'>>,
): FanAgeFacts {
  return {
    band: p.ageFrozenAt !== null ? p.ageBand : (p.ageBandDetail ?? p.ageBand),
    assurance: p.ageAssurance,
    guardianStatus: p.guardianStatus,
    guardianLinked: p.guardianLinked,
    guardianFeatures: p.guardianFeatures ?? null,
    frozen: p.ageFrozenAt !== null,
  };
}

/**
 * Cria ou atualiza a Conta e o Perfil com o que o servidor do cliente mandou. O cliente é a fonte da faixa,
 * do país, do idioma, do Apelido e do avatar; o time do coração só muda quando vem no pedido (o torcedor também
 * muda em PATCH /v1/fans/me).
 */
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * `effects` roda na mesma transação (caso na fila e auditoria, #1105): se falhar, nada fica gravado e a nova
 * tentativa do cliente vê a mesma descida de faixa.
 */
export async function upsertFan(
  db: Database,
  input: FanUpsert,
  effects?: (tx: Tx, result: FanUpsertResult) => Promise<void>,
): Promise<FanUpsertResult> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .insert(fanAccount)
      .values({
        tenantId: input.tenantId,
        externalAccountId: input.externalAccountId,
        holderAdult: input.holderAdult,
      })
      .onConflictDoUpdate({
        target: [fanAccount.tenantId, fanAccount.externalAccountId],
        set: { holderAdult: input.holderAdult, updatedAt: sql`now()` },
      })
      .returning({ id: fanAccount.id });
    const accountId = account!.id;
    // dois pedidos do mesmo Perfil ao mesmo tempo: um de cada vez (o FOR UPDATE não trava a linha que ainda não existe)
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`fan.profile:${input.tenantId}:${accountId}:${input.externalProfileId}`}, 0))`,
    );
    // o Perfil de antes (trava a linha): descer de `18plus` congela; a congelada só volta a adulto com uma comprovação
    // de idade feita depois do congelamento (#1110), nunca só porque o token voltou a dizer `18plus`
    const [before] = await tx
      .select({
        ageBand: fanProfile.ageBand,
        ageBandDetail: fanProfile.ageBandDetail,
        ageFrozenAt: fanProfile.ageFrozenAt,
        guardianStatus: fanProfile.guardianStatus,
        guardianConsentId: fanProfile.guardianConsentId,
        guardianFeatures: fanProfile.guardianFeatures,
        guardianDailyMinutes: fanProfile.guardianDailyMinutes,
        country: fanProfile.country,
        avatarUrl: fanProfile.avatarUrl,
        avatarStatus: fanProfile.avatarStatus,
        avatarRef: fanProfile.avatarRef,
        avatarHash: fanProfile.avatarHash,
        avatarCheckedAt: fanProfile.avatarCheckedAt,
        ageAssurance: fanProfile.ageAssurance,
        ageAssuranceAt: fanProfile.ageAssuranceAt,
        ageAssuranceProvider: fanProfile.ageAssuranceProvider,
        ageProofRequestedAt: fanProfile.ageProofRequestedAt,
      })
      .from(fanProfile)
      .where(
        and(
          eq(fanProfile.tenantId, input.tenantId),
          eq(fanProfile.accountId, accountId),
          eq(fanProfile.externalProfileId, input.externalProfileId),
        ),
      )
      .for('update');
    const requested = coarseAgeBand(input.ageBand);
    const downgradedFrom = before?.ageBand === '18plus' && requested !== '18plus' ? before.ageBand : null;
    const unfrozen =
      !downgradedFrom && unfreezesWith(before?.ageFrozenAt ?? null, input.ageBand, input.ageAssurance);
    const frozen = downgradedFrom !== null || (before?.ageFrozenAt != null && !unfrozen);
    const ageBand: FanAgeBand = frozen && requested === '18plus' ? '13_17' : requested;
    // a faixa fina fica como o cliente mandou; a larga (a que libera escrever e resgatar) é que fica presa
    const ageBandDetail: FanAgeBandDetail = input.ageBand;
    const guardianDeclared =
      input.ageBand !== '18plus' &&
      input.guardian.status === 'granted' &&
      input.guardian.consentId === null &&
      !isGalaxieConsentId(before?.guardianConsentId) &&
      (before?.guardianStatus !== 'granted' || before.guardianConsentId !== null);
    // a verificação feita pela Galaxie (#1109, provedor `galaxie:…`) vale mais que o token: o adulto que ela comprovou
    // continua comprovado mesmo que o cliente mande só `self` no pedido seguinte. Descer de faixa a desfaz.
    const keepGalaxie =
      ageBand === '18plus' &&
      !frozen &&
      before?.ageAssuranceProvider?.startsWith('galaxie:') === true &&
      ASSURANCE_RANK[before.ageAssurance] >= ASSURANCE_RANK[input.ageAssurance.method];
    const assurance = keepGalaxie
      ? {
          ageAssurance: before!.ageAssurance,
          ageAssuranceAt: before!.ageAssuranceAt,
          ageAssuranceProvider: before!.ageAssuranceProvider,
        }
      : {
          ageAssurance: input.ageAssurance.method,
          ageAssuranceAt: input.ageAssurance.at,
          ageAssuranceProvider: input.ageAssurance.provider,
        };
    // a autorização dada pelo fluxo da Galaxie (#1108) tem prova aqui e vale mais que o token: o pedido seguinte do
    // cliente sem o bloco `guardian` não a desfaz. Só o `revoked` explícito do cliente desfaz (revogação, #1112). A
    // prova vale para a ficha do país em que foi dada: mudou o país, ela cai e o responsável autoriza de novo.
    const keepGalaxieGuardian =
      before?.guardianStatus === 'granted' &&
      isGalaxieConsentId(before.guardianConsentId) &&
      before.country === input.country &&
      input.guardian.status !== 'revoked';
    const guardian = keepGalaxieGuardian
      ? {
          guardianStatus: before!.guardianStatus,
          guardianConsentId: before!.guardianConsentId,
          guardianFeatures: before!.guardianFeatures,
          guardianDailyMinutes: before!.guardianDailyMinutes,
        }
      : {
          guardianStatus: input.guardian.status,
          // o cliente não usa o prefixo da Galaxie: um id `galaxie:` só nasce aqui, com a prova gravada
          guardianConsentId: isGalaxieConsentId(input.guardian.consentId) ? null : input.guardian.consentId,
          guardianFeatures: null,
          guardianDailyMinutes: null,
        };
    // menor (ou faixa congelada) não tem foto própria: o widget mostra um avatar do catálogo (#1107)
    const avatarUrl = ageBand === '18plus' ? (input.avatarUrl ?? null) : null;
    const ageFields = {
      ageBand,
      ageBandDetail,
      ...assurance,
      ...guardian,
      guardianLinked: input.guardian.linked,
      ...(downgradedFrom ? { ageFrozenAt: sql`now()` as never } : unfrozen ? { ageFrozenAt: null } : {}),
      // a comprovação pedida pela equipe chegou (#1376): o pedido fecha agora, mesmo que o token seguinte venha sem ela
      // ou que a verificação da Galaxie continue valendo no lugar dela
      ...(before?.ageProofRequestedAt && provesAgeSince(before.ageProofRequestedAt, input.ageAssurance)
        ? { ageProofRequestedAt: null }
        : {}),
    };
    // foto nova (ou de antes do #1025) fica pendente até a moderação de imagem decidir
    const avatar = planAvatar(before, avatarUrl, new Date());
    const [profile] = await tx
      .insert(fanProfile)
      .values({
        tenantId: input.tenantId,
        accountId,
        externalProfileId: input.externalProfileId,
        nickname: input.nickname,
        avatarUrl,
        ...avatar.fields,
        ...ageFields,
        country: input.country,
        locale: input.locale,
        favoriteTeamId: input.favoriteTeamId ?? null,
        favoriteTeamSince: input.favoriteTeamId ? (sql`now()` as never) : null,
        favoritePersonId: input.favoritePersonId ?? null,
        favoritePersonSince: input.favoritePersonId ? (sql`now()` as never) : null,
        timeZone: input.timeZone ?? null,
      })
      .onConflictDoUpdate({
        target: [fanProfile.tenantId, fanProfile.accountId, fanProfile.externalProfileId],
        targetWhere: sql`${fanProfile.externalProfileId} is not null`,
        set: {
          nickname: input.nickname,
          avatarUrl,
          ...avatar.fields,
          // menor volta ao padrão protetivo: aos 18 nada abre sozinho, o torcedor escolhe (#1107)
          ...(ageBand === '18plus' ? {} : { visibility: {} }),
          ...ageFields,
          country: input.country,
          locale: input.locale,
          ...(input.favoriteTeamId ? favoriteChange(input.favoriteTeamId) : {}),
          ...(input.favoritePersonId ? favoritePersonChange(input.favoritePersonId) : {}),
          ...(input.timeZone ? { timeZone: input.timeZone } : {}),
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: fanProfile.id });
    // o `revoked` do cliente sobre a autorização da Galaxie vira prova da revogação (#1112), como a do responsável
    if (
      before?.guardianStatus === 'granted' &&
      isGalaxieConsentId(before.guardianConsentId) &&
      input.guardian.status === 'revoked'
    )
      await tx
        .insert(fanGuardianRevocation)
        .values({
          tenantId: input.tenantId,
          profileId: profile!.id,
          consentId: before.guardianConsentId!.slice(GALAXIE_CONSENT_PREFIX.length),
          revokedBy: 'client',
          revokedAt: new Date(),
        })
        .onConflictDoNothing({ target: [fanGuardianRevocation.tenantId, fanGuardianRevocation.consentId] });
    // Perfil gravado antes da faixa fina (#1105) não tem de onde comparar: nada de troca inventada
    const fromDetail = before?.ageBandDetail ?? null;
    const bandChange =
      fromDetail !== null && fromDetail !== input.ageBand ? { from: fromDetail, to: input.ageBand } : null;
    const result = {
      accountId,
      profileId: profile!.id,
      ageBand,
      downgradedFrom,
      guardianDeclared,
      avatarCheck: avatar.check,
      unfrozen,
      bandChange,
    };
    if (effects) await effects(tx, result);
    return result;
  });
}

const ASSURANCE_RANK: Record<FanAgeAssurance, number> = { self: 0, estimated: 1, verified: 2 };

/** Apelido gravado do Perfil pelos ids do cliente (null se o Perfil ainda não existe ou foi excluído). */
export async function storedNickname(
  db: Database,
  tenantId: string,
  externalAccountId: string,
  externalProfileId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ nickname: fanProfile.nickname })
    .from(fanProfile)
    .innerJoin(
      fanAccount,
      and(eq(fanAccount.tenantId, fanProfile.tenantId), eq(fanAccount.id, fanProfile.accountId)),
    )
    .where(
      and(
        eq(fanProfile.tenantId, tenantId),
        eq(fanAccount.externalAccountId, externalAccountId),
        eq(fanProfile.externalProfileId, externalProfileId),
        isNull(fanProfile.deletedAt),
      ),
    );
  return row?.nickname ?? null;
}

/** Perfil ativo do token; null se foi excluído (ou nunca existiu neste tenant). */
export async function readFan(
  db: Database,
  tenantId: string,
  profileId: string,
): Promise<FanProfileView | null> {
  const [row] = await db
    .select({
      profileId: fanProfile.id,
      accountId: fanProfile.accountId,
      nickname: fanProfile.nickname,
      avatarUrl: fanProfile.avatarUrl,
      avatarStatus: fanProfile.avatarStatus,
      ageBand: fanProfile.ageBand,
      ageBandDetail: fanProfile.ageBandDetail,
      ageAssurance: fanProfile.ageAssurance,
      ageAssuranceAt: fanProfile.ageAssuranceAt,
      guardianStatus: fanProfile.guardianStatus,
      guardianFeatures: fanProfile.guardianFeatures,
      guardianLinked: fanProfile.guardianLinked,
      ageFrozenAt: fanProfile.ageFrozenAt,
      ageProofRequestedAt: fanProfile.ageProofRequestedAt,
      country: fanProfile.country,
      locale: fanProfile.locale,
      favoriteTeamId: fanProfile.favoriteTeamId,
      favoritePersonId: fanProfile.favoritePersonId,
      timeZone: fanProfile.timeZone,
      visibility: fanProfile.visibility,
      holderAdult: fanAccount.holderAdult,
    })
    .from(fanProfile)
    .innerJoin(
      fanAccount,
      and(eq(fanAccount.tenantId, fanProfile.tenantId), eq(fanAccount.id, fanProfile.accountId)),
    )
    .where(and(eq(fanProfile.tenantId, tenantId), eq(fanProfile.id, profileId), isNull(fanProfile.deletedAt)))
    .limit(1);
  if (!row || row.nickname === null) return null;
  return { ...row, nickname: row.nickname };
}

/** Perfil ativo pelos ids do sistema do cliente (rotas do servidor, chave secreta); null se não existe. */
export async function findFanByExternal(
  db: Database,
  input: { tenantId: string; externalAccountId: string; externalProfileId: string },
): Promise<{ profileId: string; country: string; ageBand: string } | null> {
  const [row] = await db
    .select({ profileId: fanProfile.id, country: fanProfile.country, ageBand: fanProfile.ageBand })
    .from(fanProfile)
    .innerJoin(
      fanAccount,
      and(eq(fanAccount.tenantId, fanProfile.tenantId), eq(fanAccount.id, fanProfile.accountId)),
    )
    .where(
      and(
        eq(fanProfile.tenantId, input.tenantId),
        eq(fanAccount.externalAccountId, input.externalAccountId),
        eq(fanProfile.externalProfileId, input.externalProfileId),
        isNull(fanProfile.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Troca do time do coração: a data muda só quando o time muda (reenviar o mesmo time não mexe) e o time anterior fica
 * guardado com a data dele, para a varredura de momentos que roda depois do jogo usar o time que valia no início (#1277).
 * Tirar o time também é troca. Todas as expressões leem a linha de antes do UPDATE.
 */
const favoriteChange = (teamId: string | null) => {
  const changed = sql`${fanProfile.favoriteTeamId} is distinct from ${teamId}::uuid`;
  return {
    favoriteTeamId: teamId,
    favoriteTeamSince: sql`case when ${changed} then now() else ${fanProfile.favoriteTeamSince} end` as never,
    favoriteTeamPrevId: sql`case when ${changed} then ${fanProfile.favoriteTeamId}
                                 else ${fanProfile.favoriteTeamPrevId} end` as never,
    favoriteTeamPrevSince: sql`case when ${changed} then ${fanProfile.favoriteTeamSince}
                                    else ${fanProfile.favoriteTeamPrevSince} end` as never,
  };
};

/**
 * Troca do piloto ou lutador do coração (#1286): a data muda só quando a pessoa muda, e quem escolhe depois do início
 * da corrida ou da luta não conta por ela naquele evento. Sem a pessoa anterior: a varredura não volta atrás nela.
 */
const favoritePersonChange = (personId: string | null) => {
  const changed = sql`${fanProfile.favoritePersonId} is distinct from ${personId}::uuid`;
  return {
    favoritePersonId: personId,
    favoritePersonSince:
      sql`case when ${changed} then now() else ${fanProfile.favoritePersonSince} end` as never,
  };
};

/** O torcedor muda a visibilidade campo a campo, o time e o piloto ou lutador do coração e o fuso. */
export async function patchFan(
  db: Database,
  tenantId: string,
  profileId: string,
  patch: {
    favoriteTeamId?: string | null | undefined;
    favoritePersonId?: string | null | undefined;
    timeZone?: string | null | undefined;
    visibility?: { [K in keyof FanVisibility]?: FanVisibility[K] | undefined } | undefined;
  },
  /** Só grava se o Perfil ainda for adulto e não congelado (abrir a visibilidade, #1107), na mesma instrução. */
  opts: { adultOnly?: boolean } = {},
): Promise<boolean> {
  const set: Partial<typeof fanProfile.$inferInsert> = {};
  if (patch.favoriteTeamId !== undefined) {
    Object.assign(set, favoriteChange(patch.favoriteTeamId));
  }
  if (patch.favoritePersonId !== undefined) Object.assign(set, favoritePersonChange(patch.favoritePersonId));
  if (patch.timeZone !== undefined) set.timeZone = patch.timeZone;
  const visibility = Object.fromEntries(
    Object.entries(patch.visibility ?? {}).filter(([, v]) => v !== undefined),
  );
  if (Object.keys(visibility).length) {
    // mescla com o que já estava: mandar só `avatar` não apaga a escolha dos outros campos
    set.visibility = sql`${fanProfile.visibility} || ${JSON.stringify(visibility)}::jsonb` as never;
  }
  const rows = await db
    .update(fanProfile)
    .set({ ...set, updatedAt: sql`now()` as never })
    .where(
      and(
        eq(fanProfile.tenantId, tenantId),
        eq(fanProfile.id, profileId),
        isNull(fanProfile.deletedAt),
        ...(opts.adultOnly ? [eq(fanProfile.ageBand, '18plus'), isNull(fanProfile.ageFrozenAt)] : []),
      ),
    )
    .returning({ id: fanProfile.id });
  return rows.length > 0;
}

/**
 * Exclusão pedida pelo cliente: anonimiza o Perfil (some o id do cliente, o Apelido, o avatar e o time do
 * coração; a linha fica para o que o Perfil escreveu continuar apontando para "torcedor excluído") e grava o
 * registro para repetir depois de um restore. Repetir a chamada não faz nada. Devolve o Perfil excluído agora.
 *
 * A carteira de pontos (#938) sai junto; da moderação (#953) sai o conteúdo do torcedor e os bloqueios, e as decisões
 * ficam sem o conteúdo até o relógio da ficha do país. Os módulos que guardam conteúdo do torcedor (chat, comunidades, palpites,
 * conquistas) entram aqui quando
 * chegarem, na mesma transação, e o tópico `fan.profile.deleted` sai pelo outbox (#1023).
 */
export async function eraseFan(
  db: Database,
  input: { tenantId: string; externalAccountId: string; externalProfileId: string; requestedBy: string },
): Promise<{ profileId: string; accountId: string } | null> {
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ profileId: fanProfile.id, accountId: fanProfile.accountId })
      .from(fanProfile)
      .innerJoin(
        fanAccount,
        and(eq(fanAccount.tenantId, fanProfile.tenantId), eq(fanAccount.id, fanProfile.accountId)),
      )
      .where(
        and(
          eq(fanProfile.tenantId, input.tenantId),
          eq(fanAccount.externalAccountId, input.externalAccountId),
          eq(fanProfile.externalProfileId, input.externalProfileId),
          isNull(fanProfile.deletedAt),
        ),
      )
      .for('update')
      .limit(1);
    if (!target) return null;
    await tx
      .update(fanProfile)
      .set({
        externalProfileId: null,
        nickname: null,
        avatarUrl: null,
        avatarStatus: null,
        avatarRef: null,
        avatarHash: null,
        avatarCheckedAt: null,
        favoriteTeamId: null,
        favoriteTeamSince: null,
        favoriteTeamPrevId: null,
        favoriteTeamPrevSince: null,
        favoritePersonId: null,
        favoritePersonSince: null,
        timeZone: null,
        visibility: {},
        ageAssuranceProvider: null,
        guardianConsentId: null,
        guardianFeatures: null,
        guardianDailyMinutes: null,
        deletedAt: sql`now()` as never,
        updatedAt: sql`now()` as never,
      })
      .where(and(eq(fanProfile.tenantId, input.tenantId), eq(fanProfile.id, target.profileId)));
    // a carteira e o extrato saem junto (o extrato cai em cascata): Perfil excluído não fica no Ranking
    await tx
      .delete(fanWallet)
      .where(and(eq(fanWallet.tenantId, input.tenantId), eq(fanWallet.profileId, target.profileId)));
    await tx
      .delete(fanPointsRevokedEvent)
      .where(
        and(
          eq(fanPointsRevokedEvent.tenantId, input.tenantId),
          eq(fanPointsRevokedEvent.profileId, target.profileId),
        ),
      );
    // presença ao vivo (#906): as janelas saem junto
    await erasePresence(tx, input.tenantId, target.profileId);
    await eraseModerationContent(tx, input.tenantId, target.profileId);
    // Gamificação (#905): Palpites, Ranking, progresso, Degraus e Cartas saem; a auditoria fica sem ligar a ninguém
    await eraseGame(tx, input.tenantId, target.profileId);
    await tx.insert(fanErasureLog).values({
      tenantId: input.tenantId,
      profileId: target.profileId,
      accountId: target.accountId,
      requestedBy: input.requestedBy,
    });
    return target;
  });
}
