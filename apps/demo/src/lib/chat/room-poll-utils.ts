/** Enquete da sala pelo painel (#984): prazos e limites, iguais no navegador e no servidor. */

/** Minutos de votação, ou `game` (até 1 h depois do fim previsto do jogo, como a enquete sem prazo da API). */
export const ROOM_POLL_DURATIONS = [5, 10, 15, 30, 'game'] as const;
export type RoomPollDuration = (typeof ROOM_POLL_DURATIONS)[number];

/** Opções no painel (a API aceita até 10 na enquete escrita; na sala ao vivo mais que 6 não se lê). */
export const ROOM_POLL_MAX_OPTIONS = 6;

export const isRoomPollDuration = (v: unknown): v is RoomPollDuration =>
  (ROOM_POLL_DURATIONS as readonly unknown[]).includes(v);
