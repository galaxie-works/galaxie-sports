/**
 * Catálogo dos provedores de IA (#1437): a única lista de provedores, a variável da chave de cada um, o prefixo dos
 * nomes de modelo e o modelo padrão por nível. Agentes internos (services/ai-agents), ingestor, scheduler (checagem
 * de crédito), ledger (preços), Cosmos e o painel de Ajustes leem daqui.
 *
 * Mora no registro, e não num yaml, porque o painel (navegador) também o lê: os padrões daqui são os "padrão do
 * código" das chaves AI_PROVIDER e AI_MODEL_*, e o valor gravado em Ajustes vale por cima.
 *
 * Provedor novo: entra aqui, ganha cliente em packages/llm e preço em packages/ai-ledger (os testes cobram os três).
 */

export const AI_PROVIDERS = ['openai', 'anthropic', 'gemini', 'deepseek'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/**
 * Níveis de modelo:
 * - `light`: classificação, priorização, microcopy (barato e rápido);
 * - `standard`: redação de cenário/resumo a partir de fatos;
 * - `research`: pesquisa com busca na web (onde assistir, curadoria).
 */
export const AI_TIERS = ['light', 'standard', 'research'] as const;
export type AiTier = (typeof AI_TIERS)[number];

export const isAiProvider = (value: unknown): value is AiProvider =>
  typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value);

/** Variável de ambiente (e segredo do painel) com a chave de cada provedor. */
export const AI_PROVIDER_KEY_ENV: Readonly<Record<AiProvider, string>> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};

/** Prefixo dos modelos de cada provedor: modelo de um provedor chamado no outro sempre falha. */
export const AI_PROVIDER_MODEL_PREFIX: Readonly<Record<AiProvider, string>> = {
  openai: 'gpt-',
  anthropic: 'claude-',
  gemini: 'gemini-',
  deepseek: 'deepseek-',
};

/** Provedor do modelo pelo prefixo do nome; undefined fora dos provedores conhecidos. */
export function providerOfModel(model: string): AiProvider | undefined {
  return AI_PROVIDERS.find((p) => model.startsWith(AI_PROVIDER_MODEL_PREFIX[p]));
}

/**
 * Modelos padrão por nível e provedor (conferidos nas páginas oficiais de modelos e preços em 2026-10-21; DeepSeek em
 * 2026-11-11). Sobrescritos em Ajustes por AI_MODEL_LIGHT / AI_MODEL_STANDARD / AI_MODEL_RESEARCH.
 *
 * OpenAI (padrão):
 * - light → `gpt-6-luna`: o modelo mais eficiente para tarefas focadas e de alto volume (US$ 0,10/0,50 por MTok).
 * - standard → `gpt-6.1-sol`: equilíbrio capacidade × custo, perto do topo de linha (US$ 2/10).
 * - research → `gpt-6.1-sol`: suporta web_search com filtro de domínios e saída estruturada; o topo
 *   de linha (`gpt-6-astra`, US$ 10/50) custa 5× mais sem ganho claro para "achar e citar a grade".
 * Anthropic:
 * - light → `claude-haiku-5-5` (US$ 0,10/0,50) · standard/research → `claude-sonnet-5-5` (US$ 2/10),
 *   o modelo indicado em docs/07 §5 para o onde assistir.
 * Gemini (API Interactions; saída estruturada + Grounding with Google Search só no Gemini 3+):
 * - light → `gemini-3.5-flash-lite` (US$ 0,30/2,50) · standard/research → `gemini-3.8-flash`
 *   (US$ 0,75/3,75 até 31/12/2026), + US$ 14 por 1.000 consultas de busca.
 * DeepSeek (API compatível com a da OpenAI, sem busca na web):
 * - light/standard → `deepseek-flash` (US$ 0,30/1,20 no pico) · research → `deepseek-v4-pro`
 *   (US$ 1,32/3,96 no pico). Agente que pede busca na web não roda no DeepSeek (erro de configuração).
 */
export const AI_DEFAULT_MODELS = {
  light: {
    openai: 'gpt-6-luna',
    anthropic: 'claude-haiku-5-5',
    gemini: 'gemini-3.5-flash-lite',
    deepseek: 'deepseek-flash',
  },
  standard: {
    openai: 'gpt-6.1-sol',
    anthropic: 'claude-sonnet-5-5',
    gemini: 'gemini-3.8-flash',
    deepseek: 'deepseek-flash',
  },
  research: {
    openai: 'gpt-6.1-sol',
    anthropic: 'claude-sonnet-5-5',
    gemini: 'gemini-3.8-flash',
    deepseek: 'deepseek-v4-pro',
  },
} as const satisfies Record<AiTier, Record<AiProvider, string>>;

/** Modelo padrão do provedor no nível. */
export const defaultModelOf = (provider: AiProvider, tier: AiTier): string =>
  AI_DEFAULT_MODELS[tier][provider];

/** Os três modelos padrão de um provedor, por nível. */
export function defaultModelsOf(provider: AiProvider): Record<AiTier, string> {
  return {
    light: AI_DEFAULT_MODELS.light[provider],
    standard: AI_DEFAULT_MODELS.standard[provider],
    research: AI_DEFAULT_MODELS.research[provider],
  };
}

/** Provedores com busca na web na API (função que pesquisa com fontes não roda sem ela). */
export const AI_PROVIDER_WEB_SEARCH: Readonly<Record<AiProvider, boolean>> = {
  openai: true,
  anthropic: true,
  gemini: true,
  deepseek: false,
};

// ─── dado pessoal fora da DeepSeek (#1854) ─────────────────────────────────────────────────────────────────────────
/**
 * Decisão de produto de 04/12/2026: função de IA que manda dado pessoal não usa a DeepSeek (processa na China; DPA e
 * LGPD em aberto). A DeepSeek fica só para texto esportivo e pesquisa sem dado pessoal. Esta é a lista única da
 * classificação: as funções internas pelo campo `personalData` de `AI_FUNCTIONS` e as da Cosmos pelas listas abaixo.
 */
export const PERSONAL_DATA_BLOCKED_PROVIDERS: readonly AiProvider[] = ['deepseek'];
/**
 * Ordem da troca quando a configuração aponta para um provedor bloqueado numa função com dado pessoal. Só os dois da
 * decisão de 04/12/2026; a Gemini fica de fora de propósito (a troca não escolhe provedor que a decisão não citou).
 */
export const PERSONAL_DATA_FALLBACK_PROVIDERS: readonly AiProvider[] = ['anthropic', 'openai'];

/** Funções da Cosmos sem dado pessoal: as únicas que podem usar a DeepSeek. */
export const COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA: readonly string[] = [
  'channels.import', // lista de canais do cliente (PDF ou print)
  'chat.host_summary', // resumo do jogo na sala (só lances do jogo, nada dos torcedores)
  'lineup.review', // grade das operadoras
  'match.text', // texto do jogo
  'theme.from_brandbook', // manual da marca
  'trivia.suggest', // perguntas da Comunidade (só dado esportivo da base, nada dos torcedores)
  'usage.report', // uso da API somado por rota
];
/**
 * Funções da Cosmos com dado pessoal (documentação e teste). Função fora das duas listas, inclusive uma nova, conta
 * como com dado pessoal: na dúvida, sem DeepSeek.
 */
export const COSMOS_FUNCTIONS_WITH_PERSONAL_DATA: readonly string[] = [
  'assistant.ask', // pergunta livre, contexto da tela e arquivos do cliente
  'assistant.data', // pergunta livre sobre os dados
  'key.diagnose', // erros de acesso (origem, rota)
  'moderation.batch', // mensagens dos torcedores
  'moderation.image', // fotos dos torcedores
  'webhook.diagnose', // corpo das respostas do receptor do cliente
  'widget.compose', // pedido em texto livre do cliente
  'widget.install', // descrição livre do site do cliente
];

export const cosmosFunctionHasPersonalData = (name: string): boolean =>
  !COSMOS_FUNCTIONS_WITHOUT_PERSONAL_DATA.includes(name);

/** O provedor pode receber dado pessoal? */
export const providerTakesPersonalData = (provider: string): boolean =>
  !(PERSONAL_DATA_BLOCKED_PROVIDERS as readonly string[]).includes(provider);

/** Provedor que substitui um bloqueado: o primeiro da ordem com chave; sem nenhuma chave, o primeiro. */
export function personalDataFallback(hasKey: (provider: AiProvider) => boolean): AiProvider {
  return PERSONAL_DATA_FALLBACK_PROVIDERS.find(hasKey) ?? PERSONAL_DATA_FALLBACK_PROVIDERS[0]!;
}

/** Provedores que uma função pode usar: com busca na web, só os que têm; com dado pessoal, sem a DeepSeek. */
export const providersFor = (fn: Pick<AiFunctionDef, 'web' | 'personalData'>): readonly AiProvider[] =>
  AI_PROVIDERS.filter(
    (p) => (!fn.web || AI_PROVIDER_WEB_SEARCH[p]) && (!fn.personalData || providerTakesPersonalData(p)),
  );

/**
 * Função de IA dos agentes internos (#1439): cada uma escolhe provedor e modelo em Ajustes → IA, pelo par de chaves
 * `providerKey`/`modelKey`. Provedor vazio segue `defaultProvider` (quando há), depois a função `fallback` e por fim o
 * `AI_PROVIDER` global; modelo vazio = o modelo padrão do provedor no nível `tier`.
 */
export interface AiFunctionDef {
  id: string;
  /** Agentes (prefixo do `purpose` em ops.llm_usage) que a função atende. */
  agents: readonly string[];
  /** Nível cujo modelo a chave `modelKey` troca (os outros níveis seguem o padrão do provedor). */
  tier: AiTier;
  /** Pesquisa com busca na web: o DeepSeek não serve. */
  web: boolean;
  /** Manda dado pessoal ao modelo: a DeepSeek não serve (#1854). */
  personalData: boolean;
  providerKey: string;
  modelKey: string;
  /** Padrão quando o provedor está vazio no painel e no env (ex.: as que usam o grounding do Gemini). */
  defaultProvider?: AiProvider;
  /** Com o provedor vazio, segue a escolha de outra função (a grade usa o provedor da pesquisa de direitos). */
  fallback?: string;
}

export const AI_FUNCTIONS = [
  {
    id: 'context',
    agents: ['context'],
    tier: 'standard',
    web: false,
    personalData: false,
    providerKey: 'AI_CONTEXT_PROVIDER',
    modelKey: 'AI_CONTEXT_MODEL',
  },
  {
    id: 'curator',
    agents: ['curator'],
    tier: 'research',
    web: true,
    personalData: false,
    providerKey: 'AI_CURATOR_PROVIDER',
    modelKey: 'AI_CURATOR_MODEL',
  },
  {
    id: 'f1',
    agents: ['f1bio', 'f1profile'],
    tier: 'research',
    web: true,
    personalData: false,
    providerKey: 'AI_F1_PROVIDER',
    modelKey: 'AI_F1_MODEL',
  },
  {
    id: 'review',
    agents: ['review'],
    tier: 'standard',
    web: false,
    personalData: false,
    providerKey: 'AI_REVIEW_PROVIDER',
    modelKey: 'AI_REVIEW_MODEL',
    defaultProvider: 'gemini',
  },
  {
    id: 'channels',
    agents: ['channels'],
    tier: 'standard',
    web: false,
    personalData: false,
    providerKey: 'AI_CHANNELS_PROVIDER',
    modelKey: 'AI_CHANNELS_MODEL',
    defaultProvider: 'gemini',
  },
  {
    id: 'wtw',
    agents: ['wtw'],
    tier: 'research',
    web: true,
    personalData: false,
    providerKey: 'AI_WTW_PROVIDER',
    modelKey: 'AI_WTW_MODEL',
  },
  {
    // o pedido em dois passos com o grounding do Gemini garante que toda URL de evidência veio da busca
    id: 'matchChannel',
    agents: ['wtw'],
    tier: 'research',
    web: true,
    personalData: false,
    providerKey: 'AI_MATCH_CHANNEL_PROVIDER',
    modelKey: 'AI_MATCH_CHANNEL_MODEL',
    defaultProvider: 'gemini',
  },
  {
    id: 'rights',
    agents: ['wtw'],
    tier: 'research',
    web: true,
    personalData: false,
    providerKey: 'AI_RIGHTS_PROVIDER',
    modelKey: 'AI_RIGHTS_MODEL',
  },
  {
    id: 'lineups',
    agents: ['lineups'],
    tier: 'research',
    web: true,
    personalData: false,
    providerKey: 'AI_LINEUPS_PROVIDER',
    modelKey: 'AI_LINEUPS_MODEL',
    fallback: 'rights',
  },
] as const satisfies readonly AiFunctionDef[];

export type AiFunctionId = (typeof AI_FUNCTIONS)[number]['id'];

export const aiFunction = (id: AiFunctionId): AiFunctionDef => AI_FUNCTIONS.find((f) => f.id === id)!;

type Env = Readonly<Record<string, string | undefined>>;

export interface ResolvedAiFunction {
  /** Provedor efetivo (pode ser inválido quando o env traz um valor fora da lista: quem chama recusa). */
  provider: string;
  /** Modelo escolhido para o nível da função; undefined = o padrão do provedor. */
  model: string | undefined;
  /** De onde veio o provedor: a própria chave, o padrão da função, outra função ou o AI_PROVIDER global. */
  source: 'setting' | 'default' | 'fallback' | 'global';
  /** Provedor configurado que a função com dado pessoal não pode usar e foi trocado (#1854). */
  replaced?: AiProvider;
}

const lower = (v: string | undefined) => v?.trim().toLowerCase() || undefined;

/**
 * Provedor e modelo de uma função no ambiente (painel já aplicado). Função com dado pessoal que cai na DeepSeek (pela
 * própria chave, por outra função ou pelo AI_PROVIDER global) troca para a Anthropic ou a OpenAI, a primeira com chave
 * (#1854), com o modelo padrão dela; `replaced` avisa a troca.
 */
export function resolveAiFunction(env: Env, id: AiFunctionId): ResolvedAiFunction {
  return guardPersonalData(aiFunction(id), resolveConfigured(env, id), env);
}

/** A trava do dado pessoal sobre o provedor já resolvido (separada para o teste com uma função de dado pessoal). */
export function guardPersonalData(
  fn: Pick<AiFunctionDef, 'personalData'>,
  resolved: ResolvedAiFunction,
  env: Env,
): ResolvedAiFunction {
  if (!fn.personalData || providerTakesPersonalData(resolved.provider)) return resolved;
  return {
    provider: personalDataFallback((p) => Boolean(env[AI_PROVIDER_KEY_ENV[p]]?.trim())),
    model: undefined,
    source: resolved.source,
    replaced: resolved.provider as AiProvider,
  };
}

function resolveConfigured(
  env: Env,
  id: AiFunctionId,
  seen: ReadonlySet<string> = new Set(),
): ResolvedAiFunction {
  const fn = aiFunction(id);
  const model = env[fn.modelKey]?.trim() || undefined;
  const own = lower(env[fn.providerKey]);
  if (own) return { provider: own, model, source: 'setting' };
  if (fn.defaultProvider) return { provider: fn.defaultProvider, model, source: 'default' };
  if (fn.fallback && !seen.has(fn.fallback)) {
    const other = resolveConfigured(env, fn.fallback as AiFunctionId, new Set([...seen, id]));
    // herda o provedor e, sem modelo próprio, o modelo da outra função (mesmo nível)
    return { provider: other.provider, model: model ?? other.model, source: 'fallback' };
  }
  return { provider: lower(env.AI_PROVIDER) ?? 'openai', model, source: 'global' };
}

/** Problema de configuração da função (provedor sem busca na web numa função que pesquisa, provedor inválido). */
export function aiFunctionProblem(env: Env, id: AiFunctionId): string | null {
  const fn = aiFunction(id);
  const { provider, model } = resolveAiFunction(env, id);
  if (!isAiProvider(provider))
    return `${fn.providerKey}: provedor inválido "${provider}" (use ${AI_PROVIDERS.join(', ')}).`;
  if (fn.web && !AI_PROVIDER_WEB_SEARCH[provider])
    return `${fn.providerKey}: ${provider} não tem busca na web e esta função pesquisa com fontes; escolha ${providersFor(fn).join(', ')}.`;
  if (model && providerOfModel(model) && providerOfModel(model) !== provider)
    return `${fn.modelKey}: o modelo ${model} é de outro provedor (${providerOfModel(model)}), não de ${provider}.`;
  return null;
}

/** Provedores em uso pelos agentes: o global e o de cada função (ou só das listadas), para a checagem de crédito. */
export function aiProvidersInUse(
  env: Env,
  ids: readonly AiFunctionId[] = AI_FUNCTIONS.map((f) => f.id),
): AiProvider[] {
  const all = [lower(env.AI_PROVIDER) ?? 'openai', ...ids.map((id) => resolveAiFunction(env, id).provider)];
  return [...new Set(all.filter(isAiProvider))];
}
