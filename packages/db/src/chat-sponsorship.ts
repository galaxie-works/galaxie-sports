/**
 * Patrocínio do Chat ao vivo (#985): qual patrocínio vale numa sala. O patrocinador vem do cadastro único do cliente
 * (#1021); aqui só o lugar (sala, competição ou o cliente inteiro), o período, a mensagem fixada e a cor da marca.
 * Quem vê a peça (idade, país, bebida) é `sponsorVisible`, conferido por quem chama, torcedor a torcedor.
 */
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { chatSponsorship, type ChatSponsorshipScope } from './schema/chat.js';
import { event } from './schema/core.js';
import { sponsor } from './schema/engage.js';

export interface ChatSponsorshipCandidate {
  sponsorshipId: string;
  scope: ChatSponsorshipScope;
  pinnedText: string | null;
  brandColor: string | null;
  sponsor: {
    id: string;
    name: string;
    category: string;
    linkUrl: string | null;
    logoLightUrl: string | null;
    logoDarkUrl: string | null;
    countries: string[];
    startsAt: Date | null;
    endsAt: Date | null;
  };
}

/**
 * Patrocínios em vigor na sala do jogo, do mais específico ao mais geral (sala, competição, cliente) e, no mesmo
 * nível, o mais novo primeiro. Patrocinador arquivado fica de fora; o período do patrocinador e o país são de
 * `sponsorVisible`. Quem chama mostra o primeiro que o torcedor pode ver.
 */
export async function chatSponsorshipCandidates(
  db: Database,
  tenantId: string,
  eventId: string,
  at: Date,
): Promise<ChatSponsorshipCandidate[]> {
  const [ev] = await db
    .select({ competitionId: event.competitionId })
    .from(event)
    .where(eq(event.id, eventId))
    .limit(1);
  const competitionId = ev?.competitionId ?? null;
  const rank = sql<number>`case ${chatSponsorship.scope} when 'room' then 0 when 'competition' then 1 else 2 end`;
  const rows = await db
    .select({
      sponsorshipId: chatSponsorship.id,
      scope: chatSponsorship.scope,
      pinnedText: chatSponsorship.pinnedText,
      brandColor: chatSponsorship.brandColor,
      sponsorId: sponsor.id,
      name: sponsor.name,
      category: sponsor.category,
      linkUrl: sponsor.linkUrl,
      logoLightUrl: sponsor.logoLightUrl,
      logoDarkUrl: sponsor.logoDarkUrl,
      countries: sponsor.countries,
      startsAt: sponsor.startsAt,
      endsAt: sponsor.endsAt,
    })
    .from(chatSponsorship)
    .innerJoin(
      sponsor,
      and(eq(sponsor.tenantId, chatSponsorship.tenantId), eq(sponsor.id, chatSponsorship.sponsorId)),
    )
    .where(
      and(
        eq(chatSponsorship.tenantId, tenantId),
        isNull(sponsor.archivedAt),
        or(isNull(chatSponsorship.startsAt), lte(chatSponsorship.startsAt, at)),
        or(isNull(chatSponsorship.endsAt), gt(chatSponsorship.endsAt, at)),
        or(
          and(eq(chatSponsorship.scope, 'room'), eq(chatSponsorship.eventId, eventId)),
          competitionId
            ? and(eq(chatSponsorship.scope, 'competition'), eq(chatSponsorship.competitionId, competitionId))
            : sql`false`,
          eq(chatSponsorship.scope, 'tenant'),
        ),
      ),
    )
    .orderBy(asc(rank), desc(chatSponsorship.createdAt), asc(chatSponsorship.id))
    .limit(100);
  return rows.map((r) => ({
    sponsorshipId: r.sponsorshipId,
    scope: r.scope,
    pinnedText: r.pinnedText,
    brandColor: r.brandColor,
    sponsor: {
      id: r.sponsorId,
      name: r.name,
      category: r.category,
      linkUrl: r.linkUrl,
      logoLightUrl: r.logoLightUrl,
      logoDarkUrl: r.logoDarkUrl,
      countries: r.countries,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
    },
  }));
}
