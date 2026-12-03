/**
 * Idiomas do App da Comunidade: pt-BR, es e en. A pessoa escolhe (cookie); sem escolha, vale o `Accept-Language`
 * que o app conhece e, por último, o idioma padrão do cliente.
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
): Locale {
  if (isLocale(cookie)) return cookie;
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
  codeInvalid: 'O link de entrada venceu ou já foi usado. Entre de novo.',
  noProfiles: 'Nenhum Perfil desta conta pode usar o app. Perfis de menores de 13 anos não entram.',
  notFoundTitle: 'App não encontrado',
  notFoundLead: 'Este endereço não tem um App da Comunidade ativo.',
  unavailable: 'O app está indisponível agora. Tente de novo em instantes.',
  language: 'Idioma',
  poweredBy: 'Com a tecnologia Galaxie Sports',
};

export type Dictionary = typeof pt;

const es: Dictionary = {
  signIn: 'Ingresar',
  signOut: 'Salir',
  signInLead: 'Ingresá con tu cuenta de {brand} para participar de las Comunidades.',
  welcome: '¡Hola, {name}!',
  communitiesSoon: 'Las Comunidades de {brand} aparecen acá.',
  chooseProfile: '¿Quién va a usar la app ahora?',
  chooseProfileLead: 'Elegí el Perfil. Podés cambiarlo después.',
  switchProfile: 'Cambiar de Perfil',
  teen: '13 a 17 años',
  codeInvalid: 'El enlace de ingreso venció o ya se usó. Ingresá de nuevo.',
  noProfiles:
    'Ningún Perfil de esta cuenta puede usar la app. Los Perfiles de menores de 13 años no ingresan.',
  notFoundTitle: 'App no encontrada',
  notFoundLead: 'Esta dirección no tiene una App de la Comunidad activa.',
  unavailable: 'La app no está disponible ahora. Probá de nuevo en un momento.',
  language: 'Idioma',
  poweredBy: 'Con la tecnología de Galaxie Sports',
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
  codeInvalid: 'The sign-in link expired or was already used. Sign in again.',
  noProfiles: 'No Profile of this account can use the app. Profiles under 13 cannot join.',
  notFoundTitle: 'App not found',
  notFoundLead: 'This address has no active Community App.',
  unavailable: 'The app is unavailable right now. Try again in a moment.',
  language: 'Language',
  poweredBy: 'Powered by Galaxie Sports',
};

const DICTIONARIES: Record<Locale, Dictionary> = { 'pt-BR': pt, es, en };

export const dictionary = (locale: Locale): Dictionary => DICTIONARIES[locale];

/** Troca `{chave}` pelos valores. */
export const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
