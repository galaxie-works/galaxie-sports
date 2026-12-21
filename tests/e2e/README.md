# tests/e2e

Testes de ponta a ponta no navegador (Playwright, só Chromium): a API e a demo em build de produção, contra um banco
descartável, com login de verdade por código lido de um SMTP falso. Plano da frente e cenários: [docs/qa/README.md](../../docs/qa/README.md)
(épico #1315; esta pasta nasceu na onda 0, #1317).

## Por que é um pacote à parte

Como o `tests/integration`, é uma folha do grafo: depende só do que precisa para semear o banco (`@galaxie/db`,
`@galaxie/billing`), ninguém depende dele e nenhuma imagem o inclui (`infra/ops/image-inputs.mjs`). Fala com a API e
com a demo **só por HTTP**; não importa `apps/*` (`pnpm lint:deps`). O `@playwright/test` fica na mesma versão do
`lineup-render` e do `services/ai-agents` (`node infra/lineup-render/versions.mjs` confere).

## O que roda

`pnpm --filter @galaxie/e2e-tests e2e` (ou `pnpm e2e` na raiz) chama o executor `src/run.ts`, que:

1. cria o banco `galaxie_e2e_<hex>` no servidor da `DATABASE_URL` e aplica todas as migrations;
2. grava o seed mínimo (`src/seed.ts`): a organização da Galaxie com uma marca `enterprise` ativa (a chave dela é a
   `GALAXIE_DEMO_KEY` da demo), a organização e a marca de referência `marca-e2e` em `trial` no plano Fan Experience,
   com uma chave `gs_test_…` (e outra já revogada) e uma chave publicável `gs_pk_test_…` com a origem da demo; uma
   marca ativa que só contratou futebol; a `marca-e2e-console` em `trial`, só do cenário do console (#1322); as marcas do painel da equipe (#1323: duas na fila de revisão, uma delas sem chave, e duas em `trial`); a `marca-e2e-widget` em `trial`, do cenário do widget no ar (#1324), com a chave publicável presa à origem do portal; uma marca em cada estado da máquina (`pending_review`, `rejected`,
   `trial_expired`, `suspended`, `cancelled`, `past_due`); os dados esportivos mínimos (`src/sports.ts`: um campeonato
   de futebol do Brasil com a tabela, dois times, um jogo marcado para amanhã e um encerrado ontem com gols e estatísticas); e o cadastro ligado em `ops.runtime_setting`;
3. roda o `playwright test`, que sobe a API (`apps/api/dist`) e a demo (`next start`, `APP_ROLE` vazio) nas portas
   8180 e 3100, apontadas para esse banco, com IA, YouTube e api-sports desligados;
4. apaga o banco no fim, passe ou falhe o teste (e no Ctrl+C).

Projetos do Playwright (`playwright.config.ts`):

| Projeto | O quê |
| --- | --- |
| `setup` | O admin (`e2e.admin@galaxie.test`, o primeiro admin da demo) entra pelo código, cria o cliente de referência (`e2e.cliente@galaxie.test`, papel `client` na `marca-e2e`) e o cliente entra; as sessões ficam em `.auth/` |
| `api` | Fumaça (`api/account.spec.ts`) e cenário 5 (`api/contract.spec.ts`, #1319): `/health` e `/version`; time, jogo e campeonato no formato do OpenAPI; recusas por chave (ausente, malformada, revogada, prefixo trocado), módulo, esporte, mercado, chave publicável (rota de backend, origem) e estado do tenant, todas em `application/problem+json` com o código do `ERROR_CODES` |
| `chromium` | Fumaça (`ui/smoke.spec.ts`): a home pública abre, o admin vê Ajustes, o cliente vê o console. Cenário 1 (`ui/login.spec.ts`, #1318): login por código do admin e do Dono, código errado, segundo pedido antes de 45 s, rotas fechadas sem sessão, troca de idioma e sair. Cenário 7 (`ui/sport-pages.spec.ts`, #1320): jogo encerrado, time e campeonato ligados pelos links, jogo agendado no fuso do contexto, home e agenda, nos três idiomas, sem termo interno nem erro de console; rotas antigas em português com 301. Dois passos ficam `fixme` até as correções do #1645 (tabela do campeonato) e do #1646 (404 da demo). Cenário 2 (`ui/signup.spec.ts`, #1321, em fila): cadastro com e-mail e domínio próprios a cada execução, calculadora de capacidade, chaves mostradas uma vez, console em trial com tema, widget de exemplo e primeira sessão, e-mail de boas-vindas, chave de teste com 200, provedor grátis em revisão e cadastro desligado pelo banco. Roda sem trace nem captura de tela, para o texto das chaves não ficar em artefato; o curl da tela "Tudo pronto" fica `fixme` até o #1661. Cenário 3 (`ui/console.spec.ts`, #1322, em fila, na marca `marca-e2e-console` do seed): chave publicável criada (texto uma vez, lista com o prefixo, 200 na API) e revogada (401 na API depois do cache de 60 s), estado de cada cartão de Planos e módulos, convite de Desenvolvedor pelo SMTP falso com o acesso dele limitado, troca de cargo e remoção, tema e widget com o jogo do seed, edição que persiste e o checklist da primeira sessão. Ativar o teste de um módulo roda só quando algum cartão oferecer (o catálogo de hoje não oferece para o Fan Experience). Cenário 6 (`ui/staff.spec.ts`, #1323, em fila, nas marcas `lifecycle` do seed): a equipe aprova da fila de revisão (chaves emitidas uma vez, 200 na API), recusa (401 `TENANT_REJECTED`, aviso no console), suspende (402, console só com Chaves e Planos), reativa (200, menu inteiro), cancela (401 `TENANT_CANCELLED`) e estende o trial (prazo novo no console); cada ação pede motivo e entra no histórico; o cliente não abre Organizações. Cenário 4 (`ui/widget.spec.ts`, #1324, em fila, na marca `marca-e2e-widget` do seed, com uma chave publicável de teste presa à origem do portal): o Dono monta o placar no Builder, `/embed.js` responde com ETag (e 304) e `/e/<id>.json` traz tema, idioma e jogo; o portal de `fixtures/portal.html`, servido por um `http.createServer` do teste em `127.0.0.1:4555`, desenha o jogo do seed com a cor do tema e sem erro de console; trocar o idioma no Builder muda o texto; em `127.0.0.1:4556` (fora da chave) a API responde 403 `ORIGIN_NOT_ALLOWED`, o navegador barra no preflight e o widget mostra o erro sem quebrar a página; arquivar dá 404 em `/e/<id>.json` e "widget indisponível" no portal |

Auditoria da demo (`ui/audit-demo.spec.ts`, #2112), no projeto `chromium`: a rota JSON de Operação dá 403 ao suporte e 200 ao admin (#2117), só o admin marca o cliente zero (#2116), o erro do convite em Ajustes › Usuários sai traduzido (#2120), o convite do console não diz de quem é o e-mail (#2132), o receptor de webhooks traz comentários em inglês (#2122) e o CSV do extrato da Cosmos sai com nome em inglês (#2143). A segunda parte (`ui/audit-demo-screens.spec.ts`) confere o que muda na tela: Ajustes › Usuários avisa quando a lista passa do teto de 1.000 (#2133, com 1.000 contas inseridas e apagadas no próprio teste), a volta do Checkout da Cosmos sai de "processando" no fim do prazo (#2127, com o relógio do navegador) e ligar a Cosmos numa aba aparece na outra ao recarregar (#2139). A troca rápida de tarefa (#2128) fica no teste de unidade da aba de tarefas, porque o Next.js enfileira as ações de servidor e o navegador não inverte a ordem das respostas. O `ui/signup.spec.ts` confere também a data do fim do trial no e-mail de boas-vindas, no fuso do país (#2118; a virada de data entre fusos fica no teste de unidade do `welcome-email`), e o teto do cadastro: a resposta genérica para o domínio em trial e o sexto cadastro do mesmo IP na hora recusado antes de criar o usuário (#2115). O `api/contract.spec.ts` confere a guarda de esportes nas rotas de catálogo e de esporte fixo e a lista de esportes da chave só de futebol (#2000).

As chaves e o segredo do login só existem no banco descartável e no ambiente do processo do Playwright; nada vai para
arquivo versionado nem para o log.

## Como rodar na máquina

```bash
pnpm infra:up          # Postgres na 5433 e Valkey (ou o .env apontando para o Postgres de desenvolvimento do NAS)
pnpm e2e:mail          # o Mailpit (SMTP falso) do perfil e2e do infra/docker-compose.yml: SMTP 1025, API e tela 8025
pnpm build             # a API e a demo de produção; a demo embute NEXT_PUBLIC_* no build (ver abaixo)
pnpm --filter @galaxie/e2e-tests exec playwright install chromium   # uma vez por versão do Playwright
pnpm e2e
```

- `DATABASE_URL` vem do ambiente ou do `.env` da raiz (só ela). O executor nunca escreve no banco dessa URL: cria e
  apaga o `galaxie_e2e_<hex>` ao lado. Num worktree sem `.env`, exporte a variável antes.
- O resto do `.env` da raiz não chega aos servidores de teste: o que parece chave, senha, endereço ou porta sai vazio no
  ambiente deles (a demo carrega o `.env` no `next.config.ts`), e o Valkey usa um prefixo só da execução.
- Para a demo chamar a API do teste também pelo navegador, construa com
  `NEXT_PUBLIC_GALAXIE_API_URL=http://localhost:8180 NEXT_PUBLIC_GALAXIE_DOCS_API_URL=http://localhost:8180
  NEXT_PUBLIC_SITE_URL=http://localhost:3100`, como o CI faz. A `..._DOCS_API_URL` é a API pública que o widget
  instalado (registry e `/embed.js`) chama; sem ela, o widget no ar do cenário 4 iria para a API de produção. As
  páginas do servidor usam `GALAXIE_API_URL`, que o teste define sozinho.
- Um teste só: `pnpm e2e -- tests/ui/smoke.spec.ts`; com a janela do navegador: `pnpm e2e -- --headed`; passo a passo:
  `pnpm e2e -- --debug`. Outras portas: `E2E_API_PORT`, `E2E_DEMO_PORT`. Mailpit em outro lugar: `E2E_SMTP_HOST`,
  `E2E_SMTP_PORT`, `E2E_MAILPIT_URL`.
- Os e-mails que a demo mandou ficam em <http://localhost:8025>.

## Teste visual (#1325)

Projetos `visual-desktop` (1440×900) e `visual-mobile` (390×844), ligados só com `E2E_VISUAL=1`: `toHaveScreenshot` em
`visual/*.visual.ts` contra as referências de `visual/__screenshots__/<projeto>/<arquivo>/`.

- **Telas:** home (inteira em pt-BR; nos outros idiomas, a primeira dobra, para não pesar o repositório), as quatro
  páginas de `/example`, login e cadastro em pt-BR, en e es; visão geral do console,
  Chaves, Planos e módulos, Builder (lista e editor com o widget fixo do seed), a ficha da organização em Ajustes ›
  Organizações (a lista muda com os cadastros de cada execução), os passos do cadastro depois do código e o widget no
  portal de teste, em pt-BR.
- **Estabilidade** (`visual/shot.ts`): hora do navegador parada (`page.clock`), `Math.random` com semente,
  `animations: 'disabled'`, movimento reduzido (o fundo de estrelas em canvas desenha um quadro parado), espera de rede e
  fontes; ficam cobertos (`mask`) os `<time>`, datas e horas no texto, "há N minutos", o que é ao vivo e qualquer texto
  de chave. Tela com erro de JavaScript ou resposta 4xx/5xx falha antes da captura: nunca vira referência.
- **Tolerância:** `maxDiffPixelRatio: 0.002` e `threshold: 0.2` (`playwright.config.ts`); nunca mais frouxo que 2 %. Com 1 %, o botão de enviar do login trocado de cor passou despercebido no computador (a área dele é ~1 % da tela).
- **Referências só do CI:** o job `visual` do `ci.yml` roda dentro da imagem oficial `mcr.microsoft.com/playwright` na
  mesma versão e digest do `lineup-render` (fontes e Chromium iguais), num banco só dele. Captura feita na máquina não
  vale como referência: não commite `visual/__screenshots__` gerado fora do CI.

**Ler uma falha:** baixe o artefato `visual-playwright-report` do job e abra com
`pnpm --filter @galaxie/e2e-tests exec playwright show-report <pasta>`; cada captura diferente mostra esperado, atual
e o diff (com o deslizador entre os dois).

**Aprovar uma mudança visual:** só o Wagner aprova (decisão de 02/12/2026 no #1325). Confira o diff, ponha as
capturas de antes e depois na descrição do PR e peça a aprovação dele. Com o OK, ponha o rótulo `atualizar-capturas`
no PR (ou rode `gh workflow run visual-atualizar.yml -f pr=<número>`): o workflow regrava só as capturas que mudaram,
na mesma imagem, e commita no branch do PR. O commit é do bot, então o CI desse commit fica em `action_required`
(não aparece na aba Checks): alguém com permissão aprova as execuções na aba Actions, ou o próximo push de uma pessoa
no branch roda o CI normalmente.

Para olhar na máquina (as capturas daqui diferem das do CI por fonte e renderização, então só servem para ver a
tela): `E2E_VISUAL=1 pnpm e2e -- --project=visual-desktop --update-snapshots` grava em `visual/__screenshots__`; apague
antes de commitar.

## Smoke na produção (#1326)

`smoke/prod.spec.ts`, com a configuração própria `playwright.smoke.config.ts` (sem banco, sem servidor, sem `setup`):
de fora da VPS e **só GET**, o caminho que o cliente usa. API (`/health` e `/version` com a imagem que o deploy
publicou), demo (`/api/version`), o exemplo público (`/example/team`) em pt-BR, en e es sem erro de console,
todos os arquivos de `/_next/static` citados nas páginas públicas (#2842), `/embed.js` com `etag` e cache, e o widget de referência desenhado numa página de portal que o próprio teste serve na
origem do site (`page.route`). Cada teste falha se o navegador pedir outro método aos hosts da produção. O tempo de
cada passo vai para o resumo do job.

Roda no workflow `smoke-producao.yml`: depois de cada deploy (job `smoke` do `deploy.yml`) e de hora em hora. Vermelho
não desfaz o deploy (quem derruba é o `infra/vps-telemetry/smoke.mjs`, dentro dos contêineres): manda o aviso por push.
As URLs vêm das variáveis do repositório `SMOKE_SITE_URL` e `SMOKE_API_URL`; o widget, da variável `SMOKE_WIDGET_ID` e
do secret `SMOKE_WIDGET_KEY` (sem eles, o passo do widget fica de fora; secret porque variável sai em texto no log).

```bash
SMOKE_SITE_URL=https://platform.galaxiesports.com SMOKE_API_URL=https://api.galaxiesports.com \
  pnpm --filter @galaxie/e2e-tests smoke
```

Para conferir o próprio teste na máquina, aponte as duas URLs para a API e a demo do `pnpm e2e` (`localhost:8180` e
`localhost:3100`).

## Como depurar uma falha

- **Relatório**: `pnpm --filter @galaxie/e2e-tests e2e:report` abre o `playwright-report/` da última execução.
- **Trace**: no CI cada teste que falha roda de novo uma vez com trace (`trace: 'on-first-retry'`). O relatório HTML e
  os traces sobem como artefato `e2e-playwright-report` do job `e2e` (só em falha, 14 dias). Baixe, descompacte e rode
  `pnpm --filter @galaxie/e2e-tests exec playwright show-trace <arquivo trace.zip>`: DOM, rede, console e capturas de
  cada passo.
- **Servidores**: a saída da API e da demo aparece no log do job com os prefixos `[API]` e `[demo]` (nível `warn`;
  `E2E_SERVER_LOG_LEVEL=info` para mais).
- **Limite do login**: a demo aceita um pedido de código a cada 45 s por e-mail e 3 por minuto por IP. Cada papel entra
  uma vez, no `setup`; um cenário que precise de outra conta cria a sua com `createPerson` e `uniqueEmail`
  (`src/people.ts`, e-mail `<cenário>-<hex>@galaxie.test`) e chama `ownIp(page)`, que dá à página um IP próprio
  (`X-Forwarded-For`) nas rotas do login.
- **Idioma**: a URL não leva prefixo de idioma (o proxy reescreve por dentro); o teste confere o cookie
  `galaxie-idioma`, o `lang` do `<html>` e os textos.
