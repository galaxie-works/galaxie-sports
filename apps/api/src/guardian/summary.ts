/**
 * Resumo da atividade do adolescente para o painel do responsável (#1111). Só números: nunca o texto das mensagens,
 * quem denunciou nem o conteúdo dos casos. Silêncio oculto não entra (revelaria a punição ao próprio adolescente pelo
 * responsável). Cada consulta usa um índice que começa por tenant e Perfil (ou tenant, país do programa e Perfil).
 */
import {
  fanWallet,
  gamePrediction,
  gameStepGrant,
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
  /** Denúncias que o adolescente fez nos últimos 30 dias. */
  reportsMade30d: number;
  /** Punições visíveis valendo agora (silêncio oculto não conta). */
  activeSanctions: number;
}

export async function guardianSummary(
  db: Database,
  tenantId: string,
  profileId: string,
  now: Date,
): Promise<GuardianSummary> {
  const wallets = await db
    .select({ country: fanWallet.programCountry, points: fanWallet.points })
    .from(fanWallet)
    .where(and(eq(fanWallet.tenantId, tenantId), eq(fanWallet.profileId, profileId)));
  const countries = wallets.map((w) => w.country);
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const monthAgo = new Date(now.getTime() - 30 * DAY_MS);
  const [achievements, predictions, reports, sanctions] = await Promise.all([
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
          eq(moderationSanction.profileId, profileId),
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
    reportsMade30d: reports[0]?.n ?? 0,
    activeSanctions: sanctions[0]?.n ?? 0,
  };
}
