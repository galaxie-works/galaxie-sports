/**
 * Regulamento da Campanha gerado por modelo (#945; arquitetura 03, "Campanha"). Grátis e sem IA: monta o texto a
 * partir das escolhas da Campanha, nos três idiomas, para o jurídico do cliente revisar. Refinar com a Cosmos é
 * opcional e pago, e fica fora daqui. O texto traz as regras fixas: grátis, sem compra, sem sorte, desempate sem
 * sorteio, um Prêmio por Conta, entrega ao Titular adulto e a frase de que Apple e Google não patrocinam.
 */
export type RegulationLocale = 'pt' | 'es' | 'en';

export interface RegulationPrize {
  kind: 'physical' | 'coupon' | 'ticket' | 'experience' | 'badge';
  name: string;
  unitValue: number | null;
  trigger: 'rank' | 'level' | 'achievement_step';
  rankFrom?: number | null;
  rankTo?: number | null;
  level?: number | null;
  /** Nome da Conquista no idioma (o id quando faltar). */
  achievementName?: string | null;
  step?: number | null;
  quantity?: number | null;
}

export interface RegulationInput {
  organizer: string;
  title: string;
  country: string;
  basis: 'ranking_month' | 'ranking_year' | 'achievements';
  period?: string | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
  currency: string;
  sponsor?: string | null;
  /** Nome da liga da Campanha de Ranking (#1962): o Ranking conta só os Palpites dos jogos dela. */
  league?: string | null;
  legalClassification?: string | null;
  /** Estados ou regiões em que a Campanha não vale (ficha do país, #1730). */
  excludedRegions?: readonly string[];
  prizes: readonly RegulationPrize[];
  /** Fuso do programa, para as datas. */
  timeZone: string;
}

const T = {
  pt: {
    heading: 'Regulamento',
    organizer: (o: string) => `1. Organizador. Esta Campanha é organizada e de responsabilidade de ${o}.`,
    platform:
      'A plataforma Galaxie Sports apenas fornece a tecnologia e não organiza, não patrocina e não entrega os prêmios.',
    stores: 'Apple e Google não patrocinam, não endossam e não participam desta Campanha.',
    sponsor: (s: string) => `Patrocínio: ${s}.`,
    classification: (c: string) => `Classificação jurídica declarada pelo organizador: ${c}.`,
    who: (country: string) =>
      `2. Quem participa. Torcedores com cadastro ativo no programa do organizador no país ${country}, ` +
      'nas faixas de idade que a lei do país permite. Participar é grátis: não há compra, pagamento, taxa de ' +
      'inscrição nem qualquer elemento de sorte.',
    excluded: (r: string) => `A Campanha não vale para participantes residentes em: ${r}.`,
    periodMonth: (p: string) => `3. Período. O Ranking do mês ${p}, no fuso do país do programa.`,
    periodYear: (p: string) => `3. Período. O Ranking do ano ${p}, no fuso do país do programa.`,
    window: (a: string, b: string) => `3. Período. De ${a} a ${b}, no fuso do país do programa.`,
    howRank:
      '4. Como se classifica. Os Pontos vêm dos Palpites, das Conquistas e da participação real nos jogos, pela ' +
      'escala da Galaxie, igual para todos. O desempate é, nesta ordem: mais Acertos em cheio e quem chegou ' +
      'primeiro ao total. Nunca há sorteio.',
    howLeague: (l: string) =>
      `4. Como se classifica. Valem só os Pontos dos Palpites nos jogos da liga ${l} que começam no período, pela ` +
      'escala da Galaxie, igual para todos. Pontos de outras ligas, de Conquistas e de participação nos jogos não ' +
      'contam. O desempate é, nesta ordem: mais Acertos em cheio e quem chegou primeiro ao total. Nunca há sorteio.',
    howAch:
      '4. Como se ganha. O Prêmio sai quando o participante alcança o Nível ou o Degrau de Conquista indicado, ' +
      'durante o período, por ordem de chegada até acabar a quantidade. Nunca há sorteio.',
    prizes: '5. Prêmios.',
    rank: (a: number, b: number) => (a === b ? `${a}º lugar` : `do ${a}º ao ${b}º lugar`),
    level: (n: number) => `ao alcançar o Nível ${n}`,
    step: (name: string, s: number) => `ao alcançar o Degrau ${s} da Conquista "${name}"`,
    qty: (n: number) => `limitado a ${n} unidade(s)`,
    value: (v: string) => `valor de referência ${v} por unidade`,
    kinds: {
      physical: 'prêmio físico',
      coupon: 'cupom',
      ticket: 'ingresso',
      experience: 'experiência',
      badge: 'selo de reconhecimento, sem valor',
    },
    holder:
      '6. Entrega. Cada Conta recebe no máximo um Prêmio por Campanha de Ranking e um por gatilho. O Prêmio é ' +
      'entregue pelo organizador ao Titular da Conta, que deve ser maior de idade. Quando o Titular é menor, o ' +
      'Prêmio do Ranking passa ao próximo colocado com Titular adulto; sem essa informação, o Prêmio fica pendente ' +
      'com o organizador até a confirmação. Códigos de prêmio só aparecem para o perfil adulto da Conta.',
    fraud:
      '7. Conduta. Contas com indício de fraude podem ter a participação congelada após revisão humana, sem perder o ' +
      'que já ganharam antes. Prêmios não são trocados por dinheiro nem transferidos.',
    data: '8. Dados. O organizador trata os dados conforme a sua política de privacidade. A Galaxie recebe apenas identificadores opacos.',
  },
  es: {
    heading: 'Reglamento',
    organizer: (o: string) => `1. Organizador. Esta Campaña es organizada y de responsabilidad de ${o}.`,
    platform:
      'La plataforma Galaxie Sports solo provee la tecnología y no organiza, no patrocina ni entrega los premios.',
    stores: 'Apple y Google no patrocinan, no avalan ni participan de esta Campaña.',
    sponsor: (s: string) => `Patrocinio: ${s}.`,
    classification: (c: string) => `Clasificación jurídica declarada por el organizador: ${c}.`,
    who: (country: string) =>
      `2. Quién participa. Hinchas con registro activo en el programa del organizador en el país ${country}, ` +
      'en las franjas de edad que la ley del país permite. Participar es gratis: no hay compra, pago, cuota de ' +
      'inscripción ni ningún elemento de azar.',
    excluded: (r: string) => `La Campaña no es válida para participantes residentes en: ${r}.`,
    periodMonth: (p: string) =>
      `3. Período. El Ranking del mes ${p}, en el huso horario del país del programa.`,
    periodYear: (p: string) =>
      `3. Período. El Ranking del año ${p}, en el huso horario del país del programa.`,
    window: (a: string, b: string) =>
      `3. Período. Del ${a} al ${b}, en el huso horario del país del programa.`,
    howRank:
      '4. Cómo se clasifica. Los Puntos vienen de los Pronósticos, los Logros y la participación real en los ' +
      'partidos, con la escala de Galaxie, igual para todos. El desempate es, en este orden: más Aciertos plenos y ' +
      'quien llegó primero al total. Nunca hay sorteo.',
    howLeague: (l: string) =>
      `4. Cómo se clasifica. Solo cuentan los Puntos de los Pronósticos en los partidos de la liga ${l} que ` +
      'empiezan en el período, con la escala de Galaxie, igual para todos. No cuentan los Puntos de otras ligas, de ' +
      'Logros ni de participación en los partidos. El desempate es, en este orden: más Aciertos plenos y quien llegó ' +
      'primero al total. Nunca hay sorteo.',
    howAch:
      '4. Cómo se gana. El Premio se otorga cuando el participante alcanza el Nivel o el Escalón de Logro indicado, ' +
      'durante el período, por orden de llegada hasta agotar la cantidad. Nunca hay sorteo.',
    prizes: '5. Premios.',
    rank: (a: number, b: number) => (a === b ? `${a}.º puesto` : `del ${a}.º al ${b}.º puesto`),
    level: (n: number) => `al alcanzar el Nivel ${n}`,
    step: (name: string, s: number) => `al alcanzar el Escalón ${s} del Logro "${name}"`,
    qty: (n: number) => `limitado a ${n} unidad(es)`,
    value: (v: string) => `valor de referencia ${v} por unidad`,
    kinds: {
      physical: 'premio físico',
      coupon: 'cupón',
      ticket: 'entrada',
      experience: 'experiencia',
      badge: 'insignia de reconocimiento, sin valor',
    },
    holder:
      '6. Entrega. Cada Cuenta recibe como máximo un Premio por Campaña de Ranking y uno por disparador. El Premio ' +
      'lo entrega el organizador al Titular de la Cuenta, que debe ser mayor de edad. Si el Titular es menor, el ' +
      'Premio del Ranking pasa al siguiente con Titular adulto; sin esa información, el Premio queda pendiente con ' +
      'el organizador hasta la confirmación. Los códigos de premio solo aparecen para el perfil adulto de la Cuenta.',
    fraud:
      '7. Conducta. Las Cuentas con indicios de fraude pueden tener la participación congelada tras revisión humana, ' +
      'sin perder lo ya ganado. Los Premios no se canjean por dinero ni se transfieren.',
    data: '8. Datos. El organizador trata los datos según su política de privacidad. Galaxie recibe solo identificadores opacos.',
  },
  en: {
    heading: 'Official rules',
    organizer: (o: string) =>
      `1. Organizer. This Campaign is organized by and is the responsibility of ${o}.`,
    platform:
      'The Galaxie Sports platform only provides the technology and does not organize, sponsor or deliver the prizes.',
    stores: 'Apple and Google do not sponsor, endorse or take part in this Campaign.',
    sponsor: (s: string) => `Sponsor: ${s}.`,
    classification: (c: string) => `Legal classification declared by the organizer: ${c}.`,
    who: (country: string) =>
      `2. Eligibility. Fans with an active account in the organizer's program in ${country}, within the age ` +
      'ranges the local law allows. Participation is free: no purchase, payment or entry fee, and no element of ' +
      'chance.',
    excluded: (r: string) => `The Campaign is void for participants residing in: ${r}.`,
    periodMonth: (p: string) => `3. Period. The ${p} monthly Ranking, in the program country's time zone.`,
    periodYear: (p: string) => `3. Period. The ${p} yearly Ranking, in the program country's time zone.`,
    window: (a: string, b: string) => `3. Period. From ${a} to ${b}, in the program country's time zone.`,
    howRank:
      '4. Ranking. Points come from Predictions, Achievements and real participation in matches, on the Galaxie ' +
      'scale, the same for everyone. Ties are broken, in this order, by more exact hits and by who reached the total ' +
      'first. There is never a drawing.',
    howLeague: (l: string) =>
      `4. Ranking. Only Points from Predictions on ${l} games that start in the period count, on the Galaxie ` +
      'scale, the same for everyone. Points from other leagues, Achievements and match participation do not count. ' +
      'Ties are broken, in this order, by more exact hits and by who reached the total first. There is never a ' +
      'drawing.',
    howAch:
      '4. How to win. A Prize is awarded when the participant reaches the stated Level or Achievement Step during ' +
      'the period, first come, first served, while quantities last. There is never a drawing.',
    prizes: '5. Prizes.',
    rank: (a: number, b: number) => (a === b ? `place ${a}` : `places ${a} to ${b}`),
    level: (n: number) => `on reaching Level ${n}`,
    step: (name: string, s: number) => `on reaching Step ${s} of the "${name}" Achievement`,
    qty: (n: number) => `limited to ${n} unit(s)`,
    value: (v: string) => `reference value ${v} per unit`,
    kinds: {
      physical: 'physical prize',
      coupon: 'coupon',
      ticket: 'ticket',
      experience: 'experience',
      badge: 'recognition badge, no monetary value',
    },
    holder:
      '6. Delivery. Each Account receives at most one Prize per Ranking Campaign and one per trigger. The organizer ' +
      'delivers the Prize to the Account Holder, who must be an adult. If the Holder is a minor, the Ranking Prize ' +
      'goes to the next participant with an adult Holder; without that information, the Prize stays pending with the ' +
      'organizer until confirmed. Prize codes are shown only to the adult profile of the Account.',
    fraud:
      '7. Conduct. Accounts with signs of fraud may have their participation frozen after human review, keeping what ' +
      'they already won. Prizes cannot be exchanged for cash or transferred.',
    data: '8. Data. The organizer processes data under its privacy policy. Galaxie receives only opaque identifiers.',
  },
} as const;

const LOCALE_TAG: Record<RegulationLocale, string> = { pt: 'pt-BR', es: 'es', en: 'en-US' };

function money(v: number, currency: string, locale: RegulationLocale): string {
  return new Intl.NumberFormat(LOCALE_TAG[locale], { style: 'currency', currency }).format(v);
}

function day(d: Date, tz: string, locale: RegulationLocale): string {
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], {
    timeZone: tz,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(d);
}

/** Monta o regulamento no idioma. Texto puro, com uma linha em branco entre os itens. */
export function buildRegulation(input: RegulationInput, locale: RegulationLocale): string {
  const t = T[locale];
  const head = [`${t.heading}: ${input.title}`, '', t.organizer(input.organizer), t.platform, t.stores];
  if (input.sponsor) head.push(t.sponsor(input.sponsor));
  if (input.legalClassification) head.push(t.classification(input.legalClassification));
  const period =
    input.basis === 'ranking_month'
      ? t.periodMonth(input.period ?? '')
      : input.basis === 'ranking_year'
        ? t.periodYear(input.period ?? '')
        : t.window(day(input.startsAt!, input.timeZone, locale), day(input.endsAt!, input.timeZone, locale));
  const prizes = input.prizes.map((p) => {
    const when =
      p.trigger === 'rank'
        ? t.rank(p.rankFrom ?? 1, p.rankTo ?? p.rankFrom ?? 1)
        : p.trigger === 'level'
          ? t.level(p.level ?? 0)
          : t.step(p.achievementName ?? '', p.step ?? 1);
    const extra: string[] = [t.kinds[p.kind]];
    if (p.unitValue !== null && p.kind !== 'badge')
      extra.push(t.value(money(p.unitValue, input.currency, locale)));
    if (p.quantity) extra.push(t.qty(p.quantity));
    return `- ${when}: ${p.name} (${extra.join('; ')})`;
  });
  return [
    ...head,
    '',
    t.who(input.country),
    ...(input.excludedRegions?.length ? [t.excluded(input.excludedRegions.join(', '))] : []),
    '',
    period,
    '',
    input.basis === 'achievements' ? t.howAch : input.league ? t.howLeague(input.league) : t.howRank,
    '',
    t.prizes,
    ...prizes,
    '',
    t.holder,
    '',
    t.fraud,
    '',
    t.data,
  ].join('\n');
}
