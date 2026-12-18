# Galaxie Sports

**API de dados esportivos para a América Latina — o evento como entidade principal, com contexto, onde assistir e a alma da torcida.**

Galaxie Sports espelha internamente toda a [api-sports.io](https://api-sports.io) (12 APIs), normaliza tudo em um modelo canônico orientado a evento e acrescenta o que nenhum fornecedor de dados entrega pronto: **onde assistir por país**, **base semântica de clássicos e torcidas** ("Choque-Rei", "Avanti, Palestra!"), **cenário pré-jogo calculado** e **agendamento inteligente ao vivo** — tudo dentro de um orçamento rigoroso de chamadas.

> 📌 Backlog e andamento: [GitHub Project · Galaxie Sports](https://github.com/users/galaxie-works/projects/4) · Status: **backend implementado** — espelho, API `/v1`, onde assistir, base semântica, tempo real (SSE/webhooks), ao vivo e agentes de IA; app de demonstração e produção/comercial em andamento.

---

## Sumário

- [Por que existe](#por-que-existe)
- [Módulos](#módulos)
- [Esportes e fontes](#esportes-e-fontes)
- [Arquitetura](#arquitetura)
- [Economia de chamadas](#economia-de-chamadas)
- [Base semântica](#base-semântica)
- [IA ao vivo e enriquecimento](#ia-ao-vivo-e-enriquecimento)
- [App de demonstração](#app-de-demonstração)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Como rodar](#como-rodar)
- [Documentação](#documentação)
- [Roadmap](#roadmap)

---

## Por que existe

Plataformas de vídeo e mídia que querem ser "a casa do esporte" precisam responder, **dentro do próprio produto**, perguntas que hoje o torcedor leva ao buscador:

![Exemplo de pergunta "onde assistir" respondida por buscador](docs/images/referencias/exemplo-onde-assistir-busca.png)

- *O que está rolando agora e o que importa para mim?*
- *Onde eu assisto este jogo, no meu país?*
- *O que está em jogo? Quem precisa de quê?*
- *É clássico? Qual o retrospecto?*

O Galaxie Sports entrega essas respostas como API, com fontes, níveis de confiança e atualização em tempo real.

## Módulos

| | Módulo | Entrega |
|---|---|---|
| M1 | **Data Mirror** | Cópia interna das 12 APIs da api-sports com **o mesmo envelope de resposta**, servida por `/mirror/{sport}/...` — a demo e os clientes nunca gastam cota do fornecedor |
| M2 | **Event Foundation** | Entidade `event` canônica multiesporte, máquina de estados, *last-known-good*, momentum e importância |
| M3 | **Onde assistir** | Opções de transmissão por evento × país (TV aberta, paga, streaming, YouTube) com fonte, confiança e correção em ≤ 5 min |
| M4 | **Base semântica** | Clássicos, apelidos, mascotes, gritos de torcida, apelidos de competições e copy localizada para 8 mercados |
| M5 | **IA ao vivo e enriquecimento** | Agendador inteligente de polling, cenário pré-jogo, resumo pós-jogo, curadoria semântica |
| M6 | **Olimpíadas & Pan** | Quadro de medalhas, agenda por modalidade, delegações latino-americanas e histórico |

Detalhes, personas e pacotes comerciais: [docs/01-visao-de-produto.md](docs/01-visao-de-produto.md).

## Esportes e fontes

Uma única chave do dashboard da api-sports dá acesso às 12 APIs; **cada API tem sua própria cota diária** (100 requisições/dia no plano gratuito).

| | Esporte | Base URL do fornecedor | Nosso espelho |
|:-:|---|---|---|
| <img src="docs/images/sports/football.png" width="40" alt="Futebol"> | **Futebol** (foco inicial) | `v3.football.api-sports.io` | `/mirror/football` |
| <img src="docs/images/sports/afl.png" width="40" alt="AFL"> | AFL | `v1.afl.api-sports.io` | `/mirror/afl` |
| <img src="docs/images/sports/baseball.png" width="40" alt="Beisebol"> | Beisebol | `v1.baseball.api-sports.io` | `/mirror/baseball` |
| <img src="docs/images/sports/basketball.png" width="40" alt="Basquete"> | Basquete | `v1.basketball.api-sports.io` | `/mirror/basketball` |
| <img src="docs/images/sports/formula-1.png" width="40" alt="Fórmula 1"> | Fórmula 1 | `v1.formula-1.api-sports.io` | `/mirror/formula-1` |
| <img src="docs/images/sports/handball.png" width="40" alt="Handebol"> | Handebol | `v1.handball.api-sports.io` | `/mirror/handball` |
| <img src="docs/images/sports/hockey.png" width="40" alt="Hóquei"> | Hóquei | `v1.hockey.api-sports.io` | `/mirror/hockey` |
| <img src="docs/images/sports/mma.png" width="40" alt="MMA"> | MMA | `v1.mma.api-sports.io` | `/mirror/mma` |
| <img src="docs/images/sports/nba.png" width="40" alt="NBA"> | NBA | `v2.nba.api-sports.io` | `/mirror/nba` |
| <img src="docs/images/sports/nfl.png" width="40" alt="NFL"> | NFL / futebol americano | `v1.american-football.api-sports.io` | `/mirror/american-football` |
| <img src="docs/images/sports/rugby.png" width="40" alt="Rúgbi"> | Rúgbi | `v1.rugby.api-sports.io` | `/mirror/rugby` |
| <img src="docs/images/sports/volleyball.png" width="40" alt="Vôlei"> | Vôlei | `v1.volleyball.api-sports.io` | `/mirror/volleyball` |

<details>
<summary>Referência: telas do dashboard da api-sports</summary>

<img src="docs/images/referencias/api-sports-dashboard-apis.png" width="260" alt="APIs no dashboard"> <img src="docs/images/referencias/api-sports-dashboard-urls.png" width="300" alt="URLs no dashboard">

</details>

**Foco do futebol**: Brasil (Série A–D, Copa do Brasil, estaduais), CONMEBOL (Libertadores, Sul-Americana, Recopa, Eliminatórias, Copa América), ligas de Argentina, Chile, Uruguai, Colômbia, Peru, Equador, Paraguai, Bolívia, Venezuela e México, as grandes ligas e copas europeias e as competições FIFA — **145 competições** catalogadas com ID verificado em [`config/competitions/football.yaml`](config/competitions/football.yaml): 46 no tier 1 e 99 no tier 2 (segundas divisões, copas nacionais e regionais, supercopas, femininos e os demais estaduais).

**Olimpíadas e Pan-Americano** combinam a api-sports (torneios coletivos) com fontes abertas e licenciadas — ver [docs/08](docs/08-olimpiadas-e-panamericano.md).

## Arquitetura

```mermaid
flowchart LR
  AS[(api-sports<br/>12 APIs)] --> QG[Quota Governor]
  QG --> ING[Ingestor<br/>bootstrap · daily · live]
  MEDIA[(media.api-sports.io)] --> ASSET[Asset Mirror]
  ING --> RAW[(raw<br/>JSON bruto)]
  RAW --> CORE[(core<br/>modelo canônico)]
  KB[data/knowledge<br/>YAML versionado] --> SEM[(semantic)]
  WEB[(fontes públicas)] --> AI[Agentes IA<br/>onde assistir · cenário · curadoria]
  AI --> ENR[(enrich)]
  CORE --> AI
  CORE & SEM & ENR --> API[API Galaxie<br/>/mirror · /v1 · SSE · webhooks]
  ASSET --> CDN[(CDN)]
  API --> DEMO[Demo<br/>Next.js · shadcn · ReUI]
  CDN --> DEMO
```

- **Node.js 24 + TypeScript** (Fastify, Zod, Drizzle), **PostgreSQL 17** (JSONB para o raw), **Redis/Valkey** + BullMQ, object storage S3-compatível, **Claude API** para os agentes.
- Camadas `raw → core → semantic/enrich → serving`; o raw é imutável e permite reprocessar tudo **sem gastar cota**.
- Deploy em VPS com Docker Compose atrás do Traefik, pelo GitHub Actions ([infra](infra/README.md)).

Detalhes: [docs/02-arquitetura.md](docs/02-arquitetura.md) · Modelo de dados: [docs/04-modelo-de-dados.md](docs/04-modelo-de-dados.md) · Contrato da API: [docs/05-api-publica.md](docs/05-api-publica.md).

## Economia de chamadas

A meta é copiar "tudo" e manter atualizado com **100 chamadas por dia por API**. Os pilares:

1. **Chamadas de alto rendimento** — `/leagues` sem parâmetros traz todas as ligas com todas as temporadas e cobertura; `fixtures?league&season` traz uma temporada inteira; `fixtures?date=` traz a agenda mundial do dia; `fixtures?ids=` traz até 20 partidas com eventos, escalações e estatísticas embutidos; `fixtures/headtohead` traz o histórico completo de um confronto.
2. **Raw imutável + cache por endpoint** — nenhuma requisição idêntica sai duas vezes dentro do seu TTL.
3. **Quota Governor** — orçamento diário por API e prioridade (bootstrap, sync diário, ao vivo, sob demanda) com reserva de segurança.
4. **Bootstrap distribuído em dias** — a carga histórica é um plano executado em lotes diários, retomável.
5. **Live por janela** — uma única chamada `fixtures?live=<ligas>` cobre todos os jogos ao vivo das ligas prioritárias; o intervalo se ajusta ao orçamento.
6. **Assets fora da cota** — logos, bandeiras, estádios e fotos são extraídos das URLs presentes no raw e espelhados do raw para o nosso bucket pelo Asset Mirror (`pnpm --filter @galaxie/ingestor assets:mirror`).

> **Atenção — o free mudou.** Desde 2024 o plano gratuito limita temporadas: em 2026 só **2022–2024** são acessíveis por `season`, a janela de datas é **ontem → amanhã** e `ids`/`last`/`next` são bloqueados. A temporada atual não pode ser listada no free. A recomendação é **assinar o plano Pro por 30 dias (US$ 19)** para o bootstrap completo (~27 mil chamadas, ~4 dias) e manter o espelho no free depois. Múltiplas contas para somar cota são proibidas pelos termos — e não fazemos isso.

Estratégia completa, números e cronograma do bootstrap: [docs/03-ingestao-e-economia-de-chamadas.md](docs/03-ingestao-e-economia-de-chamadas.md).

> **Licença**: os termos da api-sports proíbem revender os dados. O espelho é base de desenvolvimento e demonstração; em produção, a camada de provedores permite usar uma fonte licenciada — **candidata principal: [Sportmonks](docs/research/sportmonks.md)** (Enterprise com redistribuição) — ou a do próprio cliente, sem mudar a API. Ver [docs/11](docs/11-seguranca-licenciamento-e-compliance.md).

## Base semântica

Pré-cadastrada, versionada em YAML e revisada por humanos — hoje com **187 times e seleções, 82 clássicos e 43 competições** (Brasil, América do Sul, México, Europa e seleções). A API **não** precisa consultar nada externo para saber que:

| Confronto | Clássico |
|---|---|
| Palmeiras × Corinthians | Derby Paulista |
| Palmeiras × São Paulo | Choque-Rei |
| Corinthians × São Paulo | Majestoso |
| Flamengo × Fluminense | Fla-Flu |
| Grêmio × Internacional | Gre-Nal |
| Boca Juniors × River Plate | Superclásico |
| América × Guadalajara | Clásico Nacional |
| Real Madrid × Barcelona | El Clásico |

…e que o palmeirense grita "Avanti, Palestra!", o corintiano "Vai, Corinthians!". Cada time tem apelidos, mascote, torcida, estádio, rivais e dicas de copy por mercado (pt-BR e sete variantes de espanhol), com regras de linguagem segura: copy de rivalidade só para rival **declarado**, nunca ofensa.

Schema: [data/knowledge/SCHEMA.md](data/knowledge/SCHEMA.md) · Conceitos e serviços derivados: [docs/06-semantica-e-conteudo.md](docs/06-semantica-e-conteudo.md).

## IA ao vivo e enriquecimento

> **Fatos vêm da fonte de dados. A IA decide quando buscar, onde procurar o que a fonte não tem e como contar.**

| Agente | Função |
|---|---|
| **Live Scheduler** | Monta janelas ao vivo dos jogos importantes (Série A, estaduais, Copa do Brasil, Libertadores, Sul-Americana, ligas da América Latina e Europa) e distribui o orçamento de chamadas |
| **Onde Assistir** | Pesquisa transmissões por país a partir de uma tabela de direitos e fontes primárias; validador determinístico publica só o que tem evidência e confiança |
| **Cenário / Resumo** | Redige "quem precisa de quê" a partir de regras calculadas (ex.: *avança com empate; o rival precisa vencer por dois gols*) e resumos pós-jogo factuais |
| **Curador Semântico** | Mantém a base viva abrindo PRs com fontes (novos clássicos, naming rights, promovidos) |

Detalhes: [docs/07-ia-tempo-real-e-enriquecimento.md](docs/07-ia-tempo-real-e-enriquecimento.md).

## App de demonstração

`apps/demo` — Next.js + **shadcn/ui** + **ReUI**, consumindo **somente** a API Galaxie (zero chamadas à api-sports). Telas: Meu dia esportivo, Ao vivo, Radar, Competição, Evento (com onde assistir), Time (com cartão semântico), Clássicos, Olimpíadas & Pan e Painel de operação (cota por API). Outras bibliotecas de componentes serão incorporadas e documentadas.

Detalhes: [docs/09-app-demonstracao.md](docs/09-app-demonstracao.md).

## Estrutura do repositório

Monorepo pnpm + Turborepo. Cada parte principal tem um `README.md` com o que faz, como roda e do que depende; o mapa
completo, o grafo de dependências, as fronteiras confusas e as candidatas a repositório próprio estão em
[docs/15 · Organização do monorepo](docs/15-organizacao-do-monorepo.md).

```
galaxie-sports/
├── apps/
│   ├── api/                 # API pública Fastify: /mirror, /v1, SSE, webhooks, admin
│   └── demo/                # Next.js: site, demo, portal do cliente, Builder de widgets, ajustes da operação
├── services/
│   ├── ingestor/            # scheduler + CLIs: api-sports → raw → core, ao vivo, assets, fontes abertas
│   └── ai-agents/           # agentes de IA (onde assistir, cenário, resumo, curadoria, vídeos, grades)
├── packages/                # bibliotecas compartilhadas (tabela abaixo)
├── config/                  # YAML de operação: competições, regras, emissoras, direitos, geo, planos, política de IA
├── data/knowledge/          # base semântica versionada (times, clássicos, copy)
├── infra/                   # compose local, stack da VPS, Traefik, backup, Prometheus/Grafana, scripts de operação
├── tests/load/              # cenários k6
└── docs/                    # documentação (pt-BR), runbooks, pesquisas, postmortems
```

| Parte | O que faz |
|---|---|
| [apps/api](apps/api/README.md) | API pública; única porta de entrada dos clientes e da demo |
| [apps/demo](apps/demo/README.md) | App Next.js da demonstração, do portal do cliente e do console da operação |
| [services/ingestor](services/ingestor/README.md) | Ingestão, normalização, ao vivo, assets; roda o scheduler (perfis `ingestor` e `agents`) |
| [services/ai-agents](services/ai-agents/README.md) | Agentes de IA e a camada de LLM independente de provedor |
| [packages/db](packages/db/README.md) | Schema Drizzle, migrations e cliente do Postgres |
| [packages/apisports-client](packages/apisports-client/README.md) | Único ponto de saída para a api-sports (raw, cota, plano) |
| [packages/providers](packages/providers/README.md) | Interface de provedor, modelo neutro, máquina de estados do evento |
| [packages/contracts](packages/contracts/README.md) | DTOs Zod → OpenAPI e cliente tipado da API |
| [packages/rules](packages/rules/README.md) | Tabelas calculadas e o que está em jogo |
| [packages/knowledge](packages/knowledge/README.md) | Base semântica: validação, seed, clássicos, copy |
| [packages/where-to-watch](packages/where-to-watch/README.md) | Emissoras, direitos e validador do onde assistir |
| [packages/geo](packages/geo/README.md) | Confederações, países e escopo das competições |
| [packages/crests](packages/crests/README.md) | Escudos: tipo da imagem, paleta, SVG seguro, tamanhos e o envio no painel |
| [packages/runtime-config](packages/runtime-config/README.md) | Flags da operação (banco > env > padrão) |
| [packages/ai-ledger](packages/ai-ledger/README.md) | Orçamento diário de IA em tokens e US$ |
| [packages/llm](packages/llm/README.md) | Clientes dos provedores de IA (OpenAI, Anthropic, Gemini, DeepSeek) |
| [packages/scheduler](packages/scheduler/README.md) | Motor de agendamento do ingestor e dos agentes de IA |
| [packages/core-writer](packages/core-writer/README.md) | Grava o lote neutro dos provedores no core (`upsertBatch`) |
| [packages/observability](packages/observability/README.md) | Logger e métricas Prometheus |
| [packages/net-guard](packages/net-guard/README.md) | Proteção contra SSRF nas buscas de URLs de terceiros |
| [packages/widgets](packages/widgets/README.md) | Widgets React, item de registry shadcn e embed HTML |
| [config](config/README.md) · [infra](infra/README.md) | Configuração de operação · infraestrutura e deploy |

## Como rodar

Pré-requisitos: **Node.js 24**, **pnpm 11**, **Docker** (Desktop ou Engine).

```bash
cp .env.example .env            # preencha APISPORTS_KEY, ANTHROPIC_API_KEY...
pnpm install
pnpm infra:up                   # Postgres 17 (porta 5433), Valkey (6379), RustFS/S3 (9000) + bucket de assets
pnpm build
pnpm db:migrate                 # aplica as migrations (idempotente)
pnpm test                       # testes unitários
pnpm test:integration           # testes de integração contra o Postgres local
pnpm --filter @galaxie/api tenant:create --slug demo-local   # imprime uma chave de API (x-galaxie-key)
pnpm --filter @galaxie/api dev  # API em http://localhost:8080 — referência interativa em /docs
```

| Comando | O que faz |
|---|---|
| `pnpm lint` · `pnpm format:check` · `pnpm typecheck` | Qualidade (também rodam no CI) |
| `pnpm db:generate` | Gera migration a partir do schema Drizzle (`packages/db/src/schema`) |
| `pnpm db:studio` | Drizzle Studio para inspecionar o banco |
| `pnpm infra:down` | Para a infra local (volumes preservados) |
| `pnpm --filter @galaxie/ingestor quota` | Cota do dia por API (lê `/status`, que não consome cota) |
| `pnpm --filter @galaxie/ingestor raw:import` | Importa respostas brutas salvas em `data/raw/<esporte>/<nome>__AAAAMMDDTHHMMSSZ.json` (zero chamadas; sem a data da coleta no nome o arquivo fica de fora) |
| `pnpm --filter @galaxie/ingestor bootstrap:catalog --plan` | Mostra o que o bootstrap do catálogo gastaria de cota; sem `--plan`, executa |
| `pnpm --filter @galaxie/ingestor multisport:seed` | CONs, edições (OG/Inverno/Pan), esportes e ligação com os torneios da api-sports (zero chamadas) |
| `pnpm --filter @galaxie/ingestor multisport:wikidata` | Histórico de medalhas via Wikidata (CC0), com cache no raw — ver [docs/08](docs/08-olimpiadas-e-panamericano.md) |
| `pnpm --filter @galaxie/ingestor multisport:qa --noc BRA` | Cobertura, selo de qualidade por edição e histórico por país (zero chamadas) |
| `pnpm --filter @galaxie/ingestor normalize:football [--tudo]` | Normaliza o raw do futebol no core (eventos, times, pessoas, elencos, classificação) — zero chamadas; incremental por padrão |
| `pnpm --filter @galaxie/ingestor normalize:sports [--esporte nba] [--tudo]` | Normaliza o raw dos outros 11 esportes no core (jogos, sessões da F1, lutas do MMA, classificação, times) — zero chamadas; incremental por esporte |
| `pnpm --filter @galaxie/ingestor events:clock` | Avança o relógio dos eventos (T-10, fallback temporal sem fonte) |
| `pnpm --filter @galaxie/ingestor stages:backfill-en [--aplicar] [--esporte football]` | Nome em inglês das fases já gravadas (`core.stage.name->>'en'`, recalculado do rótulo do fornecedor com `parseRound`); prévia sem `--aplicar`; idempotente, zero chamadas — rode uma vez depois do deploy do locale `en` |
| `pnpm --filter @galaxie/ingestor bootstrap:seasons --plan` | Temporadas por competição: fixtures, teams, rounds, standings, injuries, rankings e venues (só o que o `coverage` permite); `--h2h-temporada-atual` reconstrói a temporada atual no free |
| `pnpm --filter @galaxie/ingestor bootstrap:details --plan` | Detalhe das partidas encerradas (tier 1 → clássicos → tier 2): `fixtures?ids=` ×20 nos pagos; no free, `fixtures?id=` só de clássicos e jogos decisivos |
| `pnpm --filter @galaxie/ingestor bootstrap:people --plan` | Elencos, técnicos, transferências, títulos, afastamentos e h2h dos clássicos; `--estatisticas-jogadores` para `players?league&season` |
| `pnpm --filter @galaxie/ingestor sync:daily --plan` | Sync diário (≤ 45 chamadas no free): agenda D-1/D0/D+1, injuries, `/leagues`, detalhe dos encerrados e rodízio de entidades |
| `pnpm snapshot:export` · `pnpm snapshot:restore [arquivo]` | Exporta o raw (+ manifesto de assets) para `data/snapshots/*.ndjson.gz` e restaura num banco local — zero chamadas |
| `pnpm --filter @galaxie/ingestor bootstrap:sports --plan` | Catálogo das outras 11 APIs (países, ligas, temporadas; `--jogos` para temporadas inteiras e classificação das prioritárias); sem `--plan`, executa |
| `pnpm --filter @galaxie/ingestor assets:mirror --plan` | Asset Mirror: baixa logos/bandeiras/imagens da CDN de mídia (fora da cota) para o bucket S3 e preenche `core.asset`; `--descobrir-raw` varre o raw |
| `pnpm --filter @galaxie/ingestor assets:palette [--plan]` | Cores dos times: extrai a paleta dos escudos já espelhados (cor predominante/secundária, monocromático) para o `colors` e o gradiente sugerido do Team — zero chamadas |
| `pnpm --filter @galaxie/ingestor events:importance [--plan]` | Recalcula clássico (`derby_id`) e importância dos eventos já gravados: base semântica, prestígio do catálogo e sinais da tabela dos jogos dos próximos 7 dias (rode depois de `pnpm db:seed:semantic`; o scheduler roda de hora em hora com `--proximos-dias 7`) |
| `pnpm --filter @galaxie/ingestor live:run [--plan]` | Live Scheduler + Live Poller (`fixtures?live=`), com o orçamento LIVE do dia — ver [docs/07 §2.1](docs/07-ia-tempo-real-e-enriquecimento.md#21-live-scheduler-o-agendamento-inteligente) |
| `SIM_DATABASE_URL=… pnpm --filter @galaxie/ingestor live:simulate [--velocidade 3]` | Só desenvolvimento: jogos ao vivo simulados (sem rede) num banco `galaxie_sim*`, para a demo Ao vivo e o minuto a minuto — ver [docs/09 §2.3](docs/09-app-demonstracao.md#23-ao-vivo-e-minuto-a-minuto) |
| `pnpm --filter @galaxie/ingestor change-feed:prune [--dias 7] [--plan]` | Retenção do `ops.change_feed` (job diário do scheduler) |
| `pnpm --filter @galaxie/ingestor data:retention [--plan] [--dias-raw 30]` | Retenção do raw do ao vivo e das tabelas de operação (job diário `data-retention`; docs/04 §1.1) |
| `pnpm --filter @galaxie/ingestor raw:compactar-historico [--aplicar]` | Arruma uma vez o histórico do raw gravado antes da dedupe (sem `--aplicar`, só o plano) |
| `pnpm --filter @galaxie/ai-agents context:run` · `recap:run` · `wtw:run` · `curator:run --dry-run` · `eval:report` | Agentes de IA (cenário, resumo, onde assistir, curador) e painel de custo/qualidade; sem chave de LLM seguem só com o determinístico — ver [docs/07](docs/07-ia-tempo-real-e-enriquecimento.md) |
| `pnpm --filter @galaxie/ai-agents review:suggestions [--plan] [--falso]` · `pnpm --filter @galaxie/knowledge review:export [--gravar]` | Revisão semântica: o Gemini decide as sugestões de edição em aberto (a aprovada entra no ar como edição no banco, sem deploy; `--falso` = provedor falso do dev) e a exportação leva essas edições para os YAML — ver [docs/06 §2.1.1](docs/06-semantica-e-conteudo.md#211-sugestões-decididas-pela-ia-job-review-suggestions) |
| `pnpm --filter @galaxie/api tenant:create --slug <slug>` | Cria/atualiza um tenant a partir do modelo do plano (`config/catalog/plans.yaml`) e gera uma chave de API (mercados, esportes, limites e escopos por flags) |
| `pnpm --filter @galaxie/api webhooks:worker` · `webhook create\|list\|dlq\|replay\|seal-secrets` | Worker e administração dos webhooks assinados (segredos cifrados com a KEK `WEBHOOK_SIGNING_SECRET`) — ver [docs/05 §5.2](docs/05-api-publica.md#52-webhooks) |
| `pnpm --filter @galaxie/api admin:key` | Gera uma chave administrativa para `/internal/admin/*` (onboarding de tenants, chaves e uso) e o hash para `ADMIN_KEY_HASHES` — ver [docs/05 §1.2](docs/05-api-publica.md#12-onboarding-autoatendimento-e-uso) |
| `docker compose -f infra/docker-compose.yml --profile load run --rm k6 run /scripts/<cenário>.js` | Testes de carga k6 (`live-burst`, `catalog-browse`, `cache-hit-vs-miss`) — ver [tests/load](tests/load/README.md) |

> A porta do Postgres é **5433** para não colidir com instalações nativas na 5432. Ajuste `POSTGRES_PORT`/`DATABASE_URL` no `.env` se precisar.

Os jobs de ingestão (`bootstrap:*`, `sync:daily`) aceitam `--plan` (rede × cache × já feito por passo, sem chamar), `--sem-live` (libera a folga do dia para o BOOTSTRAP), `--max-chamadas N` e `--forcar`; param graciosamente quando a cota acaba e a próxima execução continua de onde parou (`ops.sync_cursor`). Detalhes e estimativas em [docs/03 §11](docs/03-ingestao-e-economia-de-chamadas.md#11-jobs-de-ingestão-do-futebol).

**Ambiente local sem chave**: `pnpm snapshot:restore` + `pnpm --filter @galaxie/ingestor bootstrap:catalog` sem `APISPORTS_KEY` — o cliente entra em modo offline e só lê o raw.

Para a demo, veja [apps/demo](apps/demo/README.md). Próximos marcos no [roadmap](docs/10-roadmap-e-backlog.md).

Ferramentas já disponíveis (as duas falam com a api-sports pelo cliente `@galaxie/apisports-client`):

```bash
# Cota e plano de cada uma das 12 APIs (endpoint /status) e o uso do dia no Governor
pnpm --filter @galaxie/ingestor quota

# Espelha os assets referenciados no raw para o bucket e preenche core.asset (--plan mostra a prévia)
pnpm --filter @galaxie/ingestor assets:mirror --descobrir-raw
```

## Documentação

| # | Documento | Conteúdo |
|---|---|---|
| 01 | [Visão de produto](docs/01-visao-de-produto.md) | Problema, módulos, personas, experiências, pacotes comerciais, KPIs |
| 02 | [Arquitetura](docs/02-arquitetura.md) | Componentes, fluxos, ADRs, NFRs, ambientes |
| 03 | [Ingestão e economia de chamadas](docs/03-ingestao-e-economia-de-chamadas.md) | Plano gratuito, endpoints de alto rendimento, bootstrap, sync diário, live, assets |
| 04 | [Modelo de dados](docs/04-modelo-de-dados.md) | Schemas raw/core/semantic/enrich/ops, entidade evento, máquina de estados |
| 05 | [API pública](docs/05-api-publica.md) | Espelho compatível, /v1, onde assistir, SSE/webhooks, cache |
| 06 | [Semântica e conteúdo](docs/06-semantica-e-conteudo.md) | Base semântica, linguagem, badges, momentum, locales |
| 07 | [IA: tempo real e enriquecimento](docs/07-ia-tempo-real-e-enriquecimento.md) | Agentes, guardrails, avaliação |
| 08 | [Olimpíadas e Pan-Americano](docs/08-olimpiadas-e-panamericano.md) | Fontes, modelo multiesporte, Lima 2027, LA 2028 |
| 09 | [App de demonstração](docs/09-app-demonstracao.md) | Stack, telas, perfis de demo |
| 10 | [Roadmap e backlog](docs/10-roadmap-e-backlog.md) | Fases, marcos e issues |
| — | [Como contribuir](CONTRIBUTING.md) | Convenções de código, testes, migrations e PRs |
| 11 | [Segurança, licenciamento e compliance](docs/11-seguranca-licenciamento-e-compliance.md) | Licenças de dados, IA, LGPD, segurança |
| — | [Política de segurança](SECURITY.md) | Como reportar vulnerabilidades, controles, rotação de segredos |
| 14 | [SLOs e orçamento de erro](docs/14-slos-e-error-budget.md) | Alvos da produção, SLIs em PromQL, alertas de queima e política do orçamento |
| 15 | [Organização do monorepo](docs/15-organizacao-do-monorepo.md) | Mapa das pastas, dependências, o que vira imagem, fronteiras e candidatas a repo próprio |
| 16 | [Implantação](docs/16-implantacao.md) | O desenho da produção (VPS e réplica no NAS), quem depende de quem, limites, regras de deploy e o caminho com cliente |
| 17 | [Screens](docs/17-screens.md) | Proposta: telas compostas por widgets no Builder, com abas, publicação por versão e snippet por `screen_id` e `event_id` |
| — | [On-call](docs/runbooks/on-call.md) | Recebi um push: o primeiro passo de cada alerta grave |
| — | [Postmortems](docs/postmortems/README.md) | Incidentes de produção, sem culpados, com linha do tempo e ações |
| — | [Exercício de DR](docs/runbooks/exercicio-dr.md) | Backup → ensaio → restauração, com o registro do último exercício |
| — | [Disco da VPS](docs/runbooks/disco-da-vps.md) | O que ocupa o disco da VPS e como liberar sem perder backup |
| — | [Testes de carga](tests/load/README.md) | Cenários k6, metas p95 e modelo de relatório |
| — | [QA de ponta a ponta e visual](docs/qa/README.md) | Playwright no navegador, comparação visual, smoke pós-deploy e os cenários mínimos para vender |

Pesquisas de apoio (com fontes): [api-sports futebol](docs/research/api-sports-football.md) · [demais esportes](docs/research/api-sports-outros-esportes.md) · [catálogo de competições](docs/research/catalogo-competicoes.md) · [onde assistir](docs/research/onde-assistir.md) · [Olimpíadas e Pan](docs/research/olimpiadas-e-panamericano.md) · [Sportmonks](docs/research/sportmonks.md).

## Roadmap

| Fase | Entrega | Meta |
|---|---|---|
| F0 | Fundação (monorepo, infra, schema, CI) | 31/10/2026 |
| F1 | Data Mirror (bootstrap, assets, sync diário) | 14/11/2026 |
| F2 | Event Foundation & API v1 | 28/11/2026 |
| F3 | Base semântica revisada | 28/11/2026 |
| F4 | Onde assistir | 12/12/2026 |
| F5 | Live & IA | 12/12/2026 |
| F6 | App de demonstração | 19/12/2026 |
| F8 | Produção & comercial | 31/01/2027 |
| F7 | Olimpíadas & Pan-Americano (Lima 2027) | 31/03/2027 |

Cada item é uma issue no [GitHub Project](https://github.com/users/galaxie-works/projects/4). Visão detalhada em [docs/10-roadmap-e-backlog.md](docs/10-roadmap-e-backlog.md).

---

<sub>Galaxie Works · Projeto privado. Dados esportivos de terceiros sujeitos aos termos de seus fornecedores — ver [docs/11](docs/11-seguranca-licenciamento-e-compliance.md).</sub>
