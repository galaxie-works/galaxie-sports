# 09 · App de demonstração

O app de demonstração (`apps/demo`) mostra o serviço funcionando de ponta a ponta para clientes e para o time. Regra de ouro: **ele consome somente a API Galaxie Sports** — nunca a api-sports diretamente — provando que o espelho e a camada canônica bastam.

## 1. Stack

| Camada | Escolha |
|---|---|
| Framework | Next.js (App Router, React Server Components) |
| UI | [shadcn/ui](https://ui.shadcn.com) + [ReUI](https://reui.io) (registry compatível com shadcn: data-grid, filters, kanban, gantt e outros) |
| Estilo | Tailwind CSS com tokens semânticos (tema claro/escuro) |
| Dados | TanStack Query + cliente gerado de `packages/contracts` (OpenAPI) |
| Tempo real | SSE (`/v1/stream`) com reconciliação no cache do TanStack Query |
| Gráficos | Recharts (via componentes de chart do shadcn) |
| i18n | Dicionários próprios em três idiomas de interface (pt-BR, en e `es` neutro, [06 §3.4](06-semantica-e-conteudo.md#34-espanhol-da-interface-es-neutro-decisão-16122026)); o conteúdo vem da API no locale do mercado |
| Outras bibliotecas | Lista recebida em 21/10/2026 — ver §1.1; avaliação e escolha final na issue [#72](https://github.com/galaxie-works/galaxie-sports/issues/72) |

### 1.1 Bibliotecas de componentes

Todas são do ecossistema shadcn/ui (Tailwind + React). Base: **shadcn/ui + ReUI**. As demais foram avaliadas na [#72](https://github.com/galaxie-works/galaxie-sports/issues/72) em 18/12/2026, pelo que cada site e repositório publica; nenhuma foi instalada nem medida no projeto. "Não informa" quer dizer que as páginas lidas não dizem.

| Biblioteca | Licença do que é grátis | Pago | Registry do `shadcn` | Animação | Acessibilidade declarada | Decisão |
|---|---|---|---|---|---|---|
| **[ReUI](https://reui.io/)** | Já em uso | Blocos Pro | `@reui` | — | — | **Base** |
| [Animate UI](https://animate-ui.com/) | MIT com Commons Clause (não revender os componentes) | Não informa | `@animate-ui` (já no `components.json`) | Motion | Mantém a do primitivo e respeita `prefers-reduced-motion` | **Pontual** |
| [Magic UI](https://magicui.design/) | MIT | Pro | `@magicui` | Motion | Não informa | Só efeito de apresentação |
| [Aceternity UI](https://ui.aceternity.com/components) | Não informa | Pro | `@aceternity` | Motion | Não informa | Não usar sem licença clara |
| [iconiq UI](https://iconiqui.com/) | MIT | Não informa | `@iconiq` | Motion | Não informa | Não adotar: sobrepõe shadcn e ReUI |
| [Vengeance UI](https://www.vengenceui.com/) | MIT | Só patrocínio | `@vengeanceui` | Framer Motion | Não informa | Não adotar: só efeitos |
| [cuicui](https://cuicui.day/application-ui) | MIT | Não informa | Não informa | Framer Motion | Não informa | Não adotar: sem registry |
| [Shadcnblocks](https://www.shadcnblocks.com/) | Não verificada (o site recusou a leitura) | Não verificado | `@shadcnblocks` | Não verificada | Não verificada | Não usar até conferir a licença |
| [shadcn/space](https://shadcnspace.com/) | "Free to use" | Pro | `@shadcn-space` | Não informa | Diz seguir a WCAG 2.2 | Só referência de bloco |
| [blocks.so](https://blocks.so/) | MIT | Não informa | `@blocks-so` | Não informa | Diz ser acessível | Só referência de bloco |
| [Morphin](https://morphin.dev/) | MIT | Pro | `@morphin` | GSAP | Foco, setas e movimento reduzido (sobre Base UI) | Não adotar: traria uma segunda biblioteca de animação |
| [Unlumen UI](https://ui.unlumen.com/components) | Não informa | Pro | `@unlumen-ui` | Não informa | Não informa | Não usar sem licença clara |

Para trazer um componente de fora da base, quem abre o PR confere: o shadcn e o ReUI não têm equivalente; a licença do componente permite uso comercial; nada de Pro sem licença comprada; funciona com teclado e foco visível (a demo pode ser apresentada em TV); respeita `prefers-reduced-motion`; e o peso que a dependência de animação acrescenta.

Regras de UI (herdadas do ReUI): reutilizar componentes do registry em vez de recriar; tokens semânticos de cor; estados via variantes de Badge; espaçamento com `gap-*`; nenhum texto abaixo de `text-xs`; animações discretas (no máximo 1 entrada por tela, sem *stagger* em tabelas).

### 1.2 Rotas em inglês (#630)

Desde 15/11/2026 toda rota da plataforma e do console é em inglês em todos os idiomas (`/pt-BR/events/123`, `/en/events/123`, `/es/events/123`): só o texto muda com o idioma. O prefixo antigo `/es-AR/...` responde **301** para `/es/...` desde 16/12/2026 (#2207). Os nomes seguem os da API pública (`/derbies`, `/equestrian`, `/venues`, `/client/lineup`). Cada caminho antigo em português (`/times/1`, `/pt-BR/eventos/1`, `/ajustes/usuarios`, `/cliente/builder/novo`) responde **301** para o novo até 15/11/2027, mantendo o resto do caminho e a query (308 quando o método não é GET/HEAD). A tabela única é `apps/demo/src/lib/legacy-routes.ts`; o teste ao lado reprova pasta nova em `app/` com nome em português do mapa ou com acento. O Traefik continua mandando `ajustes` e `cliente` ao console enquanto o 301 existir, com ou sem o prefixo de idioma.

Os slugs das famílias de esporte também são em inglês (`/sports/football`, `/sports/basketball`, `/sports/motorsport`, `/sports/combat-sports`); o `id` em português segue só como chave interna do dicionário. Os parâmetros de query e os valores fixos de aba são em inglês: `?tab=matches|standings`, `?season=`, `?round=`, `?date=`, `?sport=`, `?country=`, `?details=timeline|statistics|lineups`, `?lineup=starters|substitutes|pitch`, `?status=live|upcoming|finished`, `?type=`, `?page=`, `?key=`, `?next=` e `?reason=` do login. O mesmo 301 traduz caminho, slug e query num salto só (`/pt-BR/esportes/futebol?aba=jogos` → `/pt-BR/sports/football?tab=matches`); as tabelas ficam em `legacy-routes.ts`.

## 2. Telas

| # | Tela | O que demonstra | Componentes principais | Endpoints |
|---|---|---|---|---|
| 1 | **Meu dia esportivo** | Eventos de hoje ordenados por relevância para um perfil de teste (time do coração + rivais declarados) | Cards de evento, Badge (estado, clássico, momentum), Avatar (escudos) | `/v1/events?date=today` |
| 2 | **Ao vivo** | Tudo em andamento agora, por esporte e competição (relevância), com placar e minuto atualizando via SSE e o contador da cadência no topo (§2.3) | Card de evento, Badge "AO VIVO", anel de progresso | `/v1/events/live`, `/v1/stream` |
| 3 | **Radar / agenda** | Agenda infinita por esporte e torneio, agrupada por data/rodada | Filters (ReUI), lista virtualizada | `/v1/events?sport=&competition=` |
| 4 | **Competição** | Tabela, grupos, chaveamento de mata-mata, "o que está em jogo" | Data Grid (ReUI), Tabs | `/v1/competitions/{id}/context`, `/standings` |
| 5 | **Evento** | Detalhe: **minuto a minuto** (§2.3), escalações (formação em campo), estatísticas, timeline, h2h, cenário IA, **onde assistir** por país; no card "Sobre o jogo", a **relevância** (global e a lista de países de `relevance_by_market`, da maior nota para a menor, com bandeira, nota e os motivos do bônus; quatro à vista e "ver todos"; o país do idioma — pt-BR → Brasil, es → Argentina — destacado; a conta explicada num popover; o país do "Onde assistir" não interfere) e o que está em jogo agrupado por time (escudo, tags do torcedor `fan_tags`, frases dos stakes e grito da torcida); no fim, **conteúdo relacionado** (cards de vídeo com miniatura, canal, tipo, duração, proporção 16:9/9:16 e filtro por tipo, tocando num painel lateral 9:16 acoplado — [12 §11](12-conteudo-relacionado.md#11-demo)) | Sheet/Drawer, Tabs, Charts | `/v1/events/{id}/*` |
| 6 | **Time** | Resumo (posição, forma, próximo jogo + onde assistir), elenco, torneios, **cartão semântico**; **seletor de temporada** (combobox no topo, `?season=2025` na URL, selo "Temporada 2025" fora da atual; identidade e rivais são atemporais) | Card, Data Grid, Badge, Popover + Command | `/v1/teams/{id}/overview?season=`, `/squad?season=`, `/semantic` |
| 7 | **Clássicos** | Clássicos da semana, retrospecto, curiosidades | Cards, Charts | `/v1/derbies/upcoming`, `/v1/derbies/{slug}` |
| 8 | **Olimpíadas & Pan** | Quadro de medalhas, agenda por modalidade, delegação do país | Data Grid, Filters | `/v1/multisport/*` |
| 9 | **Seletor de mercado** | Troca de país/locale mostra a localização da copy e do onde assistir | Select, Command | `?locale=`, `?country=` |
| 10 | **Painel de operação** | Cota gasta por API/dia, jobs, frescor dos dados, fila de enriquecimento | Charts, Data Grid (ReUI), Gantt (janelas ao vivo) | `/internal/ops/*` |
| 11 | **Documentação** | Guias (começando, autenticação, conceitos, módulos e planos, tempo real) e a referência gerada do OpenAPI; botão **Ver código** nas seções (§2.2) | Code block (ReUI, Shiki), Tabs, Sheet | `/openapi.json`, `/docs` da API |
| 12 | **Menu e página do país** | Esportes e países no menu lateral; por país, competições nacionais, copas continentais, seleção e mundiais (§2.1) | Sidebar, Collapsible, Avatar (bandeiras), Badge | `/v1/navigation`, `/v1/countries/{code}/competitions` |
| 13 | **Explorar (home)** | Primeira tela depois do login: cards de esporte e de país com metadados reais em grade bento (§2.1.1) | Card, Lottie (ícones animados), Avatar (escudos e logos) | `/v1/explore/summary` |

### 2.1 Navegação: menu de esportes e páginas de país

O menu lateral da demo nasce de **uma chamada**, `GET /v1/navigation?locale=` ([docs/05 §3.1.1](05-api-publica.md#311-navegação-por-país-appsapisrcroutesv1navigationts)):

```
Esportes                     Países
  ⚽ Futebol        (1249)     CONMEBOL (América do Sul)
  🏀 Basquete       (sem dados)  🇧🇷 Brasil  🇦🇷 Argentina  🇧🇴 Bolívia  🇨🇱 Chile  🇨🇴 Colômbia
  🏐 Vôlei          (sem dados)  🇪🇨 Equador  🇵🇾 Paraguai  🇵🇪 Peru  🇺🇾 Uruguai  🇻🇪 Venezuela
  … os 12 esportes             CONCACAF  🇲🇽 México
                               UEFA  🏴 Inglaterra  🇪🇸 Espanha  🇮🇹 Itália  🇩🇪 Alemanha  🇫🇷 França  🇵🇹 Portugal
```

- **Esportes**: os 12, sempre na mesma ordem (futebol primeiro). `has_data: false` deixa o item esmaecido (sem competições nem eventos no banco); as contagens viram badge.
- **Países**: os que têm liga nacional de primeira divisão no catálogo ativo (tier 1–2), agrupados por confederação (`confederations[]`), com bandeira do nosso storage. A lista e a ordem vêm da API (`/v1/explore/summary` na home e no índice de países, `/v1/navigation` no menu lateral, `facets.countries` na agenda), que lê o banco: incluir um país é pôr a liga dele no catálogo (`config/competitions`) com a primeira divisão em `featured` (`config/geo/competition-scope.yaml`). A demo só guarda uma lista de reserva (`FALLBACK_COUNTRIES`) para quando a API não responde.

A **página do país** chama `GET /v1/countries/{code}/competitions?locale=` (opcional `sport=`) e desenha, por esporte, até quatro seções:

| Seção (`scope`) | Exemplo: Brasil | Exemplo: México | Exemplo: Inglaterra |
|---|---|---|---|
| Competições nacionais (`domestic`) | Brasileirão A–D, Copa do Brasil, Supercopa, Copa do Nordeste, estaduais | Liga MX, Liga MX Femenil | Premier League, FA Cup, Championship |
| Copas continentais de clubes (`continental_clubs`) | Libertadores, Sul-Americana, Recopa | Concacaf Champions Cup, Leagues Cup | Champions, Europa, Conference, Supercopa da UEFA |
| Seleção (`national_teams`) | Copa do Mundo, Eliminatórias, Copa América, Olimpíadas… | Copa do Mundo, Eliminatórias, Copa América (convidado), Nations League, Copa Ouro… | Copa do Mundo, Eliminatórias, Euro, Nations League… |
| Mundiais de clubes (`world_clubs`) | Mundial de Clubes, Intercontinental | idem | idem |

O que liga os países é a confederação: Brasil e Argentina veem a **mesma** Libertadores (mesmo `id`), e o clique leva à página da competição (tela 4). Competições internacionais e seus participantes ficam em `config/geo/competition-scope.yaml`; as domésticas saem do país da competição no catálogo (`max_tier=3` mostra também o restante do espelho). Nos outros esportes vale o mesmo modelo (NBB e FIBA AmeriCup para o Brasil no basquete, Superliga e VNL no vôlei) assim que o catálogo do esporte for carregado.

### 2.1.1 Home "Explorar"

A home (`apps/demo/src/app/[locale]/(app)/page.tsx`) é a porta de entrada da demo e sai de **uma chamada**, `GET /v1/explore/summary` ([docs/05 §3.1.2](05-api-publica.md#312-resumo-da-home-explorar-appsapisrcroutesv1explorets)):

- **Faixa de abertura:** esportes, países, jogos nos próximos 7 dias e ao vivo agora.
- **Esportes (grade bento):** o futebol em destaque (2×2 ou 3×2) e os demais em tamanho padrão. Cada card tem o ícone animado (Lottie, toca no hover), a textura do campo/quadra/pista no matiz do esporte (variações do índigo da marca), competições, participantes, jogos da semana, selo "ao vivo" com ponto pulsando e os logos das competições em destaque. Esporte ainda sem catálogo mostra o espelho compatível (`/mirror/{esporte}`).
- **Países por confederação:** cabeçalho com o nome da confederação, total de jogos e ao vivo do grupo. O card tem a bandeira esmaecida ao fundo (com máscara), liga principal, clubes de maior peso, contadores e o jogo de maior relevância no mercado do país (link para o jogo). Brasil e Argentina (e grupos com até dois países) ganham o card largo, com o confronto ampliado; o mercado do idioma vai à frente (Argentina em `es`).
- Hover com elevação e brilho, respeitando `prefers-reduced-motion`; esqueleto com a mesma grade enquanto carrega; 1 coluna no celular. Sem a API, os cards seguem navegáveis, só sem os contadores.

### 2.2 Documentação e "Ver código"

A seção **Documentação** da sidebar (`/docs/*` na demo) tem cinco guias e a **Referência da API**, uma lista das operações gerada no build a partir de `buildOpenApiDocument()` (`@galaxie/contracts`, o mesmo documento que a API serve em `/openapi.json`). A referência interativa (Scalar, em `/docs` da API) abre em outra aba: a API responde com `X-Frame-Options: DENY` e `frame-ancestors 'none'`, então não pode ser embutida.

Cada seção da demo que mostra dados da API tem o botão **Ver código** (ícone `</>`): um painel com a requisição exata (método, caminho com os IDs da página, query e header), exemplos em curl, TypeScript (`fetch`) e Python (`requests`) com a chave `SUA_CHAVE`, e um trecho da resposta real (lida pelo proxy `/api/galaxie/*`, com listas cortadas). Os descritores das chamadas (`ApiRequest`) ficam ao lado dos fetchers em `apps/demo/src/lib/galaxie/api.ts`; as páginas só passam `api={...}` ao `Section` ou ao `PageHeader`. Um teste confere que cada descritor gera a mesma URL do cliente tipado e que rota e parâmetros existem no OpenAPI.

A URL base mostrada nos exemplos vem de `NEXT_PUBLIC_GALAXIE_DOCS_API_URL` (embutida no build; padrão `https://api.sports.galaxie.works`).

### 2.3 Ao vivo e minuto a minuto

- **Sidebar:** o item **Ao vivo** fica no topo, com ponto pulsante e a contagem de jogos em andamento (`/v1/events/live`, conferida a cada 30 s fora da página).
- **Página `/live`:** cards agrupados por esporte e competição, do mais relevante ao menos relevante (`relevance.score` quando a API traz, senão `importance`). O card acende quando o placar muda. Sem jogos, o estado vazio "Nenhum jogo ao vivo agora" mostra os próximos apitos (`/v1/events?from=<agora>&status=scheduled,starting`).
- **Cadência visível:** "Atualizado há 4 s · próxima atualização em 11 s", um anel de progresso até a próxima verificação, o mecanismo real e a cadência da fonte. O mecanismo é o **SSE** de `/v1/stream` (pelo proxy `/api/galaxie/*`, com `events=<ids>&topics=score,status,incidents`): cada mudança dispara uma releitura da REST (com *debounce* de 0,75 s). Além disso, a próxima verificação completa é agendada a partir da última atualização: **30 s** com o SSE conectado, **15 s** sem ele (polling) e **60 s** sem jogo ao vivo. A fonte é o Live Poller do ingestor, que lê o fornecedor no máximo a cada 15 s conforme o orçamento; a demo mostra há quanto tempo foi a última leitura (`data_freshness.last_valid_at`).
- **Detalhes da partida (página do evento):** no topo da coluna principal, um frame colapsável (ReUI `c-frame-5`, aberto por padrão) com as abas **Minuto a minuto | Estatísticas | Escalação**; a escalação tem as sub-abas **Titulares | Reservas | Campo**. A aba ativa vai para a URL (`?details=lineups&lineup=pitch`) para o link abrir direto nela; aba sem dado não aparece (antes do apito, por exemplo, não há minuto a minuto) e, sem nenhuma, o bloco some. Cada aba tem o "Ver código" da chamada que a alimenta, e os painéis ficam montados ao trocar de aba (o ao vivo segue atualizando).
- **Carregamento (skeletons):** cada tela mostra, enquanto os dados chegam, um esqueleto com a forma do conteúdo real, montado a partir dos exemplos ReUI `c-skeleton-1` a `c-skeleton-10` (`components/app-shell/skeletons.tsx`; originais no registro `@reui` do `components.json`, `pnpm dlx shadcn view @reui/c-skeleton-1`). Cabeçalhos de pessoa/time usam o avatar + linhas (1), local usa o card só com a foto (2), contexto da partida e "Ver código" usam parágrafos (3), editores e formulários usam rótulo + campo (4), tabelas e painéis de Cliente/Ajustes usam a tabela (5), números usam cards de métrica (6), Escudos usa a busca com a lista com ação (7); Revisão e Grades, sem moldura, usam a barra de filtros ou abas sobre a tabela com borda (5), temas e widgets usam a grade de cards (8), colunas laterais usam o card de detalhes (9) e o minuto a minuto usa as mensagens alternadas (10). Cada fallback fica dentro do `LoadingStatus` (`components/app-shell/loading-status.tsx`): anuncia "Carregando…" no idioma da página uma vez só (`role="status"`) e esconde os blocos dos leitores de tela (`aria-hidden`); com `prefers-reduced-motion` o pulso para (`globals.css`). Larguras fixas, sem `Math.random`, para o prerender e a hidratação darem o mesmo HTML (`skeletons.test.tsx`).
- **Minuto a minuto:** linha do tempo vertical que se ajusta à largura (container query), com gols (placar parcial e assistência), cartões, substituições (quem entra e quem sai, com foto, camisa e posição), VAR, pênaltis, marcos do jogo e a disputa de pênaltis cobrança a cobrança (quem bateu primeiro, ✓/✗ e placar corrido). Os momentos-chave ficam destacados e o filtro **Só os principais** esconde o resto. Ao vivo, o mais novo fica em cima e a lista se atualiza como a página Ao vivo; encerrado, fica na ordem do jogo e não muda mais. Cada lance mostra o horário de Brasília e o UTC quando a API sabe o instante. O filtro **Só os principais** é um toggle (ligado: índigo, com check e `aria-pressed`).
- **Escalação:** **Titulares** e **Reservas** são tabelas por time com a foto de cada jogador (iniciais de reserva), número, posição e os ícones que saem do cruzamento com `/timeline` (`lib/lineup-marks.ts`): cartão amarelo, segundo amarelo, vermelho, ⚽ por gol (contador se mais de um), gol contra, 👟 assistência e ↓ vermelho com o minuto para quem saiu; nos titulares, o técnico no rodapé; nas reservas, quem entrou primeiro, com a coluna **Entrada** (↑ verde e o minuto). **Campo** desenha os titulares pelo `grid` "linha:coluna" de `/lineups` — mandante na metade de cima, visitante na de baixo, goleiros nas pontas, cada linha do grid numa fileira com os jogadores distribuídos na largura (a coluna 1 é a esquerda do time; o mandante, de frente para quem olha, fica espelhado); cada jogador leva a `/people/{id}`. Sem `grid` nos titulares, a sub-aba Campo não aparece.
- **Estatísticas:** de `/stats` (códigos estáveis da API, docs/05 §3.2), mandante | rótulo | visitante, na ordem posse, chutes, chutes no gol, xG, passes, precisão de passe, escanteios, faltas, impedimentos, cartões e defesas, com barra fina de proporção. O melhor valor de cada linha vai em pílula com a cor do time (`versusColors`, que trata escudo monocromático e cores parecidas); em **faltas, impedimentos e cartões, menor é melhor** e o destaque vai para o menor (`lib/match-stats.ts`). Empate não destaca. Sem estatística, a aba não aparece.
- **Simulação para desenvolvimento:** `SIM_DATABASE_URL=postgres://…/galaxie_sim pnpm --filter @galaxie/ingestor live:simulate [--velocidade 3] [--intervalo 15]` roda o mundo falso dos testes (`services/ingestor/src/testing/live-world.ts`) num banco separado (o nome precisa começar com `galaxie_sim`; nunca em produção): quatro jogos com roteiro relativo a agora, com cartões, substituições, VAR, prorrogação e pênaltis, lidos pelo Live Poller real. Depois, suba a API apontando para esse banco, crie um tenant (`pnpm --filter @galaxie/api tenant:create --slug demo-sim`) e rode a demo com `GALAXIE_API_URL` e `GALAXIE_DEMO_KEY` dessa API.

### 2.4 Painel do cliente e Galaxie Sports Builder

A operadora cliente entra na demo, monta um widget com a identidade dela e instala no app dela como um componente shadcn.

- **Cadastro em autoatendimento** (`/signup`, plataforma comercial F2): e-mail de trabalho e código de acesso, depois o assistente da organização com a calculadora de capacidade; nasce desligado e abre pelas chaves `SIGNUP_ENABLED` e `SIGNUP_TERMS_VERSION` ([runbook](runbooks/cadastro-autoatendimento.md)). Enquanto está desligado, a equipe cria clientes em Ajustes → Organizações e marcas → Nova organização, pelo mesmo provisionamento.
- **Onboarding do cliente**: o checklist da equipe do primeiro contato à produção e aos primeiros 30 dias (trial assistido, kickoff por superfície, virada para produção), sem nome de cliente ([runbook](runbooks/onboarding-do-cliente.md)).

- **Papel `client`** (Better Auth, `lib/auth/roles.ts`), ao lado de `admin`, `support` e `user`. O cliente tem **cargo em um ou mais tenants da API** (`api.tenant_member`, #1019; o `tenant_id` gravado no usuário é o legado, que vira Dono no primeiro acesso). Em **Ajustes → Usuários**, o admin convida com o papel **Cliente** e escolhe o tenant; no detalhe do usuário dá para trocar o papel e o tenant. O cliente navega na demo como um convidado, não abre Ajustes (o proxy responde 403 na API e volta para a home nas páginas) e, no painel, só vê os tenants em que tem cargo: o tenant sai sempre da sessão, nunca do navegador. Quem tem cargo em mais de uma marca (Dono ou Financeiro da organização, PL16) escolhe a marca no seletor do console (cookie `galaxie-tenant`, conferido a cada leitura).
- **Equipe Galaxie** (`admin` e `support`, PL17): abre Ajustes e o painel de qualquer tenant pelo mesmo seletor. Num tenant que não é da Galaxie (`billing.organization.is_galaxie`), ao escolher o tenant a pessoa informa o **motivo** (ticket ou pedido do cliente, 5 caracteres no mínimo), guardado num cookie assinado `galaxie-staff-reason` por 8 h; toda ação de escrita de `app/[locale]/(app)/client/**/actions.ts` passa pelo `withStaffAudit` (`lib/client/staff.ts`), que recusa sem motivo e grava `billing.staff_action` (quem, ação, motivo, pedido) depois do `ok`. O teste `lib/client/staff.test.ts` reprova ação de escrita fora do embrulho. Em Ajustes o `support` entra só na home e em Organizações e marcas (`requireStaff`); o resto de Ajustes, inclusive gerenciar usuários do console, continua só do `admin` (`requireAdmin`, o único papel que o plugin admin do Better Auth aceita). As escritas de Ajustes que não são sobre um tenant ainda não pedem motivo (F3). Quem cuida dos cargos da organização é o Dono **da organização** (`organization_member`), não o Dono de uma marca só; convite vencido não conta como Dono na trava do último Dono.
- **Cargos** (`packages/engage/src/roles.ts`): a Escada `owner > admin > senior_moderator > moderator > volunteer` e os laterais `developer` (chaves, webhooks, Builder, temas, domínios) e `billing` (cobrança e créditos), com lista fixa de ações e fora das permissões configuráveis; Admin e Dono dão cargo lateral. As ações de integração têm nome próprio (`keys.*`, `webhooks.*`, `builder.*`, `domains.*`); `settings.manage` ficou para grade, canais e patrocinadores. Convite (marca ou organização) vale 7 dias (`INVITE_TTL_DAYS`); vencido, a pessoa não entra e a tela Usuários e cargos oferece "convidar de novo". A seção "Organização" da mesma tela lista Dono e Financeiro, que valem em todas as marcas (`billing.organization_member`); só o Dono (e a equipe) mexe nela, e cada mudança entra na auditoria de cada marca.
- **`/client` (visão geral):** plano, situação, módulos, esportes, mercados, limite por minuto, cota diária e o uso consolidado dos últimos 30 dias (`api.usage_daily`, lido direto do Postgres, como a revisão e a operação fazem).
- **`/client/keys`:** chaves publicáveis (`createPublishableKey`/`listPublishableKeys`/`revokePublishableKey` de `@galaxie/db`). Os domínios passam pela mesma regra que a API usa para conferir o `Origin` (`normalizeAllowedOrigin`: `https://app.exemplo.com`, `https://*.exemplo.com`, `http://localhost:3000`). A chave (`gs_pk_live_…`) aparece **uma vez**, com botão de copiar e a variável `NEXT_PUBLIC_GALAXIE_PUBLISHABLE_KEY`; a lista mostra só o prefixo. Revogar vale na API em até 60 s.
- **`/client/domains`:** domínios da marca comprovados por registro TXT (`billing.domain`, #1136 F2): cadastro do host (minúsculas, o mesmo CHECK do banco), o registro `_galaxie-verify.<host>` TXT com o `txt_token` a criar, "Verificar" (enfileira `tenant.verify_domain`, uma por domínio) e "Remover". O host comprovado entra sozinho nas origens (`https://<host>` e `https://www.<host>`) das chaves publicáveis `live` da marca, e o job `tenant.lifecycle` reconfere os comprovados uma vez por dia ([ciclo de vida do tenant](runbooks/ciclo-de-vida-do-tenant.md)).
- **`/client/builder`:** o catálogo de `@galaxie/widgets` (placar, jogos do dia, classificação, onde assistir) e os widgets salvos, com versão, editar e arquivar. No editor (`/client/builder/new?type=…` e `/client/builder/<id>`):
  - **tema:** temas prontos (`DEFAULT_THEMES`), cores com seletor e campo hexadecimal, raio (slider), fonte, densidade e modo claro/escuro (trocar o modo troca os neutros e mantém a cor da marca);
  - **conteúdo:** idioma do widget (`pt-BR`, `es`, `en`, `fr`; o francês do Québec, #1113, só existe no widget: os rótulos do Builder seguem em inglês para ele), mercado (os do plano; sem restrição, a lista padrão) e a entidade padrão (jogo ou competição, conforme o tipo), com a mesma busca da paleta (`/v1/search`);
  - **pré-visualização ao vivo:** os componentes reais do pacote com dados reais pelo proxy `/api/galaxie/*`, que injeta a chave interna da demo no servidor (nenhuma chave vai ao navegador). Sem entidade escolhida, os dados de exemplo do pacote (`createPreviewFetch`, com a grade: TV aberta, canal pago e três plataformas genéricas);
  - **onde assistir:** o widget usa o bloco `availability` como a página do jogo — TV aberta, canais pagos e "Disponível também em", um cartão por operadora ou streaming com o tipo, cada plano (incluso ou adicional), os logos dos canais do plano e os streamings inclusos, a operadora do tenant com o selo e o botão "Assistir" quando a plataforma é o próprio streaming da opção. Canal a confirmar: aviso e os detentores com borda tracejada. Resposta sem o bloco (cópia antiga): a lista por mídia de antes. Crédito do logo no `title`, e visível quando a licença exige. Em pt-BR, es e en; o registry `/r/<id>.json` leva o mesmo código. ![Widget no Builder](ux/img/builder-onde-assistir-grade.jpg) ![No celular](ux/img/builder-onde-assistir-grade-celular.jpg)
  - **salvar** grava uma nova versão (`saveWidget`); o servidor valida tudo de novo (`lib/builder/config.ts`);
  - **instalação:** `npx shadcn@latest add https://sports.galaxie.works/r/<id>.json`, o uso no código (`import { GalaxieMatchCard } from '@/components/galaxie/<nome>'`) e a variável da chave publicável.
- **Rota pública `/r/<id>.json`** (`app/r/[id]/route.ts`): o registry-item do widget salvo (`buildRegistryItem` de `@galaxie/widgets/registry`), com tema, idioma, mercado e entidade padrão. Abre sem sessão porque o CLI do shadcn baixa direto; não tem segredo (o id é um UUID v7 opaco e a chave publicável não vai no JSON). Widget arquivado ou inexistente responde 404. Está em `lib/public-routes.ts` e no smoke (`infra/vps-telemetry/smoke.mjs`).

### 2.5 Grade e ofertas das operadoras

A Galaxie monta sozinha a grade de cada operadora a partir de fontes públicas: os planos, os canais de cada plano e os streamings inclusos (docs/07). Cada item guarda onde foi visto e quando (`sources`) e entra como **rascunho**; só o que o admin **aprova** sai na API. A operadora cliente não precisa cadastrar nada: no portal ela vê a própria grade e pede revisão do que estiver errado.

- **`/client/lineup` (portal do cliente, aba "Grade e ofertas"):** a operadora ligada ao tenant (`getTenantOperator`) com os planos vigentes, os canais de cada plano (nome e logo da biblioteca de emissoras, incluso ou pacote adicional) e os streamings inclusos, exatamente como a API publica (`getPlatformLineup` com o piso `approved`). Cada item mostra a data em que foi visto e a fonte; o que veio de um pedido aceito aparece como "Informado pela operadora". Um aviso conta quantos itens ainda estão em conferência (fora da API).
  - **Solicitar revisão**, em cada item (operadora, plano, canal, streaming): o que está errado (obrigatório) e, se quiser, a correção por campo (nome e site da operadora; nome, preço e página do plano; incluso ou adicional no canal e no streaming) ou "este item saiu da grade". **Falta um canal**, em cada plano: pede a inclusão de um canal ou streaming da biblioteca do país num plano que já existe (o pedido não cria plano). Vai para `createLineupReviewRequest`; a operadora acompanha o status em **Meus pedidos**, com a resposta da Galaxie.
  - **Mostrar outras operadoras nas respostas da API** (`show_other_operators`), desligado por padrão: desligado, o onde assistir da API mostra só os canais e streamings da operadora do tenant; ligado, mostra também os das outras.
  - Tenant ainda sem operadora: um estado vazio explica que a Galaxie vai ligar.
  - Permissão: o tenant sai sempre da sessão. A operadora só pede revisão de item da grade publicada da própria operadora, ou a inclusão num plano publicado dela (o resto volta como "não encontrado", e o banco confere a posse de novo); só muda a própria preferência. A operadora ligada e os domínios ficam com o admin.
- **Ajustes → Dados → Módulos por esporte (`/settings/modules`, só admin):** um frame por esporte, uma linha por tier (todos, 1, 2 e 3+) que expande, um switch por módulo de dados (escalação, ao vivo, elenco, desfalques, títulos, palpites, odds, estatísticas…) com o custo de cota ao lado: o medido nos últimos 7 dias do `ops.quota_ledger` (por endpoint e job; a agenda, a relista e o detalhe do sync diário pelos passos de `ops.job_run.stats`) e, nos módulos do espelho, a estimativa do inventário para o tier. Abaixo dos módulos do futebol, os tetos diários do sync diário (`DAILY_*`): "Ilimitado" sim ou não e, com não, o slider do ReUI (`c-slider-1`) até a cota diária do plano, com o padrão do plano ao lado e um tooltip (`c-tooltip-3`) explicando o que o teto segura, os tiers e a demanda normal. Um módulo do espelho com parte dos endpoints desligada endpoint a endpoint no Espelho ganha o selo "parcial", com link para lá; a linha do ao vivo lembra que quem entra é a `LIVE_MIN_PRIORITY`, com link. Salvar grava `MODULES_<API>`, `MIRROR_PERIODS_<API>` e `DAILY_*` pelas ações de sempre, cada uma em `ops.runtime_setting_log` com quem mudou; o estado inicial é o do código (docs/03 §11.6).
- **Ajustes → Grades e ofertas (`/settings/lineups`, só admin):**
  - **Revisão:** todos os itens das grades (`minReview: 'draft'` com os rejeitados), com filtros por país, plataforma, tipo e situação (abre no que espera decisão: rascunho, conferido ou com mudança encontrada), a fonte e a data, e as ações aprovar, marcar como conferido, voltar para rascunho e rejeitar. Cada decisão grava quem fez e quando (`setLineupReviewStatus`), no padrão da revisão da base semântica. Item já aprovado nunca volta a rascunho sozinho: quando a pesquisa acha uma diferença, ela aparece como **mudança encontrada na fonte** (atual → novo); aprovar de novo aplica, **descartar** mantém o dado aprovado (`dismissLineupChange`).
  - **Layout:** container padrão do app-shell (alinhado à esquerda, largura toda). A tabela é o data-grid do ReUI (como a de Usuários): colunas de largura fixa, a última decisão embaixo da situação, aprovar e editar à vista e o resto da decisão no menu "Mais ações"; em telas menores, rola na horizontal dentro do próprio grid. Na Verificação, as checagens que falharam ficam à vista e a lista inteira, recolhida ("9 de 10 checagens passaram").
  - **Edição manual:** "Editar" em cada linha abre os campos do tipo (operadora: nome, tipo, site; plano e complemento: nome, preço como publicado, preço cheio com a moeda ISO 4217, página; canal ou streaming do plano: acesso e "Tirar do plano"), mais a URL da fonte. "Novo item" cria operadora, plano, canal ou streaming num plano e complemento. Pelo mesmo fluxo de revisão: a edição fica em `proposed_change` (com `manual`: quem, quando e a fonte) e só sai na API depois de aprovada; "Salvar e aprovar" faz os dois. Ao aprovar, os campos ficam em `manual_fields` (quem e quando; selo "Editado à mão" na linha) e a pesquisa seguinte não os sobrescreve, nem no rascunho; tirar um canal do plano o deixa `rejected` com `manual_fields.removed`, e a revisita não o traz de volta. Item criado à mão entra como rascunho, com a fonte `editorial` "edição manual no painel", e a revisita completa não o marca como "não visto".
  - **Logo:** no mesmo diálogo, enviar o logo da operadora ou do canal (PNG com pelo menos 128×128 px, ou SVG; até 512 KB). O tipo vem do conteúdo; o SVG passa pela allowlist de `@galaxie/where-to-watch/logo-upload` (sem script, `foreignObject`, animação, evento `on*`, `href` externo nem `url()` externo; DOCTYPE recusa o arquivo). O arquivo vai para o bucket de assets no padrão de nome dos logos (`broadcasters/<sha256[0..16]>.<ext>`, `platforms/<sha256[0..16]>.<ext>`), vira `core.asset` (`painel://…`) e liga em `custom_logo_asset_id` (vale no lugar do logo da origem, que a sincronização e a busca de logos regravam). O histórico fica em `enrich.logo_upload`: "Voltar ao logo anterior" restaura o anterior. A purga é pelo change feed: a plataforma pelo trigger da grade, o canal por `broadcaster:<id>`. Precisa de `S3_*` no ambiente da demo; sem isso, o upload aparece desligado.
  - **Logos na tabela:** a URL é a da API (`ASSETS_PUBLIC_BASE_URL` + `storage_key`; sem a base, só origem http); a origem do acervo (`acervo-oficial://…`) nunca vira `src`. Imagem que não carrega cai nas iniciais.
  - **Pedidos das operadoras:** a fila dos pedidos (abre nos em aberto), com o tenant, quem pediu, o comentário e o item atual ao lado do proposto (ou o aviso de que é uma inclusão). O admin aceita aplicando a correção (vira dado oficial, com a fonte "informado pela operadora", e o item é aprovado), aceita sem aplicar ou recusa com nota (a nota é a resposta que a operadora lê no portal).
  - **Operadora de cada tenant:** liga o tenant a uma operadora (`setTenantOperator`), define os domínios de e-mail da operadora e a preferência de outras operadoras.
- **Convite de usuário cliente (Ajustes → Usuários):** se o e-mail do convidado não for de um domínio da operadora do tenant (nem subdomínio), o convite mostra um **aviso** e pede confirmação. Não bloqueia: pode ser agência ou consultor. O servidor confere de novo e só convida com a confirmação.
- **Página do jogo, "Onde assistir":** TV aberta, canais pagos e "Disponível também em" (cartão por plataforma com o logo — o crédito da Commons no `title` e, quando a licença exige, visível no cartão —, o tipo, cada plano e os streamings inclusos). Com o canal do jogo **a confirmar** (`channel_status = to_confirm`), um aviso tracejado no topo diz que o canal ainda não foi definido, os detentores dos direitos aparecem com borda tracejada e os cartões são os das plataformas que carregam esses canais; streaming detentor sem cartão vem solto em "Disponível também em".
- **Dados:** as telas usam os helpers de `@galaxie/db/lineups` sempre por `lib/lineup/store.ts` (os testes trocam esse módulo); nomes e logos de canais e streamings vêm de `enrich.broadcaster`, lida direto do Postgres. As regras puras (campos que a operadora pode propor, domínios, filtros da URL) ficam em `lib/lineup/types.ts`.

### 2.6 Minha lista de canais

O cliente envia a lista de canais dele e o onde assistir passa a dizer em quais desses canais cada jogo passa ([05 §4.1.3](05-api-publica.md#413-lista-de-canais-do-cliente--client_channels-e-v1channel-list), [07 §2.2.3](07-ia-tempo-real-e-enriquecimento.md#223-lista-de-canais-do-cliente)).

- **`/client/channels` (portal do cliente, aba "Minha lista de canais"):**
  - **Enviar a lista:** arquivo M3U (as URLs de stream são cortadas no navegador; só as linhas `#EXT…` seguem para o servidor) ou nomes colados, um por linha, e o país opcional dos canais sem país no nome (pré-escolhido quando o tenant tem um mercado só). O texto pede explicitamente para **não** mandar o EPG. Substituir a lista mantém as correções dos canais de mesmo nome.
  - **Casamento com os direitos:** situação (em revisão ou confirmada), estado da IA (sem sobras, vai conferir, conferiu, falhou), contagem por tipo de casamento e uma aba por país dos mercados do tenant. Cada emissora mostra o tipo (exato, nome divergente, feed genérico, sem canal na lista), quem decidiu (dicionário, IA validada ou correção do cliente), os canais da lista e a nota (divergência, validador). As emissoras sem canal ficam escondidas atrás de "Mostrar as N emissoras sem canal".
  - **Corrigir:** em cada emissora, um diálogo com busca na lista do cliente para marcar os canais que a levam (todas as praças podem entrar), "Nenhum canal" ou "Desfazer correção".
  - **Reprocessar** (dicionário atual) e **Confirmar casamento**: só a confirmação muda o que a API serve em `client_channels`. Com a IA ainda a conferir as sobras, dá para confirmar; se ela achar algo, a lista volta para revisão.
  - **Canais sem emissora:** a lista recolhida dos canais que não casaram com nenhuma emissora dos mercados (VOD, canais sem esporte, fora do dicionário).
  - Permissão: o tenant sai sempre da sessão; o cliente só envia, corrige e confirma a lista do próprio tenant. Textos em pt-BR, en e es.
  ![Portal: casamento confirmado](ux/img/lista-canais-portal.jpg) ![Chile: nome divergente e feed genérico](ux/img/lista-canais-chile.jpg)
- **Página do jogo, "Onde assistir":** com a lista do tenant da demo confirmada, cada canal mostra embaixo "Na sua lista: …" com os canais casados. ![Onde assistir com os canais da lista](ux/img/lista-canais-onde-assistir.jpg)
- **Dados:** `lib/channel-list/store.ts` (funções de `@galaxie/db/channel-lists`) e `lib/channel-list/server.ts` (casamento por código com `proposeChannelMatches` de `@galaxie/where-to-watch`, o mesmo da API; dicionário de `WTW_CONFIG_DIR`, que a imagem Docker da demo leva em `/srv/config`).

## 3. Perfis de demonstração

Perfis fictícios para mostrar personalização e `copy_permission`:

| Perfil | Mercado | Coração | Simpatia | Rival declarado |
|---|---|---|---|---|
| Ana | BR · pt-BR | Palmeiras | — | Corinthians |
| Bruno | BR · pt-BR | Flamengo | Barcelona | Fluminense |
| Lucía | AR · es-AR | River Plate | — | — (rival inferido: Boca — sem copy de rivalidade) |
| Diego | MX · es-MX | América | Real Madrid | Chivas |
| Valentina | CO · es-CO | Atlético Nacional | — | Millonarios |

## 4. Fluxo de dados na demo

```mermaid
flowchart LR
  U[Usuário da demo] --> N[Next.js<br/>Server Components]
  N -->|fetch com x-galaxie-key| API[API Galaxie]
  U -->|EventSource| SSE[/v1/stream/]
  SSE --> Q[TanStack Query cache]
  Q --> UI[Componentes shadcn + ReUI]
  API --> CDN[(CDN de assets<br/>escudos, bandeiras)]
  CDN --> UI
```

## 5. Ambiente

- `pnpm dev --filter demo` aponta para a API local (Docker Compose) carregada com um **snapshot** do raw → a demo roda **sem gastar nenhuma chamada** do fornecedor.
- Variáveis: `NEXT_PUBLIC_GALAXIE_API_URL`, `GALAXIE_DEMO_KEY` e, opcionais, `NEXT_PUBLIC_GALAXIE_DOCS_API_URL` (URL da API nos exemplos da documentação e no componente instalado pelo registry) e `NEXT_PUBLIC_GALAXIE_REGISTRY_URL` (domínio do comando `npx shadcn add`; padrão `https://sports.galaxie.works`).
- Deploy da demo: mesma VPS da API (stack `infra/vps-telemetry`) ou Vercel apontando para a API pública.
- Login: só código por e-mail, com bloqueio temporário contra força bruta e o desbloqueio pelo painel ou pelo banco: [runbooks/demo-login.md](runbooks/demo-login.md).

### 2.4 Página pública e exemplo navegável

A apresentação (`/about`, e a raiz para quem não tem sessão) é pública e estática. Ela vende a **camada Galaxie** para empresas de mídia, entretenimento e portais esportivos, e não o dado bruto: abre pelo que vai por cima do dado (onde assistir, clássicos e torcidas, contexto com IA e conteúdo relacionado, sobre o nosso feed; o feed do cliente entra como projeto de integração, porque ainda não há adaptador para ele) e por quem compra, antes dos exemplos. Não publica preços. A chamada principal é a conversa comercial (e-mail); entrar na demo fica no cabeçalho e no fim da página. Os exemplos dela vêm de uma amostra fixa (`apps/demo/src/lib/showcase.ts`): Palmeiras em pt-BR e em inglês, Flamengo x Estudiantes em espanhol.

O **exemplo navegável** (`/example/match`, `/team`, `/competition` e `/player`) é a página do app de verdade, aberta sem login. Os dados vêm de uma **cópia gravada** (`src/lib/example/snapshot.json`), sem nenhuma chamada à API:

- As páginas de jogo, time, campeonato e pessoa recebem uma fonte de dados (`src/lib/galaxie/source.ts`): a API no app logado e a cópia no exemplo.
- No exemplo ficam de fora o onde assistir, o conteúdo relacionado, os botões "Ver código" e a busca. Link para fora da cópia avisa que a página é da demo completa.
- As imagens são servidas pelo próprio site (`public/example/img`), e a cópia não leva ids nem endereços dos fornecedores.

Para regravar a cópia (outros jogos ou dados mais novos): suba a demo com `SHOWCASE_RECORD=<pasta>` no `next dev`, entre e abra as oito páginas (ids em `src/lib/example/pages.ts`) nos três idiomas. Depois rode `node apps/demo/scripts/example-snapshot.mjs <pasta>`.

## 6. Pendências

- [ ] Receber a lista de bibliotecas de componentes adicionais e atualizar §1/§2.
- [ ] Definir identidade visual da demo (neutra, sem marca de cliente).
- [ ] Validar navegação por controle remoto (foco) se a demo for apresentada em TV.
