/**
 * Textos do e-mail ao responsável (#1108). Versão `GUARDIAN_TEXT_VERSION`, ainda sem o aval do advogado: a revisão e
 * as variantes por país ficam no #1113, e nada vai para produção sem o #1114. Francês do Québec (`fr-CA`)
 * antecipado do #1024 por decisão do Wagner (05/12/2026): todo Perfil em francês recebe este texto.
 *
 * O e-mail não leva o nome do adolescente nem dado dele: o responsável vê o cliente, o que é pedido e o link.
 */
import type { GuardianFeature } from '@galaxie/engage';

export const GUARDIAN_LOCALES = ['pt-BR', 'es', 'en', 'fr-CA'] as const;
export type GuardianLocale = (typeof GUARDIAN_LOCALES)[number];

/** Idioma do texto a partir do idioma do Perfil (`pt`, `pt-BR`, `es-CO`, `en-US`…); sem tradução, inglês. */
export function guardianLocale(locale: string): GuardianLocale {
  const lang = locale.slice(0, 2).toLowerCase();
  if (lang === 'pt') return 'pt-BR';
  if (lang === 'es') return 'es';
  if (lang === 'fr') return 'fr-CA';
  return 'en';
}

/** `?lang=` do link da página do responsável (#1983): o idioma do pedido, que vale mais que o do navegador. */
export function guardianPageLang(locale: GuardianLocale): 'pt' | 'en' | 'es' | 'fr' {
  return locale === 'pt-BR' ? 'pt' : locale === 'fr-CA' ? 'fr' : locale;
}

interface Texts {
  subject: (client: string) => string;
  intro: (client: string) => string;
  why: string;
  action: string;
  expires: (days: number) => string;
  ignore: string;
  features: Record<GuardianFeature, string>;
}

const TEXTS: Record<Exclude<GuardianLocale, 'es'>, Texts> = {
  'pt-BR': {
    subject: (c) => `${c}: um adolescente pede a sua autorização`,
    intro: (c) =>
      `Um adolescente informou este e-mail como o do responsável legal dele e pediu autorização para participar dos recursos de torcida de ${c}.`,
    why: 'Pela lei do país, menores de certa idade só podem participar com a autorização de quem é responsável por eles.',
    action:
      'Abra o link abaixo para ver o que ele poderá fazer, quais dados ficam guardados e por quanto tempo. Você escolhe recurso a recurso e pode negar tudo.',
    expires: (d) =>
      `Você tem ${d} dias para decidir. Se autorizar, guarde este e-mail: o mesmo link serve para revogar a autorização quando quiser.`,
    ignore:
      'Se você não é o responsável legal ou não reconhece o pedido, ignore este e-mail: nada será autorizado. O pedido e um código feito a partir deste endereço são apagados 30 dias depois de o link vencer.',
    features: {
      read: 'ler e reagir',
      predict: 'dar palpites',
      earnPoints: 'ganhar pontos',
      ranking: 'aparecer no ranking',
    },
  },
  en: {
    subject: (c) => `${c}: a teen is asking for your permission`,
    intro: (c) =>
      `A teenager entered this email as their parent or legal guardian's and asked for permission to join the fan features of ${c}.`,
    why: 'Under the law of their country, minors below a certain age can only take part with permission from a parent or legal guardian.',
    action:
      'Open the link below to see what they will be able to do, what data is kept and for how long. You choose feature by feature and can refuse everything.',
    expires: (d) =>
      `You have ${d} days to decide. If you give permission, keep this email: the same link lets you withdraw it at any time.`,
    ignore:
      "If you are not the teen's parent or legal guardian, or don't recognize this request, ignore this email: nothing is authorized. The request and a code derived from this address are deleted 30 days after the link expires.",
    features: {
      read: 'read and react',
      predict: 'make predictions',
      earnPoints: 'earn points',
      ranking: 'appear in the leaderboard',
    },
  },
  'fr-CA': {
    subject: (c) => `${c}\u00a0: un adolescent demande votre autorisation`,
    intro: (c) =>
      `Un adolescent a indiqué ce courriel comme celui de son parent ou tuteur légal et demande l’autorisation de participer aux fonctions pour les partisans de ${c}.`,
    why: 'Selon la loi de son pays ou de sa province, les mineurs de moins d’un certain âge ne peuvent participer qu’avec l’autorisation de leur parent ou tuteur légal.',
    action:
      'Ouvrez le lien ci-dessous pour voir ce qu’il pourra faire, quelles données sont conservées et pendant combien de temps. Vous choisissez fonction par fonction et pouvez tout refuser.',
    expires: (d) =>
      `Vous avez ${d} jours pour décider. Si vous donnez votre autorisation, conservez ce courriel\u00a0: le même lien permet de la retirer en tout temps.`,
    ignore:
      'Si vous n’êtes pas le parent ou le tuteur légal de cet adolescent, ou si vous ne reconnaissez pas cette demande, ignorez ce courriel : rien ne sera autorisé. La demande et un code créé à partir de cette adresse sont supprimés 30 jours après l’expiration du lien.',
    features: {
      read: 'lire et réagir',
      predict: 'faire des prédictions',
      earnPoints: 'accumuler des points',
      ranking: 'figurer au classement',
    },
  },
};

/**
 * Termos do espanhol por país (#1113, A7 da revisão): como cada país chama o torcedor e o responsável legal. O tratamento
 * do adulto é sempre "usted". País sem entrada usa os termos da Colômbia, os do texto original.
 */
interface SpanishTerms {
  /** "funciones para {fans}". */
  fans: string;
  /** "como el de {guardianOf}" (o responsável dele). */
  guardianOf: string;
  /** "Si usted no es {guardian}". */
  guardian: string;
}
const ES_DEFAULT: SpanishTerms = {
  fans: 'hinchas',
  guardianOf: 'su representante legal',
  guardian: 'el representante legal',
};
const ES_TERMS: Record<string, SpanishTerms> = {
  MX: {
    fans: 'aficionados',
    guardianOf: 'su madre, padre o tutor',
    guardian: 'la madre, el padre o el tutor',
  },
  CO: ES_DEFAULT,
  CL: {
    fans: 'hinchas',
    guardianOf: 'sus padres o su representante legal',
    guardian: 'el padre, la madre o el representante legal',
  },
  PE: { fans: 'hinchas', guardianOf: 'sus padres o tutores', guardian: 'el padre, la madre o el tutor' },
  AR: { fans: 'hinchas', guardianOf: 'su madre, padre o tutor', guardian: 'la madre, el padre o el tutor' },
  UY: { fans: 'hinchas', guardianOf: 'su madre, padre o tutor', guardian: 'la madre, el padre o el tutor' },
  // Paraguai, Bolívia e Venezuela (mercados do doc 06): o padrão neutro, até o advogado ver cada um
  PY: ES_DEFAULT,
  BO: ES_DEFAULT,
  VE: ES_DEFAULT,
  EC: ES_DEFAULT,
  ES: {
    fans: 'aficionados',
    guardianOf: 'quien ejerce su patria potestad o tutela',
    guardian: 'quien ejerce la patria potestad o tutela',
  },
};

const spanishTexts = (t: SpanishTerms): Texts => ({
  subject: (c) => `${c}: un adolescente pide su autorización`,
  intro: (c) =>
    `Un adolescente indicó este correo como el de ${t.guardianOf} y pidió autorización para participar en las funciones para ${t.fans} de ${c}.`,
  why: 'Según la ley del país, los menores de cierta edad solo pueden participar con la autorización de quien es responsable de ellos.',
  action:
    'Abra el enlace para ver qué podrá hacer, qué datos se guardan y por cuánto tiempo. Usted elige función por función y puede negarlo todo.',
  expires: (d) =>
    `Tiene ${d} días para decidir. Si autoriza, guarde este correo: el mismo enlace sirve para revocar la autorización cuando quiera.`,
  ignore: `Si usted no es ${t.guardian} de este adolescente o no reconoce la solicitud, ignore este correo: no se autoriza nada. La solicitud y un código hecho a partir de esta dirección se borran 30 días después de que venza el enlace.`,
  features: {
    read: 'leer y reaccionar',
    predict: 'hacer pronósticos',
    earnPoints: 'ganar puntos',
    ranking: 'aparecer en el ranking',
  },
});

/** Textos no idioma; em espanhol, com os termos do país do Perfil (ISO 3166-1 alfa-2). */
export const guardianTexts = (locale: GuardianLocale, country?: string): Texts =>
  locale === 'es' ? spanishTexts(ES_TERMS[country?.toUpperCase() ?? ''] ?? ES_DEFAULT) : TEXTS[locale];

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Assunto, texto e HTML do e-mail com o link. */
export function guardianEmail(input: {
  locale: GuardianLocale;
  /** País do Perfil: escolhe os termos do espanhol. */
  country?: string;
  client: string;
  url: string;
  days: number;
}): {
  subject: string;
  text: string;
  html: string;
} {
  const t = guardianTexts(input.locale, input.country);
  const paragraphs = [t.intro(input.client), t.why, t.action];
  const text = [...paragraphs, input.url, t.expires(input.days), t.ignore].join('\n\n');
  const html = [
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p><a href="${escapeHtml(input.url)}">${escapeHtml(input.url)}</a></p>`,
    `<p>${escapeHtml(t.expires(input.days))}</p>`,
    `<p style="color:#666">${escapeHtml(t.ignore)}</p>`,
  ].join('\n');
  return { subject: t.subject(input.client), text, html };
}
