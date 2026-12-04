// ─── Dados de exemplo no idioma do widget ────────────────────────────────────────────────────────
// Os dados de exemplo (`createPreviewFetch`) são escritos em português. A API real responde no `?locale`
// pedido; aqui a resposta de exemplo passa pelo mesmo caminho: com `locale=en` ou `locale=es-*`, os nomes
// fictícios (liga, estádio, rodada, fases, planos, canais...) e os textos fixos saem no idioma do widget,
// para a prévia do Builder e do editor de tema não misturar interface em inglês com dados em português.
// Times e pessoas fictícios mantêm o nome (como nomes próprios na API).

type Lang = 'es' | 'en';

/** pt-BR → [espanhol, inglês]. Só textos inteiros (o valor do campo, não pedaços). */
export const SAMPLE_TEXTS: Record<string, [string, string]> = {
  'Liga Exemplo': ['Liga Ejemplo', 'Sample League'],
  'Copa Exemplo': ['Copa Ejemplo', 'Sample Cup'],
  'Estadual Exemplo': ['Torneo Regional Ejemplo', 'Sample State League'],
  'Arena Exemplo': ['Estadio Ejemplo', 'Sample Arena'],
  'Cidade Exemplo': ['Ciudad Ejemplo', 'Sample City'],
  'Estádio Aurora': ['Estadio Aurora', 'Aurora Stadium'],
  'Estádio Aquático': ['Centro Acuático', 'Aquatics Centre'],
  'TV Exemplo': ['TV Ejemplo', 'Sample TV'],
  'TV Online Exemplo': ['TV Online Ejemplo', 'Sample Online TV'],
  'Canal Exemplo': ['Canal Ejemplo', 'Sample Channel'],
  'Canal Esporte Exemplo': ['Canal Deporte Ejemplo', 'Sample Sports Channel'],
  'Esporte Exemplo 2': ['Deporte Ejemplo 2', 'Sample Sports 2'],
  'Operadora Exemplo': ['Operador Ejemplo', 'Sample Provider'],
  'Operadora Exemplo Play': ['Operador Ejemplo Play', 'Sample Provider Play'],
  'Exemplo Play': ['Ejemplo Play', 'Sample Play'],
  'Passa em Exemplo Play': ['Se ve en Ejemplo Play', 'Streaming on Sample Play'],
  'Plano Completo': ['Plan Completo', 'Full Plan'],
  'Plano Esportes': ['Plan Deportes', 'Sports Plan'],
  'Plano Essencial': ['Plan Esencial', 'Essential Plan'],
  'Plano Padrão': ['Plan Estándar', 'Standard Plan'],
  'Clássico da Serra': ['Clásico de la Sierra', 'Serra Derby'],
  'Clássico do Vale': ['Clásico del Valle', 'Vale Derby'],
  'Quartas de final': ['Cuartos de final', 'Quarter-finals'],
  Semifinal: ['Semifinal', 'Semi-final'],
  Final: ['Final', 'Final'],
  Eliminatórias: ['Eliminatorias', 'Qualifiers'],
  Classificação: ['Clasificación', 'Qualifying'],
  'Treino livre 1': ['Práctica libre 1', 'Free Practice 1'],
  'Treino livre 2': ['Práctica libre 2', 'Free Practice 2'],
  'Decisão unânime': ['Decisión unánime', 'Unanimous decision'],
  'Nocaute técnico': ['Nocaut técnico', 'Technical knockout'],
  Finalização: ['Sumisión', 'Submission'],
  'Mata-leão': ['Mataleón', 'Rear-naked choke'],
  'Peso-médio': ['Peso mediano', 'Middleweight'],
  'Lesão no joelho': ['Lesión de rodilla', 'Knee injury'],
  'Lesão na coxa (posterior)': ['Lesión en el isquiotibial', 'Hamstring injury'],
  Doença: ['Enfermedad', 'Illness'],
  'Cartões amarelos': ['Tarjetas amarillas', 'Yellow cards'],
  'Melhores momentos': ['Mejores momentos', 'Highlights'],
  Coletiva: ['Conferencia de prensa', 'Press conference'],
  Entrevista: ['Entrevista', 'Interview'],
  Análise: ['Análisis', 'Analysis'],
  Pênaltis: ['Penales', 'Penalties'],
  Torcida: ['Hinchada', 'Fans'],
  'Na briga pelo título': ['En la pelea por el título', 'In the title race'],
  'De olho no G-4': ['Con la mira en el top 4', 'Eyeing the top 4'],
  'Contra o rebaixamento': ['Contra el descenso', 'Fighting relegation'],
  'Precisa pontuar para sair do Z-4': [
    'Necesita sumar para salir de la zona de descenso',
    'Needs points to climb out of the relegation zone',
  ],
  // fora do futebol (#1790)
  'Na briga pela liderança': ['En la pelea por el liderato', 'In the race for first place'],
  'De olho no mando nos playoffs': [
    'Con la mira en la ventaja de local en playoffs',
    'Eyeing home advantage in the playoffs',
  ],
  'Na briga pelos playoffs': ['En la pelea por los playoffs', 'In the playoff race'],
  'Precisa vencer para entrar na zona dos playoffs': [
    'Necesita ganar para entrar en zona de playoffs',
    'Needs a win to move into a playoff spot',
  ],
  'Com vitória, assume a liderança': ['Con una victoria, pasa a ser líder', 'A win puts them top'],
  'Invicto em casa há 8 jogos': ['Invicto de local hace 8 partidos', 'Unbeaten in 8 home games'],
  'Vale a melhor campanha no clássico do ano': [
    'Vale la mejor campaña en el clásico del año',
    'Vale’s best run in the derby of the year',
  ],
  'A festa da torcida no apito final': [
    'La fiesta de la hinchada en el pitazo final',
    'Fans celebrate at the final whistle',
  ],
  'Coletiva do técnico do Sporting Vale': [
    'Conferencia de prensa del DT del Sporting Vale',
    'Sporting Vale coach’s press conference',
  ],
  'Como o Planalto segurou o Vale no segundo tempo': [
    'Cómo Planalto aguantó al Vale en el segundo tiempo',
    'How Planalto held off Vale in the second half',
  ],
  'Todas as cobranças da disputa de pênaltis': [
    'Todos los penales de la tanda',
    'Every kick of the shootout',
  ],
  'Planalto 0 (4) x (3) 0 Vale: melhores momentos': [
    'Planalto 0 (4) x (3) 0 Vale: mejores momentos',
    'Planalto 0 (4) x (3) 0 Vale: highlights',
  ],
  'Goleiro do Planalto: "a gente treinou cada cobrança"': [
    'Arquero de Planalto: "entrenamos cada penal"',
    'Planalto goalkeeper: "we practised every kick"',
  ],
  'Líder da Liga Exemplo, o Aurora recebe o Estrela do Sul precisando vencer para abrir quatro pontos de vantagem. O Estrela não perde há cinco rodadas e chega embalado depois de eliminar o rival na copa.':
    [
      'Líder de la Liga Ejemplo, Aurora recibe a Estrela do Sul con la necesidad de ganar para sacar cuatro puntos de ventaja. Estrela no pierde hace cinco fechas y llega entonado tras eliminar al rival en la copa.',
      'Sample League leaders Aurora host Estrela do Sul needing a win to open a four-point gap. Estrela are unbeaten in five and arrive on a high after knocking their rivals out of the cup.',
    ],
  'O Atlético Serra assume a liderança se vencer o clássico e o Aurora tropeçar. Do outro lado, o União Litoral precisa pontuar para deixar a zona de rebaixamento: perdeu três dos últimos quatro jogos fora de casa.':
    [
      'Atlético Serra pasa a ser líder si gana el clásico y Aurora tropieza. Del otro lado, União Litoral necesita sumar para dejar la zona de descenso: perdió tres de sus últimos cuatro partidos de visitante.',
      'Atlético Serra go top if they win the derby and Aurora slip. União Litoral need points to leave the relegation zone, having lost three of their last four away games.',
    ],
  'O Real Planalto está na final. Depois de um 0 a 0 truncado, com o Vale mais perigoso no segundo tempo, o goleiro do Planalto defendeu duas cobranças e garantiu a vitória por 4 a 3 nos pênaltis.':
    [
      'Real Planalto está en la final. Tras un 0 a 0 trabado, con Vale más peligroso en el segundo tiempo, el arquero de Planalto atajó dos penales y aseguró el 4 a 3 en la tanda.',
      'Real Planalto are into the final. After a scrappy 0-0, with Vale the more dangerous side after the break, the Planalto goalkeeper saved two kicks to seal a 4-3 shootout win.',
    ],
  'Lucas Andrade larga na frente no GP Exemplo e chega como líder do campeonato. A Equipe Aurora venceu duas das três últimas corridas.':
    [
      'Lucas Andrade larga adelante en el GP Ejemplo y llega como líder del campeonato. El Equipo Aurora ganó dos de las últimas tres carreras.',
      'Lucas Andrade starts the Sample GP from the front and arrives as championship leader. Team Aurora have won two of the last three races.',
    ],
  'Lucas Andrade venceu o GP Exemplo de ponta a ponta, 3,4 segundos à frente do segundo colocado, e aumentou a vantagem na liderança do campeonato.':
    [
      'Lucas Andrade ganó el GP Ejemplo de punta a punta, 3,4 segundos delante del segundo, y amplió su ventaja al frente del campeonato.',
      'Lucas Andrade won the Sample GP from lights to flag, 3.4 seconds clear of second place, and extended the championship lead.',
    ],
  'Caio Ribeiro e Diego Navarro fazem a luta principal da Liga Exemplo 50, no peso-leve. Os dois chegam de vitória por nocaute na última luta.':
    [
      'Caio Ribeiro y Diego Navarro hacen la pelea estelar de la Liga Ejemplo 50, en peso ligero. Los dos llegan de ganar por nocaut su última pelea.',
      'Caio Ribeiro and Diego Navarro headline Sample League 50 at lightweight. Both come in off a knockout win in their last fight.',
    ],
  'Caio Ribeiro venceu Diego Navarro por nocaute técnico no segundo round, aos 3:41, e soma a terceira vitória seguida no peso-leve.':
    [
      'Caio Ribeiro venció a Diego Navarro por nocaut técnico en el segundo asalto, a los 3:41, y suma su tercera victoria seguida en peso ligero.',
      'Caio Ribeiro beat Diego Navarro by TKO in the second round at 3:41, a third straight win at lightweight.',
    ],
  'Real Planalto e Sporting Vale decidem a vaga na final em jogo único. Em caso de empate, a decisão vai para os pênaltis.':
    [
      'Real Planalto y Sporting Vale definen el pase a la final en partido único. Si empatan, se define por penales.',
      'Real Planalto and Sporting Vale meet in a one-off tie for a place in the final. A draw goes to penalties.',
    ],
  'Líder da Liga Exemplo, o Aurora recebe o Estrela do Sul para abrir vantagem na briga pelo mando nos playoffs. O Estrela vem de boa sequência e chega embalado.':
    [
      'Líder de la Liga Ejemplo, Aurora recibe a Estrella del Sur para sacar ventaja en la pelea por la localía en playoffs. Estrella viene de una buena racha y llega entonado.',
      'Sample League leaders Aurora host Estrela do Sul looking to pull clear in the race for playoff home advantage. Estrela come in on a good run.',
    ],
  'O Atlético Serra assume a liderança se vencer o clássico e o Aurora perder. Do outro lado, o União Litoral precisa da vitória para entrar na zona dos playoffs: perdeu três dos últimos quatro jogos fora de casa.':
    [
      'Atlético Serra pasa a ser líder si gana el clásico y Aurora pierde. Del otro lado, União Litoral necesita la victoria para entrar en zona de playoffs: perdió tres de sus últimos cuatro partidos de visitante.',
      'Atlético Serra go top if they win the derby and Aurora lose. União Litoral need a win to move into a playoff spot: they have lost three of their last four on the road.',
    ],
  'Real Planalto e Sporting Vale decidem a vaga na final em jogo único. Quem vencer avança.': [
    'Real Planalto y Sporting Vale definen el pase a la final en partido único. Quien gane, avanza.',
    'Real Planalto and Sporting Vale meet in a one-off tie for a place in the final. The winner goes through.',
  ],
  'O Real Planalto está na final. Num jogo equilibrado, com o Vale perto da virada no fim, o Planalto segurou a vantagem e garantiu a vaga.':
    [
      'Real Planalto está en la final. En un partido parejo, con Vale cerca de darlo vuelta al final, Planalto sostuvo la ventaja y aseguró el pase.',
      'Real Planalto are into the final. In a tight game, with Vale close to turning it around late on, Planalto held on to book their place.',
    ],
  // Jogos (quadro de medalhas, agenda, atletas do país)
  Alemanha: ['Alemania', 'Germany'],
  Espanha: ['España', 'Spain'],
  'Estados Unidos': ['Estados Unidos', 'United States'],
  'Grã-Bretanha': ['Gran Bretaña', 'Great Britain'],
  Itália: ['Italia', 'Italy'],
  Japão: ['Japón', 'Japan'],
  México: ['México', 'Mexico'],
  'Países Baixos': ['Países Bajos', 'Netherlands'],
  'Arena Central': ['Arena Central', 'Central Arena'],
  'Parque Olímpico': ['Parque Olímpico', 'Olympic Park'],
  Atletismo: ['Atletismo', 'Athletics'],
  'Ginástica artística': ['Gimnasia artística', 'Artistic gymnastics'],
  'Ginástica artística · Solo feminino': [
    'Gimnasia artística · Suelo femenino',
    "Artistic gymnastics · Women's floor",
  ],
  'Solo feminino': ['Suelo femenino', "Women's floor"],
  Judô: ['Judo', 'Judo'],
  'Judô · Até 57 kg feminino': ['Judo · Hasta 57 kg femenino', "Judo · Women's 57 kg"],
  Natação: ['Natación', 'Swimming'],
  'Natação · 100 m livre feminino': ['Natación · 100 m libre femenino', "Swimming · Women's 100 m freestyle"],
  'Salto com vara masculino': ['Salto con garrocha masculino', "Men's pole vault"],
  Skate: ['Skate', 'Skateboarding'],
  'Street feminino': ['Street femenino', "Women's street"],
  'Surfe · Masculino': ['Surf · Masculino', "Surfing · Men's"],
  Masculino: ['Masculino', "Men's"],
  'Vôlei de praia': ['Vóley playa', 'Beach volleyball'],
  'Oitavas de final': ['Octavos de final', 'Round of 16'],
  'Ranking Mundial de Salto': ['Ranking Mundial de Salto', 'Show Jumping World Ranking'],
  'Copa das Nações Exemplo': ['Copa de las Naciones Ejemplo', 'Sample Nations Cup'],
  Brasil: ['Brasil', 'Brazil'],
  Austrália: ['Australia', 'Australia'],
  Canadá: ['Canadá', 'Canada'],
  Colômbia: ['Colombia', 'Colombia'],
  'Coreia do Sul': ['Corea del Sur', 'South Korea'],
  França: ['Francia', 'France'],
  'Cidade do México': ['Ciudad de México', 'Mexico City'],
};

/** Padrões com número: "Rodada 12" → "Fecha 12" / "Matchday 12". */
const SAMPLE_PATTERNS: [RegExp, [string, string]][] = [
  [/^Rodada (\d+)$/, ['Fecha $1', 'Matchday $1']],
  [/^Jogos de Exemplo (\d+)$/, ['Juegos de Ejemplo $1', 'Sample Games $1']],
  [/^Jogos Olímpicos Tóquio (\d+)$/, ['Juegos Olímpicos Tokio $1', 'Tokyo $1 Olympics']],
  [/^Jogos Olímpicos (\S+) (\d+)$/, ['Juegos Olímpicos $1 $2', '$1 $2 Olympics']],
  [/^Pan (\S+) (\d+)$/, ['Panamericanos $1 $2', '$1 $2 Pan American Games']],
  [/^Até (\d+) kg feminino$/, ['Hasta $1 kg femenino', "Women's $1 kg"]],
  [/^Boxe · Até (\d+) kg$/, ['Boxeo · Hasta $1 kg', 'Boxing · $1 kg']],
];

function langOf(locale: string | null | undefined): Lang | null {
  if (!locale) return null;
  if (locale.startsWith('es')) return 'es';
  if (locale.startsWith('en')) return 'en';
  return null;
}

function translate(value: string, lang: Lang): string {
  const i = lang === 'es' ? 0 : 1;
  const exact = SAMPLE_TEXTS[value];
  if (exact) return exact[i];
  for (const [re, out] of SAMPLE_PATTERNS) if (re.test(value)) return value.replace(re, out[i]);
  return value;
}

function walk(node: unknown, lang: Lang): unknown {
  if (typeof node === 'string') return translate(node, lang);
  if (Array.isArray(node)) return node.map((n) => walk(n, lang));
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) out[k] = walk(v, lang);
    return out;
  }
  return node;
}

/** Corpo de exemplo no idioma pedido à API (`?locale`); pt-BR e sem locale ficam como estão. */
export function localizeSample<T>(body: T, locale: string | null | undefined): T {
  const lang = langOf(locale);
  return lang ? (walk(body, lang) as T) : body;
}
