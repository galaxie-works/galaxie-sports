/**
 * Modelos prontos de enquete para a Sala do Jogo (#984). O moderador escolhe um no painel, o modelo preenche a
 * pergunta e as opções no idioma do painel, e ele pode editar antes de lançar (o texto passa pela base de regras como
 * qualquer enquete, #969). Sem dinheiro, odds nem prêmio: só opinião do torcedor.
 *
 * Cada modelo tem um texto geral (`*`) e, quando o jeito de falar muda, um texto por esporte (slug de `core.sport`).
 * Esporte sem texto próprio usa o geral; modelo sem texto geral só aparece nos esportes que ele cita.
 */
export const ROOM_POLL_LOCALES = ['pt-BR', 'es', 'en'] as const;
export type RoomPollLocale = (typeof ROOM_POLL_LOCALES)[number];

export const ROOM_POLL_TEMPLATE_IDS = ['first_score', 'winner', 'next_period', 'referee', 'mood'] as const;
export type RoomPollTemplateId = (typeof ROOM_POLL_TEMPLATE_IDS)[number];

/** `{home}` e `{away}` viram o nome dos times do jogo. */
interface TemplateText {
  question: string;
  options: string[];
}
type ByLocale = Record<RoomPollLocale, TemplateText>;
type TemplateDef = Partial<Record<string, ByLocale>>;

const HOME = '{home}';
const AWAY = '{away}';

const TEMPLATES: Record<RoomPollTemplateId, TemplateDef> = {
  first_score: {
    '*': {
      'pt-BR': { question: 'Quem pontua primeiro?', options: [HOME, AWAY] },
      es: { question: '¿Quién anota primero?', options: [HOME, AWAY] },
      en: { question: 'Who scores first?', options: [HOME, AWAY] },
    },
    football: {
      'pt-BR': { question: 'Quem marca primeiro?', options: [HOME, AWAY, 'Ninguém'] },
      es: { question: '¿Quién marca primero?', options: [HOME, AWAY, 'Nadie'] },
      en: { question: 'Who scores first?', options: [HOME, AWAY, 'No one'] },
    },
  },
  winner: {
    '*': {
      'pt-BR': { question: 'Quem vence?', options: [HOME, AWAY] },
      es: { question: '¿Quién gana?', options: [HOME, AWAY] },
      en: { question: 'Who wins?', options: [HOME, AWAY] },
    },
    football: {
      'pt-BR': { question: 'Quem vence?', options: [HOME, 'Empate', AWAY] },
      es: { question: '¿Quién gana?', options: [HOME, 'Empate', AWAY] },
      en: { question: 'Who wins?', options: [HOME, 'Draw', AWAY] },
    },
  },
  next_period: {
    football: {
      'pt-BR': { question: 'Sai mais um gol no jogo?', options: ['Sim', 'Não'] },
      es: { question: '¿Habrá otro gol en el partido?', options: ['Sí', 'No'] },
      en: { question: 'Will there be another goal?', options: ['Yes', 'No'] },
    },
    basketball: {
      'pt-BR': { question: 'Quem vence o próximo quarto?', options: [HOME, AWAY] },
      es: { question: '¿Quién gana el próximo cuarto?', options: [HOME, AWAY] },
      en: { question: 'Who wins the next quarter?', options: [HOME, AWAY] },
    },
    volleyball: {
      'pt-BR': { question: 'Quem leva o próximo set?', options: [HOME, AWAY] },
      es: { question: '¿Quién gana el próximo set?', options: [HOME, AWAY] },
      en: { question: 'Who takes the next set?', options: [HOME, AWAY] },
    },
  },
  referee: {
    '*': {
      'pt-BR': {
        question: 'Que nota você dá para a arbitragem?',
        options: ['Ótima', 'Boa', 'Regular', 'Ruim'],
      },
      es: { question: '¿Qué nota le das al arbitraje?', options: ['Excelente', 'Bueno', 'Regular', 'Malo'] },
      en: { question: 'How would you rate the officiating?', options: ['Great', 'Good', 'Fair', 'Poor'] },
    },
    football: {
      'pt-BR': { question: 'Que nota você dá para o juiz?', options: ['Ótima', 'Boa', 'Regular', 'Ruim'] },
      es: { question: '¿Qué nota le das al árbitro?', options: ['Excelente', 'Bueno', 'Regular', 'Malo'] },
      en: { question: 'How would you rate the referee?', options: ['Great', 'Good', 'Fair', 'Poor'] },
    },
  },
  mood: {
    '*': {
      'pt-BR': { question: 'Como está o jogo até agora?', options: ['Ótimo', 'Bom', 'Morno', 'Fraco'] },
      es: { question: '¿Cómo viene el partido?', options: ['Excelente', 'Bueno', 'Tibio', 'Flojo'] },
      en: { question: 'How is the game so far?', options: ['Great', 'Good', 'Slow', 'Poor'] },
    },
  },
};

export interface RoomPollTemplate {
  id: RoomPollTemplateId;
  question: string;
  options: string[];
}

/**
 * Idioma do painel no idioma dos modelos (`es-AR` e outros `es-*` usam `es`). Vazio fica em pt-BR; idioma sem
 * modelo (`fr`, `de`…), inglês (#2212).
 */
export function roomPollLocale(locale: string): RoomPollLocale {
  if (locale === 'pt-BR' || locale.startsWith('pt')) return 'pt-BR';
  if (locale.startsWith('es')) return 'es';
  if (locale.startsWith('en')) return 'en';
  return locale.trim() ? 'en' : 'pt-BR';
}

/** Modelos do esporte, já com os times do jogo, no idioma do painel. */
export function roomPollTemplates(
  sport: string,
  locale: string,
  teams: { home: string; away: string },
): RoomPollTemplate[] {
  const lang = roomPollLocale(locale);
  const fill = (s: string) => s.replaceAll(HOME, teams.home).replaceAll(AWAY, teams.away);
  const out: RoomPollTemplate[] = [];
  for (const id of ROOM_POLL_TEMPLATE_IDS) {
    const def = TEMPLATES[id];
    const text = (def[sport] ?? def['*'])?.[lang];
    if (!text) continue;
    out.push({ id, question: fill(text.question), options: text.options.map(fill) });
  }
  return out;
}
