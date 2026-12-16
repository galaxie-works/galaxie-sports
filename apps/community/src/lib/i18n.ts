/**
 * Idiomas do App da Comunidade: pt-BR, es e en. A pessoa escolhe (cookie); sem escolha, vale o idioma do Perfil
 * do torcedor com sessão (#2092), depois o `Accept-Language` que o app conhece e, por último, o idioma padrão do
 * cliente.
 */
export const LOCALES = ['pt-BR', 'es', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = 'gca_locale';

export const isLocale = (v: unknown): v is Locale => (LOCALES as readonly unknown[]).includes(v);

/** `pt`, `pt-PT` → pt-BR; `es-AR`, `es-419` → es; `en-US` → en. */
function fromTag(tag: string): Locale | null {
  const base = tag.trim().toLowerCase().split('-')[0];
  if (base === 'pt') return 'pt-BR';
  if (base === 'es') return 'es';
  if (base === 'en') return 'en';
  return null;
}

export function resolveLocale(
  cookie: string | undefined,
  acceptLanguage: string | null,
  siteDefault: string,
  profileLocale?: string | null,
): Locale {
  if (isLocale(cookie)) return cookie;
  const fromProfile = profileLocale ? fromTag(profileLocale) : null;
  if (fromProfile) return fromProfile;
  const tags = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: tag!.trim(), q: q ? Number(q.slice(2)) || 0 : 1 };
    })
    .filter((t) => t.tag && t.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const t of tags) {
    const l = fromTag(t.tag);
    if (l) return l;
  }
  return isLocale(siteDefault) ? siteDefault : 'pt-BR';
}

const pt = {
  signIn: 'Entrar',
  signOut: 'Sair',
  signInLead: 'Entre com a sua conta de {brand} para participar das Comunidades.',
  welcome: 'Olá, {name}!',
  communitiesSoon: 'As Comunidades de {brand} aparecem aqui.',
  chooseProfile: 'Quem vai usar o app agora?',
  chooseProfileLead: 'Escolha o Perfil. Dá para trocar depois.',
  switchProfile: 'Trocar de Perfil',
  teen: '13 a 17 anos',
  confirmTitle: 'Entrar como {name}?',
  confirmLead:
    'Este link de entrada é da conta de {brand} com os Perfis abaixo. Continue só se a conta for sua.',
  confirmYes: 'Sim, é a minha conta',
  confirmNo: 'Não sou eu',
  codeInvalid: 'O link de entrada venceu ou já foi usado. Entre de novo.',
  noProfiles: 'Nenhum Perfil desta conta pode usar o app. Perfis de menores de 13 anos não entram.',
  notFoundTitle: 'App não encontrado',
  notFoundLead: 'Este endereço não tem um App da Comunidade ativo.',
  unavailable: 'O app está indisponível agora. Tente de novo em instantes.',
  retry: 'Tentar de novo',
  language: 'Idioma',
  poweredBy: 'Com a tecnologia Galaxie Sports',
  navCommunities: 'Comunidades',
  navProfile: 'Meu Perfil',
  navShop: 'Shopping',
  tabShop: 'Shopping',
  tabFeed: 'Feed',
  tabGames: 'Jogos',
  tabPlay: 'Jogar',
  tabMembers: 'Membros',
  members: '{n} membros',
  memberOf: 'Você é membro',
  open: 'Abrir',
  loading: 'Carregando…',
  loadMore: 'Ver mais',
  empty: 'Nada por aqui ainda.',
  noCommunities: 'Ainda não há Comunidades abertas.',
  joinToSee: 'Entre na Comunidade (no Feed) para ver os jogos e os membros.',
  adultsOnlyList: 'Só os membros adultos aparecem na lista.',
  roomOpen: 'Sala do Jogo aberta',
  roomSoon: 'Sala abre {when}',
  roomClosed: 'Sala fechada',
  back: 'Voltar',
  profileManaged: 'O Apelido, a foto e a idade são os do seu cadastro em {brand}.',
  error: 'Não deu para carregar agora.',
  notReady: 'O app de {brand} ainda está sendo configurado.',
};

export type Dictionary = typeof pt;

const es: Dictionary = {
  signIn: 'Ingresar',
  signOut: 'Salir',
  signInLead: 'Ingresa con tu cuenta de {brand} para participar de las Comunidades.',
  welcome: '¡Hola, {name}!',
  communitiesSoon: 'Las Comunidades de {brand} aparecen aquí.',
  chooseProfile: '¿Quién va a usar la app ahora?',
  chooseProfileLead: 'Elige el Perfil. Puedes cambiarlo después.',
  switchProfile: 'Cambiar de Perfil',
  teen: '13 a 17 años',
  confirmTitle: '¿Ingresar como {name}?',
  confirmLead:
    'Este enlace de ingreso es de la cuenta de {brand} con los Perfiles de abajo. Sigue solo si la cuenta es tuya.',
  confirmYes: 'Sí, es mi cuenta',
  confirmNo: 'No soy yo',
  codeInvalid: 'El enlace de ingreso venció o ya se usó. Ingresa de nuevo.',
  noProfiles:
    'Ningún Perfil de esta cuenta puede usar la app. Los Perfiles de menores de 13 años no ingresan.',
  notFoundTitle: 'App no encontrada',
  notFoundLead: 'Esta dirección no tiene una App de la Comunidad activa.',
  unavailable: 'La app no está disponible ahora. Prueba de nuevo en un momento.',
  retry: 'Reintentar',
  language: 'Idioma',
  poweredBy: 'Con la tecnología de Galaxie Sports',
  navCommunities: 'Comunidades',
  navProfile: 'Mi Perfil',
  navShop: 'Shopping',
  tabShop: 'Shopping',
  tabFeed: 'Feed',
  tabGames: 'Partidos',
  tabPlay: 'Jugar',
  tabMembers: 'Miembros',
  members: '{n} miembros',
  memberOf: 'Eres miembro',
  open: 'Abrir',
  loading: 'Cargando…',
  loadMore: 'Ver más',
  empty: 'Todavía no hay nada aquí.',
  noCommunities: 'Todavía no hay Comunidades abiertas.',
  joinToSee: 'Unite a la Comunidad (en el Feed) para ver los partidos y los miembros.',
  adultsOnlyList: 'Solo los miembros adultos aparecen en la lista.',
  roomOpen: 'Sala del Partido abierta',
  roomSoon: 'La sala abre {when}',
  roomClosed: 'Sala cerrada',
  back: 'Volver',
  profileManaged: 'El Apodo, la foto y la edad son los de tu cuenta en {brand}.',
  error: 'No se pudo cargar ahora.',
  notReady: 'La app de {brand} todavía se está configurando.',
};

const en: Dictionary = {
  signIn: 'Sign in',
  signOut: 'Sign out',
  signInLead: 'Sign in with your {brand} account to join the Communities.',
  welcome: 'Hi, {name}!',
  communitiesSoon: 'The {brand} Communities show up here.',
  chooseProfile: 'Who is using the app now?',
  chooseProfileLead: 'Pick a Profile. You can switch later.',
  switchProfile: 'Switch Profile',
  teen: 'Ages 13 to 17',
  confirmTitle: 'Sign in as {name}?',
  confirmLead:
    'This sign-in link belongs to the {brand} account with the Profiles below. Continue only if the account is yours.',
  confirmYes: 'Yes, this is my account',
  confirmNo: 'Not me',
  codeInvalid: 'The sign-in link expired or was already used. Sign in again.',
  noProfiles: 'No Profile of this account can use the app. Profiles under 13 cannot join.',
  notFoundTitle: 'App not found',
  notFoundLead: 'This address has no active Community App.',
  unavailable: 'The app is unavailable right now. Try again in a moment.',
  retry: 'Try again',
  language: 'Language',
  poweredBy: 'Powered by Galaxie Sports',
  navCommunities: 'Communities',
  navProfile: 'My Profile',
  navShop: 'Shopping',
  tabShop: 'Shopping',
  tabFeed: 'Feed',
  tabGames: 'Games',
  tabPlay: 'Play',
  tabMembers: 'Members',
  members: '{n} members',
  memberOf: 'You are a member',
  open: 'Open',
  loading: 'Loading…',
  loadMore: 'Load more',
  empty: 'Nothing here yet.',
  noCommunities: 'No Communities are open yet.',
  joinToSee: 'Join the Community (in the Feed) to see the games and the members.',
  adultsOnlyList: 'Only adult members show up in the list.',
  roomOpen: 'Game Room open',
  roomSoon: 'Room opens {when}',
  roomClosed: 'Room closed',
  back: 'Back',
  profileManaged: 'Your nickname, photo and age come from your {brand} account.',
  error: 'Could not load right now.',
  notReady: 'The {brand} app is still being set up.',
};

const DICTIONARIES: Record<Locale, Dictionary> = { 'pt-BR': pt, es, en };

export const dictionary = (locale: Locale): Dictionary => DICTIONARIES[locale];

/** Troca `{chave}` pelos valores. */
export const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
