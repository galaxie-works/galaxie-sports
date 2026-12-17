/** Textos do app de smart TV (#710): poucos, nos idiomas dos widgets. */
import type { WidgetLocale } from '@galaxie/widgets';

export interface SmartTvTexts {
  menu: string;
  home: string;
  competition: string;
  settings: string;
  today: string;
  live: string;
  tomorrow: string;
  seeCompetition: string;
  language: string;
  country: string;
  countryHint: string;
  channel: string;
  hint: string;
}

const PT: SmartTvTexts = {
  menu: 'Menu',
  home: 'Início',
  competition: 'Campeonato',
  settings: 'Ajustes',
  today: 'Hoje',
  live: 'Ao vivo',
  tomorrow: 'Amanhã',
  seeCompetition: 'Ver campeonato',
  language: 'Idioma',
  country: 'País',
  countryHint: 'Define os canais e as plataformas de onde assistir.',
  channel: 'canal',
  hint: 'Setas para andar, OK para escolher, Voltar para sair da tela.',
};

const ES: SmartTvTexts = {
  menu: 'Menú',
  home: 'Inicio',
  competition: 'Torneo',
  settings: 'Ajustes',
  today: 'Hoy',
  live: 'En vivo',
  tomorrow: 'Mañana',
  seeCompetition: 'Ver torneo',
  language: 'Idioma',
  country: 'País',
  countryHint: 'Define los canales y las plataformas dónde ver.',
  channel: 'canal',
  hint: 'Flechas para moverte, OK para elegir, Volver para salir de la pantalla.',
};

const EN: SmartTvTexts = {
  menu: 'Menu',
  home: 'Home',
  competition: 'Competition',
  settings: 'Settings',
  today: 'Today',
  live: 'Live',
  tomorrow: 'Tomorrow',
  seeCompetition: 'See competition',
  language: 'Language',
  country: 'Country',
  countryHint: 'Sets the channels and platforms where to watch.',
  channel: 'channel',
  hint: 'Arrows to move, OK to choose, Back to leave the screen.',
};

export function smartTvTexts(locale: WidgetLocale): SmartTvTexts {
  if (locale === 'es') return ES;
  if (locale === 'en' || locale === 'fr') return EN;
  return PT;
}

/** Países da tela de ajustes: os mercados com onde assistir. O nome fica no idioma do país. */
export const SMARTTV_MARKETS = [
  { code: 'BR', name: 'Brasil' },
  { code: 'AR', name: 'Argentina' },
  { code: 'MX', name: 'México' },
  { code: 'CO', name: 'Colombia' },
  { code: 'CL', name: 'Chile' },
  { code: 'US', name: 'United States' },
] as const;
