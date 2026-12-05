/**
 * Campanha e Prêmios da Gamificação (#941, #945; arquitetura 03, "Fechar o Ranking e entregar o Prêmio").
 *
 * - **Montagem:** o cliente cria a Campanha em rascunho sobre o Ranking do mês ou do ano, ou sobre Conquistas e Nível,
 *   e pendura os Prêmios. Valor por unidade respeita o teto da ficha do país; o portão jurídico (classificação
 *   marcada e o cliente como organizador) é conferido na publicação. Não existe entrada paga nem sorteio.
 * - **Fechamento do Ranking:** passado o período (no fuso do país) e a folga da correção, congela o Ranking em
 *   `ranking_snapshot` e percorre as posições premiadas. Uma Conta leva no máximo um Prêmio por Campanha; Titular
 *   menor passa o Prêmio ao próximo colocado com Titular adulto; Titular sem informação fica "pendente com o
 *   cliente". Perfil congelado pelo antifraude (#934) não leva Prêmio. A Campanha com liga (#1962) congela outro
 *   Ranking: só os Palpites dos jogos daquela liga no período.
 * - **Gatilhos:** Prêmio preso a Nível ou a Degrau de Conquista sai uma vez por Conta em cada Prêmio, ao Titular,
 *   na mesma transação do crédito ou do Degrau, por ordem de chegada até acabar a quantidade. Titular menor ou sem
 *   informação fica pendente com o cliente (P12).
 * - **Entrega:** quem entrega é o cliente. Avisamos por `game.prize.awarded`; o código de um lote só aparece no app
 *   para um Perfil 18+ da Conta vencedora.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Database } from './client.js';
import {
  GAME_PRIZE_KINDS,
  gameCampaign,
  gamePrize,
  gamePrizeAward,
  gamePrizeCode,
  gameProgram,
  gameRegulationVersion,
  type GameCampaignBasis,
  type GameCampaignStatus,
  type GameI18n,
  type GamePrizeAwardStatus,
  type GamePrizeKind,
  type GamePrizeTrigger,
} from './schema/game.js';
import type { WebhookSecretBox } from './webhook-secret-box.js';
import { publishWebhookEvent } from './webhooks.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Exec = Pick<Database, 'execute'>;

/** Folga depois do fim do período para os últimos jogos fecharem (janela de correção do pontuador incluída). */
export const CAMPAIGN_CLOSE_GRACE_MS = 12 * 3_600_000;

/** Quantas posições o fechamento congela além das premiadas (para pular Conta repetida e Titular menor). */
const SNAPSHOT_MIN = 100;
const SNAPSHOT_MAX = 5_000;

export const CAMPAIGN_LOCALES = ['pt', 'es', 'en'] as const;
export type CampaignLocale = (typeof CAMPAIGN_LOCALES)[number];

export type CampaignError =
  | 'program_not_found'
  | 'campaign_not_found'
  | 'not_draft'
  | 'invalid_period'
  | 'invalid_window'
  | 'invalid_title'
  | 'invalid_prize'
  | 'prize_over_cap'
  | 'prize_not_found'
  | 'legal_classification_required'
  | 'organizer_required'
  | 'regulation_required'
  | 'no_prizes'
  | 'rank_overlap'
  | 'invalid_code'
  | 'codes_not_allowed'
  | 'campaign_closed'
  | 'period_ended'
  | 'invalid_sponsor'
  | 'invalid_competition'
  | 'checklist_pending';

export type CampaignResult<T = object> = ({ ok: true } & T) | { ok: false; error: CampaignError };

/** A parte da ficha do país que a Campanha usa (`CountryPolicy['prizeCampaign']`, @galaxie/engage). */
export interface CampaignPolicy {
  maxValue: number | null;
  legalClassificationRequired: boolean;
  /** Estados ou regiões em que a Campanha com prêmio não vale (o organizador confirma antes de publicar). */
  excludedRegions: readonly string[];
}

/**
 * Lista de checagem antes de publicar uma Campanha com prêmio (#1730, vinda da #955), gerada da ficha do país.
 * `pending` barra a publicação; `confirm` marca o que só o organizador pode afirmar (a confirmação vem com o pedido).
 */
export const CAMPAIGN_CHECKS = [
  'legal_classification',
  'organizer',
  'prize_cap',
  'raffle',
  'excluded_regions',
  'minimum_age',
] as const;
export type CampaignCheckKey = (typeof CAMPAIGN_CHECKS)[number];

export interface CampaignCheckItem {
  key: CampaignCheckKey;
  state: 'done' | 'pending' | 'not_applicable';
  /** Item que o organizador confirma com a publicação (não sai de outro campo da Campanha). */
  confirm: boolean;
}

export function campaignChecklist(
  policy: CampaignPolicy,
  c: {
    legalClassification: string | null;
    organizerAccepted: boolean;
    prizes: readonly { kind: string; unitValue: number | null }[];
  },
  confirmed: readonly string[] = [],
): CampaignCheckItem[] {
  // Prêmio só de reconhecimento (sem valor) não é campanha com prêmio: a lista não se aplica
  const real = c.prizes.some((p) => p.kind !== 'badge');
  const item = (
    key: CampaignCheckKey,
    applies: boolean,
    done: boolean,
    confirm = false,
  ): CampaignCheckItem => ({
    key,
    state: !applies ? 'not_applicable' : done ? 'done' : 'pending',
    confirm,
  });
  const cap = policy.maxValue;
  return [
    item('legal_classification', real && policy.legalClassificationRequired, !!c.legalClassification?.trim()),
    item('organizer', real, c.organizerAccepted),
    item(
      'prize_cap',
      real && cap !== null,
      c.prizes.every((p) => p.kind === 'badge' || p.unitValue === null || cap === null || p.unitValue <= cap),
    ),
    // os Prêmios nunca usam sorteio (ranking por mérito ou meta alcançada), então não há autorização de sorteio
    item('raffle', false, true),
    item(
      'excluded_regions',
      real && policy.excludedRegions.length > 0,
      confirmed.includes('excluded_regions'),
      true,
    ),
    // a entrega só vai ao Titular maior de idade, conferida pela plataforma (seção 6 do regulamento)
    item('minimum_age', real, true),
  ];
}

function validI18n(v: GameI18n | undefined, max: number): boolean {
  if (!v) return false;
  const texts = Object.entries(v).filter(([k]) => (CAMPAIGN_LOCALES as readonly string[]).includes(k));
  if (texts.length === 0 || texts.length !== Object.keys(v).length) return false;
  return texts.every(([, t]) => typeof t === 'string' && t.trim().length >= 1 && t.length <= max);
}

/** Mês e ano no fuso do país (o mesmo cálculo do `periodKeys` do @galaxie/game-rules, sem depender dele). */
function periodKeys(at: Date, timeZone: string): { month: string; year: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(at);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  return { month: `${year}-${month}`, year };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const PERIOD_YEAR = /^\d{4}$/;

/**
 * O período da Campanha já terminou (no fuso do país, com a folga)? Mês e ano comparam como texto porque têm o mesmo
 * formato. A Campanha de Conquistas termina no `ends_at`.
 */
export function campaignEnded(
  c: { basis: GameCampaignBasis; period: string | null; endsAt: Date | null },
  timeZone: string,
  now: Date,
): boolean {
  if (c.basis === 'achievements') return c.endsAt !== null && c.endsAt.getTime() <= now.getTime();
  const keys = periodKeys(new Date(now.getTime() - CAMPAIGN_CLOSE_GRACE_MS), timeZone);
  return c.basis === 'ranking_month' ? keys.month > c.period! : keys.year > c.period!;
}

/** Cria a Campanha em rascunho no programa (cliente + país). */
export async function createCampaign(
  db: Database,
  input: {
    tenantId: string;
    programCountry: string;
    basis: GameCampaignBasis;
    period?: string | null;
    startsAt?: Date | null;
    endsAt?: Date | null;
    title: GameI18n;
    description?: GameI18n;
    currency: string;
    sponsorId?: string | null;
    /** Liga da Campanha de Ranking (#1962): o Ranking dela conta só os Palpites dos jogos dessa liga. */
    competitionId?: string | null;
    /** Esportes com Palpite (`PREDICTION_SPORTS` do @galaxie/game-rules): a liga tem de ser de um deles. */
    predictionSports?: readonly string[];
    actor: string;
  },
  now = new Date(),
): Promise<CampaignResult<{ id: string }>> {
  if (!validI18n(input.title, 120)) return { ok: false, error: 'invalid_title' };
  if (input.description && Object.keys(input.description).length && !validI18n(input.description, 2_000))
    return { ok: false, error: 'invalid_title' };
  let period: string | null = null;
  let startsAt: Date | null = null;
  let endsAt: Date | null = null;
  if (input.basis === 'achievements') {
    startsAt = input.startsAt ?? null;
    endsAt = input.endsAt ?? null;
    if (!startsAt || !endsAt || endsAt.getTime() <= startsAt.getTime())
      return { ok: false, error: 'invalid_window' };
  } else {
    period = input.period ?? null;
    const re = input.basis === 'ranking_month' ? PERIOD_MONTH : PERIOD_YEAR;
    if (!period || !re.test(period)) return { ok: false, error: 'invalid_period' };
  }
  if (!/^[A-Z]{3}$/.test(input.currency)) return { ok: false, error: 'invalid_prize' };
  if (input.sponsorId) {
    // o patrocinador é do cadastro do próprio cliente e ativo (o cadastro já recusa casa de aposta)
    const ok = await db.execute<{ x: number }>(sql`
      select 1 as x from engage.sponsor
       where tenant_id = ${input.tenantId} and id = ${input.sponsorId} and archived_at is null`);
    if (ok.length === 0) return { ok: false, error: 'invalid_sponsor' };
  }
  const competitionId = input.competitionId ?? null;
  if (competitionId) {
    // só a Campanha de Ranking tem liga, e a liga é de um esporte com Palpite (senão o Ranking dela fica vazio)
    if (input.basis === 'achievements' || !UUID_RE.test(competitionId))
      return { ok: false, error: 'invalid_competition' };
    const sports = input.predictionSports ?? [];
    const ok = await db.execute<{ x: number }>(sql`
      select 1 as x from core.competition
       where id = ${competitionId}::uuid and sport = any(${`{${sports.join(',')}}`}::text[])`);
    if (ok.length === 0) return { ok: false, error: 'invalid_competition' };
  }
  const [program] = await db
    .select({ tenantId: gameProgram.tenantId, timeZone: gameProgram.timeZone })
    .from(gameProgram)
    .where(
      and(eq(gameProgram.tenantId, input.tenantId), eq(gameProgram.programCountry, input.programCountry)),
    );
  if (!program) return { ok: false, error: 'program_not_found' };
  // período que já acabou viraria prêmio prometido depois do resultado
  if (campaignEnded({ basis: input.basis, period, endsAt }, program.timeZone, now))
    return { ok: false, error: 'period_ended' };
  const [row] = await db
    .insert(gameCampaign)
    .values({
      tenantId: input.tenantId,
      programCountry: input.programCountry,
      basis: input.basis,
      period,
      startsAt,
      endsAt,
      title: input.title,
      description: input.description ?? {},
      currency: input.currency,
      sponsorId: input.sponsorId ?? null,
      competitionId,
      createdBy: input.actor,
    })
    .returning({ id: gameCampaign.id });
  return { ok: true, id: row!.id };
}

async function lockDraft(tx: Tx, tenantId: string, campaignId: string) {
  const [c] = await tx
    .select()
    .from(gameCampaign)
    .where(and(eq(gameCampaign.tenantId, tenantId), eq(gameCampaign.id, campaignId)))
    .for('update');
  return c ?? null;
}

export interface PrizeInput {
  kind: GamePrizeKind;
  name: GameI18n;
  description?: GameI18n;
  unitValue?: number | null;
  trigger: GamePrizeTrigger;
  rankFrom?: number | null;
  rankTo?: number | null;
  level?: number | null;
  achievementId?: string | null;
  step?: number | null;
  quantity?: number | null;
  sortOrder?: number;
}

/** Confere o Prêmio contra o tipo da Campanha e o teto da ficha do país. */
export function checkPrize(
  basis: GameCampaignBasis,
  p: PrizeInput,
  policy: Pick<CampaignPolicy, 'maxValue'>,
): CampaignError | null {
  if (!(GAME_PRIZE_KINDS as readonly string[]).includes(p.kind)) return 'invalid_prize';
  if (!validI18n(p.name, 120)) return 'invalid_prize';
  if (p.description && Object.keys(p.description).length && !validI18n(p.description, 1_000))
    return 'invalid_prize';
  const v = p.unitValue ?? null;
  if (v !== null && (!Number.isFinite(v) || v < 0 || Math.round(v * 100) !== v * 100)) return 'invalid_prize';
  if (v !== null && policy.maxValue !== null && v > policy.maxValue) return 'prize_over_cap';
  const int = (n: number | null | undefined, min: number, max: number) =>
    typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
  if (p.trigger === 'rank') {
    if (basis === 'achievements') return 'invalid_prize';
    if (!int(p.rankFrom, 1, 1000) || !int(p.rankTo, p.rankFrom ?? 1, 1000)) return 'invalid_prize';
    if (p.quantity != null) return 'invalid_prize';
  } else {
    if (basis !== 'achievements') return 'invalid_prize';
    if (p.trigger === 'level' && !int(p.level, 2, 100)) return 'invalid_prize';
    if (p.trigger === 'achievement_step' && (!p.achievementId || !int(p.step, 1, 5))) return 'invalid_prize';
    if (p.quantity != null && !int(p.quantity, 1, 1_000_000)) return 'invalid_prize';
  }
  return null;
}

/** Acrescenta ou troca um Prêmio enquanto a Campanha é rascunho. */
export async function savePrize(
  db: Database,
  input: {
    tenantId: string;
    campaignId: string;
    prizeId?: string;
    prize: PrizeInput;
    policy: CampaignPolicy;
  },
): Promise<CampaignResult<{ id: string }>> {
  return db.transaction(async (tx) => {
    const c = await lockDraft(tx, input.tenantId, input.campaignId);
    if (!c) return { ok: false, error: 'campaign_not_found' };
    if (c.status !== 'draft') return { ok: false, error: 'not_draft' };
    const err = checkPrize(c.basis, input.prize, input.policy);
    if (err) return { ok: false, error: err };
    const p = input.prize;
    const values = {
      kind: p.kind,
      name: p.name,
      description: p.description ?? {},
      unitValue: p.unitValue == null ? null : p.unitValue.toFixed(2),
      trigger: p.trigger,
      rankFrom: p.trigger === 'rank' ? p.rankFrom! : null,
      rankTo: p.trigger === 'rank' ? p.rankTo! : null,
      level: p.trigger === 'level' ? p.level! : null,
      achievementId: p.trigger === 'achievement_step' ? p.achievementId! : null,
      step: p.trigger === 'achievement_step' ? p.step! : null,
      quantity: p.trigger === 'rank' ? null : (p.quantity ?? null),
      sortOrder: p.sortOrder ?? 0,
    };
    if (input.prizeId) {
      const [row] = await tx
        .update(gamePrize)
        .set({ ...values, updatedAt: sql`now()` as never })
        .where(
          and(
            eq(gamePrize.tenantId, input.tenantId),
            eq(gamePrize.campaignId, input.campaignId),
            eq(gamePrize.id, input.prizeId),
          ),
        )
        .returning({ id: gamePrize.id });
      return row ? { ok: true, id: row.id } : { ok: false, error: 'prize_not_found' };
    }
    const [row] = await tx
      .insert(gamePrize)
      .values({ tenantId: input.tenantId, campaignId: input.campaignId, ...values })
      .returning({ id: gamePrize.id });
    return { ok: true, id: row!.id };
  });
}

/** Tira um Prêmio do rascunho (os códigos dele saem juntos). */
export async function removePrize(
  db: Database,
  input: { tenantId: string; campaignId: string; prizeId: string },
): Promise<CampaignResult> {
  return db.transaction(async (tx) => {
    const c = await lockDraft(tx, input.tenantId, input.campaignId);
    if (!c) return { ok: false, error: 'campaign_not_found' };
    if (c.status !== 'draft') return { ok: false, error: 'not_draft' };
    const rows = await tx
      .delete(gamePrize)
      .where(
        and(
          eq(gamePrize.tenantId, input.tenantId),
          eq(gamePrize.campaignId, input.campaignId),
          eq(gamePrize.id, input.prizeId),
        ),
      )
      .returning({ id: gamePrize.id });
    return rows.length ? { ok: true } : { ok: false, error: 'prize_not_found' };
  });
}

/** Cifra do código: o id do Prêmio entra como contexto, então o código não serve em outro Prêmio. */
const codeContext = (prizeId: string) => `game.prize:${prizeId}`;

/**
 * Carrega códigos de um lote (cupom, ingresso) no Prêmio, cifrados. Vale também com a Campanha publicada: o cliente
 * pode repor o lote. Códigos repetidos no mesmo envio contam uma vez.
 */
export async function addPrizeCodes(
  db: Database,
  box: WebhookSecretBox,
  input: { tenantId: string; prizeId: string; codes: readonly string[] },
): Promise<CampaignResult<{ added: number }>> {
  const codes = [...new Set(input.codes.map((c) => c.trim()).filter(Boolean))];
  if (codes.length === 0 || codes.length > 10_000 || codes.some((c) => c.length > 200))
    return { ok: false, error: 'invalid_code' };
  // só cupom e ingresso levam código, e só em Campanha que ainda vai premiar (rascunho ou publicada)
  const [prize] = await db
    .select({ id: gamePrize.id, kind: gamePrize.kind, status: gameCampaign.status })
    .from(gamePrize)
    .innerJoin(
      gameCampaign,
      and(eq(gameCampaign.tenantId, gamePrize.tenantId), eq(gameCampaign.id, gamePrize.campaignId)),
    )
    .where(and(eq(gamePrize.tenantId, input.tenantId), eq(gamePrize.id, input.prizeId)));
  if (!prize) return { ok: false, error: 'prize_not_found' };
  if (prize.kind !== 'coupon' && prize.kind !== 'ticket') return { ok: false, error: 'codes_not_allowed' };
  if (prize.status !== 'draft' && prize.status !== 'published')
    return { ok: false, error: 'campaign_closed' };
  await db.insert(gamePrizeCode).values(
    codes.map((c) => ({
      tenantId: input.tenantId,
      prizeId: input.prizeId,
      codeCipher: box.seal(c, codeContext(input.prizeId)),
    })),
  );
  return { ok: true, added: codes.length };
}

/** O cliente marca a classificação jurídica e declara ser o organizador (rascunho). */
export async function classifyCampaign(
  db: Database,
  input: {
    tenantId: string;
    campaignId: string;
    legalClassification: string;
    organizerAccepted: boolean;
    actor: string;
  },
): Promise<CampaignResult> {
  // vazia é permitida: a publicação cobra a classificação só quando a ficha do país exige
  const text = input.legalClassification.trim();
  if (text.length > 200) return { ok: false, error: 'legal_classification_required' };
  const rows = await db
    .update(gameCampaign)
    .set({
      legalClassification: text || null,
      legalClassifiedBy: text ? input.actor : null,
      legalClassifiedAt: text ? (sql`now()` as never) : null,
      organizerAccepted: input.organizerAccepted,
      updatedAt: sql`now()` as never,
    })
    .where(
      and(
        eq(gameCampaign.tenantId, input.tenantId),
        eq(gameCampaign.id, input.campaignId),
        eq(gameCampaign.status, 'draft'),
      ),
    )
    .returning({ id: gameCampaign.id });
  return rows.length ? { ok: true } : { ok: false, error: 'not_draft' };
}

/** Faixas de posição de dois Prêmios do Ranking não podem se sobrepor. */
function ranksOverlap(prizes: { rankFrom: number | null; rankTo: number | null }[]): boolean {
  const r = prizes
    .filter((p) => p.rankFrom !== null)
    .map((p) => [p.rankFrom!, p.rankTo!] as const)
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < r.length; i++) if (r[i]![0] <= r[i - 1]![1]) return true;
  return false;
}

/**
 * Publica a Campanha: confere os Prêmios contra a ficha do país, o portão jurídico (classificação marcada quando a
 * ficha pede, e o cliente como organizador sempre que há Prêmio com valor) e grava o regulamento versão 1 nos idiomas
 * recebidos (gerado pelo modelo do `@galaxie/game-rules`).
 */
export async function publishCampaign(
  db: Database,
  input: {
    tenantId: string;
    campaignId: string;
    actor: string;
    policy: CampaignPolicy;
    /** Itens da lista de checagem que o organizador confirmou ao publicar (`campaignChecklist`). */
    confirmed?: readonly string[];
    /** Gera o regulamento a partir da Campanha e dos Prêmios já travados nesta transação. */
    regulation: (campaign: TenantCampaignView) => Partial<Record<CampaignLocale, string>>;
  },
  now = new Date(),
): Promise<CampaignResult> {
  return db.transaction(async (tx) => {
    const c = await lockDraft(tx, input.tenantId, input.campaignId);
    if (!c) return { ok: false, error: 'campaign_not_found' };
    if (c.status !== 'draft') return { ok: false, error: 'not_draft' };
    const prizes = await tx
      .select()
      .from(gamePrize)
      .where(and(eq(gamePrize.tenantId, input.tenantId), eq(gamePrize.campaignId, input.campaignId)))
      .orderBy(asc(gamePrize.sortOrder), asc(gamePrize.rankFrom), asc(gamePrize.createdAt));
    if (prizes.length === 0) return { ok: false, error: 'no_prizes' };
    for (const p of prizes) {
      const err = checkPrize(
        c.basis,
        { ...p, unitValue: p.unitValue === null ? null : Number(p.unitValue) },
        input.policy,
      );
      if (err) return { ok: false, error: err };
    }
    if (ranksOverlap(prizes)) return { ok: false, error: 'rank_overlap' };
    const real = prizes.some((p) => p.kind !== 'badge');
    if (real && input.policy.legalClassificationRequired && !c.legalClassification)
      return { ok: false, error: 'legal_classification_required' };
    if (real && !c.organizerAccepted) return { ok: false, error: 'organizer_required' };
    const checklist = campaignChecklist(
      input.policy,
      {
        legalClassification: c.legalClassification,
        organizerAccepted: c.organizerAccepted,
        prizes: prizes.map((p) => ({
          kind: p.kind,
          unitValue: p.unitValue === null ? null : Number(p.unitValue),
        })),
      },
      input.confirmed,
    );
    if (checklist.some((i) => i.state === 'pending')) return { ok: false, error: 'checklist_pending' };
    const [program] = await tx
      .select({ ruleVersion: gameProgram.ruleVersion, timeZone: gameProgram.timeZone })
      .from(gameProgram)
      .where(and(eq(gameProgram.tenantId, c.tenantId), eq(gameProgram.programCountry, c.programCountry)));
    if (program && campaignEnded(c, program.timeZone, now)) return { ok: false, error: 'period_ended' };
    const regulation = input.regulation(campaignView(c, prizes, new Map(), []));
    const texts = Object.entries(regulation).filter(
      ([k, v]) => (CAMPAIGN_LOCALES as readonly string[]).includes(k) && typeof v === 'string' && v.trim(),
    );
    if (texts.length === 0) return { ok: false, error: 'regulation_required' };
    await tx.insert(gameRegulationVersion).values(
      texts.map(([locale, body]) => ({
        tenantId: c.tenantId,
        campaignId: c.id,
        version: 1,
        locale,
        body: body!,
        createdBy: input.actor,
      })),
    );
    await tx
      .update(gameCampaign)
      .set({
        status: 'published',
        publishedAt: sql`now()` as never,
        publishedBy: input.actor,
        ruleVersion: program?.ruleVersion ?? null,
        updatedAt: sql`now()` as never,
      })
      .where(and(eq(gameCampaign.tenantId, c.tenantId), eq(gameCampaign.id, c.id)));
    return { ok: true };
  });
}

/** Cancela um rascunho ou uma Campanha publicada que ainda não fechou. Prêmio já atribuído fica. */
export async function cancelCampaign(
  db: Database,
  input: { tenantId: string; campaignId: string },
): Promise<CampaignResult> {
  const rows = await db
    .update(gameCampaign)
    .set({ status: 'cancelled', updatedAt: sql`now()` as never })
    .where(
      and(
        eq(gameCampaign.tenantId, input.tenantId),
        eq(gameCampaign.id, input.campaignId),
        sql`${gameCampaign.status} in ('draft', 'published')`,
      ),
    )
    .returning({ id: gameCampaign.id });
  return rows.length ? { ok: true } : { ok: false, error: 'campaign_not_found' };
}

/** Liga um código livre do lote ao Prêmio atribuído (um por vez, sem disputa entre réplicas). */
async function attachCode(tx: Exec, tenantId: string, prizeId: string, awardId: string): Promise<boolean> {
  const rows = await tx.execute<{ id: string }>(sql`
    update game.prize_code set award_id = ${awardId}
     where tenant_id = ${tenantId}
       and id = (select id from game.prize_code
                  where tenant_id = ${tenantId} and prize_id = ${prizeId} and award_id is null
                  order by created_at, id limit 1 for update skip locked)
     returning id`);
  return rows.length > 0;
}

interface AwardInput {
  tenantId: string;
  campaignId: string;
  prizeId: string;
  programCountry: string;
  accountId: string;
  externalAccountId: string;
  profileId: string;
  position: number | null;
  status: GamePrizeAwardStatus;
  uniqueScope: string;
  trigger: GamePrizeTrigger;
  kind: GamePrizeKind;
}

/** Grava o Prêmio (uma vez por Conta no escopo), liga o código e avisa o cliente. Devolve se gravou. */
async function insertAward(tx: Tx, a: AwardInput): Promise<boolean> {
  const [row] = await tx
    .insert(gamePrizeAward)
    .values({
      tenantId: a.tenantId,
      campaignId: a.campaignId,
      prizeId: a.prizeId,
      programCountry: a.programCountry,
      accountId: a.accountId,
      profileId: a.profileId,
      position: a.position,
      status: a.status,
      uniqueScope: a.uniqueScope,
    })
    .onConflictDoNothing({
      target: [gamePrizeAward.tenantId, gamePrizeAward.uniqueScope, gamePrizeAward.accountId],
    })
    .returning({ id: gamePrizeAward.id });
  if (!row) return false;
  if (a.status === 'skipped_minor_holder') return true;
  const hasCode =
    a.status === 'awarded' && a.kind !== 'badge'
      ? await attachCode(tx, a.tenantId, a.prizeId, row.id)
      : false;
  await publishWebhookEvent(tx, {
    tenantId: a.tenantId,
    topic: 'game.prize.awarded',
    data: {
      award_id: row.id,
      campaign_id: a.campaignId,
      prize_id: a.prizeId,
      program_country: a.programCountry,
      external_account_id: a.externalAccountId,
      profile_id: a.profileId,
      status: a.status,
      trigger: a.trigger,
      position: a.position,
      has_code: hasCode,
    },
  });
  return true;
}

export interface CloseCampaignsResult {
  closed: number;
  awarded: number;
  pendingClient: number;
}

/**
 * Fecha as Campanhas publicadas cujo período terminou. Várias réplicas podem rodar juntas: cada Campanha é travada e
 * só fecha uma vez (o estado muda na mesma transação).
 */
export async function closeDueCampaigns(db: Database, now = new Date()): Promise<CloseCampaignsResult> {
  const due = await db
    .select({
      tenantId: gameCampaign.tenantId,
      id: gameCampaign.id,
      basis: gameCampaign.basis,
      period: gameCampaign.period,
      endsAt: gameCampaign.endsAt,
      timeZone: gameProgram.timeZone,
    })
    .from(gameCampaign)
    .innerJoin(
      gameProgram,
      and(
        eq(gameProgram.tenantId, gameCampaign.tenantId),
        eq(gameProgram.programCountry, gameCampaign.programCountry),
      ),
    )
    .where(eq(gameCampaign.status, 'published'));
  const out: CloseCampaignsResult = { closed: 0, awarded: 0, pendingClient: 0 };
  for (const c of due) {
    if (!campaignEnded(c, c.timeZone, now)) continue;
    const r = await closeCampaign(db, c.tenantId, c.id);
    if (!r) continue;
    out.closed++;
    out.awarded += r.awarded;
    out.pendingClient += r.pendingClient;
  }
  return out;
}

/**
 * Ranking da Campanha com liga (#1962): soma só os Palpites fechados dos jogos dessa liga cujo início cai no período
 * (no fuso do programa, o mesmo corte do `periodKeys`). Pontos de jogo assistido, Conquista e outras ligas ficam de
 * fora. Desempate igual ao do Ranking geral: Pontos, acertos cheios, quem chegou primeiro ao total (o último Palpite
 * pontuado) e o Perfil.
 */
async function snapshotCompetitionRanking(
  tx: Tx,
  c: typeof gameCampaign.$inferSelect,
  limit: number,
): Promise<void> {
  const fmt = c.basis === 'ranking_month' ? 'YYYY-MM' : 'YYYY';
  await tx.execute(sql`
    insert into game.ranking_snapshot
           (tenant_id, campaign_id, position, profile_id, account_id, points, full_hits, reached_at)
    select t.tenant_id, ${c.id}::uuid,
           row_number() over (order by t.points desc, t.full_hits desc, t.reached_at, t.profile_id),
           t.profile_id, t.account_id, t.points, t.full_hits, t.reached_at
      from (
        select p.tenant_id, p.profile_id, f.account_id,
               sum(p.final_points)::int as points,
               count(*) filter (where p.full_hit)::int as full_hits,
               max(p.scored_at) as reached_at
          from game.prediction p
          join game.program g on g.tenant_id = p.tenant_id and g.program_country = p.program_country
          join core.event e on e.id = p.event_id
          join fan.profile f on f.tenant_id = p.tenant_id and f.id = p.profile_id
         where p.tenant_id = ${c.tenantId} and p.program_country = ${c.programCountry}
           and p.state = 'final' and p.final_points > 0
           and e.competition_id = ${c.competitionId}::uuid
           and to_char(e.starts_at at time zone g.time_zone, ${fmt}) = ${c.period}
           and f.deleted_at is null
         group by p.tenant_id, p.profile_id, f.account_id
      ) t
     order by t.points desc, t.full_hits desc, t.reached_at, t.profile_id
     limit ${limit}`);
}

async function closeCampaign(
  db: Database,
  tenantId: string,
  campaignId: string,
): Promise<{ awarded: number; pendingClient: number } | null> {
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select()
      .from(gameCampaign)
      .where(and(eq(gameCampaign.tenantId, tenantId), eq(gameCampaign.id, campaignId)))
      .for('update', { skipLocked: true });
    if (!c || c.status !== 'published') return null;
    let awarded = 0;
    let pendingClient = 0;
    if (c.basis !== 'achievements') {
      const prizes = await tx
        .select()
        .from(gamePrize)
        .where(
          and(
            eq(gamePrize.tenantId, tenantId),
            eq(gamePrize.campaignId, campaignId),
            eq(gamePrize.trigger, 'rank'),
          ),
        )
        .orderBy(asc(gamePrize.rankFrom));
      const maxRank = Math.max(0, ...prizes.map((p) => p.rankTo ?? 0));
      const limit = Math.min(SNAPSHOT_MAX, Math.max(SNAPSHOT_MIN, maxRank * 5));
      if (c.competitionId) await snapshotCompetitionRanking(tx, c, limit);
      else
        await tx.execute(sql`
        insert into game.ranking_snapshot
               (tenant_id, campaign_id, position, profile_id, account_id, points, full_hits, reached_at)
        select pp.tenant_id, ${campaignId}::uuid,
               row_number() over (order by pp.points desc, pp.full_hits desc, pp.reached_at, pp.profile_id),
               pp.profile_id, f.account_id, pp.points, pp.full_hits, pp.reached_at
          from game.period_points pp
          join fan.profile f on f.tenant_id = pp.tenant_id and f.id = pp.profile_id
         where pp.tenant_id = ${tenantId} and pp.program_country = ${c.programCountry} and pp.period = ${c.period}
           and pp.points > 0 and f.deleted_at is null
         order by pp.points desc, pp.full_hits desc, pp.reached_at, pp.profile_id
         limit ${limit}`);
      // a k-ésima colocação válida leva o Prêmio cuja faixa cobre k; colocação fora de toda faixa fica sem Prêmio
      const prizeAt = (place: number) =>
        prizes.find((p) => place >= p.rankFrom! && place <= p.rankTo!) ?? null;
      if (maxRank > 0) {
        const rows = await tx.execute<{
          position: number;
          profile_id: string;
          account_id: string;
          external_account_id: string;
          holder_adult: 'yes' | 'no' | 'unknown';
          frozen: boolean;
        }>(sql`
          select s.position, s.profile_id, s.account_id, a.external_account_id, a.holder_adult,
                 (z.profile_id is not null) as frozen
            from game.ranking_snapshot s
            join fan.account a on a.tenant_id = s.tenant_id and a.id = s.account_id
            left join game.profile_freeze z
              on z.tenant_id = s.tenant_id and z.program_country = ${c.programCountry} and z.profile_id = s.profile_id
           where s.tenant_id = ${tenantId} and s.campaign_id = ${campaignId}
           order by s.position`);
        const seen = new Set<string>();
        let place = 1;
        for (const r of rows) {
          if (place > maxRank) break;
          if (r.frozen || seen.has(r.account_id)) continue;
          seen.add(r.account_id);
          const prize = prizeAt(place);
          if (!prize) {
            place++;
            continue;
          }
          const status: GamePrizeAwardStatus =
            r.holder_adult === 'yes'
              ? 'awarded'
              : r.holder_adult === 'no'
                ? 'skipped_minor_holder'
                : 'pending_client';
          await insertAward(tx, {
            tenantId,
            campaignId,
            prizeId: prize.id,
            programCountry: c.programCountry,
            accountId: r.account_id,
            externalAccountId: r.external_account_id,
            profileId: r.profile_id,
            position: Number(r.position),
            status,
            uniqueScope: campaignId,
            trigger: 'rank',
            kind: prize.kind,
          });
          if (status === 'skipped_minor_holder') continue; // o Prêmio passa ao próximo colocado
          if (status === 'awarded') awarded++;
          else pendingClient++;
          place++;
        }
      }
    } else {
      const [n] = await tx.execute<{ awarded: number; pending: number }>(sql`
        select count(*) filter (where status in ('awarded', 'delivered'))::int as awarded,
               count(*) filter (where status = 'pending_client')::int as pending
          from game.prize_award where tenant_id = ${tenantId} and campaign_id = ${campaignId}`);
      awarded = n?.awarded ?? 0;
      pendingClient = n?.pending ?? 0;
    }
    await tx
      .update(gameCampaign)
      .set({ status: 'closed', closedAt: sql`now()` as never, updatedAt: sql`now()` as never })
      .where(and(eq(gameCampaign.tenantId, tenantId), eq(gameCampaign.id, campaignId)));
    await publishWebhookEvent(tx, {
      tenantId,
      topic: 'game.campaign.closed',
      data: {
        campaign_id: campaignId,
        program_country: c.programCountry,
        basis: c.basis,
        period: c.period,
        awarded: awarded + pendingClient,
        pending_client: pendingClient,
      },
    });
    return { awarded, pendingClient };
  });
}

/**
 * Prêmios presos a Nível ou a Degrau, na mesma transação do crédito ou do Degrau. Só Campanha de Conquistas
 * publicada e dentro da janela; uma vez por Conta em cada Prêmio, por ordem de chegada até a quantidade acabar.
 * Titular menor ou sem informação fica pendente com o cliente (P12). Perfil congelado não leva.
 */
export async function awardTriggerPrizes(
  tx: Tx,
  input: { tenantId: string; programCountry: string; profileId: string } & (
    | { trigger: 'level'; levels: readonly number[] }
    | { trigger: 'achievement_step'; achievementId: string; step: number }
  ),
): Promise<number> {
  const match =
    input.trigger === 'level'
      ? input.levels.length
        ? sql`pr.trigger = 'level' and pr.level in (${sql.join(
            input.levels.map((l) => sql`${l}`),
            sql`, `,
          )})`
        : null
      : sql`pr.trigger = 'achievement_step' and pr.achievement_id = ${input.achievementId} and pr.step = ${input.step}`;
  if (!match) return 0;
  // trava os Prêmios na ordem do id: a quantidade não estoura com réplicas concorrentes
  const prizes = await tx.execute<{
    id: string;
    campaign_id: string;
    kind: GamePrizeKind;
    quantity: number | null;
  }>(
    sql`
    select pr.id, pr.campaign_id, pr.kind, pr.quantity
      from game.prize pr
      join game.campaign c on c.tenant_id = pr.tenant_id and c.id = pr.campaign_id
     where pr.tenant_id = ${input.tenantId} and c.program_country = ${input.programCountry}
       and c.status = 'published' and c.basis = 'achievements'
       and c.starts_at <= now() and c.ends_at > now()
       and ${match}
     order by pr.id
       for update of pr`,
  );
  if (prizes.length === 0) return 0;
  const [who] = await tx.execute<{
    account_id: string;
    external_account_id: string;
    holder_adult: 'yes' | 'no' | 'unknown';
    frozen: boolean;
  }>(sql`
    select f.account_id, a.external_account_id, a.holder_adult,
           exists (select 1 from game.profile_freeze z
                    where z.tenant_id = f.tenant_id and z.program_country = ${input.programCountry}
                      and z.profile_id = f.id) as frozen
      from fan.profile f
      join fan.account a on a.tenant_id = f.tenant_id and a.id = f.account_id
     where f.tenant_id = ${input.tenantId} and f.id = ${input.profileId} and f.deleted_at is null`);
  if (!who || who.frozen) return 0;
  let n = 0;
  for (const p of prizes) {
    if (p.quantity !== null) {
      const [used] = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from game.prize_award
         where tenant_id = ${input.tenantId} and prize_id = ${p.id} and status <> 'skipped_minor_holder'`);
      if ((used?.n ?? 0) >= p.quantity) continue;
    }
    const ok = await insertAward(tx, {
      tenantId: input.tenantId,
      campaignId: p.campaign_id,
      prizeId: p.id,
      programCountry: input.programCountry,
      accountId: who.account_id,
      externalAccountId: who.external_account_id,
      profileId: input.profileId,
      position: null,
      status: who.holder_adult === 'yes' ? 'awarded' : 'pending_client',
      uniqueScope: p.id,
      trigger: input.trigger,
      kind: p.kind,
    });
    if (ok) n++;
  }
  return n;
}

export interface PublicCampaign {
  id: string;
  basis: GameCampaignBasis;
  period: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  status: GameCampaignStatus;
  title: GameI18n;
  description: GameI18n;
  currency: string;
  sponsorId: string | null;
  /** Liga da Campanha de Ranking (#1962): o Ranking conta só os Palpites dos jogos dela. Nula = programa inteiro. */
  competitionId: string | null;
  prizes: {
    id: string;
    kind: GamePrizeKind;
    name: GameI18n;
    description: GameI18n;
    unitValue: number | null;
    trigger: GamePrizeTrigger;
    rankFrom: number | null;
    rankTo: number | null;
    level: number | null;
    achievementId: string | null;
    step: number | null;
    quantity: number | null;
  }[];
}

/** Campanhas publicadas e as fechadas há até 60 dias do programa, com os Prêmios (o que o torcedor vê). */
export async function listPublicCampaigns(
  db: Database,
  input: { tenantId: string; programCountry: string },
): Promise<PublicCampaign[]> {
  const campaigns = await db
    .select()
    .from(gameCampaign)
    .where(
      and(
        eq(gameCampaign.tenantId, input.tenantId),
        eq(gameCampaign.programCountry, input.programCountry),
        sql`(${gameCampaign.status} = 'published'
             or (${gameCampaign.status} = 'closed' and ${gameCampaign.closedAt} > now() - interval '60 days'))`,
      ),
    )
    .orderBy(asc(gameCampaign.createdAt));
  if (campaigns.length === 0) return [];
  const prizes = await db
    .select()
    .from(gamePrize)
    .where(
      and(
        eq(gamePrize.tenantId, input.tenantId),
        sql`${gamePrize.campaignId} in (${sql.join(
          campaigns.map((c) => sql`${c.id}::uuid`),
          sql`, `,
        )})`,
      ),
    )
    .orderBy(asc(gamePrize.sortOrder), asc(gamePrize.rankFrom), asc(gamePrize.createdAt));
  return campaigns.map((c) => ({
    id: c.id,
    basis: c.basis,
    period: c.period,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    status: c.status,
    title: c.title,
    description: c.description,
    currency: c.currency,
    sponsorId: c.sponsorId,
    competitionId: c.competitionId,
    prizes: prizes
      .filter((p) => p.campaignId === c.id)
      .map((p) => ({
        id: p.id,
        kind: p.kind,
        name: p.name,
        description: p.description,
        unitValue: p.unitValue === null ? null : Number(p.unitValue),
        trigger: p.trigger,
        rankFrom: p.rankFrom,
        rankTo: p.rankTo,
        level: p.level,
        achievementId: p.achievementId,
        step: p.step,
        quantity: p.quantity,
      })),
  }));
}

/** Regulamento vigente da Campanha publicada ou fechada, no idioma pedido (cai no pt, depois em qualquer um). */
export async function readCampaignRegulation(
  db: Database,
  input: { tenantId: string; programCountry: string; campaignId: string; locale: CampaignLocale },
): Promise<{ version: number; locale: CampaignLocale; body: string } | null> {
  const rows = await db.execute<{ version: number; locale: CampaignLocale; body: string }>(sql`
    select r.version, r.locale, r.body
      from game.regulation_version r
      join game.campaign c on c.tenant_id = r.tenant_id and c.id = r.campaign_id
     where r.tenant_id = ${input.tenantId} and r.campaign_id = ${input.campaignId}
       and c.program_country = ${input.programCountry} and c.status in ('published', 'closed')
     order by r.version desc,
              case r.locale when ${input.locale} then 0 when 'pt' then 1 else 2 end
     limit 1`);
  return rows[0] ?? null;
}

export interface FanPrize {
  awardId: string;
  campaignId: string;
  campaignTitle: GameI18n;
  prizeId: string;
  kind: GamePrizeKind;
  name: GameI18n;
  status: Exclude<GamePrizeAwardStatus, 'skipped_minor_holder'>;
  position: number | null;
  awardedAt: Date;
  /** Só para Perfil 18+, com o Prêmio atribuído ou entregue. */
  code: string | null;
}

/**
 * Prêmios da Conta do Perfil no programa. O código do lote só aparece para Perfil 18+ (o Perfil pontua; o Titular
 * recebe). Prêmio pendente com o cliente aparece sem código.
 */
export async function readFanPrizes(
  db: Database,
  box: WebhookSecretBox | null,
  input: { tenantId: string; programCountry: string; profileId: string },
): Promise<FanPrize[]> {
  const rows = await db.execute<{
    award_id: string;
    campaign_id: string;
    campaign_title: GameI18n;
    prize_id: string;
    kind: GamePrizeKind;
    name: GameI18n;
    status: FanPrize['status'];
    position: number | null;
    created_at: string | Date;
    code_cipher: string | null;
    age_band: string;
  }>(sql`
    select w.id as award_id, w.campaign_id, c.title as campaign_title, w.prize_id, pr.kind, pr.name, w.status,
           w.position, w.created_at, pc.code_cipher, me.age_band
      from fan.profile me
      join game.prize_award w on w.tenant_id = me.tenant_id and w.account_id = me.account_id
      join game.campaign c on c.tenant_id = w.tenant_id and c.id = w.campaign_id
      join game.prize pr on pr.tenant_id = w.tenant_id and pr.id = w.prize_id
      left join game.prize_code pc on pc.tenant_id = w.tenant_id and pc.award_id = w.id
     where me.tenant_id = ${input.tenantId} and me.id = ${input.profileId} and me.deleted_at is null
       and w.program_country = ${input.programCountry} and w.status <> 'skipped_minor_holder'
     order by w.created_at desc
     limit 200`);
  return rows.map((r) => {
    let code: string | null = null;
    if (box && r.code_cipher && r.age_band === '18plus' && r.status !== 'pending_client') {
      try {
        code = box.open(r.code_cipher, codeContext(r.prize_id));
      } catch {
        code = null;
      }
    }
    return {
      awardId: r.award_id,
      campaignId: r.campaign_id,
      campaignTitle: r.campaign_title,
      prizeId: r.prize_id,
      kind: r.kind,
      name: r.name,
      status: r.status,
      position: r.position === null ? null : Number(r.position),
      awardedAt: new Date(r.created_at),
      code,
    };
  });
}

/**
 * Regulamento gravado na publicação (a versão mais alta, por idioma). Depois de publicada, a Campanha mostra este
 * texto, nunca um gerado de novo: a ficha do país ou o nome do patrocinador podem ter mudado depois.
 */
export async function campaignRegulation(
  db: Database,
  input: { tenantId: string; campaignId: string },
): Promise<Partial<Record<CampaignLocale, string>>> {
  const rows = await db
    .select({
      version: gameRegulationVersion.version,
      locale: gameRegulationVersion.locale,
      body: gameRegulationVersion.body,
    })
    .from(gameRegulationVersion)
    .where(
      and(
        eq(gameRegulationVersion.tenantId, input.tenantId),
        eq(gameRegulationVersion.campaignId, input.campaignId),
      ),
    )
    .orderBy(asc(gameRegulationVersion.version));
  const out: Partial<Record<CampaignLocale, string>> = {};
  for (const r of rows) out[r.locale as CampaignLocale] = r.body;
  return out;
}

/** Vencedores da Campanha para o painel e a exportação (o id da Conta do cliente, nunca dado pessoal). */
export async function listCampaignAwards(
  db: Database,
  input: { tenantId: string; campaignId: string },
): Promise<
  {
    awardId: string;
    prizeId: string;
    externalAccountId: string;
    profileId: string;
    position: number | null;
    status: GamePrizeAwardStatus;
    deliveredAt: Date | null;
    createdAt: Date;
  }[]
> {
  const rows = await db.execute<{
    id: string;
    prize_id: string;
    external_account_id: string;
    profile_id: string;
    position: number | null;
    status: GamePrizeAwardStatus;
    delivered_at: string | Date | null;
    created_at: string | Date;
  }>(sql`
    select w.id, w.prize_id, a.external_account_id, w.profile_id, w.position, w.status, w.delivered_at, w.created_at
      from game.prize_award w
      join fan.account a on a.tenant_id = w.tenant_id and a.id = w.account_id
     where w.tenant_id = ${input.tenantId} and w.campaign_id = ${input.campaignId}
     order by w.position nulls last, w.created_at`);
  return rows.map((r) => ({
    awardId: r.id,
    prizeId: r.prize_id,
    externalAccountId: r.external_account_id,
    profileId: r.profile_id,
    position: r.position === null ? null : Number(r.position),
    status: r.status,
    deliveredAt: r.delivered_at === null ? null : new Date(r.delivered_at),
    createdAt: new Date(r.created_at),
  }));
}

/** O cliente marca o Prêmio como entregue (atribuído ou pendente que ele resolveu). */
export async function markPrizeDelivered(
  db: Database,
  input: { tenantId: string; awardId: string; actor: string },
): Promise<CampaignResult> {
  const rows = await db
    .update(gamePrizeAward)
    .set({
      status: 'delivered',
      deliveredAt: sql`now()` as never,
      deliveredBy: input.actor,
      updatedAt: sql`now()` as never,
    })
    .where(
      and(
        eq(gamePrizeAward.tenantId, input.tenantId),
        eq(gamePrizeAward.id, input.awardId),
        sql`${gamePrizeAward.status} in ('awarded', 'pending_client')`,
      ),
    )
    .returning({ id: gamePrizeAward.id });
  return rows.length ? { ok: true } : { ok: false, error: 'prize_not_found' };
}

export interface TenantCampaignView extends PublicCampaign {
  programCountry: string;
  legalClassification: string | null;
  organizerAccepted: boolean;
  publishedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  /** Códigos livres e usados por Prêmio. */
  codes: Record<string, { free: number; used: number }>;
  awards: { awarded: number; pendingClient: number; delivered: number; skippedMinorHolder: number };
}

/** Todas as Campanhas do cliente no programa, para o painel (rascunhos e canceladas incluídos). */
export async function listTenantCampaigns(
  db: Database,
  input: { tenantId: string; programCountry: string; campaignId?: string },
): Promise<TenantCampaignView[]> {
  const campaigns = await db
    .select()
    .from(gameCampaign)
    .where(
      and(
        eq(gameCampaign.tenantId, input.tenantId),
        eq(gameCampaign.programCountry, input.programCountry),
        input.campaignId ? eq(gameCampaign.id, input.campaignId) : undefined,
      ),
    )
    .orderBy(sql`${gameCampaign.createdAt} desc`)
    .limit(100);
  if (campaigns.length === 0) return [];
  const ids = sql.join(
    campaigns.map((c) => sql`${c.id}::uuid`),
    sql`, `,
  );
  const [prizes, codes, awards] = await Promise.all([
    db
      .select()
      .from(gamePrize)
      .where(and(eq(gamePrize.tenantId, input.tenantId), sql`${gamePrize.campaignId} in (${ids})`))
      .orderBy(asc(gamePrize.sortOrder), asc(gamePrize.rankFrom), asc(gamePrize.createdAt)),
    db.execute<{ prize_id: string; free: number; used: number }>(sql`
      select pc.prize_id, count(*) filter (where pc.award_id is null)::int as free,
             count(*) filter (where pc.award_id is not null)::int as used
        from game.prize_code pc join game.prize p on p.tenant_id = pc.tenant_id and p.id = pc.prize_id
       where pc.tenant_id = ${input.tenantId} and p.campaign_id in (${ids})
       group by pc.prize_id`),
    db.execute<{ campaign_id: string; status: GamePrizeAwardStatus; n: number }>(sql`
      select campaign_id, status, count(*)::int as n from game.prize_award
       where tenant_id = ${input.tenantId} and campaign_id in (${ids})
       group by campaign_id, status`),
  ]);
  const codeMap = new Map(codes.map((c) => [c.prize_id, { free: c.free, used: c.used }]));
  return campaigns.map((c) =>
    campaignView(
      c,
      prizes.filter((p) => p.campaignId === c.id),
      codeMap,
      awards.filter((a) => a.campaign_id === c.id),
    ),
  );
}

/** A Campanha no formato do painel, a partir das linhas (o publicar usa com Prêmios travados e sem contagens). */
function campaignView(
  c: typeof gameCampaign.$inferSelect,
  mine: (typeof gamePrize.$inferSelect)[],
  codeMap: Map<string, { free: number; used: number }>,
  awards: { status: GamePrizeAwardStatus; n: number }[],
): TenantCampaignView {
  const count = (st: GamePrizeAwardStatus) => awards.find((a) => a.status === st)?.n ?? 0;
  return {
    id: c.id,
    programCountry: c.programCountry,
    basis: c.basis,
    period: c.period,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    status: c.status,
    title: c.title,
    description: c.description,
    currency: c.currency,
    sponsorId: c.sponsorId,
    competitionId: c.competitionId,
    legalClassification: c.legalClassification,
    organizerAccepted: c.organizerAccepted,
    publishedAt: c.publishedAt,
    closedAt: c.closedAt,
    createdAt: c.createdAt,
    prizes: mine.map((p) => ({
      id: p.id,
      kind: p.kind,
      name: p.name,
      description: p.description,
      unitValue: p.unitValue === null ? null : Number(p.unitValue),
      trigger: p.trigger,
      rankFrom: p.rankFrom,
      rankTo: p.rankTo,
      level: p.level,
      achievementId: p.achievementId,
      step: p.step,
      quantity: p.quantity,
    })),
    codes: Object.fromEntries(mine.map((p) => [p.id, codeMap.get(p.id) ?? { free: 0, used: 0 }])),
    awards: {
      awarded: count('awarded'),
      pendingClient: count('pending_client'),
      delivered: count('delivered'),
      skippedMinorHolder: count('skipped_minor_holder'),
    },
  };
}
