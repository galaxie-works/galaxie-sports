# Merge e deploy pelo GitHub

> `$VPS` nos comandos é o alvo SSH da produção, sem IP no repositório: `VPS="$(gh variable get VPS_SSH_TARGET --env producao)"` (`root@<ip>`).

Build, merge e deploy rodam no GitHub (Actions e GHCR), sem Docker Desktop na máquina de dev. Os scripts antigos
(`infra/ops/merge-train.sh`, `infra/ops/deploy-safe.sh` → `infra/vps-telemetry/deploy.sh`) ficam como **plano B**.

> **Regra em vigor desde 17/11/2026** ([docs/16 §5](../16-implantacao.md#5-regras-operacionais)): `DEPLOY_AUTO=off`, um
> deploy por dia, de madrugada, disparado à mão, com as migrations do dia num lote e a carga pausada. O caminho
> automático abaixo continua pronto para quando a variável voltar a `on`.

## Como fica

```text
PR ──► CI + Imagens + Codex (checks obrigatórios)
        │
        ▼
merge (fila nativa do GitHub, ou trem de merge no Actions)
        │  push na main
        ▼
CI + Imagens no SHA ──► imagens <sha>, main, staging no GHCR (só reconstrói o que mudou)
        │  os dois verdes (workflow_run)
        ▼
Deploy (deploy.yml): trava na VPS → pull do GHCR → plano (quem mudou) → migrate → troca só da lista → pós-deploy → smoke → confere as versões
        │                                   └─ falhou um serviço → volta só ele; mais de um, sem migration nova → SHA anterior
        ▼
notas de versão (tag deploy-AAAA-MM-DD.N)
```

| Peça | Arquivo | O que faz |
| --- | --- | --- |
| Imagens | `.github/workflows/docker.yml` | Em PR, na fila (`merge_group`) e no push na main. Publica `api`, `ingestor`, `demo`, `backup`, `prometheus` e `grafana` na fila (tag `<sha>`) e no push (`<sha>`, `main`, `staging`). Na main cada commit tem o próprio grupo de concorrência (#2237): nada é cancelado nem trocado pelo commit seguinte, e o portão do deploy nunca vê `cancelled`. As tags `main` e `staging` só se movem pela execução do commit que ainda é a ponta da main. Cada imagem tem o hash da sua entrada (tag `in-<hash>`, calculada por `infra/ops/image-hash.sh`): entrada igual à de uma imagem já publicada → só ganha as tags novas, sem build. Cache de camadas do GHA (a fila lê o da main e não grava). |
| CI | `.github/workflows/ci.yml` | Em PR, build, typecheck e testes só dos pacotes afetados (`turbo --affected`); na fila (`merge_group`) e no push na main, tudo: o deploy só publica um SHA com o CI completo. |
| Portão do Codex | `.github/workflows/codex-gate.yml` + `infra/ops/codex-gate.sh` | Check `Codex sem P1 aberto`: falha com thread do Codex com "P1 Badge" sem resolver (a regra do `codex_p1()` do trem). Pronto na hora quando o review terminado é do commit atual do PR. Senão espera até 10 min de PR aberto e 3 min depois do último commit, e espera também o review que estiver rodando (👀). Sem review do commit atual no fim da espera, o Codex não vai revisar sozinho (só revisa ao abrir, ao sair de rascunho ou com `@codex review`): confere as threads que existem e avisa; com `CODEX_REQUIRE_CURRENT=1`, falha. Review que terminou sem revisar (resumo com `status: failed`, como no limite de uso do Codex) não espera: avisa e confere as threads. Review que continua rodando 10 min depois da espera (Codex travado ou sem cota), ou que roda num commit anterior ao atual (o resumo diz o commit), também: avisa e confere as threads. P1 aberto barra sempre, e o review que terminar depois dispara o check de novo. Teste em `infra/ops/codex-gate.test.sh`. |
| Deploy | `.github/workflows/deploy.yml` + `infra/vps-telemetry/deploy-gh.sh` e `deploy-plan.sh` | Dispara quando CI e Imagens terminam verdes na ponta da main (com `DEPLOY_AUTO=on`) ou à mão. Um por vez, em fila (`concurrency` com `queue: max`, o mesmo grupo do `dados-backup.yml`, #2235): nada que espera é descartado, então um rollback manual ou um backup não são mais trocados pelo deploy automático seguinte. Com vários merges seguidos, o automático que chega à vez com a main à frente não publica, e sai um deploy só, do último commit. Troca só os serviços cuja imagem ou configuração mudou. |
| Pós-deploy | `infra/vps-telemetry/post-deploy.sh` | Seed semântico (`--dir /srv/data/knowledge`, com o `GIT_SHA` do deploy; falha só avisa), nomes, importância, cache e conta da IA; o mesmo nos dois roteiros. |
| Trem de merge | `.github/workflows/merge-train.yml` | O `merge-train.sh` rodando no Actions, enquanto não houver fila nativa. Pilha: passe os PRs de baixo para cima; eles entram com merge commit e os branches ficam para apagar depois. PR com base fora da `main`, check obrigatório que não apareceu, erro ao trazer a `main` ou ao ler as threads do Codex fica de fora (#2249). Pilha que parou no meio: passe de novo os PRs, inclusive o que já entrou, e o trem reaponta os filhos que ficaram para trás. Filho que já estava na `main` e não tem filhos próprios entra com squash; para manter o merge commit, use `gh pr merge N --merge` à mão. |

### Imagens reaproveitadas

O hash é o `sha256` do `git ls-tree HEAD` da entrada da imagem (`infra/ops/image-hash.sh`, a mesma fórmula no
`docker.yml` e no deploy), e vai na tag `in-<hash>` e no rótulo `works.galaxie.context-tree`. Entrada igual à de uma
imagem publicada: ela só ganha as tags do commit, sem build (log `entrada <hash>: <imagem>` no passo "Entrada da imagem",
que também lista os caminhos).

As imagens de pasta única (`backup`, `prometheus`, `grafana`) usam o hash git da própria pasta. A entrada de
`api`, `ingestor` e `demo` sai do grafo do pnpm, em `infra/ops/image-inputs.mjs`:

- as pastas dos pacotes do workspace no fechamento de dependências do app, com as `devDependencies`, porque o
  `pnpm --filter "@galaxie/<app>..."` do Dockerfile as compila. O ingestor soma o fechamento de `@galaxie/ai-agents`, que
  o Dockerfile dele também constrói;
- o que o Dockerfile copia de fora do grafo: `config`, `data/knowledge` e `infra/healthcheck/selfheal.mjs` em `api` e
  `ingestor`; `config/broadcasters`, `config/broadcast-rights` e o mesmo `selfheal.mjs` na `demo`;
- os arquivos da raiz: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`,
  `.nvmrc` e `.dockerignore`.

| Mudou | Imagens que mudam |
| --- | --- |
| `apps/demo` ou `packages/widgets` | `demo` |
| `apps/api` | `api` |
| `services/ai-agents` | `ingestor` |
| `services/ingestor` | `ingestor` (a API não depende dele: os testes que cruzam os dois ficam em `tests/integration`, fora das imagens) |
| `config/` em geral, `data/knowledge` | `api` e `ingestor` |
| `config/broadcasters`, `config/broadcast-rights` | as três |
| `packages/db`, `pnpm-lock.yaml`, `infra/healthcheck/selfheal.mjs` | as três |

**Mudança em `config/` continua reconstruindo `api` e `ingestor`, de propósito:** o `config/` inteiro vai dentro dessas
duas imagens. Não é reconstrução à toa, é conteúdo novo na imagem.

Para saber o que um conjunto de caminhos muda, sem rodar o workflow:

```bash
node infra/ops/image-inputs.mjs --changed config/assets/denylist.yaml apps/demo/src/app/page.tsx
```

Dockerfile que passar a copiar algo novo de fora do grafo, ou a construir outro pacote, tem de entrar na lista do script:
o teste `infra/ops/image-inputs.test.mjs`, no job `stack` do `docker.yml`, compara a lista com os Dockerfiles e reprova
o que faltar.

### O deploy pelo Actions

0. **Gate**: o commit precisa estar na `main`, com o CI e as imagens dele verdes.
   - No **automático** (`workflow_run`), workflow ainda rodando só adia: quando ele terminar, dispara o deploy de novo.
     Um commit que já não é a ponta da `main` é pulado, porque o deploy do commit mais novo cobre os dois.
   - No **disparo manual**, o gate espera os workflows terminarem, até `ci_wait_min` minutos (padrão 30, no máximo
     60). Se não terminarem, ou terminarem sem sucesso, o job **falha** com o motivo (`skip_ci_check=1` pula essa
     conferência, só em emergência). O disparo manual nunca termina verde sem publicar.
   - `skip_dump=1` e `skip_ci_check=1` exigem o **motivo** (`-f motivo="..."`, 10 letras ou mais). Ele sai no resumo do
     job e nas notas de versão, que são públicos. Sem ele, o job falha antes de tocar a VPS (#2236).
   - Disparo manual com `sha`, `force=1` ou `skip_ci_check=1` exige a **chave de disparo** (`-f chave=...`), conferida
     no primeiro passo do job do deploy, antes de tocar a VPS. Ver [Chave de disparo](#chave-de-disparo).
   - Jogo ao vivo **não** segura o deploy: a espera por jogo de prioridade alta (28/10/2026) saiu em 02/11/2026, porque
     com merges em sequência cada commit novo reiniciava a espera e nada publicava.
1. Confere no GHCR as imagens do SHA, com as tags `<sha>` e `in-<hash>` (antes de tocar a VPS).
2. Pega a trava da VPS (`/docker/galaxie-sports/.deploy.lock`). É a mesma do `deploy.sh`, então Actions e plano B
   nunca rodam juntos.
3. SHA já no ar:
   - com `force=1`, publica de novo (pull, migrate, pós-deploy, smoke e notas de versão; contêiner com a imagem e a
     configuração certas não é recriado);
   - sem `force`, o automático só pula (o CI e as imagens disparam o deploy duas vezes no mesmo commit), e o disparo
     manual **falha** dizendo para usar `force=1`.
4. Faz login no GHCR na VPS com o token do próprio job, num `DOCKER_CONFIG` temporário. O token vai pelo stdin e o
   diretório sai no fim; o token expira com o job. A VPS não guarda credencial do GitHub. Esse token só lê
   (`contents: read`, `packages: read`): quem tivesse acesso à VPS durante o deploy não conseguiria empurrar código nem
   criar tag com ele (#2229).
5. Valida o `compose.yml` do SHA e o `.env` com as tags novas. O `docker compose pull` baixa só os serviços com imagem
   nossa; postgres, valkey e rustfs ficam na imagem que já está na VPS.
6. **Plano** (`deploy-plan.sh`): compara, serviço a serviço, o digest da imagem `in-<hash>` com o da imagem do contêiner
   no ar, e o hash da configuração do compose com o rótulo do contêiner. Só os diferentes trocam. O log (e o resumo do
   job) diz: `plano: api: troca (in-abc1234 → in-def5678) · ingestor: igual, fica · agents: troca (config mudou) · …`. Serviço que saiu do compose aparece como
   `<serviço>: sai` (a demo, quando virou `site` e `console`): sai depois que os da mesma imagem trocaram
   (`rolling-swap.sh --retire`), e a volta do grupo o sobe de novo antes de tirar os novos.
7. Migration nova: dump do banco (`pre-migrate-dump.sh` na VPS; com a variável do repositório `DUMP_MODE=nas`, a prova
   de um dump feito na réplica do NAS ou de um dump local recente, sem `pg_dump` na VPS; sem prova, o deploy deixa o
   pedido de dump na VPS e espera o NAS atender, até `NAS_DUMP_WAIT_MIN` min:
   [replica-no-nas.md › Deploy sem dump local](replica-no-nas.md#deploy-sem-dump-local); regras em [docs/16 §5](../16-implantacao.md#5-regras-operacionais)). `migrate` com saída 0 **antes de qualquer troca**, só se a imagem ou a configuração
   dele mudou, se há migration nova ou com `force=1`. Com a API, o site ou o console na lista, o **smoke roda na versão nova
   antes da troca**, nos candidatos sem tráfego (`site-candidate` e `console-candidate`, cada um no papel dele); reprovado, nada troca
   ([README da stack › Candidato e troca sem manutenção](../../infra/vps-telemetry/README.md)).
8. Backup do `compose.yml` e do `.env` (os mesmos `.bak-<sha>`) e troca dos dois. **Lista vazia** (docs, workflow,
   comentário no compose): termina aqui, verde e sem alarme, como `SKIP nada a publicar`, sem pós-deploy, sem smoke, sem
   notas de versão. Senão, troca só a lista, sempre com `--no-deps`, nesta ordem:
   - `live` (o ao vivo, #535), sozinho e antes do resto, cópia a cópia (`rolling-swap.sh`, #537): para cada cópia
     antiga, a líder primeiro, sobe uma nova, espera ela ficar healthy, para a antiga e espera outra cópia pegar a
     liderança. Só troca quando a imagem do ingestor (ou a configuração dele) muda;
   - `ingestor` e `agents`, por recriação simples (a escala atual do ingestor continua; escala 0 fica como está, e o
     `live` também). `live`, `ingestor`, `agents` e `worker` são da mesma tag: falhou um, voltam todos. Voltando para
     uma versão sem o `live`, ele sai depois de o ingestor dela subir;
   - `worker` (a fila de tarefas; mesma imagem e o mesmo grupo do ingestor, logo depois dele), lado a lado: o novo sobe
     e fica healthy, e o antigo **drena** (`rolling-swap.sh` espera o `/health` dizer `idle` ou 75 s): o lote em
     andamento fecha e a tarefa volta à fila, onde o novo a retoma do checkpoint
     ([tarefas › O worker](tarefas.md#o-worker));
   - `api`, `webhooks`, `site` e `console` lado a lado, sem página de manutenção (`rolling-swap.sh`: o antigo só sai com o
     novo healthy; só a configuração de um dos dois mudou → troca só ele). O worker dos webhooks fecha a entrega em
     andamento no SIGTERM, e o novo retoma pelo cursor;
   - o que não tem imagem nossa, quando mudou (a página de manutenção, por exemplo).
9. Pós-deploy (sem a limpeza do cache quando API, webhooks, live, ingestor e agents ficaram) e smoke test (o "N ok · avisos ·
   falhas", que também confere a versão da API e da demo, roda no site e no console e confere o 404 do que é do outro). Por
   último, a **conferência**
   (`deploy-verify.sh`): para cada serviço trocado, o digest e o rótulo da imagem do contêiner, e o que o processo expõe.
   Serviço na versão errada é `FAIL  <serviço>: …` no resumo do job, e volta só ele.
   - O pós-deploy começa pelo **seed da base semântica** (`data/knowledge` → `semantic.*`, exigido pelo #362).
   - Roda com o `data/knowledge` da imagem nova, `--dir /srv/data/knowledge` e o SHA no `semantic.load_run`.
   - Roda em todo deploy, não só quando `data/knowledge` muda: é ele que liga os perfis aos participantes que a
     ingestão trouxe desde o último.
   - É idempotente, sem cota nem LLM, e a falha vira `WARN` sem derrubar o deploy. Para repetir à mão:
     `docker compose run --rm --no-deps ingestor node /srv/services/ingestor/node_modules/@galaxie/knowledge/dist/cli/seed-semantic.js --dir /srv/data/knowledge`.
   - **Retry do smoke (#533).** A VPS (2 vCPU) fica saturada durante o deploy (extração de imagens, candidatos subindo),
     e o cache de respostas do candidato nasce vazio e o do ar é limpo no pós-deploy: o smoke sempre bate a frio. A
     consulta da home (`/v1/explore/summary`), que leva poucos ms em repouso, já passou dos 10 s do `statement_timeout`
     do perfil `api` e devolveu 500, e o deploy foi reprovado. Por isso a checagem que **reprova com 5xx ou tempo
     esgotado** (60 s por requisição, `SMOKE_TIMEOUT_MS`) roda **uma vez mais** depois de 5 s (`SMOKE_RETRY_MS`).
   - Se a segunda passa, a linha sai `PASS  <checagem>  … (2ª tentativa)` e vem junto um
     `WARN  Checagem repetida  "<checagem>": status 500 na 1ª tentativa, passou na 2ª (VPS ocupada?)`: o deploy segue, e
     quem lê o resumo vê que a VPS estava apertada. Se as duas falham, o `FAIL` traz o motivo da primeira. 4xx e dado
     faltando (`WARN`) não repetem.
   - "Agenda conta os mesmos jogos que a home" vira `WARN  … depende de "Home Explorar…"` quando a home falhou, em vez do
     falso "home 0 × agenda N": o relatório aponta a causa certa.
   - `WARN  Checagem repetida` em todo deploy é sinal para tirar a carga a frio da consulta, não para esticar o retry
     (#596: pré-calcular o resumo da home). O teste é `infra/vps-telemetry/smoke.test.mjs` (job `stack` do `docker.yml`):
     roda o `smoke.mjs` contra um servidor local que responde 500 e depois 200.
10. Falha, do menor para o maior:
    - **Migrate**: nada foi trocado; a versão anterior segue no ar.
    - **Candidato: `console-candidate` não subiu / `service "console-candidate" is not running`** (18/11/2026): o
      `candidate.sh` roda em chamadas separadas (`up`, `smoke`, `down`) e cada uma listava os candidatos de novo com
      `docker compose config --services`; uma leitura veio sem o console, sem erro, o `up` subiu só a API e o site e o
      `smoke` procurou o console. Agora o deploy passa a lista (`up api site console`), o `up` só aceita a listagem
      repetida em duas leituras seguidas (até 3) e para com `FAIL  candidato: o compose.yml.new não lista
      <x>-candidate (config --services devolveu: …)` antes de subir qualquer coisa, com a saída do `config -q` no log;
      o `smoke` e o `down` usam a lista que o `up` gravou em `.candidates`. Nada foi trocado: confira o
      `compose.yml.new` do SHA (perfil `candidate`) e dispare de novo.
    - **Um serviço não troca**: volta só ele (e os da mesma tag), com a tag e a configuração anteriores. Os outros ficam
      na versão nova, o deploy segue até o smoke e o job fica vermelho, com `FAIL  deploy parcial …`. O `DEPLOY_SHA`
      fica o anterior, então o deploy seguinte, mesmo do mesmo SHA, compara e tenta de novo.
    - **Pós-deploy ou smoke vermelhos com um grupo trocado**: volta esse grupo.
    - **Mais de um serviço falhou, ou pós-deploy ou smoke com mais de um grupo trocado**: volta a stack inteira para o
      SHA anterior quando é garantidamente o estado de antes (nenhuma migration nova, backups na VPS; imagem que falta
      vem do GHCR). Depois roda o seed semântico com a base da versão anterior e limpa o cache de novo. Com migration
      nova, imprime o rollback manual, porque o código antigo pode não aguentar o schema novo.
11. lineup-render: baixa a imagem da versão do Playwright quando a pasta mudou (nunca falha o deploy).
12. Publica as notas de versão (`release-notes.mjs`), só quando publicou, no job **notas de versão**, separado do job
    do deploy: é o único do workflow com `contents: write`, não fala com a VPS e não vê os segredos do ambiente
    `producao`. Falha nele só avisa (`::warning::`), como antes, e o job tem `continue-on-error`: nem um checkout que falhe ali deixa o run vermelho com a produção já publicada. A release seguinte conclui tag sem release. A seção "Serviços publicados" (cada imagem com os
    serviços que a rodam, a tag anterior → nova e "trocada" ou "sem troca") e, no fim, um marcador `galaxie-versions` com as
    tags inteiras, de onde a release seguinte lê a tag anterior e o alerta `ProducaoAtrasada` lê a do ingestor.

### A versão que cada serviço roda

O que identifica a versão é o hash da entrada da imagem (`in-<hash>`), não o SHA: a imagem é reaproveitada entre commits,
então ela não pode conter o SHA. O `docker.yml` passa `IMAGE_HASH` como build-arg e a imagem guarda em `GALAXIE_IMAGE_HASH`.
Para saber qual SHA está no ar, veja o `DEPLOY_SHA` do `.env` ou as notas de versão.

| Serviço | Onde ler |
| --- | --- |
| `api` | `GET /version` (público) e `build_info` no `/metrics` |
| `site`, `console` | `GET /api/version` (público pelo site; `service` diz qual) e `build_info` no `/metrics` da 9464, sem router |
| `webhooks`, `worker` | `/version` e `/metrics` na 8080 da rede da stack, sem router |
| `live`, `ingestor`, `agents` | `/version` e `/metrics` na 9464 da rede da stack, sem router |
| `backup`, `prometheus`, `grafana` | rótulo `works.galaxie.context-tree` da imagem |

O formato é `{ service, image_hash, started_at, node }`, e cada processo escreve o mesmo numa linha de log na partida. O
Prometheus raspa `api`, `webhooks`, `ingestor`, `agents`, `worker`, `site`, `console` e cada cópia do `live` (pelo DNS do Docker), e o
painel **SLOs** do Grafana tem a tabela "Versão no ar por serviço" e a memória (RSS e heap) de cada um.

```bash
curl -s https://api.sports.galaxie.works/version
cd /docker/galaxie-sports && docker compose exec -T ingestor node -e "fetch('http://127.0.0.1:9464/version').then(r=>r.text()).then(console.log)"
```

### As tags no `.env` da VPS

Uma variável por imagem, sempre o `in-<hash>` da entrada dela no SHA publicado:

| Variável | Serviços |
| --- | --- |
| `TAG_API` | `api`, `webhooks`, `migrate`, `api-candidate` |
| `TAG_DEMO` | `site`, `console`, `site-candidate`, `console-candidate` (antes da issue #546, `demo`) |
| `TAG_INGESTOR` | `live`, `ingestor`, `agents`, `worker` |
| `TAG_COMMUNITY` | `community` (App da Comunidade, #1780) |
| `TAG_BACKUP` | `backup` (projeto `dados`; só por runbook) |
| `TAG_PROMETHEUS` | `prometheus` (projeto `obs`) |
| `TAG_GRAFANA` | `grafana` (projeto `obs`) |

`DEPLOY_SHA` (e `DEPLOY_SHA_OBS`, no deploy de obs) é só o registro do SHA publicado (notas de versão, volta de versão). **Não pode entrar no env de nenhum
serviço:** env novo recria o contêiner e desfaz o ganho. Duas leituras úteis na VPS:

```bash
grep -E '^(TAG_|DEPLOY_SHA=)' /docker/galaxie-sports/.env
# a imagem de cada contêiner (o digest é o que o plano compara, não a tag)
cd /docker/galaxie-sports && docker compose ps -a --format '{{.Service}}: {{.Image}}'
```

Para saber a tag de uma imagem em um SHA, no checkout dele: `bash infra/ops/image-hash.sh demo`.

Um contêiner pode seguir com uma tag antiga no `docker compose ps`, diferente da do `.env`, com o mesmo digest (entrada
mudou, imagem saiu igual; ou contêiner que passou pela transição de `IMAGE_TAG`). É normal, e o plano o dá por igual.
Um `docker compose up -d` à mão, sem nome de serviço, recriaria esse contêiner: prefira nomear o serviço.

### Voltar um serviço só

A cópia do `.env` de antes do último deploy fica em `.env.bak-<sha7>`, e as tags das mais antigas, em `.tags.bak-<sha7>`. Para voltar o site e o console, sem tocar
nos outros:

```bash
cd /docker/galaxie-sports
grep '^TAG_DEMO=' $(ls -1t .env.bak-* .tags.bak-*)                 # da mais nova para a mais velha; a tag anterior é a 1ª diferente da do .env
sed -i 's|^TAG_DEMO=.*|TAG_DEMO=in-<hash anterior>|' .env
PULL_POLICY=missing docker compose up -d --no-deps site console
```

`api`, `webhooks`, `site`, `console` e `worker` também voltam sem manutenção (o worker drenando), da máquina de dev,
depois de editar o `.env`:
`ssh "$VPS" 'cd /docker/galaxie-sports && bash -s -- site console' < infra/vps-telemetry/rolling-swap.sh`. Os outros
sobem com `docker compose up -d --no-deps <serviço>` (`ingestor` com `--scale ingestor=<escala atual>`). Imagem que a poda
já tirou da VPS (ficam a no ar e a anterior de cada imagem, #1918; o prune diário da VPS tira a anterior depois de 24 h) precisa de `docker login ghcr.io` antes. O deploy seguinte
compara de novo: se o SHA dele ainda pedir a imagem nova, ele troca.

### Voltar para um SHA antigo

`gh workflow run deploy.yml -f sha=<sha> -f force=1 -f chave="$(cat <arquivo da chave>)"` continua valendo para um SHA anterior aos três projetos (a tag `<sha>`
existe para todo commit). O compose dele tem o Postgres e os outros dados, e subir isso daria dois Postgres no mesmo volume:
o deploy publica as **imagens** do SHA com o `compose.yml` de apps deste checkout, e o smoke do SHA. Um SHA anterior ao
`/health` do worker deixa os webhooks como estão (com `WARN`).

### Serviços parados antes do deploy

O deploy recria só os serviços que o `rolling-swap` e o `post-deploy` conhecem e que estão **de pé**: um serviço parado à
mão antes (por exemplo, `ingestor` e `live` desligados para aliviar a CPU durante a troca, como em 17/11) fica `Exited`
com a imagem antiga e não volta sozinho. Depois do deploy, suba-os com a imagem nova e religue o que mais tiver parado:

```bash
cd /docker/galaxie-sports && docker compose up -d --no-deps ingestor live
docker compose -f compose.dados.yml up -d --no-deps backup
docker compose -f compose.obs.yml up -d
```

Confira com `docker compose ps` que nenhum serviço ficou `Exited` e que as tags batem com a ponta publicada.

### Dados e observabilidade

O deploy automático publica os apps (`compose.yml`) e, no mesmo job, Prometheus e Grafana (`compose.obs.yml`, passo "Observabilidade", #2701). O passo de obs só troca o que mudou, volta sozinho se falhar e, se falhar, só avisa: o deploy de apps não é desfeito. `gh workflow run deploy.yml -f project=obs` continua publicando só obs, à mão. Dados, só por runbook: [Dados e observabilidade](stack-dados-e-observabilidade.md). VPS ainda num projeto só: o deploy
recusa ([transição](stack-em-tres-projetos.md)).

### Site de docs (docs.galaxiesports.com)

O site de docs não entra neste deploy: é o repositório `galaxie-works/galaxie-sports-docs`, com imagem própria
(`ghcr.io/galaxie-works/galaxie-sports-docs:<sha>` e `:main`, a cada push na `main` de lá) e projeto Compose próprio na
VPS, em `/docker/galaxie-docs/`. O `compose.yml` que roda na VPS está versionado em
[`deploy/compose.yml`](https://github.com/galaxie-works/galaxie-sports-docs/blob/main/deploy/compose.yml) daquele
repositório, com o modelo do `.env`; o README dele traz o passo a passo para atualizar a imagem com um login temporário
no GHCR (até o CD automático, issue #2 de lá). Um deploy do monorepo não derruba as docs; só o `DOCS_SSO_SECRET` é
compartilhado: trocou em `/docker/galaxie-sports/.env`, troque também em `/docker/galaxie-docs/.env` e recrie o
contêiner das docs.

## Chave de disparo

Quem consegue disparar workflow neste repositório consegue disparar o Deploy e o Trem de merge. Isso inclui o token do
Grafana (`ALERT_GITHUB_TOKEN`, Actions em escrita, para abrir as issues de alerta), que é da mesma conta que dispara
todo o resto: filtrar por `github.actor` não separa um do outro, e revisor obrigatório no ambiente `producao` travaria o
deploy automático (#2228). Por isso os disparos que escolhem o que publicar, publicam de novo ou pulam o CI pedem uma
chave:

| Workflow | Pede a chave | Não pede |
|---|---|---|
| Deploy (`deploy.yml`) | `sha` informado (qualquer um), `force=1`, `skip_ci_check=1` | o automático (`workflow_run`); o manual só com `skip_dump`, `project` e `ci_wait_min` |
| Trem de merge (`merge-train.yml`) | todo disparo (o trem mergeia PRs na `main`, e o merge leva ao deploy) | — |

- **Onde fica:** secret `DEPLOY_DISPATCH_KEY` do ambiente `producao` (o mesmo para os dois workflows) e uma cópia local
  do operador, fora do repositório, legível só pelo usuário dele. Quem não tem a chave não dispara nada privilegiado.
- **Uso:** `-f chave="$(cat <arquivo da chave>)"` no `gh workflow run`, para a chave não ficar no histórico do shell.
  Exemplos: `gh workflow run deploy.yml -f sha=<sha> -f force=1 -f chave="$(cat <arquivo da chave>)"` e
  `gh workflow run merge-train.yml -f prs="301 302" -f chave="$(cat <arquivo da chave>)"`.
- **Formato:** só letras, números, `_` e `-`, com 16 caracteres ou mais (`^[A-Za-z0-9_-]{16,}$`). Fora disso o job
  recusa sem ecoar o valor, antes do `::add-mask::`: uma quebra de linha injetaria comando de workflow, e um texto
  curto mascararia pedaços do log.
- **Sem a chave, ou errada:** o job falha (`::error::… exige a chave de disparo`) antes de tocar a VPS ou de mergear
  qualquer PR, e manda um push próprio ("deploy privilegiado recusado" ou "trem de merge recusado", diferente do
  "deploy parou"): disparo sem chave que ninguém da equipe fez é sinal de token vazado.
- **Sem o secret:** todo disparo privilegiado falha (fail closed), inclusive com chave. O disparo normal e o automático
  não mudam.
- **No log:** a chave nunca vai em `env:` nem em `if:` (o runner imprime o `env:` de cada passo no log público). O passo
  lê o input do arquivo do evento, confere o formato e só então faz `::add-mask::` e compara.
- **Branch antigo não contorna:** o `workflow_dispatch` roda o arquivo do workflow do `--ref` escolhido, e há branches
  antigos com versões sem a chave. Por isso tudo o que publica ou mergeia lê segredo do ambiente `producao`, que só
  aceita a `main`: o job do Deploy, a chave e o `MERGE_TRAIN_TOKEN` (secret do ambiente, não do repositório; ver o passo
  8 da [configuração](#configurações-a-ligar-passo-a-passo)). Um `--ref` de outro branch não chega a esses segredos.
- **O que sobra sem chave:** quem só dispara workflow ainda faz o Deploy comum. Ele publica o head verde da `main`, o
  que inclui desfazer uma volta de versão proposital (voltou com `sha` e `force=1`, o head não é o SHA no ar, e o
  disparo comum publica o head de novo). E `project=obs` publica o Prometheus e o Grafana da `main`, que o automático
  não publica. Depois de uma volta de versão proposital, desligar o `DEPLOY_AUTO` não basta para segurar isso. Pedir a
  chave em todo disparo manual fecha o resto, mas o disparo de cada lote (`skip_dump=1`) passaria a precisar dela:
  decisão do dono.
- **Criar ou trocar** (o dono): gere um valor aleatório longo (`openssl rand -hex 32`, que já sai no formato), guarde a cópia local e grave
  `gh secret set DEPLOY_DISPATCH_KEY --env producao` (colando no prompt). Troque se a chave aparecer em log, issue ou
  conversa, ou quando quem a tem sair.

## SSH da VPS fora do ar

Antes de pegar a trava, o `deploy-gh.sh` confere se a VPS responde ao SSH. O timeout na porta 22 costuma acompanhar o IP
do executor: quem falha segue falhando, e outro executor conecta na hora (#2445). Por isso o workflow troca de executor (#2807):

1. O job `produção` tenta 2 vezes (cada uma com até 3 conexões de 20 s, ~2,5 min ao todo). Sem resposta, termina verde com
   `WARN  a VPS não respondeu ao SSH…`, sem ter tocado em nada.
2. O `produção (2º executor)` faz o mesmo em outro runner.
3. O `produção (3º executor)` insiste 8 vezes, com 20, 40, 80, 160 e depois 180 s de espera (~22 min no pior caso), para o
   caso de a própria VPS estar fora. Aí falha de verdade, com `FAIL  a VPS não respondeu ao SSH…`, e o aviso vai por push.

Os três usam os mesmos passos (âncoras YAML no `deploy.yml`): mude no primeiro e vale para todos. Entre um e outro o deploy
volta para a fila. Se outro publicar nesse meio-tempo, para a frente ou de volta, a nova tentativa para sem publicar
(`STOP_IF_PUBLISHED_SINCE`): o disparo manual falha com a explicação, e o automático é pulado. Vale também com `sha` e `force=1`.
Um deploy que trocou a versão, falhou e voltou sozinho também conta: se o seu ainda precisa ir ao ar, dispare de novo. A volta
manual de um serviço (`TAG_*` no `.env`, acima) não conta: antes de fazê-la, cancele a execução que estiver trocando de executor.
`SSH_TRIES`, `SSH_RETRY_S` e o teto `SSH_RETRY_MAX_S` mudam os números do roteiro.

Durante o deploy, cada `ssh` refaz só a conexão (`ConnectionAttempts=3`, `ConnectTimeout=20`), nunca o comando (#2418).
As exceções são três passos que podem repetir sem risco, cada um até 3 vezes quando a conexão cai (exit 255, #2807):
- o pull das imagens novas, que continua do que já baixou (`PULL_TRIES` muda o número de vezes);
- a comparação do que está no ar com o que o SHA pede, que só lê (também usa `PULL_TRIES`);
- a limpeza do fim, que tira a trava e os temporários. Se ela falhar nas 3, o log traz o comando para conferir.

Na primeira falha, o log também mostra `WARN  IP de saída deste executor: …`, lido do `/cdn-cgi/trace` da Cloudflare
(`EGRESS_IP_URL` troca a origem; vazio desliga). Um timeout que dura minutos para um executor, enquanto a VPS responde de
fora, foi descartado antes da VPS: na borda do provedor ou na rota (#2445; em 11/12 a VPS não tinha fail2ban nem
CrowdSec, e nada chegou ao sshd nem ao ufw). Anote esse IP na #2445 para cruzar com o provedor. Se os três
executores falharem, confira a VPS antes de disparar de novo.

## Purge do /embed.js na Cloudflare

O script do embed dos widgets tem URL fixa (`<SMOKE_SITE_URL>/embed.js`), e a Cloudflare guarda o script na borda. Quando
o deploy troca o `site`, o passo "Purge do /embed.js na Cloudflare" purga essa URL antes do smoke
(`infra/vps-telemetry/purge-embed.sh`, #2417). Para ligar, uma vez, no ambiente `producao`:

1. Na Cloudflare, crie um token só com a permissão **Zone › Cache Purge**, restrito à zona `galaxiesports.com`.
2. Grave o token: `gh secret set CLOUDFLARE_PURGE_TOKEN --env producao` (ele é colado no prompt e não vai para o histórico).
3. Grave a zona: `gh variable set CLOUDFLARE_ZONE_ID --env producao --body <id da zona>` (fica na visão geral da zona).

Sem o token ou a zona, o passo só avisa (`::warning::`) e o deploy segue. Para refazer um purge que falhou (ou que ficou para trás num deploy parcial, que não chega ao passo), rode o Deploy de novo com `force=1` (e a [chave de disparo](#chave-de-disparo)): o redeploy forçado purga mesmo sem trocar nada. O purge limpa a borda, mas não o navegador de
quem já baixou o script. Hoje a zona tem *Browser Cache TTL* de 4 h, que se sobrepõe ao `max-age=3600` da origem.

## Repositório público: o que não vaza

- Nenhum segredo nos workflows nem nos logs. A chave SSH e o `known_hosts` ficam no ambiente `producao` (o GitHub
  mascara os valores no log). O token do GHCR é o do job e chega à VPS pelo stdin.
- **O token que vai à VPS só lê.** O job `deploy` roda com `contents: read` e `packages: read`; a escrita (tag e
  release das notas de versão) fica no job `release-notes`, que não fala com a VPS (#2229). Antes, o mesmo token
  tinha `contents: write` e, enquanto o job rodava, servia para empurrar código; sem proteção na `main`, direto nela.
- O alvo SSH (`root@<ip>`) precisa ser **secret** do ambiente `producao`, não variável: o runner imprime o `env:` do
  job e do passo no cabeçalho de cada passo, em todo run (com sucesso ou não), e só secret sai como `***`. Os
  workflows que falam com a VPS (`deploy.yml`, `dados-backup.yml`, `diagnostico.yml`, `alertas-sobras.yml`) leem
  `secrets.VPS_SSH_TARGET || vars.VPS_SSH_TARGET`: enquanto só a var existir, o valor continua no cabeçalho, como
  antes; ao criar o secret (`gh secret set VPS_SSH_TARGET --env producao`, mesmo valor da var), ele some de todos os
  logs novos. Por cima disso, os jobs fazem `::add-mask::` do host (o `ssh` imprime "connect to host <ip>" sem o
  `root@`), e as mensagens FAIL/WARN do `deploy-gh.sh` escrevem `ssh "$VPS"` literal, nunca o valor (#2226). A var
  pode ficar para as ferramentas locais que a leem pelo `gh` (`deploy.sh`, `infra/ops/sync/hosts.sh`); secret não se
  lê pelo `gh`.
- Os logs de **todos** os runs anteriores desses workflows trazem o endereço no cabeçalho dos passos, não só os que
  falharam; apagar run a run (`gh api -X DELETE repos/<owner>/<repo>/actions/runs/<id>/logs`) não resolve. O
  endereço deve ser tratado como conhecido: a proteção real é fechar a origem às faixas da Cloudflare, ou trocar o
  IP (#2231).
- O smoke test imprime só nome, nível e detalhe de cada checagem. A checagem do painel de Operação confere que nenhum
  segredo aparece na resposta, e não imprime o valor.
- As imagens não levam `.env`: o `.dockerignore` exclui `**/.env*` (só fica o `.env.example`), e os segredos entram
  pelo `.env` da VPS em tempo de execução. Para conferir uma imagem:
  `docker run --rm --entrypoint sh <imagem> -c 'find / -name ".env*" -not -path "/proc/*" 2>/dev/null'` (só pode
  aparecer `.env.example`).
- `pull_request` de fork não recebe secret. O `deploy.yml` só age em `workflow_run` de push na main do próprio
  repositório, e os secrets ficam num ambiente restrito à `main`.

## A fila de merge nativa e a conta do repositório

**A fila de merge do GitHub só existe em repositório de organização.** Hoje o `galaxie-works` é conta pessoal (User).
Os workflows já aceitam `merge_group` e o portão do Codex já funciona na fila, então ela pode ser ligada assim que o
repositório estiver numa organização. Até lá, há duas saídas:

| Caminho | Como | Prós | Contras |
| --- | --- | --- | --- |
| **A. Organização + fila nativa** | Criar uma organização (plano Free) e transferir o repositório | Fila com lotes: vários PRs testados juntos, CI uma vez por lote; nada roda fora do GitHub | Pacotes do GHCR passam a `ghcr.io/<org>/…` (nota abaixo; o deploy grava o `IMAGE_PREFIX` novo no `.env` da VPS); reinstalar o Codex e o Dependabot na organização; URLs antigas redirecionam |
| **B. Trem de merge no Actions** | `merge-train.yml` com um token fino em `MERGE_TRAIN_TOKEN` | Nada muda de conta; mesma regra de hoje, sem a máquina de dev | Continua sequencial (CI completo por PR); um token pessoal guardado como secret |

Os dois combinam com o deploy automático: o merge vira push na main, e o deploy vem depois.

> Na troca para organização, os nomes `ghcr.io/galaxie-works/…` nos workflows e no `deploy-gh.sh` precisam virar o da
> organização (há uma ocorrência por arquivo, em `IMAGE`/`REG`); o `env.example` e o `.env` da VPS também. Fazer
> isso num PR próprio, junto da transferência.

## Proteção da main

**Aplicado em 16/12/2026, com OK do dono:** ruleset `main` (id 29739604), ativo e sem bypass (nem para admin: tudo
roda como a mesma conta, então bypass anularia a regra). Regras: pull request obrigatório (0 aprovações; merge,
squash e rebase permitidos), push direto bloqueado, force push bloqueado, exclusão bloqueada. Sem checks
obrigatórios por ora (quem mergeia já exige CI verde no head, e nome de check muda) e sem histórico linear (a pilha
entra com merge commit). Hotfix também vai por PR. Não muda `gh pr merge` (mas `--admin` deixa de furar a regra), as tags e
releases do deploy nem o push do `docker.yml` no `nas-dev`.

```bash
# conferir o que vale na main
gh api repos/galaxie-works/galaxie-sports/rules/branches/main --jq '[.[].type]'
# → ["deletion","non_fast_forward","pull_request"]

# emergência: desligar (religar trocando por "active"); reenvia o corpo inteiro para não depender do PUT parcial
gh api repos/galaxie-works/galaxie-sports/rulesets/29739604 \
  | jq '{name,target,enforcement:"disabled",conditions,bypass_actors,rules}' \
  | gh api -X PUT repos/galaxie-works/galaxie-sports/rulesets/29739604 --input -
```

Para recriar do zero (`gh api -X POST repos/galaxie-works/galaxie-sports/rulesets --input -`):

```json
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/heads/main"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "require_extra_approval_for_unattributed_changes": true,
        "allowed_merge_methods": ["merge", "squash", "rebase"]
      }
    }
  ]
}
```

O que segue é a etapa seguinte, se os checks virarem obrigatórios ou a fila nativa entrar. Atenção: o Caminho B
traz `required_linear_history: true`, que impede o merge commit das pilhas; só serve com squash para tudo. E a
proteção clássica se soma ao ruleset em vez de substituí-lo.

Checks obrigatórios (nomes exatos dos jobs; app do GitHub Actions, id 15368):

- `checks (Postgres 17, Valkey 8)` e `checks (Postgres 18, Valkey 9)`
- `Segredos (gitleaks)`
- `build api`, `build ingestor`, `build demo`, `build backup`, `build prometheus`, `build grafana`,
  `build lineup-render`
- `valida stack, alertas e scripts`
- `backup e restore ponta a ponta (Postgres 17)` e `backup e restore ponta a ponta (Postgres 18)`
- `Codex sem P1 aberto`

A auditoria de dependências fica de fora (é informativa).

**Caminho B (conta pessoal, trem de merge)**, por API:

```bash
gh api -X PUT repos/galaxie-works/galaxie-sports/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "checks": [
      { "context": "checks (Postgres 17, Valkey 8)", "app_id": 15368 },
      { "context": "checks (Postgres 18, Valkey 9)", "app_id": 15368 },
      { "context": "Segredos (gitleaks)", "app_id": 15368 },
      { "context": "build api", "app_id": 15368 },
      { "context": "build ingestor", "app_id": 15368 },
      { "context": "build demo", "app_id": 15368 },
      { "context": "build backup", "app_id": 15368 },
      { "context": "build prometheus", "app_id": 15368 },
      { "context": "build grafana", "app_id": 15368 },
      { "context": "build lineup-render", "app_id": 15368 },
      { "context": "valida stack, alertas e scripts", "app_id": 15368 },
      { "context": "backup e restore ponta a ponta (Postgres 17)", "app_id": 15368 },
      { "context": "backup e restore ponta a ponta (Postgres 18)", "app_id": 15368 },
      { "context": "Codex sem P1 aberto", "app_id": 15368 }
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": { "required_approving_review_count": 0 },
  "restrictions": null,
  "required_linear_history": true,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

- `strict: true` (branch atualizada com a main) é o que o trem já garante com o `update-branch`.
- `enforce_admins: false` deixa o dono passar por cima numa emergência (plano B).
- Para desfazer: `gh api -X DELETE repos/galaxie-works/galaxie-sports/branches/main/protection`.

**Caminho A (organização)**, em Settings → Rules → Rulesets → New branch ruleset, alvo `main`:

- Require a pull request before merging (0 aprovações).
- Require status checks to pass, com a lista acima. Sem "Require branches to be up to date": a fila já testa contra a
  main.
- Require merge queue:
  - Merge method: Squash.
  - Build concurrency: 5.
  - Group size: mínimo 1, máximo 5; wait time: 2 min.
  - "Only merge non-failing pull requests".
  - Status check timeout: 60 min.
- Block force pushes; Restrict deletions.

Com a fila ligada, o merge vira `gh pr merge <n> --squash` (entra na fila; com check pendente, `--auto`).

## Configurações a ligar (passo a passo)

Cada item precisa do OK do dono. Estado em 2026-10-26:

- Feitos com o OK do Wagner:
  - passos 2 a 4: chave `gha-deploy-galaxie-sports` com `restrict` no `authorized_keys` da VPS, impressão digital do
    host conferida, ambiente `producao` restrito à `main`, secrets gravados;
  - passo 5: pacotes mantidos privados.
- Escolhido o caminho B (trem no Actions); o token é do dono.
- Faltam os passos 1, 6, 7, 8 e 9.

1. **Mergear este PR.** Nada muda no deploy: sem `DEPLOY_AUTO=on` o deploy automático não roda, e o
   `deploy-safe.sh` continua valendo (agora com o `post-deploy.sh`). As imagens passam a sair também com as tags `main`
   e `in-<hash>`.
2. **Chave SSH só do deploy** (na máquina de dev; a privada não passa por chat nem por log):

   ```bash
   ssh-keygen -t ed25519 -N '' -C gha-deploy-galaxie-sports -f ~/.ssh/galaxie_gha_deploy
   # na VPS, uma linha nova no authorized_keys do root, com "restrict" (sem túnel, sem pty, sem agent forwarding):
   { printf 'restrict '; cat ~/.ssh/galaxie_gha_deploy.pub; } | ssh "$VPS" 'cat >> ~/.ssh/authorized_keys'
   ssh -i ~/.ssh/galaxie_gha_deploy "$VPS" 'cd /docker/galaxie-sports && docker compose ps -q | wc -l'
   ```

3. **known_hosts da VPS**: conferir que a impressão digital do `ssh-keyscan` bate com a que a própria VPS mostra:

   ```bash
   ssh-keyscan -t ed25519 "${VPS#*@}" 2>/dev/null > /tmp/vps_known_hosts
   ssh-keygen -lf /tmp/vps_known_hosts
   ssh "$VPS" 'ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub'   # o mesmo SHA256:…
   ```

4. **Ambiente `producao` e os secrets** (o ambiente nasce no primeiro uso; aqui ele é restrito à `main`):

   ```bash
   gh api -X PUT repos/galaxie-works/galaxie-sports/environments/producao \
     -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/galaxie-works/galaxie-sports/environments/producao/deployment-branch-policies -f name=main
   gh secret set VPS_SSH_KEY --env producao < ~/.ssh/galaxie_gha_deploy
   gh secret set VPS_KNOWN_HOSTS --env producao < /tmp/vps_known_hosts
   ```

5. **Pacotes do GHCR.** Os pacotes seguem privados. O deploy lê com o token do job, e o repositório já tem acesso
   porque é ele quem publica. Conferir em github.com → Packages → `galaxie-sports-api` → Package settings → "Manage
   Actions access": o repositório `galaxie-sports` precisa aparecer (o mesmo vale para os outros seis pacotes).
6. **Primeiro deploy à mão**, com o plano B parado (nenhum `deploy-safe.sh` rodando):

   ```bash
   gh workflow run deploy.yml -f force=1 -f chave="$(cat <arquivo da chave>)"   # publica de novo o SHA atual: exercita pull, up, smoke e release
   ```

   Conferir no resumo do job: `PASS … no ar`, o smoke ("N ok · … · 0 falha(s)") e a release. Uma falha aqui volta
   sozinha para o SHA anterior (ou imprime o rollback manual).
7. **Ligar o deploy automático**: `gh variable set DEPLOY_AUTO --body on`. Desligar (volta ao plano B):
   `gh variable delete DEPLOY_AUTO`.
8. **Merge**: escolher o caminho A ou B (seção acima).
   - Caminho B: criar o token fino (Settings → Developer settings → Fine-grained tokens), só deste repositório, com
     Contents e Pull requests em escrita e Checks e Actions em leitura, e validade de 90 dias. Depois:
     `gh secret set MERGE_TRAIN_TOKEN --env producao`, **no ambiente, não no repositório** (o `workflow_dispatch` com
     `--ref` de um branch antigo leria o secret do repositório sem passar pela chave; o ambiente só aceita a `main`).
     Quem já tinha criado no repositório: crie no ambiente e apague o do repositório (`gh secret delete MERGE_TRAIN_TOKEN`).
     O `visual-atualizar.yml` deixou de usar esse token: o commit das capturas sai com o `GITHUB_TOKEN`. Uso: `gh workflow run merge-train.yml -f prs="301 302" -f chave="$(cat <arquivo da chave>)"`
     ([Chave de disparo](#chave-de-disparo)).
   - Caminho A: transferência e ruleset com fila.
9. **Proteção da main** (seção acima), depois que o `Codex sem P1 aberto` já tiver rodado em algum PR. O GitHub só
   oferece na lista os checks que já viu.
10. **Aposentar a máquina de dev** no fluxo normal: o `deploy-safe.sh` fica para emergência, e o Docker Desktop só
    abre no plano B.

## Plano B (contingência)

Use quando o Actions, o GHCR ou o SSH do runner estiverem fora, ou quando o deploy pelo Actions falhar de um jeito que
não dá para corrigir na hora.

1. `gh variable delete DEPLOY_AUTO`, para nenhum deploy automático disputar a trava.
2. Da máquina de dev, no checkout principal na `main`:

   ```bash
   infra/ops/merge-train.sh 301 302 && infra/ops/deploy-safe.sh r302
   ```

   O `deploy.sh` constrói local, envia por `docker save | ssh` e usa a mesma trava e o mesmo `post-deploy.sh`. Com a
   VPS presa num deploy morto do Actions, a trava com mais de 90 min é tomada sozinha; antes disso:
   `ssh "$VPS" 'cat /docker/galaxie-sports/.deploy.lock/owner'` diz de quem é, e
   `rm -rf /docker/galaxie-sports/.deploy.lock` libera.
3. Voltando o Actions: `gh variable set DEPLOY_AUTO --body on`.

A credencial temporária do GHCR fica em `/docker/galaxie-sports/.ghcr-<run>` e sai no fim de cada deploy (o token já
expirou com o job). Se sobrar um diretório desses de um job morto, pode apagar.

## Tempos esperados

- **Deploy**: hoje são ~40 min, com build local e envio de ~1 GB pela rede de casa. Pelo Actions, o pull de camadas
  novas na VPS leva poucos minutos, e o roteiro inteiro, ~10 min.
- **Imagens**: um PR que não mexe na entrada de uma imagem só reaproveita essa imagem (ver
  [Imagens reaproveitadas](#imagens-reaproveitadas)).
- **Merge**:
  - Com a fila nativa, os PRs são testados em lote.
  - Com o trem, continua um CI por PR, mas sem a máquina de dev, e o deploy não espera o trem acabar.
