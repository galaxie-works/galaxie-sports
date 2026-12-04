/**
 * Resumo da atividade do adolescente para o painel do responsável (#1111). Só números: nunca o texto das mensagens,
 * nem quem denunciou, nem o conteúdo dos casos. As denúncias entram como contagem, recebidas e feitas: o responsável fica a par
 * de tudo (decisão do Wagner, 04/12/2026). Silêncio oculto não entra (revelaria a punição ao próprio adolescente pelo
 * responsável). Cada consulta usa um índice que começa por tenant e Perfil (ou tenant, país do programa e Perfil).
 */
import {
  fanProfile,
  fanWallet,
  gamePrediction,
  gameProgram,
  gameStepGrant,
  moderationCase,
  moderationReport,
  moderationSanction,
  type Database,
} from '@galaxie/db';
import { and, count, eq, gt, gte, inArray, isNull, lte, or } from 'drizzle-orm';

const DAY_MS = 86_400_000;

export interface GuardianSummary {
  /** Pontos somados em todos os programas (país) do cliente. */
  points: number;
  /** Degraus de Conquista ganhos. */
  achievements: number;
  /** Palpites feitos nos últimos 7 dias. */
  predictions7d: number;
  /** Denúncias que outros torcedores fizeram contra ele (o Perfil ou o que ele escreveu) nos últimos 30 dias. */
  reportsReceived30d: number;
  /** Denúncias que ele fez nos últimos 30 dias. */
  reportsMade30d: number;
  /** Punições visíveis valendo agora, também as estendidas à Conta (silêncio oculto não conta). */
  activeSanctions: number;
}

export async function guardianSummary(
  db: Database,
  tenantId: string,
  profileId: string,
  now: Date,
): Promise<GuardianSummary> {
  const [wallets, programs, [owner]] = await Promise.all([
    db
      .select({ points: fanWallet.points })
      .from(fanWallet)
      .where(and(eq(fanWallet.tenantId, tenantId), eq(fanWallet.profileId, profileId))),
    // os países dos programas do cliente (tabela pequena): a carteira só nasce no primeiro crédito, e o Palpite ainda
    // sem pontos também conta; filtrar pelo país usa os índices que começam por (tenant, país, Perfil)
    db
      .select({ country: gameProgram.programCountry })
      .from(gameProgram)
      .where(eq(gameProgram.tenantId, tenantId)),
    db
      .select({ accountId: fanProfile.accountId })
      .from(fanProfile)
      .where(and(eq(fanProfile.tenantId, tenantId), eq(fanProfile.id, profileId)))
      .limit(1),
  ]);
  const countries = programs.map((p) => p.country);
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const monthAgo = new Date(now.getTime() - 30 * DAY_MS);
  const [achievements, predictions, received, made, sanctions] = await Promise.all([
    countries.length === 0
      ? [{ n: 0 }]
      : db
          .select({ n: count() })
          .from(gameStepGrant)
          .where(
            and(
              eq(gameStepGrant.tenantId, tenantId),
              inArray(gameStepGrant.programCountry, countries),
              eq(gameStepGrant.profileId, profileId),
            ),
          ),
    countries.length === 0
      ? [{ n: 0 }]
      : db
          .select({ n: count() })
          .from(gamePrediction)
          .where(
            and(
              eq(gamePrediction.tenantId, tenantId),
              inArray(gamePrediction.programCountry, countries),
              eq(gamePrediction.profileId, profileId),
              gte(gamePrediction.createdAt, weekAgo),
            ),
          ),
    db
      .select({ n: count() })
      .from(moderationReport)
      .innerJoin(
        moderationCase,
        and(
          eq(moderationCase.tenantId, moderationReport.tenantId),
          eq(moderationCase.id, moderationReport.caseId),
        ),
      )
      .where(
        and(
          eq(moderationCase.tenantId, tenantId),
          eq(moderationCase.targetProfileId, profileId),
          gte(moderationReport.createdAt, monthAgo),
        ),
      ),
    db
      .select({ n: count() })
      .from(moderationReport)
      .where(
        and(
          eq(moderationReport.tenantId, tenantId),
          eq(moderationReport.reporterProfileId, profileId),
          gte(moderationReport.createdAt, monthAgo),
        ),
      ),
    db
      .select({ n: count() })
      .from(moderationSanction)
      .where(
        and(
          eq(moderationSanction.tenantId, tenantId),
          // como activeSanctions: a punição estendida à Conta vale para todos os Perfis dela
          owner
            ? or(
                eq(moderationSanction.profileId, profileId),
                eq(moderationSanction.accountId, owner.accountId),
              )
            : eq(moderationSanction.profileId, profileId),
          eq(moderationSanction.hidden, false),
          isNull(moderationSanction.revokedAt),
          lte(moderationSanction.startsAt, now),
          or(isNull(moderationSanction.endsAt), gt(moderationSanction.endsAt, now)),
        ),
      ),
  ]);
  return {
    points: wallets.reduce((total, w) => total + w.points, 0),
    achievements: achievements[0]?.n ?? 0,
    predictions7d: predictions[0]?.n ?? 0,
    reportsReceived30d: received[0]?.n ?? 0,
    reportsMade30d: made[0]?.n ?? 0,
    activeSanctions: sanctions[0]?.n ?? 0,
  };
}
