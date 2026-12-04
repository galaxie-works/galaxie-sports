/**
 * Moderação do torcedor (#953, B8, docs/05 §9), com o token `gft_`:
 *
 * - `POST /v1/moderation/reports`: denúncia, que entra na fila única do cliente;
 * - `GET /v1/fans/me/blocks`, `PUT` e `DELETE /v1/fans/me/blocks/{perfil}`: bloqueio entre torcedores;
 * - `GET /v1/fans/me/sanctions`: punições do Perfil (o Silêncio oculto não aparece);
 * - `POST /v1/fans/me/sanctions/{punição}/appeals`: apelação.
 *
 * As regras (gravidade, quando ocultar, para onde vai a apelação, os relógios da ficha do país) vêm de
 * `@galaxie/engage`; a gravação, de `@galaxie/db`. A fila em si é lida e decidida pelo painel do cliente.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  FanAppealBody,
  FanBlockParams,
  FanSanctionParams,
  ModerationReportBody,
  type FanAppealResponse,
  type FanBlocks,
  type FanSanctions,
  type ModerationReportResponse,
} from '@galaxie/contracts';
import {
  auditFanEvent,
  ageProofCutoff,
  dropAgeProofOfMinor,
  dueAgeProofs,
  appealJudges,
  appealsForSanctions,
  blockFan,
  countryPolicy,
  fanProfile,
  fileAppeal,
  fileReport,
  freezeAgeByDecision,
  listBlocks,
  memberStanding,
  moderationSanction,
  readAppeal,
  CONTENT_MODULE,
  resolveReportTarget,
  sanctionsForFan,
  tenantCountry,
  tenantMember,
  tenantRolePermission,
  unblockFan,
  type Database,
  type ModerationClocks,
} from '@galaxie/db';
import {
  AGE_ADULT,
  APPEAL_DUE_DEFAULT_H,
  REASON_SEVERITY,
  REPORTS_PER_HOUR,
  appealRoute,
  caseSeverity,
  hideThreshold,
  isTenantRole,
  normalizeOverrides,
  resolvePolicy,
  retentionDeadlines,
  roleAllows,
  sanctionActive,
  shouldHide,
  type CountryPolicy,
  type PolicyHardening,
  type ReportReason,
  type RoleOverrides,
} from '@galaxie/engage';
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { problems } from '../errors.js';
import { parseInput } from '../util.js';
import type { FanAgeGate } from './age-gate.js';
import { readFan } from './fans.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ModerationRoutesDeps {
  db: Database | undefined;
  now?: (() => Date) | undefined;
  /** Portão de idade: o texto livre da denúncia e da apelação é escrita, só para quem escreve (#1106). */
  gate?: FanAgeGate | null;
  /** Denúncia de mensagem do chat vai também à Cosmos da sala (#981), quando o cliente a ligou. */
  onChatReport?: ((input: { tenantId: string; messageId: string }) => Promise<void>) | undefined;
  /** Post ou comentário de Comunidade denunciado: a Cosmos das Comunidades olha também (#1665). */
  onCommunityReport?:
    ((input: { tenantId: string; kind: 'post' | 'comment'; contentId: string }) => Promise<void>) | undefined;
}

/** Ficha que vale para o torcedor do cliente (com o que o cliente endureceu); null se não há ficha que sirva. */
export async function policyForFan(
  db: Database,
  tenantId: string,
  fanCountry: string,
): Promise<CountryPolicy | null> {
  const [policies, countries] = await Promise.all([
    db.select({ country: countryPolicy.country, policy: countryPolicy.policy }).from(countryPolicy),
    db
      .select({
        country: tenantCountry.country,
        primary: tenantCountry.isPrimary,
        hardening: tenantCountry.hardening,
      })
      .from(tenantCountry)
      .where(eq(tenantCountry.tenantId, tenantId)),
  ]);
  const resolved = resolvePolicy(
    fanCountry,
    new Map(policies.map((p) => [p.country, p.policy as unknown as CountryPolicy])),
    countries.map((c) => ({
      country: c.country,
      primary: c.primary,
      hardening: (c.hardening as PolicyHardening | null) ?? null,
    })),
  );
  return resolved?.policy ?? null;
}

/** Relógios da ficha que vale para o torcedor; sem ficha, recusa (o módulo não guarda o que não sabe apagar). */
export function clocksFrom(policy: CountryPolicy, at: Date): ModerationClocks {
  const d = retentionDeadlines(policy, at.getTime());
  return { contentPurgeAt: new Date(d.contentPurgeAt), decisionPurgeAt: new Date(d.decisionPurgeAt) };
}

export async function clocksFor(
  db: Database,
  tenantId: string,
  fanCountry: string,
  at: Date,
): Promise<ModerationClocks> {
  const policy = await policyForFan(db, tenantId, fanCountry);
  if (!policy) throw problems.degraded('Country rules sheet not configured for this client.');
  return clocksFrom(policy, at);
}

/**
 * Alguém da equipe do cliente (pessoa do console, com convite aceito), fora quem aplicou e quem julgou a primeira
 * etapa, pode julgar a segunda apelação?
 */
async function teamCanJudgeSecond(
  db: Database,
  tenantId: string,
  exclude: readonly string[],
): Promise<boolean> {
  const [members, perms] = await Promise.all([
    db
      .select({ role: tenantMember.role, userId: tenantMember.userId })
      .from(tenantMember)
      .where(
        and(
          eq(tenantMember.tenantId, tenantId),
          isNotNull(tenantMember.userId),
          isNotNull(tenantMember.acceptedAt),
        ),
      ),
    db
      .select({
        role: tenantRolePermission.role,
        action: tenantRolePermission.action,
        allowed: tenantRolePermission.allowed,
      })
      .from(tenantRolePermission)
      .where(eq(tenantRolePermission.tenantId, tenantId)),
  ]);
  const raw: RoleOverrides = {};
  for (const p of perms) {
    if (!isTenantRole(p.role)) continue;
    (raw[p.role] ??= {})[p.action as keyof NonNullable<RoleOverrides[typeof p.role]>] = p.allowed;
  }
  const overrides = normalizeOverrides(raw);
  // quem aplicou a punição ou julgou a primeira etapa não julga a segunda
  return members.some(
    (m) =>
      !exclude.includes(`user:${m.userId}`) &&
      isTenantRole(m.role) &&
      roleAllows(m.role, 'moderation.appeal.second', overrides),
  );
}

/**
 * Congela quem não comprovou a idade no prazo depois do pedido da equipe (#1376) e deixa na auditoria, na mesma
 * transação por Perfil. Sem a ficha do país não há como auditar: o pedido fica aberto e volta na próxima varredura,
 * como o moderador, que também não decide sem ela. Exportada para os testes chamarem sem esperar o relógio.
 */
export async function settleAgeProofTimeouts(
  db: Database,
  at: Date,
  gate: FanAgeGate | null,
  log?: { warn: (obj: object, msg: string) => void },
  page = 200,
): Promise<{ frozen: number; dropped: number; skipped: number }> {
  let frozen = 0;
  let dropped = 0;
  let skipped = 0;
  // em páginas: o país sem ficha fica aberto e não pode tapar a vez dos pedidos depois dele (de outros clientes)
  let after: { requestedAt: Date; profileId: string } | undefined;
  for (let n = 0; n < 50; n++) {
    const due = await dueAgeProofs(db, at, page, after);
    for (const f of due) {
      const r = await settleOne(f);
      if (r === 'frozen') frozen++;
      else if (r === 'dropped') dropped++;
      else if (r === 'skipped') skipped++;
    }
    if (due.length < page) break;
    after = due[due.length - 1];
  }
  return { frozen, dropped, skipped };

  async function settleOne(f: { tenantId: string; profileId: string; country: string }) {
    const policy = await policyForFan(db, f.tenantId, f.country);
    if (!policy) {
      log?.warn(
        { tenantId: f.tenantId, country: f.country },
        'denúncia de idade: país sem ficha, prazo não fecha',
      );
      return 'skipped' as const;
    }
    const outcome = await db.transaction(async (tx) => {
      const ok = await freezeAgeByDecision(tx, {
        tenantId: f.tenantId,
        profileId: f.profileId,
        now: at,
        requestedBefore: ageProofCutoff(at),
      });
      if (!ok) return (await dropAgeProofOfMinor(tx, { ...f, now: at })) ? 'dropped' : 'none';
      await auditFanEvent(tx, {
        tenantId: f.tenantId,
        actor: { id: 'galaxie:age-proof', kind: 'system' },
        action: 'age.frozen',
        clocks: clocksFrom(policy, at),
        subjectProfileId: f.profileId,
        reason: 'age.proof_missing',
      });
      return 'frozen';
    });
    if (outcome === 'frozen') gate?.invalidate(f.tenantId, f.profileId);
    return outcome;
  }
}

export async function moderationRoutes(app: FastifyInstance, deps: ModerationRoutesDeps): Promise<void> {
  const db = () => {
    if (!deps.db) throw problems.degraded('Database not configured.');
    return deps.db;
  };
  const now = () => deps.now?.() ?? new Date();

  // pedidos de comprovação de idade vencidos (#1376): quem não comprovou em 7 dias congela, de hora em hora
  if (deps.db) {
    const database = deps.db;
    const timer = setInterval(() => {
      settleAgeProofTimeouts(database, new Date(), deps.gate ?? null, app.log).catch((err: unknown) =>
        app.log.warn({ err }, 'denúncia de idade: varredura dos prazos falhou'),
      );
    }, 3_600_000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  /** Torcedor do token, com Perfil ativo (a idade, o portão já conferiu no hook do token, #1106). */
  async function activeFan(request: FastifyRequest) {
    const fan = request.fan!;
    const profile = await readFan(db(), fan.tenantId, fan.profileId);
    if (!profile) throw problems.invalidFanToken('Profile deleted.');
    return { fan, profile };
  }

  /**
   * Denunciar e apelar valem para todo Perfil que participa (`safety`), mas o texto livre que vai junto é escrita:
   * quem o portão não deixa escrever manda sem o texto.
   */
  async function freeText(request: FastifyRequest, field: string, text: string | undefined) {
    if (!text) return;
    if (!deps.gate) throw problems.degraded('Database not configured.');
    const r = await deps.gate.check(request.fan!, 'write');
    if (!r.allowed && r.reason !== 'ok')
      throw problems.fanAgeRestricted(
        `Free text is only for those who can write (${AGE_ADULT}+). Send it without \`${field}\`.`,
        r.next ? { reason: r.reason, next: r.next } : { reason: r.reason },
      );
  }

  /** O Perfil existe e é do mesmo cliente (e não foi excluído)? */
  async function profileExists(tenantId: string, profileId: string) {
    const [row] = await db()
      .select({ id: fanProfile.id })
      .from(fanProfile)
      .where(
        and(eq(fanProfile.tenantId, tenantId), eq(fanProfile.id, profileId), isNull(fanProfile.deletedAt)),
      );
    return row !== undefined;
  }

  app.post('/v1/moderation/reports', { config: { fan: true, age: 'safety' } }, async (request, reply) => {
    const { fan, profile } = await activeFan(request);
    const body = parseInput(ModerationReportBody, request.body);
    await freeText(request, 'note', body.note);
    // denúncia de Perfil: o alvo é o próprio Perfil, que tem de existir no mesmo cliente
    // o id do Perfil vai em minúsculas: o mesmo Perfil não vira dois casos
    const targetId =
      body.targetType === 'profile' || CONTENT_MODULE[body.targetType]
        ? body.targetId.toLowerCase()
        : body.targetId;
    const targetProfileId =
      body.targetType === 'profile' ? targetId : (body.targetProfileId?.toLowerCase() ?? null);
    // idade (#1376): a denúncia é sobre o Perfil, nunca sobre uma mensagem; nada muda até o moderador decidir
    if (body.reason === 'underage' && body.targetType !== 'profile')
      throw problems.invalidParams([{ path: 'targetType', message: 'underage: report the Profile' }]);
    if (body.targetType === 'profile' && !UUID.test(body.targetId))
      throw problems.invalidParams([{ path: 'targetId', message: 'Profile: use the profile_id' }]);
    // mensagem, post ou comentário (#1817): o alvo vem do módulo dono, não do torcedor; autor, sala e Comunidade reais.
    // O módulo é o do alvo: com outro, a denúncia cairia no mesmo caso sem passar por esta conferência
    const contentModule = CONTENT_MODULE[body.targetType];
    if (contentModule && body.module !== contentModule)
      throw problems.invalidParams([{ path: 'module', message: `${body.targetType}: use ${contentModule}` }]);
    const found = await resolveReportTarget(db(), {
      tenantId: fan.tenantId,
      targetType: body.targetType,
      targetId,
    });
    if (found === null) throw problems.notFound('Content');
    // o próprio autor recebe o 409 de sempre, visto ou não: o 404 não pode contar que ele está em silêncio invisível
    const ownContent = found?.profileId != null && found.profileId === fan.profileId;
    if (found && !ownContent) {
      if (!found.seen) throw problems.notFound('Content');
      // Comunidade: só o membro vê o Feed, então só ele denuncia
      if (
        found.community &&
        !(await memberStanding(db(), fan.tenantId, found.community, fan.profileId)).member
      )
        throw problems.notFound('Content');
    }
    if (!found && targetProfileId && !(await profileExists(fan.tenantId, targetProfileId)))
      throw problems.notFound('Profile');
    const author = found ? found.profileId : targetProfileId;
    const at = now();
    const clocks = await clocksFor(db(), fan.tenantId, profile.country, at);
    const res = await fileReport(db(), {
      tenantId: fan.tenantId,
      targetType: body.targetType,
      targetId,
      targetProfileId: author,
      module: body.module,
      room: found ? found.room : (body.room ?? null),
      community: found ? found.community : (body.community ?? null),
      reporterProfileId: fan.profileId,
      reason: body.reason,
      note: body.note ?? null,
      // o texto denunciado vem do módulo (chat, mural), nunca do torcedor que denuncia
      content: null,
      clocks,
      rules: {
        perHour: REPORTS_PER_HOUR,
        hideAt: hideThreshold(null),
        hides: shouldHide(body.targetType, Number.MAX_SAFE_INTEGER, 1),
        severity: (reasons, reports) => caseSeverity(reasons as ReportReason[], reports),
      },
      now: at,
    });
    if (!res.ok) {
      if (res.reason === 'rate_limited') throw problems.rateLimited(3600);
      throw problems.conflict('You cannot report your own content.');
    }
    // mensagem do chat denunciada: a Cosmos da sala olha também (a fila já tem o caso); nunca atrasa a resposta
    if (deps.onChatReport && body.module === 'chat' && body.targetType === 'message' && !res.duplicate)
      void deps
        .onChatReport({ tenantId: fan.tenantId, messageId: targetId })
        .catch((err: unknown) => request.log.warn({ err }, 'chat: denúncia não foi à Cosmos'));
    if (
      deps.onCommunityReport &&
      body.module === 'communities' &&
      (body.targetType === 'post' || body.targetType === 'comment') &&
      !res.duplicate
    )
      void deps
        .onCommunityReport({ tenantId: fan.tenantId, kind: body.targetType, contentId: targetId })
        .catch((err: unknown) => request.log.warn({ err }, 'comunidades: denúncia não foi à Cosmos'));
    reply.header('cache-control', 'no-store');
    const out: ModerationReportResponse = {
      data: { case_id: res.caseId, hidden: res.hidden, duplicate: res.duplicate },
    };
    return reply.code(201).send(out);
  });

  app.get('/v1/fans/me/blocks', { config: { fan: true, age: 'safety' } }, async (request, reply) => {
    const { fan } = await activeFan(request);
    const rows = await listBlocks(db(), fan.tenantId, fan.profileId);
    reply.header('cache-control', 'no-store');
    const out: FanBlocks = {
      data: rows.map((r) => ({ profile_id: r.profileId, created_at: r.createdAt.toISOString() })),
    };
    return out;
  });

  app.put(
    '/v1/fans/me/blocks/:profileId',
    { config: { fan: true, age: 'safety' } },
    async (request, reply) => {
      const { fan } = await activeFan(request);
      const { profileId } = parseInput(FanBlockParams, request.params);
      if (profileId === fan.profileId) throw problems.conflict('You cannot block your own Profile.');
      if (!(await profileExists(fan.tenantId, profileId))) throw problems.notFound('Profile');
      await blockFan(db(), {
        tenantId: fan.tenantId,
        blockerProfileId: fan.profileId,
        blockedProfileId: profileId,
      });
      return reply.code(204).send();
    },
  );

  app.delete(
    '/v1/fans/me/blocks/:profileId',
    { config: { fan: true, age: 'safety' } },
    async (request, reply) => {
      const { fan } = await activeFan(request);
      const { profileId } = parseInput(FanBlockParams, request.params);
      await unblockFan(db(), {
        tenantId: fan.tenantId,
        blockerProfileId: fan.profileId,
        blockedProfileId: profileId,
      });
      return reply.code(204).send();
    },
  );

  app.get('/v1/fans/me/sanctions', { config: { fan: true, age: 'safety' } }, async (request, reply) => {
    const { fan } = await activeFan(request);
    const rows = await sanctionsForFan(db(), {
      tenantId: fan.tenantId,
      profileId: fan.profileId,
      accountId: fan.accountId,
    });
    const at = now().getTime();
    const appeals = await appealsForSanctions(
      db(),
      fan.tenantId,
      rows.map((s) => s.id),
    );
    reply.header('cache-control', 'no-store');
    const out: FanSanctions = {
      data: rows.map((s) => ({
        id: s.id,
        level: s.level as FanSanctions['data'][number]['level'],
        scope: s.scope as FanSanctions['data'][number]['scope'],
        scope_id: s.scopeId,
        reason: s.reason,
        starts_at: s.startsAt.toISOString(),
        ends_at: s.endsAt?.toISOString() ?? null,
        revoked_at: s.revokedAt?.toISOString() ?? null,
        active: sanctionActive(
          { endsAt: s.endsAt?.getTime() ?? null, revokedAt: s.revokedAt?.getTime() ?? null },
          at,
        ),
        appeals: appeals
          .filter((a) => a.sanctionId === s.id)
          .map((a) => ({
            id: a.id,
            stage: a.stage,
            status: a.status as 'pending' | 'upheld' | 'overturned',
            due_at: a.dueAt.toISOString(),
          })),
      })),
    };
    return out;
  });

  app.post(
    '/v1/fans/me/sanctions/:sanctionId/appeals',
    { config: { fan: true, age: 'safety' } },
    async (request, reply) => {
      const { fan, profile } = await activeFan(request);
      const { sanctionId } = parseInput(FanSanctionParams, request.params);
      const body = parseInput(FanAppealBody, request.body ?? {});
      await freeText(request, 'statement', body.statement);
      // a punição tem de ser do torcedor e visível para ele (o Silêncio oculto responde 404, como se não existisse)
      const [owned] = await db()
        .select({ decidedBy: moderationSanction.decidedBy })
        .from(moderationSanction)
        .where(
          and(
            eq(moderationSanction.tenantId, fan.tenantId),
            eq(moderationSanction.id, sanctionId),
            or(
              eq(moderationSanction.profileId, fan.profileId),
              eq(moderationSanction.accountId, fan.accountId),
            ),
            eq(moderationSanction.hidden, false),
          ),
        );
      if (!owned) throw problems.notFound('Sanction');
      const judges = await appealJudges(db(), fan.tenantId, sanctionId);
      const last = judges.at(-1);
      if (last?.status === 'pending')
        throw problems.conflict('An appeal for this sanction is already pending.');
      const stage = last ? 2 : 1;
      if (stage === 2 && (last!.stage !== 1 || last!.status !== 'upheld'))
        throw problems.conflict('This sanction does not accept another appeal.');
      const route = appealRoute(stage, {
        firstDecidedBy: last?.decidedByKind === 'cosmos' ? 'cosmos' : 'person',
        teamCanJudge:
          stage === 2
            ? await teamCanJudgeSecond(db(), fan.tenantId, [owned.decidedBy, last?.decidedBy ?? ''])
            : true,
      });
      if (!route)
        throw problems.conflict('A second appeal only exists when the first answer came from Cosmos.');
      const at = now();
      const dueAt = new Date(at.getTime() + APPEAL_DUE_DEFAULT_H * 3600_000);
      const res = await fileAppeal(db(), {
        tenantId: fan.tenantId,
        profileId: fan.profileId,
        accountId: fan.accountId,
        sanctionId,
        stage,
        route: route.to,
        statement: body.statement ?? null,
        dueAt,
        clocks: await clocksFor(db(), fan.tenantId, profile.country, at),
        severity: REASON_SEVERITY.other,
        now: at,
      });
      if (!res.ok) {
        if (res.reason === 'already') throw problems.conflict('This appeal step was already requested.');
        if (res.reason === 'closed') throw problems.conflict('The sanction was already revoked.');
        throw problems.notFound('Sanction');
      }
      const appeal = await readAppeal(db(), fan.tenantId, res.appealId);
      reply.header('cache-control', 'no-store');
      const out: FanAppealResponse = {
        data: {
          appeal_id: res.appealId,
          stage,
          route: res.route,
          due_at: (appeal?.dueAt ?? dueAt).toISOString(),
        },
      };
      return reply.code(201).send(out);
    },
  );
}
