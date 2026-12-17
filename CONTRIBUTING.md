# Contribuindo com o Galaxie Sports

Guia curto para quem (pessoa ou agente) implementa issues do [backlog](https://github.com/users/galaxie-works/projects/4).

## Stack e comandos

- Node.js 24, pnpm 11, TypeScript 6 (estrito, ESM — imports relativos terminam em `.js`), Turborepo.
- PostgreSQL 17 + Drizzle (`packages/db`), Valkey, RustFS/S3 — `pnpm infra:up` (Postgres na porta **5433**).
- Qualidade (o CI roda exatamente isto):

```bash
pnpm install
pnpm format:check && pnpm lint && pnpm lint:deps && pnpm build && pnpm typecheck
pnpm test                 # unitários (src/**/*.test.ts)
pnpm test:integration     # integração (test/**/*.integration.test.ts) contra o Postgres local
pnpm e2e                  # ponta a ponta no navegador (Playwright), com o Mailpit de `pnpm e2e:mail` (tests/e2e/README.md)
```

No PR, o CI roda build, typecheck e testes só nos pacotes que a mudança alcança (os que mudaram e quem depende deles, `turbo --affected`); na fila de
merge e no push para a `main` roda tudo. Mudou `config/`, `data/`, `docs/rules/`, `docs/gamificacao/`, `infra/` ou o `package.json` da raiz? Todos os pacotes entram (estão em
`globalDependencies` do `turbo.json`). Para ver o mesmo recorte localmente: `pnpm test --affected` (compara com a `main`). O cache local do turbo (`.turbo/cache`) é salvo no push para a `main` e restaurado só nos PRs (#2234): build, typecheck e unitários de pacote com as mesmas entradas saem do cache; a fila de merge e o push rodam sem cache, e integração e E2E rodam sempre.

## Organização

Cada pasta abaixo tem um `README.md` próprio. Mapa geral, dependências e fronteiras: [docs/15](docs/15-organizacao-do-monorepo.md).
Apps e serviços não importam uns aos outros; código compartilhado vai para `packages/`, e `packages/` nunca importa `apps/` nem `services/`.
O CI cobra isso (`pnpm lint:deps`): o PR que viola é reprovado com o nome da regra, e a lista do que já violava, com o motivo de cada linha, fica em
`scripts/deps/exceptions.json`. Mudou a dependência entre pacotes? Rode `pnpm deps:map` e commite o mapa de docs/15.

| Onde | O quê |
|---|---|
| `packages/db` | Schema Drizzle (`src/schema/*`), migrations (`drizzle/`), cliente e migrator |
| `packages/apisports-client` | Único ponto de saída para a api-sports (cache no raw, plano, Quota Governor, limite por minuto) |
| `packages/observability` | Logger JSON compartilhado (pino) e métricas Prometheus lidas do banco (cota, jobs, frescor, ao vivo) |
| `packages/providers` | Camada de provedores plugável (`SportsDataProvider`, lote normalizado neutro, `ApiSportsProvider`) e lógica pura do evento (máquina de estados, momentum, importância) |
| `packages/contracts` | DTOs Zod → OpenAPI compartilhados entre API e demo |
| `packages/rules` | Motor de regras determinístico: tabelas calculadas e stakes; regulamentos em `config/rules/*.yaml` ([docs/rules](docs/rules/README.md)) |
| `packages/knowledge` | Base semântica (`data/knowledge`): validação (`pnpm knowledge:validate`), seed (`pnpm db:seed:semantic`), resolução de IDs (`pnpm resolve:ids`), detecção de clássico e `selectCopy` |
| `packages/geo` | Geografia (`config/geo`): confederações e membros, mercados (`markets` e os do Onde Assistir, `wtw_markets`), América Latina (`latam`), idioma e locale por país (`@galaxie/geo/language`, sem dependências, roda no navegador), escopo das competições por país e a ordem editorial das divisões (validação + agrupamento); os países do menu vêm do catálogo no banco. Cópias em pacotes que não leem o yaml (runtime-config, db, engage, widgets) são cobradas por teste no geo |
| `services/ingestor` | Jobs de bootstrap, sync, live, assets e normalização raw → core; CLIs em `src/cli` |
| `packages/where-to-watch` | Onde assistir determinístico: dicionário de emissoras e tabela de direitos (`config/broadcasters`, `config/broadcast-rights`), validador, versionamento, correção editorial, auditoria e métricas |
| `services/ai-agents` | Camada de LLM independente de provedor (OpenAI/Anthropic, orçamento de tokens) e agentes de IA (onde assistir, cenário, live scheduler, curadoria) |
| `packages/runtime-config` | Flags da operação que mudam sem deploy (banco > env > padrão), editadas em Ajustes na demo |
| `packages/ai-ledger` | Orçamento diário de IA (`ops.llm_usage`): preços, tetos em tokens e US$ e reserva antes de cada chamada |
| `packages/llm` | Clientes dos provedores de IA (OpenAI, Anthropic, Gemini, DeepSeek): JSON com schema, texto e streaming, uso com cache, retentativas e erros tipados |
| `packages/scheduler` | Motor de agendamento do ingestor e dos agentes de IA (cron em UTC, um processo por job, trava, catch-up) |
| `packages/core-writer` | Grava o lote neutro dos provedores no core (`upsertBatch`): o ingestor alimenta o core por ele e os testes de integração semeiam cenários pelo mesmo caminho |
| `packages/net-guard` | Proteção contra SSRF: use `guardedFetch` para qualquer URL de terceiro |
| `packages/widgets` | Widgets React, item de registry shadcn do Builder e embed `<galaxie-widget>` |
| `apps/api` | API pública (Fastify): `/mirror/...` e `/v1/...` |
| `apps/demo` | Next.js: demo, portal do cliente, Builder e ajustes da operação; dado esportivo só pela API |
| `docs/` | Documentação (pt-BR). Atualize o doc relevante junto com o código |

## Regras

1. **Toda chamada à api-sports passa pelo `ApiSportsClient`** — nunca `fetch` direto. Testes usam `fetch` falso; não gaste cota real em testes.
2. **Banco**: mudou `packages/db/src/schema`? Rode `pnpm db:generate` e commite `drizzle/` (o CI falha se houver drift). Migrations podem ser renumeradas pelo coordenador na hora do merge; a renumerada precisa de `when` (em `drizzle/meta/_journal.json`) maior que o da última migration do `main`, senão o migrator a pula em silêncio num banco que já tem as outras — acerte o `when` ou regere a migration (o CI confere). Ao renumerar com `drizzle-kit generate`, ele dá ao arquivo o número do `idx` (não o reservado) e grava `meta/<idx>_snapshot.json` **por cima** do snapshot antigo com esse número: antes de renomear para o número reservado, reponha o antigo (`git checkout origin/main -- packages/db/drizzle/meta/<idx>_snapshot.json`). O CI exige um snapshot por migration do journal, cada um apontando (`prevId`) para o anterior. Antes de gerar, veja os números já usados nos PRs abertos (comando abaixo) e use o próximo livre; se duas frentes colidirem, quem entra depois renumera contra a `main`, nunca encaixa um número no meio da pilha de outra frente. A migration só pode **expandir** (coluna opcional ou com `DEFAULT`, tabela, índice); `DROP`, `RENAME`, mudança de tipo e `NOT NULL` sem `DEFAULT` vão num PR próprio com o rótulo `contrair`, depois do deploy que parou de usar o que sai ([docs/runbooks/migrations.md](docs/runbooks/migrations.md)).
3. **Testes**: unitários ao lado do código (`*.test.ts`); integração em `test/` criando um banco descartável a partir de `DATABASE_URL` (ver `packages/db/test`). Sem `.env` (ex.: worktrees), exporte `DATABASE_URL=postgres://galaxie:galaxie@localhost:5433/galaxie_sports`.
4. **Idioma**: código e identificadores em inglês; comentários, docs, logs, mensagens de CLI e erro interno em **português**. O que o **integrador** lê é contrato e sai sempre em **inglês**: `title`, `detail` e `errors[].message` da API, mensagens de validação dos contratos, a spec OpenAPI e os payloads de webhook. Texto para o torcedor ou para a equipe do cliente (interface, e-mail, aviso de conteúdo) é localizado pelo locale (pt-BR, en, es e fr onde houver), via dicionários de i18n ou mapa por idioma. As travas são `apps/api/src/error-messages.test.ts` e `packages/contracts/src/validation-messages.test.ts`. Texto de **marketing** (landing `messages/landing.ts`, moldura e páginas públicas de `messages/site.ts`, e-mails comerciais) nasce em **inglês**: o `en` é o master, escrito ou revisado primeiro, e o pt-BR e o espanhol neutro (com tú) saem dele. O pt-BR segue definindo o *tipo* dos dicionários (`defineMessages`), não o texto de origem (#2218).
5. **Neutralidade**: nenhuma marca de cliente, operadora ou fornecedor interno em código, dados, docs, issues ou commits.
6. **Privacidade**: nunca envie e-mail ou dado pessoal em requisições externas (User-Agent genérico, ex.: `galaxie-sports/0.1`). Exceções registradas, só com o mínimo que o serviço precisa e só para o serviço que a própria pessoa pediu:
   - **Processador de pagamento** (Stripe): o e-mail de cobrança da organização, ou o de quem compra, vai no cliente (`ensureStripeCustomer`, `packages/billing`) e no Checkout de créditos da Cosmos (`customer_email`, `packages/cosmos/src/stripe.ts`), para o recibo e para achar o pagamento. Nada além de nome, e-mail e os ids internos em `metadata`.
   - **Envio de e-mail transacional** (SMTP): o endereço de quem recebe o convite, o aviso ou o boas-vindas.

   Fonte de dados, raspagem, busca, telemetria e provedor de IA não entram nessa lista. Nova exceção só com registro aqui, no mesmo PR.
7. **Segredos**: só em `.env` (ignorado pelo Git). Nunca commite chaves.
8. **Commits**: mensagem em português, convencional (`feat(escopo): ...`), com `Closes #N` quando fechar issue.
9. **Contrato da API**: mudou `packages/contracts`? O check "contrato OpenAPI" falha com quebra do `/v1` (docs/05 §8); quebra de propósito leva o rótulo `quebra-de-contrato`.
10. **PRs**: um PR por conjunto coeso de issues, descrição com resumo, como testar e o que ficou fora; `Closes #N` para cada issue concluída. A `main` só aceita pull request: push direto, force push e exclusão são bloqueados por ruleset no GitHub (sem bypass, nem para admin), e hotfix também vai por PR ([runbook](docs/runbooks/deploy-pelo-github.md#proteção-da-main)).
11. **PRs empilhados** (um branch criado a partir de outro ainda aberto):
    - No máximo **3** na pilha. Precisa de mais? Mergeie a base antes.
    - A pilha entra na `main` de baixo para cima com **merge commit** (`gh pr merge N --merge`). Squash só para PR sozinho: o squash cria um commit sem parentesco com o branch, e o filho seguinte conflita (sempre no `_journal.json`) e precisa de outro CI.
    - Nunca `--delete-branch` no pai antes de apontar os filhos para a `main` (`gh pr edit <filho> --base main`): o GitHub fecha os filhos em vez de mudar a base.
    - **Não faça merge de branch de outra frente** (ex.: o branch de engajamento trazendo `cosmos/stripe`). Precisa do código dela? Espere entrar na `main` e traga a `main`.
12. **Status do PR fica no PR**, não em mensagem entre sessões. Quem monta o lote de merge roda `pnpm status:prs` (todos os abertos), `pnpm status:prs --epico 1017` (uma frente, com o que já entrou) ou `pnpm status:prs --pr 1061,1062`. O script lê do GitHub rascunho, pilha e forma de merge, conflito, CI (job rodado de novo vale pela última execução), migrations do diff com número repetido ou já usado na `main`, e rótulos. O que o GitHub não sabe vai num comentário curto no PR, atualizado a cada mudança (vale o mais recente):

    ```text
    Revisão: subagente, sem apontamentos (Codex sem cota)
    Próximo passo: depois do #1061, trazer a main e acertar o journal (idx 81)
    CI: "checks (Postgres 18)" falhou em element.test.tsx, fora do diff; rodando de novo
    Observação: rótulo quebra-de-contrato pelo FAN_AGE_RESTRICTED
    ```

```bash
# migrations nos PRs abertos (rode antes de pnpm db:generate); o pnpm status:prs mostra o mesmo e acusa colisão
gh pr list --state open --limit 50 --json number,files \
  --jq '.[] | {n: .number, m: [.files[].path | select(test("drizzle/[0-9]{4}_.*sql$"))]} | select(.m | length > 0) | "#\(.n) \(.m | join(" "))"'
```
