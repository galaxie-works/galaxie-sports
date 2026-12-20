/**
 * Textos dos e-mails do ciclo de vida do tenant (plataforma comercial F3, decisão 11), nos três idiomas: inglês,
 * espanhol neutro (com tú) e português do Brasil. Fonte única (#2213): o worker (`tenant.lifecycle`) e o console da
 * demo (boas-vindas no provisionamento) leem daqui. O idioma é o de cada pessoa (`user.locale`, gravado no login e na
 * troca de idioma), com o da organização (`billing.organization.locale`) como reserva; `mailLocale` reduz qualquer tag
 * a um dos três. Variáveis entre chaves (`{brand}`, `{owner}`, `{date}`, `{days}`, `{day}`, `{module}`) são preenchidas por `fill`.
 */
export const MAIL_LOCALES = ['pt-BR', 'en', 'es'] as const;
export type MailLocale = (typeof MAIL_LOCALES)[number];

/**
 * `pt-BR`, `en`, `es-AR`, `es-MX`… → um dos três. Sem idioma, pt-BR (o padrão da organização); idioma que os
 * e-mails não falam (`fr`, `de`…), inglês, como a demo e os widgets (#2212).
 */
export function mailLocale(locale: string | null | undefined): MailLocale {
  const lower = (locale ?? '').trim().toLowerCase();
  if (!lower) return 'pt-BR';
  const language = lower.split(/[-_]/)[0];
  if (language === 'pt') return 'pt-BR';
  if (language === 'en') return 'en';
  if (language === 'es') return 'es';
  return 'en';
}

export function fill(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** Um e-mail do ciclo de vida: assunto (singular e plural quando há `{days}`), parágrafos, passos e o botão. */
export interface LifecycleMailText {
  subject: string;
  /** Assunto quando `{days}` é 1 (ausente = o mesmo). */
  subjectOne?: string;
  intro: string;
  /** Abertura sem a data (quando o prazo não existe); ausente = `intro`. */
  introNoDate?: string;
  body: string;
  /** Passos numerados depois do corpo (o checklist das boas-vindas). */
  steps?: string[];
  /** Nota miúda depois do botão. */
  footnote?: string;
  /** Rótulo do botão principal; `store` leva à loja, `console` ao console. */
  action: 'store' | 'console';
}

export interface MailTexts {
  greeting: string;
  greetingNoName: string;
  signature: string;
  actions: { console: string; store: string };
  welcome: LifecycleMailText;
  trial_reminder: LifecycleMailText;
  trial_expired: LifecycleMailText;
  module_trial_ending: LifecycleMailText;
  suspended: LifecycleMailText;
  cancelled: LifecycleMailText;
  /** Uso do mês contra a faixa (#1138): 80%, 100% e acima. Variáveis `{used}`, `{limit}`, `{overage}`, `{metric}`, `{module}`. */
  usage_warn: LifecycleMailText;
  usage_full: LifecycleMailText;
  usage_over: LifecycleMailText;
  /** Nome da medida no texto do aviso de uso; `other` para a que não tem nome próprio. */
  usageMetrics: Record<
    'widget_views' | 'peak_connections' | 'active_markets' | 'enriched_games' | 'other',
    string
  >;
  /** O que aparece no lugar do módulo nas faixas de capacidade (visualizações e pico de toda a organização). */
  capacity: string;
  /** De quem é a faixa, no começo do aviso de uso: da marca (módulo) ou da organização (capacidade, #1965). */
  usageOwner: Record<'brand' | 'organization', string>;
}

export const MAIL_TEXTS: Record<MailLocale, MailTexts> = {
  'pt-BR': {
    greeting: 'Olá, {name}!',
    greetingNoName: 'Olá!',
    signature: 'Galaxie Works',
    actions: { console: 'Abrir o console', store: 'Ver planos e módulos' },
    welcome: {
      subject: 'Boas-vindas à Galaxie Sports: {brand} está pronta',
      intro:
        'A marca {brand} está provisionada em modo de teste até {date}, com os módulos do Fan Experience e dado de produção.',
      introNoDate:
        'A marca {brand} está provisionada em modo de teste, com os módulos do Fan Experience e dado de produção.',
      body: 'Os quatro passos da primeira sessão estão no topo do console; cada um se marca sozinho quando acontece:',
      steps: [
        'Primeira chamada: rode o curl pronto com a sua chave de teste.',
        'Um widget no ar: instale o embed do widget de exemplo numa página do seu site.',
        'Convide alguém: a pessoa aceita o convite por e-mail.',
        'Escolha o plano: Planos e módulos mostra o preço previsto e os módulos para testar.',
      ],
      action: 'console',
      footnote:
        'As chaves secretas apareceram uma única vez, no fim do cadastro. Guarde-as num cofre; a chave de teste não conta na cota de produção.',
    },
    trial_reminder: {
      subject: 'O teste da marca {brand} termina em {days} dias',
      subjectOne: 'O teste da marca {brand} termina amanhã',
      intro: 'A marca {brand} está no dia {day} do teste da Galaxie Sports; o prazo termina em {date}.',
      body: 'Para seguir com a API e os widgets depois do prazo, escolha um plano em Planos e módulos. Sem plano, as chaves e os widgets param de responder quando o teste termina; os dados ficam guardados.',
      action: 'store',
    },
    trial_expired: {
      subject: 'O teste da marca {brand} terminou',
      intro:
        'O prazo do teste da marca {brand} venceu em {date}. As chaves respondem com o aviso de teste encerrado e os widgets estão congelados.',
      body: 'Escolha um plano em Planos e módulos para voltar ao ar com tudo como estava: nada foi apagado.',
      action: 'store',
    },
    module_trial_ending: {
      subject: 'O teste do módulo {module} termina em {days} dias',
      subjectOne: 'O teste do módulo {module} termina amanhã',
      intro: 'O teste do módulo {module} na marca {brand} termina em {date}.',
      body: 'Contrate o módulo antes do fim para ele não sair dos seus direitos. O resto da conta continua como está.',
      action: 'store',
    },
    suspended: {
      subject: 'A conta da marca {brand} foi suspensa',
      intro:
        'A marca {brand} está suspensa desde {date}: as chaves respondem com o aviso de assinatura suspensa e os widgets estão congelados.',
      body: 'Regularize em Planos e módulos ou fale com o time da Galaxie para reativar a conta. Nada foi apagado.',
      action: 'store',
    },
    cancelled: {
      subject: 'A conta da marca {brand} foi cancelada',
      intro:
        'A marca {brand} foi cancelada em {date}. Nada foi apagado: os dados ficam guardados pelo prazo da política de retenção.',
      body: 'Para voltar, fale com o time da Galaxie pelo console.',
      action: 'console',
    },
    usage_warn: {
      subject: '{owner} já usou 80% da faixa de {metric} do mês',
      intro: '{owner} está em {used} de {limit} {metric} ({module}) neste mês.',
      body: 'Nada sai do ar: a API e os widgets continuam respondendo. Se o uso passar da faixa, o que exceder entra como excedente no fechamento do mês. Para mudar a faixa, abra Planos e módulos.',
      action: 'store',
    },
    usage_full: {
      subject: '{owner} chegou à faixa de {metric} do mês',
      intro: '{owner} chegou a {used} de {limit} {metric} ({module}) neste mês.',
      body: 'Nada sai do ar: a API e os widgets continuam respondendo. Daqui em diante, o que passar da faixa entra como excedente no fechamento do mês. Para subir a faixa, abra Planos e módulos.',
      action: 'store',
    },
    usage_over: {
      subject: '{owner} passou da faixa de {metric} do mês',
      intro: '{owner} está em {used} de {limit} {metric} ({module}) neste mês: {overage} acima da faixa.',
      body: 'Nada sai do ar: a API e os widgets continuam respondendo. O excedente entra no fechamento do mês. Para subir a faixa e evitar excedente nos próximos meses, abra Planos e módulos.',
      action: 'store',
    },
    usageMetrics: {
      widget_views: 'visualizações de widget',
      peak_connections: 'conexões ao mesmo tempo',
      active_markets: 'países',
      enriched_games: 'jogos enriquecidos',
      other: 'de uso',
    },
    capacity: 'capacidade',
    usageOwner: { brand: 'A marca {name}', organization: 'A organização {name}' },
  },
  en: {
    greeting: 'Hi, {name}!',
    greetingNoName: 'Hi!',
    signature: 'Galaxie Works',
    actions: { console: 'Open the console', store: 'See plans and modules' },
    welcome: {
      subject: 'Welcome to Galaxie Sports: {brand} is ready',
      intro:
        '{brand} is provisioned in trial mode until {date}, with the Fan Experience modules and production data.',
      introNoDate:
        '{brand} is provisioned in trial mode, with the Fan Experience modules and production data.',
      body: 'The four first-session steps are at the top of the console; each one is checked off on its own when it happens:',
      steps: [
        'First call: run the ready-made curl with your test key.',
        'A widget live: install the sample widget embed on a page of your site.',
        'Invite someone: they accept the invitation by email.',
        'Choose your plan: Plans and modules shows the expected price and the modules you can try.',
      ],
      action: 'console',
      footnote:
        'The secret keys were shown only once, at the end of sign-up. Keep them in a vault; the test key does not count against the production quota.',
    },
    trial_reminder: {
      subject: "{brand}'s trial ends in {days} days",
      subjectOne: "{brand}'s trial ends tomorrow",
      intro: '{brand} is on day {day} of its Galaxie Sports trial; it ends on {date}.',
      body: 'To keep the API and the widgets running after that, choose a plan in Plans and modules. Without a plan, the keys and widgets stop responding when the trial ends; your data is kept.',
      action: 'store',
    },
    trial_expired: {
      subject: "{brand}'s trial has ended",
      intro:
        "{brand}'s trial ended on {date}. The keys now answer with the trial-ended notice and the widgets are frozen.",
      body: 'Choose a plan in Plans and modules to come back exactly as you were: nothing was deleted.',
      action: 'store',
    },
    module_trial_ending: {
      subject: 'The {module} module trial ends in {days} days',
      subjectOne: 'The {module} module trial ends tomorrow',
      intro: 'The {module} module trial on {brand} ends on {date}.',
      body: 'Subscribe to the module before then so it stays in your entitlements. The rest of the account goes on as it is.',
      action: 'store',
    },
    suspended: {
      subject: "{brand}'s account has been suspended",
      intro:
        '{brand} has been suspended since {date}: the keys answer with the subscription-suspended notice and the widgets are frozen.',
      body: 'Settle it in Plans and modules or contact the Galaxie team to reactivate the account. Nothing was deleted.',
      action: 'store',
    },
    cancelled: {
      subject: "{brand}'s account has been cancelled",
      intro:
        '{brand} was cancelled on {date}. Nothing was deleted: the data is kept for the retention period.',
      body: 'To come back, contact the Galaxie team through the console.',
      action: 'console',
    },
    usage_warn: {
      subject: '{owner} has used 80% of its monthly {metric} tier',
      intro: '{owner} is at {used} of {limit} {metric} ({module}) this month.',
      body: 'Nothing goes offline: the API and the widgets keep responding. If usage goes past the tier, the excess is billed as overage when the month closes. To change the tier, open Plans and modules.',
      action: 'store',
    },
    usage_full: {
      subject: '{owner} has reached its monthly {metric} tier',
      intro: '{owner} has reached {used} of {limit} {metric} ({module}) this month.',
      body: 'Nothing goes offline: the API and the widgets keep responding. From here on, anything past the tier is billed as overage when the month closes. To raise the tier, open Plans and modules.',
      action: 'store',
    },
    usage_over: {
      subject: '{owner} has gone past its monthly {metric} tier',
      intro: '{owner} is at {used} of {limit} {metric} ({module}) this month: {overage} above the tier.',
      body: 'Nothing goes offline: the API and the widgets keep responding. The overage is billed when the month closes. To raise the tier and avoid overage in the coming months, open Plans and modules.',
      action: 'store',
    },
    usageMetrics: {
      widget_views: 'widget views',
      peak_connections: 'concurrent connections',
      active_markets: 'countries',
      enriched_games: 'enriched games',
      other: 'usage',
    },
    capacity: 'capacity',
    usageOwner: { brand: '{name}', organization: '{name}' },
  },
  es: {
    greeting: '¡Hola, {name}!',
    greetingNoName: '¡Hola!',
    signature: 'Galaxie Works',
    actions: { console: 'Abrir la consola', store: 'Ver planes y módulos' },
    welcome: {
      subject: 'Te damos la bienvenida a Galaxie Sports: {brand} está lista',
      intro:
        'La marca {brand} está provisionada en modo de prueba hasta el {date}, con los módulos de Fan Experience y datos de producción.',
      introNoDate:
        'La marca {brand} está provisionada en modo de prueba, con los módulos de Fan Experience y datos de producción.',
      body: 'Los cuatro pasos de la primera sesión están en la parte superior de la consola; cada uno se marca solo cuando ocurre:',
      steps: [
        'Primera llamada: ejecuta el curl listo con tu clave de prueba.',
        'Un widget en el aire: instala el embed del widget de ejemplo en una página de tu sitio.',
        'Invita a alguien: la persona acepta la invitación por e-mail.',
        'Elige el plan: Planes y módulos muestra el precio previsto y los módulos para probar.',
      ],
      action: 'console',
      footnote:
        'Las claves secretas aparecieron una sola vez, al final del registro. Guárdalas en una bóveda; la clave de prueba no cuenta en la cuota de producción.',
    },
    trial_reminder: {
      subject: 'La prueba de la marca {brand} termina en {days} días',
      subjectOne: 'La prueba de la marca {brand} termina mañana',
      intro:
        'La marca {brand} está en el día {day} de la prueba de Galaxie Sports; el plazo termina el {date}.',
      body: 'Para seguir con la API y los widgets después del plazo, elige un plan en Planes y módulos. Sin plan, las claves y los widgets dejan de responder cuando la prueba termina; los datos quedan guardados.',
      action: 'store',
    },
    trial_expired: {
      subject: 'La prueba de la marca {brand} terminó',
      intro:
        'El plazo de la prueba de la marca {brand} venció el {date}. Las claves responden con el aviso de prueba terminada y los widgets están congelados.',
      body: 'Elige un plan en Planes y módulos para volver al aire con todo como estaba: nada fue borrado.',
      action: 'store',
    },
    module_trial_ending: {
      subject: 'La prueba del módulo {module} termina en {days} días',
      subjectOne: 'La prueba del módulo {module} termina mañana',
      intro: 'La prueba del módulo {module} en la marca {brand} termina el {date}.',
      body: 'Contrata el módulo antes del final para que no salga de tus derechos. El resto de la cuenta sigue como está.',
      action: 'store',
    },
    suspended: {
      subject: 'La cuenta de la marca {brand} fue suspendida',
      intro:
        'La marca {brand} está suspendida desde el {date}: las claves responden con el aviso de suscripción suspendida y los widgets están congelados.',
      body: 'Regulariza en Planes y módulos o habla con el equipo de Galaxie para reactivar la cuenta. Nada fue borrado.',
      action: 'store',
    },
    cancelled: {
      subject: 'La cuenta de la marca {brand} fue cancelada',
      intro:
        'La marca {brand} fue cancelada el {date}. Nada fue borrado: los datos quedan guardados por el plazo de la política de retención.',
      body: 'Para volver, habla con el equipo de Galaxie desde la consola.',
      action: 'console',
    },
    usage_warn: {
      subject: '{owner} ya usó el 80% de su franja de {metric} del mes',
      intro: '{owner} está en {used} de {limit} {metric} ({module}) este mes.',
      body: 'Nada se apaga: la API y los widgets siguen respondiendo. Si el uso pasa de la franja, lo que exceda entra como excedente en el cierre del mes. Para cambiar la franja, abre Planes y módulos.',
      action: 'store',
    },
    usage_full: {
      subject: '{owner} llegó a su franja de {metric} del mes',
      intro: '{owner} llegó a {used} de {limit} {metric} ({module}) este mes.',
      body: 'Nada se apaga: la API y los widgets siguen respondiendo. A partir de ahora, lo que pase de la franja entra como excedente en el cierre del mes. Para subir la franja, abre Planes y módulos.',
      action: 'store',
    },
    usage_over: {
      subject: '{owner} pasó su franja de {metric} del mes',
      intro:
        '{owner} está en {used} de {limit} {metric} ({module}) este mes: {overage} por encima de la franja.',
      body: 'Nada se apaga: la API y los widgets siguen respondiendo. El excedente entra en el cierre del mes. Para subir la franja y evitar excedente en los próximos meses, abre Planes y módulos.',
      action: 'store',
    },
    usageMetrics: {
      widget_views: 'vistas de widget',
      peak_connections: 'conexiones simultáneas',
      active_markets: 'países',
      enriched_games: 'partidos enriquecidos',
      other: 'de uso',
    },
    capacity: 'capacidad',
    usageOwner: { brand: 'La marca {name}', organization: 'La organización {name}' },
  },
};

/**
 * Fuso de reserva das datas, por idioma, para quando a organização não tem país com fuso de referência
 * (`@galaxie/geo`). Um mapa só para o worker e o console (#2213); o nome do fuso sai escrito na data.
 */
export const MAIL_TIME_ZONE: Record<MailLocale, string> = {
  'pt-BR': 'America/Sao_Paulo',
  es: 'America/Argentina/Buenos_Aires',
  en: 'UTC',
};

/**
 * Data longa no idioma do e-mail, no fuso dado (o de referência do país da organização) ou no de reserva do idioma,
 * com o nome do fuso escrito: "30 de dezembro de 2026 (Horário Padrão de Brasília)". O e-mail não sabe o fuso de
 * cada pessoa; o nome evita que a mesma data pareça outra para quem está em outro fuso.
 */
export function longDate(locale: MailLocale, date: Date, timeZone?: string | null): string {
  const tag = locale === 'es' ? 'es-419' : locale;
  const zone = timeZone || MAIL_TIME_ZONE[locale];
  const day = new Intl.DateTimeFormat(tag, { dateStyle: 'long', timeZone: zone }).format(date);
  const name = new Intl.DateTimeFormat(tag, { timeZone: zone, timeZoneName: 'longGeneric' })
    .formatToParts(date)
    .find((p) => p.type === 'timeZoneName')?.value;
  return name ? `${day} (${name})` : day;
}
