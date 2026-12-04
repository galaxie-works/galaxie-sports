/**
 * Posts automáticos do jogo no Feed das Comunidades (#1367), sem banco nem HTTP: quais posts o jogo pede agora e o
 * texto deles em pt, es e en. O post guarda os dados e o texto pronto nos três idiomas; quem lê escolhe o idioma.
 *
 * - **Próximo jogo:** nas 24 h antes do início.
 * - **Começou, gols e fim:** só para jogo acompanhado ao vivo (como no chat, #965): detalhe que chega horas depois do
 *   fim não despeja o jogo inteiro no Feed. Gol anulado pelo VAR continua, marcado como anulado.
 * - Sem IA e sem créditos. Tom personalizado é função paga da Cosmos (#1009). Loja nunca vira post.
 *
 * A chave (`key`) é a mesma enquanto o fato for o mesmo: o banco tem um post por chave, jogo e Comunidade, então
 * reprocessar o jogo só atualiza o que mudou.
 */
import { gameText, type DesiredGameMessage, type GameText } from './chat-game.js';

export const COMMUNITY_AUTO_KINDS = ['upcoming', 'kickoff', 'goal', 'full_time'] as const;
export type CommunityAutoKind = (typeof COMMUNITY_AUTO_KINDS)[number];

/** Quanto antes do início o "próximo jogo" aparece. */
export const UPCOMING_WINDOW_MS = 24 * 3_600_000;

const LIVE = new Set(['live', 'break']);
const STARTED = new Set(['live', 'break', 'finished', 'suspended']);

export interface AutoPostGoal extends Pick<
  DesiredGameMessage,
  'key' | 'minute' | 'extra' | 'detail' | 'score' | 'cancelled'
> {
  team: { id: string; name: string } | null;
  player: string | null;
}

export interface AutoPostInput {
  status: string;
  startsAt: number;
  now: number;
  home: { id: string; name: string } | null;
  away: { id: string; name: string } | null;
  /** Placar atual do jogo (o do fim de jogo). */
  score: { home: number; away: number } | null;
  /** Gols pedidos pela linha do tempo (`desiredGameMessages`, só os do tipo `goal`), com nomes. */
  goals: readonly AutoPostGoal[];
  /** O jogo já tem post de começo ou de gol (foi acompanhado ao vivo). */
  followed: boolean;
}

export interface DesiredAutoPost {
  /** Gravado em `auto_kind`: o tipo, e no gol o tipo com a chave do lance (`goal:<time>:<jogador>:<minuto>`). */
  key: string;
  kind: CommunityAutoKind;
  data: Record<string, unknown> & { text: GameText };
}

const vs = (i: AutoPostInput) => `${i.home?.name ?? '?'} x ${i.away?.name ?? '?'}`;

export function desiredAutoPosts(i: AutoPostInput): DesiredAutoPost[] {
  const out: DesiredAutoPost[] = [];
  const teams = { home: i.home, away: i.away };
  if (i.status === 'scheduled' && i.startsAt > i.now && i.startsAt - i.now <= UPCOMING_WINDOW_MS)
    out.push({
      key: 'upcoming',
      kind: 'upcoming',
      data: {
        ...teams,
        starts_at: new Date(i.startsAt).toISOString(),
        text: {
          'pt-BR': `📅 Próximo jogo: ${vs(i)}.`,
          es: `📅 Próximo partido: ${vs(i)}.`,
          en: `📅 Next match: ${vs(i)}.`,
        },
      },
    });
  const create = LIVE.has(i.status) || i.followed;
  if (!create || !STARTED.has(i.status)) return out;
  out.push({
    key: 'kickoff',
    kind: 'kickoff',
    data: {
      ...teams,
      text: gameText({
        kind: 'kickoff',
        minute: null,
        extra: null,
        detail: null,
        team: null,
        player: null,
        score: null,
      }),
    },
  });
  for (const g of i.goals)
    out.push({
      key: g.key,
      kind: 'goal',
      data: {
        ...teams,
        minute: g.minute,
        extra: g.extra,
        team: g.team,
        player: g.player,
        score: g.score,
        cancelled: g.cancelled,
        text: gameText({
          kind: 'goal',
          minute: g.minute,
          extra: g.extra,
          detail: g.detail,
          team: g.team,
          player: g.player,
          score: g.score,
          cancelled: g.cancelled,
        }),
      },
    });
  if (i.status === 'finished')
    out.push({
      key: 'full_time',
      kind: 'full_time',
      data: {
        ...teams,
        score: i.score,
        text: gameText({
          kind: 'full_time',
          minute: null,
          extra: null,
          detail: null,
          team: null,
          player: null,
          score: i.score,
        }),
      },
    });
  return out;
}

/** O tipo de um `auto_kind` gravado (`goal:...` → `goal`). */
export const autoKindOf = (stored: string): string => stored.split(':', 1)[0]!;

// ---------------------------------------------------------------- Enquetes automáticas do jogo (#947)

export const AUTO_POLL_KINDS = ['first_scorer', 'man_of_match'] as const;
export type AutoPollKind = (typeof AUTO_POLL_KINDS)[number];

/** A pergunta da enquete automática nos três idiomas (a gravada é a de pt-BR). */
export const AUTO_POLL_QUESTIONS: Record<AutoPollKind, GameText> = {
  first_scorer: { 'pt-BR': 'Quem marca primeiro?', es: '¿Quién anota primero?', en: 'Who scores first?' },
  man_of_match: {
    'pt-BR': 'Quem foi o craque do jogo?',
    es: '¿Quién fue la figura del partido?',
    en: 'Who was the player of the match?',
  },
};

export const autoPollQuestion = (autoKind: string | null): GameText | null =>
  autoKind && (AUTO_POLL_KINDS as readonly string[]).includes(autoKind)
    ? AUTO_POLL_QUESTIONS[autoKind as AutoPollKind]
    : null;

/** Quanto tempo o craque do jogo automático fica aberto depois do fim. */
export const AUTO_MOM_OPEN_MS = 12 * 3_600_000;

/**
 * Quais enquetes automáticas o jogo pede agora: "quem marca primeiro?" nas 24 h antes do início (fecha no início) e
 * o craque do jogo quando o jogo termina (fica aberto 12 h). Fora dessas janelas, nada (a repetição não cria outra).
 */
export function desiredAutoPolls(i: {
  status: string;
  startsAt: number;
  /** Quando o jogo terminou (a última mudança do jogo encerrado). */
  endedAt: number | null;
  now: number;
  hasTeams: boolean;
}): { kind: AutoPollKind; closesAt: number }[] {
  const out: { kind: AutoPollKind; closesAt: number }[] = [];
  if (
    i.hasTeams &&
    i.status === 'scheduled' &&
    i.startsAt > i.now &&
    i.startsAt - i.now <= UPCOMING_WINDOW_MS
  )
    out.push({ kind: 'first_scorer', closesAt: i.startsAt });
  if (i.status === 'finished' && i.endedAt !== null && i.now - i.endedAt < AUTO_MOM_OPEN_MS)
    out.push({ kind: 'man_of_match', closesAt: i.endedAt + AUTO_MOM_OPEN_MS });
  return out;
}
