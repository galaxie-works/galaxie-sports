/**
 * Dicionários da demo, montados a partir dos assuntos em `messages/` (cada arquivo traz os três idiomas
 * lado a lado). Puro: o servidor lê inteiro; o navegador recebe só os assuntos de `CLIENT_NAMESPACES`.
 */
import { LOCALES, type Locale } from './config';
import admin from './messages/admin';
import auth from './messages/auth';
import channels from './messages/channels';
import client from './messages/client';
import code from './messages/code';
import common from './messages/common';
import cosmos from './messages/cosmos';
import countryPolicies from './messages/country-policies';
import cosmosStaff from './messages/cosmos-staff';
import crests from './messages/crests';
import docs from './messages/docs';
import email from './messages/email';
import eventCorrections from './messages/event-corrections';
import landing from './messages/landing';
import chatPanel from './messages/chat-panel';
import chatPolls from './messages/chat-polls';
import moderation from './messages/moderation';
import moderationLists from './messages/moderation-lists';
import multisport from './messages/multisport';
import narrationAdmin from './messages/narration-admin';
import guardian from './messages/guardian';
import shopping from './messages/shopping';
import signup from './messages/signup';
import communities from './messages/communities';
import campaigns from './messages/campaigns';
import gamification from './messages/gamification';
import catalogCuration from './messages/catalog-curation';
import sponsors from './messages/sponsors';
import equestrian from './messages/equestrian';
import media from './messages/media';
import event from './messages/event';
import feedback from './messages/feedback';
import lineup from './messages/lineup';
import live from './messages/live';
import nav from './messages/nav';
import notifications from './messages/notifications';
import ops from './messages/ops';
import pages from './messages/pages';
import platformStaff from './messages/platform-staff';
import race from './messages/race';
import relatedAdmin from './messages/related-admin';
import requests from './messages/requests';
import review from './messages/review';
import screens from './messages/screens';
import search from './messages/search';
import settings from './messages/settings';
import shell from './messages/shell';
import site from './messages/site';
import sport from './messages/sport';
import team from './messages/team';
import webhooks from './messages/webhooks';
import smarttv from './messages/smarttv';
import webhooksAdmin from './messages/webhooks-admin';

export const NAMESPACES = {
  admin,
  auth,
  channels,
  chatPanel,
  chatPolls,
  client,
  code,
  common,
  cosmos,
  countryPolicies,
  cosmosStaff,
  crests,
  docs,
  email,
  equestrian,
  eventCorrections,
  event,
  feedback,
  landing,
  moderation,
  moderationLists,
  multisport,
  narrationAdmin,
  guardian,
  shopping,
  signup,
  communities,
  gamification,
  catalogCuration,
  campaigns,
  sponsors,
  lineup,
  live,
  media,
  nav,
  notifications,
  ops,
  pages,
  platformStaff,
  race,
  relatedAdmin,
  requests,
  review,
  screens,
  search,
  settings,
  shell,
  site,
  smarttv,
  sport,
  team,
  webhooks,
  webhooksAdmin,
};

type Namespaces = typeof NAMESPACES;
export type Dictionary = { [K in keyof Namespaces]: Namespaces[K]['pt-BR'] };

function build(locale: Locale): Dictionary {
  return Object.fromEntries(
    Object.entries(NAMESPACES).map(([name, messages]) => [name, messages[locale]]),
  ) as Dictionary;
}

export const DICTIONARIES = Object.fromEntries(LOCALES.map((l) => [l, build(l)])) as Record<
  Locale,
  Dictionary
>;

export const getDictionary = (locale: Locale): Dictionary => DICTIONARIES[locale];

/** Assuntos usados por componentes do navegador (vão no payload da página, por isso só estes). */
export const CLIENT_NAMESPACES = [
  'admin',
  'auth',
  'channels',
  'chatPanel',
  'chatPolls',
  'client',
  'code',
  'common',
  'countryPolicies',
  'cosmos',
  'cosmosStaff',
  'crests',
  'eventCorrections',
  'feedback',
  'lineup',
  'live',
  'media',
  'moderation',
  'moderationLists',
  'catalogCuration',
  'narrationAdmin',
  'shopping',
  'signup',
  'communities',
  'gamification',
  'campaigns',
  'sponsors',
  'nav',
  'notifications',
  'ops',
  'platformStaff',
  'relatedAdmin',
  'review',
  'screens',
  'search',
  'settings',
  'shell',
  'sport',
  'webhooks',
  'webhooksAdmin',
] as const;
type ClientNamespace = (typeof CLIENT_NAMESPACES)[number];
export type ClientDictionary = Pick<Dictionary, ClientNamespace>;

/**
 * Páginas públicas (apresentação, login, termos e privacidade): só o que os componentes delas usam. Os
 * textos do app logado (operação, administração, código) não vão no HTML de quem não entrou.
 */
export const PUBLIC_NAMESPACES = [
  'auth',
  'common',
  'shell',
  'signup',
] as const satisfies readonly ClientNamespace[];

/** Exemplo público: as páginas de jogo, time, campeonato e jogador, sem busca, código e operação. */
export const EXAMPLE_NAMESPACES = [
  'common',
  'live',
  'media',
  'nav',
  'shell',
  'sport',
] as const satisfies readonly ClientNamespace[];

/**
 * Assuntos do dicionário para o navegador. Com uma lista menor, o tipo continua o do app inteiro: quem
 * monta a árvore garante que os componentes dela só leem os assuntos enviados.
 */
export function clientDictionary(
  locale: Locale,
  namespaces: readonly ClientNamespace[] = CLIENT_NAMESPACES,
): ClientDictionary {
  const dict = DICTIONARIES[locale];
  return Object.fromEntries(namespaces.map((ns) => [ns, dict[ns]])) as ClientDictionary;
}
