/**
 * Dados do seed do tenant galaxie (#1935): clubes e campeonatos pelo id da api-sports, rostos e cenas geradas no
 * Magnific (servidas pela demo em `/demo-seed/`) e os textos fictícios em português e espanhol. Nenhuma pessoa real:
 * apelidos inventados, sem nome completo. Nada de aposta, dinheiro ou bebida alcoólica.
 */

export type SeedLang = 'pt' | 'es';

export interface SeedClub {
  /** Chave estável do seed (entra nos ids). */
  key: string;
  /** Id do time na api-sports (`core.provider_map`). */
  apiId: string;
  country: string;
  name: string;
  /** Pedaço do apelido dos torcedores. */
  tag: string;
}

export interface SeedCompetition {
  key: string;
  apiId: string;
  country: string | null;
  name: string;
}

export const CLUBS: readonly SeedClub[] = [
  { key: 'flamengo', apiId: '127', country: 'BR', name: 'Flamengo', tag: 'mengao' },
  { key: 'corinthians', apiId: '131', country: 'BR', name: 'Corinthians', tag: 'timao' },
  { key: 'palmeiras', apiId: '121', country: 'BR', name: 'Palmeiras', tag: 'verdao' },
  { key: 'sao-paulo', apiId: '126', country: 'BR', name: 'São Paulo', tag: 'tricolor' },
  { key: 'santos', apiId: '128', country: 'BR', name: 'Santos', tag: 'peixe' },
  { key: 'gremio', apiId: '130', country: 'BR', name: 'Grêmio', tag: 'imortal' },
  { key: 'internacional', apiId: '119', country: 'BR', name: 'Internacional', tag: 'colorado' },
  { key: 'atletico-mg', apiId: '1062', country: 'BR', name: 'Atlético-MG', tag: 'galo' },
  { key: 'cruzeiro', apiId: '135', country: 'BR', name: 'Cruzeiro', tag: 'raposa' },
  { key: 'vasco', apiId: '133', country: 'BR', name: 'Vasco', tag: 'vascao' },
  { key: 'fortaleza', apiId: '154', country: 'BR', name: 'Fortaleza', tag: 'leao' },
  { key: 'bahia', apiId: '118', country: 'BR', name: 'Bahia', tag: 'esquadrao' },
  { key: 'boca', apiId: '451', country: 'AR', name: 'Boca Juniors', tag: 'xeneize' },
  { key: 'river', apiId: '435', country: 'AR', name: 'River Plate', tag: 'millo' },
  { key: 'racing', apiId: '436', country: 'AR', name: 'Racing', tag: 'acade' },
  { key: 'independiente', apiId: '453', country: 'AR', name: 'Independiente', tag: 'rojo' },
  { key: 'san-lorenzo', apiId: '460', country: 'AR', name: 'San Lorenzo', tag: 'cuervo' },
  { key: 'estudiantes', apiId: '450', country: 'AR', name: 'Estudiantes', tag: 'pincha' },
  { key: 'america', apiId: '2287', country: 'MX', name: 'América', tag: 'aguila' },
  { key: 'chivas', apiId: '2278', country: 'MX', name: 'Chivas', tag: 'rebano' },
  { key: 'cruz-azul', apiId: '2295', country: 'MX', name: 'Cruz Azul', tag: 'maquina' },
  { key: 'nacional-co', apiId: '1137', country: 'CO', name: 'Atlético Nacional', tag: 'verdolaga' },
  { key: 'millonarios', apiId: '1125', country: 'CO', name: 'Millonarios', tag: 'embajador' },
  { key: 'universitario', apiId: '2540', country: 'PE', name: 'Universitario', tag: 'crema' },
  { key: 'alianza', apiId: '2553', country: 'PE', name: 'Alianza Lima', tag: 'intimo' },
  { key: 'barcelona-sc', apiId: '1152', country: 'EC', name: 'Barcelona SC', tag: 'idolo' },
  { key: 'ldu', apiId: '1158', country: 'EC', name: 'LDU Quito', tag: 'albo' },
  { key: 'penarol', apiId: '2348', country: 'UY', name: 'Peñarol', tag: 'carbonero' },
  { key: 'nacional-uy', apiId: '2356', country: 'UY', name: 'Nacional', tag: 'bolso' },
];

export const COMPETITIONS: readonly SeedCompetition[] = [
  { key: 'brasileirao', apiId: '71', country: 'BR', name: 'Brasileirão' },
  { key: 'liga-profesional', apiId: '128', country: 'AR', name: 'Liga Profesional' },
  { key: 'libertadores', apiId: '13', country: null, name: 'Libertadores' },
];

/** Libertadores: o bolão de chaveamento da temporada que já terminou (mostra o Ranking com pontos). */
export const BRACKET = { competitionKey: 'libertadores', year: 2026 } as const;

export const COUNTRIES = ['BR', 'AR', 'MX', 'CO', 'PE', 'EC', 'UY'] as const;
export type SeedCountry = (typeof COUNTRIES)[number];

export const LOCALE: Record<SeedCountry, string> = {
  BR: 'pt-BR',
  AR: 'es-AR',
  MX: 'es-MX',
  CO: 'es-CO',
  PE: 'es-PE',
  EC: 'es-EC',
  UY: 'es-UY',
};
export const LANG: Record<SeedCountry, SeedLang> = {
  BR: 'pt',
  AR: 'es',
  MX: 'es',
  CO: 'es',
  PE: 'es',
  EC: 'es',
  UY: 'es',
};
export const TIME_ZONE: Record<SeedCountry, string> = {
  BR: 'America/Sao_Paulo',
  AR: 'America/Argentina/Buenos_Aires',
  MX: 'America/Mexico_City',
  CO: 'America/Bogota',
  PE: 'America/Lima',
  EC: 'America/Guayaquil',
  UY: 'America/Montevideo',
};

/**
 * Rostos por país: o nome do arquivo é `<grade>-<1..9>.webp` em `apps/demo/public/demo-seed/`. Cada rosto vira um
 * torcedor adulto (sem repetir rosto). Menores não ganham rosto: aparecem com o avatar padrão.
 */
export const FACE_GRIDS: Record<SeedCountry, readonly string[]> = {
  BR: ['f-br-riosp', 'f-br-spbh', 'f-br-ne', 'f-br-ba', 'f-br-sul', 'f-br-young', 'f-br-old', 'f-mix'],
  AR: ['f-ar-ba', 'f-ar-young', 'f-ar-old'],
  MX: ['f-mx-1', 'f-mx-2'],
  CO: ['f-co'],
  PE: ['f-pe'],
  EC: ['f-ec'],
  UY: ['f-uy'],
};

/** Menores (13 a 17) por país: só leem, curtem, votam e respondem trivia. */
export const MINORS: Record<SeedCountry, number> = { BR: 8, AR: 4, MX: 2, CO: 1, PE: 1, EC: 0, UY: 0 };

/** Cenas por país (grades de 4); `s-pe-2` saiu (tinha copo de cerveja). */
export const SCENE_GRIDS: Record<SeedCountry | 'ALL', readonly string[]> = {
  BR: ['s-br-rio', 's-br-sp', 's-br-ne', 's-br-sul', 's-br-life'],
  AR: ['s-ar-ba', 's-ar-2', 's-ar-plata'],
  MX: ['s-mx-cdmx', 's-mx-gdl'],
  CO: ['s-co'],
  PE: ['s-pe'],
  EC: ['s-ec'],
  UY: ['s-uy'],
  ALL: ['s-conmebol', 's-details', 's-mix'],
};
export const MISSING_SCENES = new Set(['s-pe-2']);

/** Prefixos dos apelidos (sem nome de pessoa). */
export const NICK_PREFIX: Record<SeedLang, readonly string[]> = {
  pt: [
    'torcedor',
    'fiel',
    'arquiba',
    'raiz',
    'doido',
    'sofredor',
    'camisa12',
    'geral',
    'eterno',
    'apaixonado',
  ],
  es: [
    'hincha',
    'barra',
    'fanatico',
    'tribuna',
    'popular',
    'aguante',
    'eterno',
    'corazon',
    'tablon',
    'hinchada',
  ],
};

export const NICK_CITY: Record<SeedCountry, readonly string[]> = {
  BR: ['rj', 'sp', 'bh', 'poa', 'ssa', 'rec', 'for', 'cwb', 'bsb', 'gyn', 'mao', 'bel'],
  AR: ['baires', 'laplata', 'rosario', 'cordoba', 'avellaneda', 'mdp'],
  MX: ['cdmx', 'gdl', 'mty', 'puebla'],
  CO: ['med', 'bog', 'cali'],
  PE: ['lima', 'callao', 'arequipa'],
  EC: ['gye', 'uio', 'cuenca'],
  UY: ['mvd', 'canelones'],
};

// ---------------------------------------------------------------- textos

/** `{club}` vira o nome do clube; `{rival}`, o de outro clube do mesmo país. */
export const POSTS: Record<SeedLang, readonly string[]> = {
  pt: [
    'Que jogo! O {club} mostrou raça do começo ao fim. Quem mais ficou rouco hoje?',
    'Alguém vai ao estádio no próximo jogo? Bora combinar de ir junto, a galera do meu bairro vai de ônibus.',
    'Minha avó assiste todo jogo do {club} desde os anos 70. Hoje ela disse que esse time lembra os bons tempos.',
    'Temporada difícil, mas o {club} é maior que qualquer fase. Ano que vem é nosso.',
    'Quem vocês colocariam de titular no meio-campo? Acho que falta criatividade.',
    'Primeira vez levando meu filho ao estádio. Ele não parou de cantar um minuto.',
    'O clássico contra o {rival} está chegando. Já tô nervoso desde segunda-feira.',
    'Assisti o jogo no bar da esquina com a turma do trabalho. Melhor resenha da semana.',
    'Saudade de ver o {club} jogando bonito assim. Hoje deu orgulho.',
    'Precisamos de reforço na lateral para 2027. Quem vocês contratariam?',
    'Viajei 600 km para ver o {club} fora de casa e valeu cada quilômetro.',
    'Bom dia, nação! Dia de jogo é outro astral.',
  ],
  es: [
    '¡Qué partido! El {club} dejó todo en la cancha. ¿Quién más quedó afónico hoy?',
    '¿Alguien va a la cancha el próximo partido? Armemos para ir juntos, los del barrio vamos en micro.',
    'Mi abuelo sigue al {club} desde chico. Hoy dijo que este equipo le recuerda a los buenos tiempos.',
    'Temporada complicada, pero el {club} es más grande que cualquier mala racha. El año que viene es nuestro.',
    '¿A quién pondrían de titular en el mediocampo? Siento que falta creatividad.',
    'Primera vez que llevo a mi hijo a la cancha. No paró de cantar ni un minuto.',
    'Se viene el clásico contra {rival}. Ya estoy nervioso desde el lunes.',
    'Vi el partido en el bar de la esquina con los del laburo. La mejor charla de la semana.',
    'Extrañaba ver al {club} jugando así de lindo. Hoy dio orgullo.',
    'Necesitamos refuerzos en los laterales para 2027. ¿A quién traerían?',
    'Viajé 600 km para ver al {club} de visitante y valió cada kilómetro.',
    '¡Buen día, gente! Día de partido es otra cosa.',
  ],
};

export const STAFF_POSTS: Record<SeedLang, readonly string[]> = {
  pt: [
    'Bem-vindos à Comunidade do {club}! Aqui é lugar de torcer, discutir e respeitar. Leiam as regras fixadas.',
    'Enquete da semana no ar: conta pra gente como você acompanha os jogos do {club}.',
    'Clima de jogo! Mandem fotos da arquibancada, do sofá ou do bar.',
  ],
  es: [
    '¡Bienvenidos a la Comunidad de {club}! Aquí se alienta, se debate y se respeta. Lean las reglas fijadas.',
    'Ya está la encuesta de la semana: cuéntennos cómo siguen los partidos de {club}.',
    '¡Clima de partido! Manden fotos de la tribuna, del sillón o del bar.',
  ],
};

export const COMMENTS: Record<SeedLang, readonly string[]> = {
  pt: [
    'Concordo demais!',
    'Eu também, saí do estádio sem voz.',
    'Bora! Me chama que eu vou.',
    'Esse time ainda vai dar alegria esse ano.',
    'Falou tudo.',
    'Que história bonita, parabéns pra ela.',
    'Calma, galera, o técnico sabe o que faz.',
    'Discordo um pouco, mas respeito a opinião.',
    'Vamos com tudo no próximo!',
    'Arrepiei aqui.',
  ],
  es: [
    '¡Totalmente de acuerdo!',
    'Yo también, salí de la cancha sin voz.',
    '¡Vamos! Avisame que me sumo.',
    'Este equipo todavía nos va a dar alegrías.',
    'Lo dijiste todo.',
    'Qué linda historia, un abrazo para él.',
    'Tranquilos, el técnico sabe lo que hace.',
    'No estoy tan de acuerdo, pero respeto la opinión.',
    '¡Con todo en el próximo!',
    'Se me puso la piel de gallina.',
  ],
};

export const CHAT: Record<SeedLang, readonly string[]> = {
  pt: [
    'Bora, {club}!',
    'Que defesa do goleiro!',
    'Esse juiz tá deixando o jogo correr, gosto assim.',
    'Toca a bola, sem pressa.',
    'Quase! Por um palmo.',
    'Esse meio-campo tá dominando.',
    'Intervalo, respira.',
    'Volta com tudo no segundo tempo!',
    'Golaço!',
    'Segura o resultado agora.',
    'Que jogaço, meu Deus.',
    'Aqui de casa não paro de gritar.',
  ],
  es: [
    '¡Vamos, {club}!',
    '¡Qué atajada del arquero!',
    'El árbitro deja jugar, así me gusta.',
    'Tocala, sin apuro.',
    '¡Uff! Por poquito.',
    'El mediocampo está dominando.',
    'Entretiempo, a respirar.',
    '¡A volver con todo en el segundo tiempo!',
    '¡Golazo!',
    'Ahora a cuidar el resultado.',
    'Qué partidazo, por favor.',
    'Desde casa no paro de gritar.',
  ],
};

export const CHAT_PREMATCH: Record<SeedLang, readonly string[]> = {
  pt: ['Contagem regressiva!', 'Quem vai assistir de onde?', 'Hoje tem, {club}!', 'Confiante pra hoje.'],
  es: ['¡Cuenta regresiva!', '¿Desde dónde lo van a ver?', '¡Hoy juega {club}!', 'Confiado para hoy.'],
};

export interface SeedPoll {
  question: string;
  options: string[];
}

export const POLLS: Record<SeedLang, readonly SeedPoll[]> = {
  pt: [
    {
      question: 'Onde você assiste os jogos do {club}?',
      options: ['No estádio', 'Em casa', 'No bar', 'Na casa de amigos'],
    },
    {
      question: 'Qual setor o {club} precisa reforçar para 2027?',
      options: ['Goleiro', 'Defesa', 'Meio-campo', 'Ataque'],
    },
  ],
  es: [
    {
      question: '¿Dónde ves los partidos de {club}?',
      options: ['En la cancha', 'En casa', 'En el bar', 'Con amigos'],
    },
    {
      question: '¿Qué línea tiene que reforzar {club} para 2027?',
      options: ['Arquero', 'Defensa', 'Mediocampo', 'Delantera'],
    },
  ],
};

export interface SeedTrivia {
  question: string;
  options: string[];
  correct: number;
  explanation: string;
}

/** Fatos gerais e verificáveis do futebol (nada sobre o clube, para não inventar história). */
export const TRIVIA: Record<SeedLang, readonly SeedTrivia[]> = {
  pt: [
    {
      question: 'Quantos jogadores cada time tem em campo no começo de uma partida?',
      options: ['9', '10', '11', '12'],
      correct: 2,
      explanation: 'São 11 jogadores por time, contando o goleiro.',
    },
    {
      question: 'Que país sediou a primeira Copa do Mundo, em 1930?',
      options: ['Brasil', 'Uruguai', 'Itália', 'Argentina'],
      correct: 1,
      explanation: 'O Uruguai sediou e venceu a primeira Copa, em 1930.',
    },
    {
      question: 'Em que ano o Brasil ganhou a primeira Copa do Mundo?',
      options: ['1950', '1958', '1962', '1970'],
      correct: 1,
      explanation: 'O primeiro título foi na Suécia, em 1958.',
    },
    {
      question: 'Quanto dura cada tempo de uma partida, sem os acréscimos?',
      options: ['40 minutos', '45 minutos', '50 minutos', '60 minutos'],
      correct: 1,
      explanation: 'São dois tempos de 45 minutos.',
    },
  ],
  es: [
    {
      question: '¿Cuántos jugadores tiene cada equipo en la cancha al empezar un partido?',
      options: ['9', '10', '11', '12'],
      correct: 2,
      explanation: 'Son 11 jugadores por equipo, contando al arquero.',
    },
    {
      question: '¿Qué país organizó el primer Mundial, en 1930?',
      options: ['Brasil', 'Uruguay', 'Italia', 'Argentina'],
      correct: 1,
      explanation: 'Uruguay organizó y ganó el primer Mundial, en 1930.',
    },
    {
      question: '¿Qué selección ganó el Mundial de 2022?',
      options: ['Francia', 'Brasil', 'Argentina', 'Croacia'],
      correct: 2,
      explanation: 'Argentina le ganó la final a Francia por penales.',
    },
    {
      question: '¿Cuánto dura cada tiempo de un partido, sin el adicional?',
      options: ['40 minutos', '45 minutos', '50 minutos', '60 minutos'],
      correct: 1,
      explanation: 'Son dos tiempos de 45 minutos.',
    },
  ],
};

/** Conteúdo que vira denúncia na fila de moderação (leve, sem ódio real; nada de aposta). */
export const REPORTED: Record<
  SeedLang,
  readonly {
    kind: 'comment' | 'message' | 'post';
    body: string;
    reason: 'spam' | 'harassment' | 'personal_data';
  }[]
> = {
  pt: [
    { kind: 'comment', body: 'Ganhe 10 mil seguidores hoje, me chama no privado!!!', reason: 'spam' },
    { kind: 'message', body: 'Você não entende nada de futebol, fica quieto aí.', reason: 'harassment' },
    { kind: 'post', body: 'Vendo camisa autografada, me chama no 11 90000-0000.', reason: 'personal_data' },
  ],
  es: [
    { kind: 'comment', body: '¡¡Ganá 10 mil seguidores hoy, escribime por privado!!', reason: 'spam' },
    { kind: 'message', body: 'No sabés nada de fútbol, mejor callate.', reason: 'harassment' },
    { kind: 'post', body: 'Vendo camiseta firmada, llamame al 11 0000-0000.', reason: 'personal_data' },
  ],
};
