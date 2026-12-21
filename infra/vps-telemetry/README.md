# Staging na VPS "telemetry" (Traefik)

> `$VPS` nos comandos é o alvo SSH da produção, sem IP no repositório: `VPS="$(gh variable get VPS_SSH_TARGET --env producao)"` (`root@<ip>`). Nos workflows o mesmo valor vem do secret `VPS_SSH_TARGET` do ambiente, com a var como reserva (#2226).

Stack em [`compose.yml`](compose.yml), derivada da antiga stack do Portainer (aposentada em 30/10/2026) para uma VPS que
**já tem Traefik v3 em produção** (`network_mode: host`, provider Docker com `exposedByDefault=false`,
entrypoints `web`/`websecure`, certresolver `letsencrypt` por HTTP-01).

| Diferença para a stack do Portainer | Por quê |
|---|---|
| Sem Caddy; labels do Traefik na `api`, no `site`, no `console` e no `s3` | o Traefik da VPS faz TLS e roteamento |
| `/metrics` e `/internal` fora do router da API | mesmo bloqueio que o Caddy fazia |
| Sem `build:`; imagens do GHCR (o deploy baixa as do SHA; `PULL_POLICY=missing` no resto do tempo) | não compilar o monorepo na VPS (2 vCPU compartilhadas) |
| Sub-rede fixa `172.30.50.0/24` e `TRUST_PROXY=172.30.50.1` | o Traefik chega aos contêineres pelo gateway da rede |
| `mem_limit` por serviço (S3 1g, Grafana 512m: com 256m os dois chegam ao limite) | a VPS hospeda outras stacks |
| Serviço `webhooks`: worker de entrega dos webhooks, com a imagem da API e sem porta | entrega das notificações assinadas aos clientes (docs/05 §5.2) |
| App de demonstração em dois serviços da mesma imagem: `site` (público, demo, docs, embed) e `console` (portal do cliente, Builder, Ajustes), com login próprio (convites, papéis, prazo e atividade) | um vazamento no painel não derruba o site nem o portal de quem paga (issue #546; [Site e console](#site-e-console)) |
| Assets públicos: `GET/HEAD` do bucket via Traefik, bucket com leitura anônima só de objetos | logos, bandeiras e fotos na demo e na API |
| Grafana sem rota pública | acesso por túnel SSH |
| Serviço `agents`: imagem do ingestor com `SCHEDULER_PROFILE=agents` (resumo, cenário, Onde Assistir) e teto diário de tokens | IA ligada mesmo com o ingestor parado, com custo previsível |
| Serviço `live`: imagem do ingestor com `SCHEDULER_PROFILE=live` (só o ao vivo: `live-run`, `live-sports`, `live-reconcile`, `events-clock`), duas cópias | o deploy não corta o placar ([Ao vivo](#ao-vivo-serviço-live)) |
| Serviço `maintenance` (Caddy fixo) com routers de prioridade 1 nos hosts da demo e da API (e o do console, 1500, declarado no site) | 503 de manutenção em vez do 404 do Traefik enquanto site, console ou API são recriados |

Domínios (registro A → IP da VPS): `DEMO_DOMAIN` (demo), `API_DOMAIN` (API pública) e `ASSETS_DOMAIN` (assets).
**O DNS precisa resolver antes de subir**, senão o desafio HTTP-01 do Let's Encrypt falha.

## Regras da VPS

- Não tocar nas outras stacks em `/docker/` (nada de editar, parar, `down` ou `pull` nelas).
- Proibido: `docker system prune`, `docker volume prune`, `docker network prune`, mexer no `ufw`, publicar portas.
- Segredos só no `.env` da VPS (`chmod 600`), gerados lá com `openssl rand -hex 32`; nunca impressos.
- Os internos (`FAN_TOKEN_SECRET`, `STREAM_TOKEN_SECRET`, `BETTER_AUTH_SECRET`, `SETTINGS_KEK`, `SITE_SETTINGS_KEK`, `WEBHOOK_SIGNING_SECRET`, `GUARDIAN_CONTACT_KEY`) o deploy gera sozinho
  quando estão vazios ou com o valor de exemplo (`ensure-secrets.sh`); o que já existe nunca muda. O `BETTER_AUTH_SECRET` também
  assina os links dos anexos das sugestões e as referências `u_`/`t_` das issues: gerado no lugar do valor de exemplo,
  isso tudo muda junto com as sessões. `METRICS_TOKEN` só avisa, porque o Prometheus só lê o novo quando o obs sobe de
  novo. Chaves de fornecedor seguem à mão. A `WEBHOOK_SIGNING_SECRET` nova também gera aviso de guardar cópia; perdida, o deploy gera outra e cada cliente rotaciona o segredo do webhook no portal (docs/runbooks/webhooks.md). Linha com `export`, espaços em volta do `=` ou `:` no
  lugar do `=` faz o script parar sem gerar nada.
- **`SETTINGS_KEK` e `SITE_SETTINGS_KEK` nunca podem ser trocadas nem perdidas.** Elas abrem as chaves gravadas em Ajustes → Credenciais
  (api-sports, provedores de IA, Stripe etc.; runbook `docs/runbooks/chaves-no-painel.md`, que chega com o #1089). Quando o deploy
  gera uma nova, a saída avisa: guarde uma cópia fora da VPS (cofre de senhas). Se ela for
  perdida ou apagada, o deploy gera outra; se for trocada à mão por outro valor, vale o novo. Nos dois casos as chaves
  gravadas pelo painel não abrem mais: os serviços voltam às do `.env` e cada chave precisa ser cadastrada de novo no
  painel. Se a última linha da chave estiver vazia ou de exemplo e outra linha tiver valor, o deploy para sem gerar nada. Trocar de propósito só pela rotação do runbook
  (`nova,antiga` e "Recifrar com a chave atual").
- **Uma chave, um ingestor**: com o ingestor da VPS no ar, nenhum outro ambiente roda jobs com a mesma
  `APISPORTS_KEY` (a cota diária é por conta e por API).

## Três projetos

A stack são três projetos do Compose na mesma rede (`galaxie-sports_default`, sub-rede fixa do `TRUST_PROXY`) e com um
`.env` só: `compose.yml` (apps, o único que o deploy automático conhece), `compose.dados.yml` (Postgres, Valkey, S3, backup) e
`compose.obs.yml` (Prometheus, Grafana, node-exporter). `docker compose` sem `-f` fala só com os apps. Rede e volumes são
externos, com o nome de quando era um projeto só. Dia a dia:
[Dados e observabilidade](../../docs/runbooks/stack-dados-e-observabilidade.md). Transição:
[Stack em três projetos](../../docs/runbooks/stack-em-tres-projetos.md).

Por unidade (Borda, Dados, Observabilidade, API, Web, Ao vivo, Processamento): o que roda, o smoke, como voltar uma
versão e quem conversa com quem estão em [UNIDADES.md](UNIDADES.md).

## Imagens

O workflow [`docker.yml`](../../.github/workflows/docker.yml) publica no GHCR `api`, `ingestor`, `demo`, `backup`,
`prometheus` e `grafana`:

- na fila de merge (`merge_group`) com a tag `<sha>` do commit que vai virar a `main`;
- no push para a `main` com `<sha>`, `main` e `staging`.

Imagem cuja entrada não mudou (o hash vai na tag `in-<hash>` e no rótulo `works.galaxie.context-tree`) não é
reconstruída: ganha as tags novas (como a entrada é calculada: `docs/runbooks/deploy-pelo-github.md` › Imagens
reaproveitadas). O `.env` da VPS tem uma tag por imagem (`TAG_API`, `TAG_DEMO`, `TAG_INGESTOR`, `TAG_COMMUNITY`, `TAG_BACKUP`,
`TAG_PROMETHEUS`, `TAG_GRAFANA`): o deploy pelo Actions grava nelas o `in-<hash>` de cada imagem e troca só o que mudou;
à mão, vale o **SHA do commit** em todas. `DEPLOY_SHA` só registra o SHA publicado. Os pacotes são privados: o deploy pelo
Actions faz `docker login` na VPS com o token do próprio job, num `DOCKER_CONFIG` temporário que sai no fim. A VPS não
guarda credencial do GitHub, por isso o `.env` dela fica com `PULL_POLICY=missing`: o `deploy-gh.sh` baixa as imagens
antes do `up`, e nada vem do registry fora do deploy.

**Plano B, sem GHCR**: o `deploy.sh` constrói as imagens na máquina de dev, com os mesmos nomes e tags, e envia com
`docker save … | gzip | ssh root@<vps> 'gunzip | docker load'`.

**`lineup-render`** (navegador headless do perfil `render`, [`infra/lineup-render`](../lineup-render/Dockerfile)): a
imagem oficial do Playwright com o pacote npm já instalado (sem `npx` na partida). A tag é a **versão do Playwright**
(`…-lineup-render:1.65.2`), não o SHA, e o serviço usa `pull_policy: missing`. O `deploy.sh` a constrói **na VPS**
quando a pasta muda (a base tem ~2 GB e a VPS já a tem; vai só a pasta), no fim do deploy, depois do smoke, em até
`LR_BUILD_MIN` minutos (padrão 15) e só se couber no teto. Falha ali não para o deploy: o `WARN` diz se o perfil
`render` segue com a imagem anterior ou se **não sobe** (sem imagem anterior; a VPS não tem credencial do GHCR) e traz
o comando para construir à mão. O `docker.yml` também a publica no GHCR quando a pasta muda, e o deploy pelo Actions
(`deploy-gh.sh`) baixa essa imagem na VPS, no fim do deploy, quando a VPS ainda não tem esta versão da pasta. Com
`LINEUP_RENDER=off` no `.env` (perfil `render` fora de uso), nenhum dos dois traz a imagem (#2700); `LINEUP_RENDER=on` a
traz de volta no próximo deploy. Subir a versão é mudar
juntos o `FROM` do Dockerfile (tag e digest), o `package.json`/`package-lock.json` da pasta, o `playwright-core` do
`services/ai-agents` e a tag no `compose.yml` (o CI confere com `infra/lineup-render/versions.mjs`; o Dependabot ignora
o `playwright-core`). Reconstruir a mesma tag deixa a imagem anterior órfã (`<none>`); não há limpeza automática (e
`docker system prune` é proibido aqui): remova com `docker image rm <id>`. Fallback, sem a imagem própria: no
`compose.yml`, `image: mcr.microsoft.com/playwright:v1.65.2-noble` com `command: ['npx', '-y', 'playwright@1.65.2',
'run-server', '--port', '3000', '--host', '0.0.0.0']` e `working_dir: /home/pwuser`, o resto igual.

## Atualizar (rotina: toda publicação passa por aqui)

O deploy normal roda no GitHub Actions ([`deploy.yml`](../../.github/workflows/deploy.yml) +
[`deploy-gh.sh`](deploy-gh.sh)). Ele sai sozinho quando o CI e as imagens terminam verdes na ponta da `main` (com a
variável `DEPLOY_AUTO=on`) e também pode ser disparado à mão. O roteiro é o mesmo de baixo, com `docker compose pull` do
GHCR no lugar do build local, e com uma diferença: **smoke test com falha também volta para o SHA anterior**, nas mesmas
condições do `up` e do `migrate`. Configuração, transição e plano B:
[docs/runbooks/deploy-pelo-github.md](../../docs/runbooks/deploy-pelo-github.md).

```bash
gh workflow run deploy.yml                          # o commit mais novo da main (espera o CI dele, até 30 min)
gh workflow run deploy.yml -f sha=<sha> -f force=1 -f chave="$(cat <arquivo da chave>)"  # um SHA específico, mesmo já no ar
```

**Plano B**, da máquina de desenvolvimento (constrói, envia, sobe, pós-deploy e smoke test):

```bash
infra/vps-telemetry/deploy.sh
```

Os passos pós-deploy estão em [`post-deploy.sh`](post-deploy.sh), que os dois roteiros rodam na VPS: seed da base
semântica com `--dir /srv/data/knowledge` e o SHA (falha só avisa), nomes, importância, cache de respostas e conta da
IA.

O script confere o CI do commit (padrão `origin/main`) no GitHub (`gh`, execuções do GitHub Actions do SHA: vermelho
ou cancelado para tudo; ainda rodando espera até `CI_WAIT_MIN` minutos, padrão 20). Um SHA antigo ou intermediário
(execução cancelada porque outro commit entrou na fila) pede `SKIP_CI_CHECK=1`, que também é a saída de emergência.
Constrói `api`, `ingestor` e `demo` e, quando a pasta delas mudou, `backup`, `prometheus` e `grafana` (o hash git da
pasta vai no rótulo da imagem; igual ao de uma imagem da VPS, ela só ganha a tag nova). Se já se passaram
`PRELOCK_MAX_MIN` minutos antes de tocar a VPS, para ali: o resto precisa caber no teto do `deploy-safe.sh`
(`DEPLOY_TIMEOUT`, padrão 80 min; o limite padrão é o teto menos 30 min, 50 min com o teto padrão). Com a **trava na VPS** (`.deploy.lock`: um deploy por vez, de qualquer máquina; quem chega com outro
em andamento sai com `FAIL` e o comando para liberar; trava com mais de `LOCK_STALE_MIN` minutos, padrão teto + 10 (90 com o teto padrão), é de
deploy morto e é tomada com `WARN`), envia por `docker save | ssh docker load`, valida e troca `compose.yml` e as tags do
`.env` (o SHA em todas, com backup dos dois), sobe a stack mantendo a escala do ingestor (`PULL_POLICY=missing`) e confere o
`migrate` (saída 0). Se o `up` ou o `migrate` falha, volta `compose.yml` e `.env` anteriores e sobe a stack de novo na
versão anterior só quando é garantidamente o estado de antes: nenhuma migration nova aplicada (contagem de
`drizzle.__drizzle_migrations` igual antes e depois), imagens antigas ainda na VPS e não é redeploy do mesmo SHA. Senão,
ou se a conexão caiu no meio, imprime o rollback manual. Sai com 1 nos dois casos. Depois roda os
passos pós-deploy idempotentes (seed da base semântica, nomes curados de estádios, importância) e limpa o cache de
respostas (falha também derruba o deploy; a partir daqui a versão nova fica no ar e o script imprime como voltar). Depois executa o
**smoke test** (`smoke.mjs`), que confere cada funcionalidade entregue **com dados**, não só o status 200: glossário, cores
e campanha do time, o time numa temporada passada (`?season=2025`), stakes e tags do torcedor, minuto a minuto, resumo da IA, conteúdo relacionado, emissoras, a busca global, o resumo da home Explorar, a
rota do painel de Operação (protegida e sem valor de credencial) e a proteção do login. `FAIL` (código, imagem ou config quebrados) sai com 1; `WARN` (dado incompleto: sync, cota, IA)
aparece no relatório. Serviço por serviço, o deploy termina conferindo a versão no ar (`deploy-verify.sh`; runbook › A versão que cada serviço roda). Para rodar só o smoke test:

```bash
ssh "$VPS" 'cd /docker/galaxie-sports && docker compose exec -T site node -' < infra/vps-telemetry/smoke.mjs
ssh "$VPS" 'cd /docker/galaxie-sports && docker compose exec -T console node -' < infra/vps-telemetry/smoke.mjs
```

### Candidato e troca sem manutenção

O deploy pelo Actions troca só o que mudou, sem página de manutenção (runbook
[Merge e deploy pelo GitHub](../../docs/runbooks/deploy-pelo-github.md) › O deploy pelo Actions). Com a API, o site ou o console na
lista:

1. **Candidato** ([`candidate.sh`](candidate.sh)): depois do pull, do dump e do migrate, a API, o site e o console da versão nova sobem
   ao lado dos que estão no ar (`api-candidate`, `site-candidate` e `console-candidate`, perfil `candidate` do compose: mesmo env e limites, **sem
   router no Traefik**, a API com o prefixo `gs-candidate:` no Valkey para cache, rate limit, uso e relay do SSE não se
   misturarem com os da versão no ar, e com `USAGE_PERSIST=off`: o uso do smoke não vai para `api.usage_daily`). O smoke roda em cada candidato web (site e console, cada um no papel dele) com `SMOKE_PHASE=candidate`. `FAIL` = sem
   troca: a versão anterior segue no ar e o deploy sai com 1 (com migration aplicada, ele avisa e mostra o dump).
2. **Troca da API, dos webhooks, do site e do console sem página de manutenção** ([`rolling-swap.sh`](rolling-swap.sh)): o contêiner novo sobe ao
   lado do antigo (`--scale 2 --no-recreate`), o antigo só para com o novo healthy (o Traefik só balanceia contêiner
   healthy), e o `gsports-retry` (ligado em `EDGE_MIDDLEWARES`, [infra/traefik](../traefik/README.md)) manda a conexão
   recusada pelo antigo no SIGTERM para o novo. O CI testa com o Traefik de verdade e tráfego a cada 50 ms (zero
   respostas fora de 200) e com uma versão que nunca fica healthy (a troca recusa e a anterior segue). O smoke de depois
   do pós-deploy continua valendo. O `worker` da fila troca do mesmo jeito, logo depois do ingestor: o antigo **drena**
   antes de sair (`docker stop -t 75`, com o `/health` acompanhado até dizer `idle`), e o novo retoma a tarefa devolvida
   do checkpoint ([tarefas › O worker](../../docs/runbooks/tarefas.md#o-worker)).
3. O deploy guarda só a cópia anterior do `.env` e de cada compose. Das cópias apagadas ficam as tags, sem segredo, em
   `.tags.bak-*` (as 50 mais novas, [`prune-backups.sh`](prune-backups.sh), #2300).

A troca sem erro nenhum na borda depende de `EDGE_MIDDLEWARES` ter o `gsports-retry` ([infra/traefik](../traefik/README.md)).
No log do Actions: `candidato healthy`, o resultado do smoke do candidato e `ok  <serviço> trocado sem manutenção`. Um SHA
antigo, sem os candidatos no compose, publica sem eles, com `WARN`. Candidato esquecido no ar (job morto no meio):
`docker compose --profile candidate rm -sf api-candidate site-candidate console-candidate`.

Os pacotes leem `config/` e `data/knowledge` a partir de si mesmos e **silenciam** quando não acham (lista vazia), então
um diretório fora da imagem não dá erro, só some a funcionalidade. Por isso as imagens levam `config/` inteiro (e a API a
base semântica), com `RULES_CONFIG_DIR`, `WTW_CONFIG_DIR`, `GEO_CONFIG_DIR`, `KNOWLEDGE_DIR` e `MEDIA_DENYLIST_PATH`, e o
CI confere os caminhos dentro das imagens de `api` e `ingestor` em todo PR.

## Página de manutenção

O deploy troca sem esta página. Ela cobre o que sobra: quando um reinício (ou o plano B, `deploy.sh`) deixa o `site`, o `console` ou
a `api` sem contêiner healthy, o Traefik fica alguns segundos sem backend para o router delas e responderia **404** numa
página válida; e serve de ferramenta para a manutenção do banco (abaixo). O serviço `maintenance` cobre esse intervalo sem tocar na stack do
Traefik, só com labels da nossa stack:

- **Routers de prioridade 1** (`gsports-demo-maintenance` e `gsports-api-maintenance`) com as mesmas regras de host dos
  routers do site e da API (a da API também sem `/metrics` e `/internal`), `websecure` e o certresolver `letsencrypt`.
  O console tem o dele, `gsports-console-maintenance` (prioridade 1500, entre o site, 1000, e o console, 2000, com os
  prefixos do console), declarado nos rótulos do `site` e apontando para o serviço `gsports-maintenance-site`: com o
  console fora, os caminhos dele recebem a página, não o 404 do site.
  A prioridade padrão do Traefik é o tamanho da regra, então o router de verdade sempre ganha; o de manutenção só
  responde quando o outro some: contêiner parado, recriado ou ainda sem healthcheck `healthy` (o provider Docker do
  Traefik ignora contêiner `starting`/`unhealthy`).
- **Hosts da demo**: `503` com `Retry-After: 30` e `Cache-Control: no-store`, página HTML no tema escuro da demo (pt-BR
  com uma linha em inglês e outra em espanhol), sem nenhum recurso externo. Ela pergunta pela mesma URL a cada 10 s e
  recarrega quando a resposta deixa de ser 503 (sem JavaScript, `meta refresh` de 20 s). O link da página de status
  está escondido até a URL ser decidida (TODO no HTML).
- **Host da API**: `503` em `application/problem+json`, no formato dos erros da API, com `Retry-After: 30`:
  `{"type":"https://docs.galaxiesports.com/errors/maintenance","title":"Em manutenção","status":503,"code":"MAINTENANCE",…,"retry_after":30}`.
- Qualquer caminho e qualquer método, inclusive `/health`, recebem o 503: monitores externos enxergam a manutenção.

**Não é recriado pelos deploys.** Imagem upstream fixa (`caddy:2.11.7-alpine`, `pull_policy: missing`), sem
tag de deploy, e a config inteira (Caddyfile, HTML e JSON) inline no `compose.yml` (`configs:` com `content:`, porque a
VPS só recebe esse arquivo). O hash do serviço não muda de um deploy para o outro, então os deploys deixam o contêiner
como está, e ele segue respondendo enquanto site, console e API sobem. O
`deploy.sh` só baixa a imagem antes de trocar o `compose.yml`, se ela ainda não estiver na VPS.

**Editou a página, o JSON ou o Caddyfile?** O compose não recria um serviço quando só muda o conteúdo de uma config
inline. Atualize o rótulo `works.galaxie.maintenance-rev` do serviço; o CI confere que ele bate com o conteúdo e, se
não bate, diz o valor certo:

```bash
docker compose -f infra/vps-telemetry/compose.yml --env-file infra/vps-telemetry/env.example config --format json \
  | node infra/vps-telemetry/maintenance-rev.mjs
```

Com o rótulo novo, o próximo deploy recria só o `maintenance` (cerca de 1 s, normalmente com site, console e API no ar).

**Conferir.** O smoke test confere, pela rede da stack, que o contêiner está no ar e responde os dois 503
(`http://maintenance:8080` e `:8081`). Os routers do Traefik se conferem de fora, numa janela combinada:

```bash
ssh "$VPS" 'cd /docker/galaxie-sports && docker compose stop site'
curl -sS -D - -o /dev/null https://$DEMO_DOMAIN/competicoes/brasileirao-serie-a   # 503, Retry-After: 30, text/html
ssh "$VPS" 'cd /docker/galaxie-sports && docker compose start site'
curl -sS -o /dev/null -w '%{http_code}\n' https://$DEMO_DOMAIN/                     # de volta: 307 → /login
```

**Forçar a manutenção** (upgrade do Postgres, restauração do banco): [`maintenance.sh`](maintenance.sh), que grava
`MAINTENANCE_PRIORITY` no `.env` e recria só esse serviço (os routers passam a ganhar dos de verdade nos dois hosts):

```bash
ssh "$VPS" 'cd /docker/galaxie-sports && bash -s -- up' < infra/vps-telemetry/maintenance.sh
ssh "$VPS" 'cd /docker/galaxie-sports && bash -s -- down' < infra/vps-telemetry/maintenance.sh
```

Enquanto forçada, ninguém
alcança a demo nem a API pelo Traefik (nem admin), um deploy mantém a manutenção (o valor fica no `.env`) e o smoke
test continua passando, porque fala com os contêineres pela rede interna. Alternativa pontual, para um serviço só:
`docker compose stop site` (ou `console`, ou `api`) também cai na página, até o `start`.

## Site e console

A imagem da demo roda em dois serviços (issue #546), para um vazamento de memória no painel não derrubar o site e o
portal de quem paga. `APP_ROLE` diz ao processo qual é o papel dele; sem a variável (`next dev`, imagem antiga) ele
atende tudo, como antes. A tabela das rotas fica em
[`apps/demo/src/lib/app-role.ts`](../../apps/demo/src/lib/app-role.ts), com teste que exige uma entrada para cada pasta
de `app/`:

| Serviço | Atende | Responde 404 a | Na partida | `mem_limit` |
| --- | --- | --- | --- | --- |
| `site` | público, demo (explorador), `/docs`, `/example`, `/embed.js`, `/e/*`, `/r/*` (registry), `/api/related`, `/api/internal/revalidate` | `/client` (com o Builder), `/settings`, `/api/client`, `/api/settings` | banco do login, seguidor do change feed | 512m (heap 320) |
| `console` | `/client`, `/client/builder`, `/settings`, `/api/client`, `/api/settings` | o resto | banco do login (sem o change feed: o cache do explorador é do site) | 512m (heap 288) |
| os dois | `/login`, `/api/auth`, `/api/version` (com `service: site\|console`), `/api/galaxie` (o proxy da API; a pré-visualização do Builder usa), `/api/activity`, `/robots.txt` (healthcheck da imagem), ícones, `/_next` | | | |

**Traefik, no mesmo host.** `gsports-console` casa `Host(DEMO_DOMAIN) && PathRegexp(^/(ajustes|api/ajustes|api/cliente|cliente)(/|$))`
com prioridade 2000; `gsports-site` casa o host inteiro com 1000; `gsports-console-maintenance` (1500, nos rótulos do
site) manda os prefixos do console para a página de manutenção quando ele sai do ar; `gsports-demo-maintenance` (1)
cobre o resto. O login e a API do auth ficam no site: sem o console, ninguém perde o login da demo. A sessão do Better
Auth é um cookie do host, então vale nos dois (entrar pelo `/login`, abrir o `/client` e voltar ao explorador sem
logar de novo). Os arquivos do build (`/_next/static`) também vêm do site: é a mesma imagem, e o deploy troca os dois no
mesmo grupo (só nos segundos entre a troca de um e a do outro a página do console pede ao site um arquivo de outro build).

**Métricas.** Cada processo expõe `/metrics` na porta 9464 da rede interna (`DEMO_METRICS_PORT`, Bearer `METRICS_TOKEN`):
`build_info{service="site"|"console"}`, memória (RSS e heap) e o início do processo. O Prometheus raspa `site:9464` e
`console:9464` no job `galaxie-services` (entra no ar com o próximo deploy de obs) e o painel de SLOs mostra a versão e a
memória por serviço.

**A primeira troca** (a demo vira site e console) é um deploy normal: o plano diz `site: troca (novo)`,
`console: troca (novo)` e `demo: sai`; os dois sobem lado a lado com a demo (o router do site, 1000, já ganha do da demo,
que não tem prioridade e fica com a do tamanho da regra), e a demo só sai (`rolling-swap.sh --retire`) com os dois
healthy. Se a troca deles falhar, a demo nunca saiu; se o smoke ou a conferência reprovarem depois, a volta sobe a demo de
novo e só então tira os dois. Voltar para um SHA de antes da divisão faz o caminho inverso. Conferir de fora:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://$DEMO_DOMAIN/cliente        # 307 → /login (console)
curl -sS https://$DEMO_DOMAIN/api/version                                     # "service":"site"
ssh "$VPS" 'cd /docker/galaxie-sports && docker compose stop console'
curl -sS -o /dev/null -w '%{http_code}\n' https://$DEMO_DOMAIN/cliente        # 503 (manutenção)
curl -sS -o /dev/null -w '%{http_code}\n' https://$DEMO_DOMAIN/sobre          # 200: o site segue
ssh "$VPS" 'cd /docker/galaxie-sports && docker compose start console'
```

## Painel de Operação (flags sem editar o `.env`)

Ajustes → Operação, na demo (só admin), mostra e altera as flags da operação: agenda dos jobs, ao vivo
(`LIVE_FEATURED` e afins), IA e orçamento, Onde Assistir, conteúdo relacionado e planos da api-sports. O `.env` vira o
**padrão de fábrica**: o painel grava em `ops.runtime_setting` (com histórico em `ops.runtime_setting_log`) e vale a
precedência **banco > env > padrão do código** (registro em `packages/runtime-config`).

- Os schedulers (`ingestor`, `live` e `agents`) releem a cada 30 s (`SCHEDULER_REFRESH_SECONDS`): reprogramam as agendas
  mudadas e entregam o env efetivo a cada job, que lê os valores no começo da execução. O ao vivo relê `LIVE_*` a cada
  minuto. Nada disso reinicia contêiner; só `LIVE_POLL_INTERVAL_SECONDS` (lido pela API) espera a API reiniciar.
- Cada contêiner relata o próprio env em `ops.runtime_env` (segredos só como "configurado"), que também é o sinal de
  vida mostrado no painel. "Rodar agora" entra em `ops.job_request` e o scheduler do perfil executa.
- Para voltar tudo ao `.env`: "Voltar ao padrão" em cada flag, ou `delete from ops.runtime_setting;` no banco.

## Ao vivo (serviço `live`)

O placar ao vivo roda num serviço próprio (#535), com a imagem do ingestor e o scheduler no perfil `live`
(`SCHEDULER_PROFILE=live`): só `live-run`, `live-sports`, `live-reconcile` e `events-clock`. O `ingestor` sobe com
`SCHEDULER_LIVE=external` e não roda mais nenhum deles. Assim, um deploy que não muda a imagem do ingestor (`TAG_INGESTOR`)
não toca no `live`, e recriar o ingestor não corta o placar.

- **Duas cópias sempre** (#537, `deploy.replicas: ${LIVE_REPLICAS:-2}`; o Compose v2 sobe as cópias sem swarm): uma é a
  líder e chama a api-sports; a outra é a reserva e assume em ~1 s se a líder cair. Um serviço só (não `live-a`/`live-b`):
  o healthcheck é por contêiner, os logs saem com o número da cópia, o Prometheus acha as duas pelo DNS e a troca só
  precisa saber o número de cópias.
- **`live-run` sempre no ar**: no perfil `live` ele roda com `--continuo` e `LIVE_LEADER=on` (líder e reserva pela trava
  `live:leader`, [services/ingestor › Ao vivo](../../services/ingestor/README.md#ao-vivo-líder-e-reserva)) e sem a trava
  por job do scheduler: a liderança é a trava. Saiu (erro, SIGTERM, queda do banco), o scheduler sobe de novo em 1 s
  (atraso que dobra a cada saída rápida, até 60 s). `SCHEDULE_LIVE_RUN=off` desliga; outro cron não muda nada.
- **`live-sports`, `live-reconcile` e `events-clock`** seguem no cron, com a trava por job: um por vez em todo o banco.
- **Banco**: `DATABASE_URL` é o `DB_URL_LIVE` (papel `galaxie_live`) e os processos usam o
  perfil de tempos `live` (30 s de consulta, 10 s de trava). Antes de pôr o `DB_URL_LIVE` no `.env`, os papéis têm de
  estar ligados (`DB_ROLES=on`, [Papéis do banco](#papéis-do-banco)).
- **Memória**: 448m por cópia ([Memória dos jobs](#memória-dos-jobs)).
- **Encerramento**: no SIGTERM a líder fecha o tick, publica o estado e solta a trava. O tick mais longo nessa hora é a
  chamada no ar (`APISPORTS_LIVE_TIMEOUT_MS`, 30 s) mais a gravação numa transação (perfil `live`: 30 s de consulta):
  com o encerramento pedido, o tick não abre as chamadas de detalhe (confirmação do final e destaque; até 6 × 30 s), que
  a próxima líder faz. Por isso o scheduler espera 70 s (`SCHEDULER_STOP_WAIT_SECONDS`: 30 + 30 e o estado) e o
  `stop_grace_period` é 75 s. Enquanto a líder não solta a trava, a reserva espera: o normal é o tick acabar em 1 a 3 s,
  e os 70 s só valem com a fonte e o banco no limite ao mesmo tempo.
- **Escala 0 do ingestor** (a ingestão rodando em outro ambiente com a mesma chave): o deploy deixa o `live` como está e,
  quando sobe o projeto inteiro, também em 0.

Onde ver:

- **Painel**: Ajustes → Operação › Agendadores e serviços mostra o `Ao vivo` (último sinal, a cópia líder e desde quando,
  e o último tick); a aba Agenda tem os três jobs no grupo `Ao vivo`.
- **Métricas**: `/metrics` e `/version` na 9464 de cada cópia (o Prometheus acha as cópias pelo DNS do Docker,
  `service="live"`); o alerta `SchedulerHeartbeatStale` vale para o `live` como para os outros schedulers.
- **Quem é a líder**: a consulta de [services/ingestor › Ao vivo](../../services/ingestor/README.md#ao-vivo-líder-e-reserva)
  (`application_name` `galaxie-live-leader:<contêiner>`), ou `docker compose logs live | grep liderança`.

**Deploy**: o `live` entra no plano como os outros (imagem do ingestor; só troca quando ela ou a configuração dele muda) e
o `deploy-gh.sh` o troca **antes** de ingestor e agents, cópia a cópia ([`rolling-swap.sh`](rolling-swap.sh)). Para cada
cópia antiga, a líder primeiro: sobe uma nova, espera ela ficar healthy, para a antiga e espera outra cópia pegar a
liderança antes de seguir. Nunca fica com menos de duas cópias healthy, e o ao vivo só para o tempo de a reserva pegar a
trava (~1 s depois de a líder soltar). Os três voltam juntos se um deles falhar (mesma `TAG_INGESTOR`). O log do deploy diz
`live: 2 cópia(s); líder <contêiner> (troca primeiro)` e `liderança passou de <antiga> para <nova> em N s`. Runbook
(quem é a líder, forçar a troca, uma cópia no dev): [Ao vivo: líder e reserva](../../docs/runbooks/ao-vivo-lider-e-reserva.md).

**Primeira subida** (a versão anterior roda o ao vivo dentro do ingestor): o `live` sobe e, até o ingestor ser recriado com
`SCHEDULER_LIVE=external`, os dois acompanham os jogos (o `live-run` antigo não conhece a eleição). São alguns segundos com o
dobro de chamadas, sem perda. Confira depois: `docker compose ps live`, a líder na consulta acima e, no painel, o `Ao vivo`
no ar.

**Voltar para uma versão sem o serviço**: o deploy de um SHA anterior sobe o ingestor com o ao vivo dentro e, depois
dele, remove as cópias do `live`. Apague o relato dele para o painel e o `SchedulerHeartbeatStale` não o mostrarem fora do ar:
`delete from ops.runtime_env where service = 'live';`. No dev (NAS) o ao vivo continua no ingestor (`SCHEDULER_LIVE`
padrão `internal`); para provar o perfil à mão: `SCHEDULER_PROFILE=live pnpm --filter @galaxie/ingestor scheduler`.

## Deploy (primeira vez)

VPS nova do zero (SSH, Docker, firewall, Traefik e a ordem de restauração do banco): [docs/runbooks/bootstrap-vps.md](../../docs/runbooks/bootstrap-vps.md).

```bash
mkdir -p /docker/galaxie-sports && cd /docker/galaxie-sports
# compose.yml deste diretório, no commit mergeado; .env a partir de env.example (chmod 600)
docker network inspect $(docker network ls -q) --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}}'  # 172.30.50.0/24 livre?
bash ensure-secrets.sh .env   # ensure-secrets.sh do repositório: gera os segredos internos vazios (a API não sobe sem STREAM_TOKEN_SECRET)
docker compose pull
docker compose up -d
docker compose ps        # migrate e s3-init: Exited (0); demais: Up/healthy
```

### Dados iniciais (sem gastar cota de novo)

O banco local já tem o bootstrap (raw + core). Em vez de refazer as chamadas:

1. **Banco**: `pg_dump -Fc` do Postgres local → copiar para a VPS → com a stack no ar mas **ingestor parado**
   (`docker compose stop ingestor`), `pg_restore --clean --if-exists --no-owner` dentro do contêiner `postgres`.
2. **Assets**: sincronizar o bucket local com o da VPS (`aws s3 sync` por túnel SSH até o `s3` da stack).
3. Subir o ingestor de novo (`docker compose start ingestor`) e **parar qualquer ingestor local**.

### Tenant da demo

```bash
docker compose exec api node dist/cli/tenant-create.js --slug demo --name Demo --plan enterprise --daily-quota none --label demo-vps
# copiar a chave exibida para GALAXIE_DEMO_KEY no .env (sem colar em chat/log) e recriar só o app web:
docker compose up -d site console
```

### Login da demo

O acesso é controlado pelo próprio app (Better Auth, tabelas no schema `demo_auth` do mesmo Postgres):

- `BETTER_AUTH_SECRET`: `openssl rand -hex 32`, gerado na VPS.
- Login sem senha: a pessoa informa o e-mail em `/login` e digita o código de 6 dígitos que chega por
  e-mail (vale 10 min, até 5 tentativas; novo pedido só depois de 1 min). E-mail sem convite recebe a
  mesma resposta, sem código. A sessão dura 30 dias e se renova com o uso.
- `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_NAME`: na primeira subida, sem nenhum admin, o app cria esse usuário e
  manda o convite (link para a tela de login).
- `SMTP_*`: remetente dos convites e dos códigos de acesso. Sem SMTP, o convite fica criado e o painel
  (`/settings/users`) mostra o link para o admin copiar, mas ninguém consegue entrar: em produção o
  código nunca vai para o log (em desenvolvimento, sim).
- Convidados têm prazo de acesso; depois dele o login é bloqueado. Admin não expira.

## Verificação (de fora da VPS)

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://$API_DOMAIN/health        # 200, certificado válido (sem -k)
curl -sS -o /dev/null -w '%{http_code}\n' https://$API_DOMAIN/metrics       # 404
curl -sS -o /dev/null -w '%{http_code}\n' https://$API_DOMAIN/internal/x    # 404
curl -sS -o /dev/null -w '%{http_code}\n' https://$DEMO_DOMAIN/             # 307 → /login (sem sessão)
curl -sS -o /dev/null -w '%{http_code}\n' https://$ASSETS_DOMAIN/$S3_BUCKET/api-sports/flags/br.svg   # 200
curl -sS -o /dev/null -w '%{http_code}\n' https://$ASSETS_DOMAIN/$S3_BUCKET/                          # 403/404 (sem listagem)
```

- Backup inicial: `docker compose -f compose.dados.yml exec backup ls -la /backups`.
- Grafana: `ssh -L 3000:<IP do contêiner grafana>:3000 root@<vps>` e abrir `http://localhost:3000`.
- As outras stacks continuam respondendo como antes.

## Reverso

- Parar e remover: `cd /docker/galaxie-sports && docker compose down` (**sem `-v`**: os dados ficam).
- Apagar os dados (Postgres, S3, backups) só com pedido explícito: `docker compose down -v`.
- Remover os registros DNS. Nada disto toca nas outras stacks.

## Logs, o token do SSE (`?token=`) e a chave obsoleta (`?key=`)

O `EventSource` não manda header. Desde 28/10/2026 o navegador abre o `/v1/stream` com um token de 5 minutos
(`?token=`), que o backend do cliente pede em `POST /v1/stream/token` (docs/05 §5.1). A chave em `?key=` ainda é
aceita até 27/12/2026, com os headers `Deprecation` e `Sunset` e um aviso por tenant por dia no log da API
(`sse.query_key_deprecated`: `docker compose logs api | grep query_key_deprecated` mostra quem falta trocar). Defina
`STREAM_TOKEN_SECRET` (`openssl rand -hex 32`) no `.env` para o token valer entre instâncias e sobreviver a um deploy;
sem ele a API não sobe em produção (#2019). O deploy gera o valor quando falta (`ensure-secrets.sh`). Na VPS a borda é o Traefik (v3; não há Caddy aqui), versionado em
[`infra/traefik`](../traefik/README.md), e a API redige `?key=` e `?token=` nos próprios logs. Na verificação de
2026-10-25 houve 0 ocorrências de `key=` em 7 dias de logs do Traefik e da API, que até ali rodava sem access log.

O access log do Traefik ([`infra/traefik/compose.yml`](../traefik/compose.yml), aplicado à mão com o OK do Wagner)
descarta o `RequestPath`, que leva a query (chave ou token), e os headers:

```text
--accesslog=true --accesslog.format=json --accesslog.fields.defaultmode=keep
--accesslog.fields.names.RequestPath=drop --accesslog.fields.headers.defaultmode=drop
```

Para manter o caminho no log, as alternativas são exigir a chave só no header `x-galaxie-key` no SSE ou reescrever a
URL num middleware antes do log.

## Papéis do banco

O `POSTGRES_USER` é o dono do banco. É o superusuário que a imagem do Postgres cria, e só o `migrate` deveria usá-lo.
Cada serviço entra com um papel próprio, sem superusuário e sem DDL, com GRANT por schema. A matriz e o levantamento do
que cada serviço lê e escreve estão em `packages/db/src/roles.ts` e no
[runbook dos papéis](../../docs/runbooks/papeis-do-banco.md). O migrate também aplica um `CONNECTION LIMIT` a cada papel
(`ROLE_CONNECTION_LIMITS`).

| papel | lê | escreve |
| --- | --- | --- |
| `galaxie_api` | todos os schemas da aplicação e `demo_auth.cache_feed_cursor` (o `/metrics`) | `api`, `enrich`, `ops` |
| `galaxie_demo` | todos, menos `raw` | `ops`, `semantic`, `enrich`, `api`, `core.asset`, `core.participant` e `core.competition` (escudo enviado em Ajustes → Escudos); é dono do `demo_auth` |
| `galaxie_ingestor` | todos | `raw`, `core`, `ops`, `semantic`, `enrich`, `multisport`, `equestrian` |
| `galaxie_agents` | todos | `enrich`, `semantic`, `ops`, `core.asset` e `api.tenant_channel_list` |
| `galaxie_live` | `core`, `ops`, `raw`, `semantic` | `core`, `raw.api_response` e, em `ops`, só `change_feed`, `job_run`, `sync_cursor` e as tabelas da cota |
| `galaxie_backup` | tudo (`pg_read_all_data`) | `ops.job_run`; tem `CREATEDB` para o banco do ensaio |

- **Como o `migrate` aplica:** com `DB_ROLES=on`, a cada deploy ele cria os papéis que faltam, revoga e concede a matriz
  inteira numa transação e grava os default privileges. Assim, tabela nova já sai com o GRANT. Também dá LOGIN a
  cada papel com a senha da URL do serviço.
- **Quem continua com o dono:** a sincronização NAS → produção (`infra/ops/sync`, usa `session_replication_role`) e a
  restauração real.

### Troca sem downtime (precisa do OK do Wagner)

Um serviço por vez. Cada passo é um `up -d` de um serviço só, e o resto continua no ar.

1. **Backup e senhas.** Antes de tudo, `cp .env .env.bak-pre-papeis`. Depois gere uma senha por papel:
   `for s in API DEMO INGESTOR AGENTS LIVE BACKUP; do echo "$s $(openssl rand -hex 32)"; done`.
2. **Papéis e URLs, sem trocar ninguém.** No `.env`, ponha `DB_ROLES=on` e as seis `DB_URL_<SERVIÇO>` de uma vez (formato em
   `env.example`; faltando uma, o compose não sobe, #2230) e rode: `docker compose run --rm --no-deps migrate </dev/null`.
   - O log tem de dizer `Papéis do banco aplicados: galaxie_api, …`. O `migrate` também dá o LOGIN a cada papel.
   - Nenhum serviço muda até ser recriado. Não publique um deploy no meio da troca: ele recriaria os que faltam.
   - Na mesma execução, o `demo_auth` e as tabelas dele passam a ser do `galaxie_demo`. A demo, ainda com o dono,
     continua funcionando (o superusuário pode tudo).
3. **Agents primeiro, o serviço de menor impacto:** `docker compose up -d --no-deps agents`. Acompanhe
   `docker compose logs -f agents` por um ciclo de jobs (10 min).
   - Erro `permission denied for …` (código 42501): volte (passo 7) e anote a tabela, que falta na matriz.
4. **Ingestor e live, depois a API e por último a demo**, com `docker compose up -d --no-deps` e os serviços de cada vez:
   `ingestor worker`, `live`, `api webhooks` e `site console`. Nomeie só os que estavam no ar: o `up -d` sobe também o
   serviço nomeado que estava parado.
   - Ingestor: espere um `live-run` e o `normalize`.
   - API: rode `curl -s https://api.sports.galaxie.works/health/db` e confira o `/metrics` pelo Prometheus.
   - Demo: entre no painel, aprove um item na revisão e confira Ajustes → Sistema. Na subida, a demo roda as migrações
     do Better Auth no `demo_auth`, como dona.
5. **Backup.** `docker compose -f compose.dados.yml up -d --no-deps backup`. Para
   conferir, rode `docker compose -f compose.dados.yml exec backup sh -c '. /usr/local/lib/galaxie-backup/lib.sh; psql -Atc "select current_user"'`
   (tem de dar `galaxie_backup`), depois `docker compose -f compose.dados.yml exec backup backup.sh` e
   `docker compose -f compose.dados.yml exec backup restore-drill.sh`.
6. **Smoke.** `docker compose exec -T site node - < smoke.mjs` e o mesmo no `console` (ou o próximo deploy).
7. **Reverso, a qualquer momento.** Ponha na `DB_URL_<SERVIÇO>` a URL anterior (na primeira troca, a do dono) e rode `docker compose up -d --no-deps <serviço>`.
   As seis são obrigatórias: sem uma delas o compose não sobe (#2230). `DB_ROLES=off` só para de reaplicar; os papéis continuam no banco, inofensivos sem as URLs.

### Depois de restaurar um dump

O dump vai sem GRANTs (`--no-privileges`). Depois de `restore.sh --yes`, rode `docker compose run --rm migrate` para
os papéis voltarem a valer.

A restauração real precisa do dono:
`docker compose -f compose.dados.yml exec -e DB_URL_BACKUP="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@postgres:5432/$POSTGRES_DB" backup restore.sh --yes <dump>`.
Com as variáveis do `.env` carregadas no shell: `set -a; . ./.env; set +a`.

## Backups, ensaio e alertas

**Desenho novo desde 17/11/2026** ([docs/16 · Implantação](../../docs/16-implantacao.md), épico #1304): o Postgres
desta stack tem uma réplica física em streaming no NAS (stack `nas-replica`), e o dump diário e o de pré-deploy nascem
lá, a partir da réplica; na VPS fica o dump semanal, e o deploy, com `DUMP_MODE=nas`, confere o recibo
`.nas_last_dump` em vez de rodar `pg_dump`. Até a execução (#1312), o fluxo de baixo segue como transição; o que ele
diz do dump diário e do dump antes do migrate na VPS é o **histórico (até 11/2026)**, e vale de novo com
`DUMP_MODE=vps`.

Política (RPO 24 h, RTO 2 h; camadas do desenho novo e o histórico de 3 dumps na VPS e 7 diários + 4 semanais + 6
mensais no NAS), a cópia do NAS (stack `galaxie-sports-backup-nas`) e o ensaio mensal de restauração:
[docs/runbooks/exercicio-dr.md](../../docs/runbooks/exercicio-dr.md). Na VPS:

- `docker compose -f compose.dados.yml exec backup backup-check.sh`: verificação avulsa (último dump e, com `BACKUP_NAS_RECEIPT=true`, o
  padrão, o recibo `.nas_last_pull` que o NAS deixa depois de copiar e conferir; com `BACKUP_DUMP_SOURCE=nas`, o recibo
  `.nas_last_dump` do dump feito na réplica do NAS vale como prova e vira o job `nas-dump` em `ops.job_run`).
- `docker compose -f compose.dados.yml exec backup restore-drill.sh`: ensaio avulso. Restaura num banco `galaxie_sports_drill_<data>`, nunca
  no de produção, e precisa de 2x o tamanho do banco livre no disco.
- Resultado dos dois em `ops.job_run` (jobs `backup-check` e `pg-restore-drill`) e nas métricas `galaxie_job_*`.
- O serviço `node-exporter` mede o disco onde o Docker guarda os volumes (alerta acima de 85%). Ele monta o volume
  `promdata` só para leitura, sem bind mount do host nem porta publicada.
- **Dump antes do migrate** (com `DUMP_MODE=vps`; histórico até 11/2026, com `DUMP_MODE=nas` quem faz o dump é o
  NAS): quando o journal do SHA novo tem mais migrations que o banco, o deploy (`deploy-gh.sh` e
  `deploy.sh`) roda `pre-migrate-dump.sh` antes de trocar o compose. O dump sai de um contêiner avulso do serviço
  `backup` para o volume dele, em `/backups/pre-migrate/<db>_pre-migrate_<data>_<antigo>-<novo>.dump` (fora da
  rotação dos diários), com o `.sha256` ao lado, conferido com `pg_restore --list`, guardando os 3 mais novos
  (`PRE_MIGRATE_KEEP`). Com `BACKUP_AGE_RECIPIENTS`, sai cifrado como os diários (`.dump.age`, conferido com a chave
  do ensaio) e nada em claro fica no volume; sem ela, o deploy para (`BACKUP_REQUIRE_AGE`). Sem espaço (menos da metade do tamanho do banco livre) ou com o `pg_dump` falhando, o deploy
  para sem ter tocado em nada; `SKIP_PRE_MIGRATE_DUMP=1` publica sem ele. Migration nova não tem rollback automático:
  voltar é parar API e ingestor, `docker compose -f compose.dados.yml exec backup restore.sh --yes pre-migrate/<arquivo>` (o deploy que
  falhou imprime o comando) e subir a versão anterior.
- **Dump fora da VPS (`DUMP_MODE=nas`):** com a réplica no NAS ([docs/runbooks/replica-no-nas.md](../../docs/runbooks/replica-no-nas.md)),
  a variável do repositório `DUMP_MODE=nas` troca o `pre-migrate-dump.sh` pelo `nas-dump-check.sh`: a prova é o recibo
  `.nas_last_dump` que o `dump.sh` da stack `nas-replica` deixa no volume `backups` (até `NAS_DUMP_MAX_AGE_MIN` min,
  padrão 120, e tamanho plausível) ou um dump local com a mesma idade; sem prova, o deploy deixa o pedido de dump na VPS
  (`.nas_dump_request`) e espera o NAS atender (até `NAS_DUMP_WAIT_MIN`, padrão 30); sem recibo no prazo, para antes de
  tocar no banco e diz o que conferir. O serviço `replica-proxy` do `compose.dados.yml` publica o Postgres em `127.0.0.1:5432`
  da VPS para o túnel do NAS; `preparar-replica.sh` prepara o resto (papel `replicador`, `pg_hba`, retenção de WAL,
  chaves). No `.env`, `BACKUP_DUMP_SOURCE=nas` faz o verificador aceitar o recibo como prova e `BACKUP_DAYS=0` deixa o
  dump da VPS semanal.
- O dump de partida do serviço `backup` (`BACKUP_ON_START`) espera o `migrate` terminar: o `pg_dump` segura as
  tabelas e o `migrate`, com `lock_timeout` curto, desistiria. E só roda quando o último dump bem-sucedido tem mais de
  `BACKUP_ON_START_MIN_AGE_H` horas (padrão 20; `BACKUP_ON_START=always` faz sempre). Todo deploy recria o `backup`
  (a imagem leva a tag do deploy), e o dump completo, com o COPY de `raw.api_response` (25 a 35 s), rodava junto com
  o pós-deploy e o smoke: em 29/10 o perfil de jogador do smoke passou dos 10 s do `statement_timeout` e o deploy do
  #415 voltou. Vários deploys no mesmo dia também giravam os 7 diários.

## Freios: banco, Valkey e processos Node

Uma consulta presa, o Valkey cheio ou um job vazando memória não podem derrubar a API e o ao vivo.

### Tempos limite

| Onde | Tempo | Por quê |
| --- | --- | --- |
| Pool da API (`profile: 'api'`) | `statement_timeout` 10 s, `lock_timeout` 3 s, `idle_in_transaction_session_timeout` 15 s | Abaixo do timeout de 30 s da requisição: a consulta presa solta a conexão e o pool de 10 não fica todo esperando trava. |
| Pools da demo | Builder e change feed como a API; login/painel com `statement_timeout` 30 s | O painel de Operação agrega `ops.job_run` e `ops.llm_usage` (página de admin, fora do caminho da API). |
| Ao vivo (`profile: 'live'`, para o serviço `live`) | 30 s, 10 s, 30 s | O tick não pode ficar preso numa consulta; a espera por trava cobre o advisory lock do upsert, que um `normalize` em lote segura por alguns segundos. Os CLIs do ao vivo seguem no perfil `job` até o serviço existir. |
| Jobs e CLIs (`profile: 'job'`, o padrão) | 10 min, 60 s, 10 min | Normalização e sync têm consultas de minutos; o teto pega só o que travou, bem abaixo do tempo limite dos jobs (15 a 120 min). |
| Migrate (`profile: 'migrate'`) | sem `statement_timeout`; `lock_timeout` 5 s, até 5 tentativas com 10 s entre elas | Índice novo em tabela grande demora. Na fila de um `ACCESS EXCLUSIVE`, a migration faria a API inteira esperar atrás dela; o drizzle aplica tudo numa transação, então desistir não deixa nada pela metade. |
| Postgres (servidor) | `idle_in_transaction_session_timeout` 30 min; log de consulta acima de 5 s e de espera por trava | Rede de segurança para o `psql` à mão; os da aplicação vêm por pool. |
| Valkey (ioredis da API) | `commandTimeout` 1 s (`REDIS_COMMAND_TIMEOUT_MS`) | Cache, rate limit e cota já falham abertos; sem o teto, um Valkey lento segurava a requisição. A conexão do `SUBSCRIBE` do SSE fica sem teto (espera o Valkey voltar). |
| api-sports | prioridade LIVE 30 s (`APISPORTS_LIVE_TIMEOUT_MS`); as outras 180 s | O ao vivo repete a cada poucos segundos: esperar 3 min por uma chamada segurava o tick inteiro. |
| YouTube Data API | 20 s | O `related-run` (a cada 10 min) não fica pendurado. |
| Download do F1DB | 5 min | O zip tem dezenas de MB. |
| S3 (ingestor e upload da demo) | conexão 5 s, 30 s sem dado no socket | Sem isso o SDK esperava para sempre; o espelho de assets ficava preso até o teto de 90 min do job. |

Escape para uma CLI pesada rodada à mão: `-e DB_STATEMENT_TIMEOUT_MS=0` (também `DB_LOCK_TIMEOUT_MS` e
`DB_IDLE_IN_TRANSACTION_TIMEOUT_MS`; 0 = sem teto).

### Conexões

Cada sessão aparece em `pg_stat_activity` com o nome do pool (`galaxie-api`, `galaxie-scheduler`,
`galaxie-job:<job>`, `galaxie-demo-*`, `galaxie-migrate`):

```sql
select application_name, state, count(*) from pg_stat_activity where datname is not null group by 1, 2 order by 3 desc;
```

Soma no pico (`max_connections` = 130 desde 03/11/2026, 3 reservadas ao superusuário):

| Pool | Antes | Depois |
| --- | --- | --- |
| API | 10 | 10 |
| Site (login 5, Builder 3, change feed 2) e console (login 5, Builder 3, tarefas 2; sem change feed), #546 | 10 (a demo) | 20 |
| Ingestor: scheduler | 2 | 2 |
| Ingestor: jobs (pool + trava de cada um) | sem teto de jobs, 10 + 1 cada (~5 juntos no pico: ~55) | `SCHEDULER_MAX_JOBS` 1 × (4 + 1) = 5 |
| Live: scheduler e jobs | (dentro do ingestor) | por cópia, scheduler 2 + `live-run` (4 + trava da cópia + trava `live:leader`) = 8, × 2 cópias; `live-sports`, `live-reconcile` e `events-clock` 3 × (4 + 1) numa cópia por vez = 31 |
| Worker da fila (pai + cada tarefa: `runTask` 2 + contexto do job 4) | (dentro do ingestor) | 2 + `WORKER_TASK_SLOTS` 1 × 6 = 8 |
| Agents: scheduler | 2 | 2 |
| Agents: jobs | sem teto, 4 + 1 cada (~5 juntos: ~25) | `AGENTS_MAX_JOBS` 3 × (4 + 1) = 15 |
| Backup, migrate, dump antes do migrate | 2 | 3 |
| **Total** | **~106: passava do limite** | **91, sem folga no pior caso: CLI à mão e `psql` dependem de as fases do deploy não coincidirem** |

O pool padrão de jobs e CLIs caiu de 10 para 4 (`DB_POOL_MAX` em `packages/db/src/client.ts`).

Além do pool, cada papel tem um teto de conexões no servidor (`CONNECTION LIMIT`, aplicado pelo `migrate`;
`ROLE_CONNECTION_LIMITS` em `packages/db/src/roles.ts`): API 45, demo 60 (site e console), ingestor 55 (com o worker,
que usa o mesmo papel, e a volta para antes do `live`), agents 25, live 45, backup 6. A soma (236) passa do
`max_connections` de propósito, porque o teto contém um papel com vazamento e não reserva vaga. O pico da tabela acima
(91) mais os candidatos do deploy (API, site e console, 30) dá 121 de 127 vagas no papel; na prática os pools abrem
conexão sob demanda, o candidato só roda o smoke (uma ou duas por pool) e sai antes da troca do `live` (que soma uma
terceira cópia, 8) e da do worker (que dobra os 8 dele por até 75 s), e o teto do papel `galaxie_demo` (60) cobre os quatro pools da demo juntos (site, console e os dois
candidatos, 40) com folga. Com 130, o pico da tabela (91) cabe com ~30 de folga; se passar de ~120, suba o `max_connections` e o `mem_limit` do Postgres juntos (cada conexão
ociosa custa ~5 MB).

### Memória dos jobs

Cada job do scheduler é um processo Node filho com heap fixo (`--max-old-space-size` do job ou
`SCHEDULER_JOB_HEAP_MB`, e geração nova de 3 × 8 MB). Sem os flags, o V8 dimensiona pela máquina, e a geração nova
sozinha pode chegar a ~190 MB por processo. Um job que vaza memória morre sozinho com `heap out of memory` (código
134 em `ops.job_run`), em vez de o kernel matar o maior processo do contêiner. A conta, com ~64 MB por processo além do
heap (geração nova e o próprio Node):

| Contêiner | Processos no pior caso | Soma |
| --- | --- | --- |
| `ingestor` (512m, `cpus: 0.4`) | scheduler 64 + `SCHEDULER_MAX_JOBS` 1 × 160, + 2 × 64 | 352 MB (160 de folga) |
| `live` (448m, cada uma das 2 cópias) | scheduler 64 + `live-run` 128 + `live-sports` 128 (só com esporte ligado no painel) + `live-reconcile` 64 + `events-clock` 64 (nunca esperam vaga), + 5 × 64 | 768 MB se todos enchessem o heap; pico medido 237 |
| `worker` (384m, `cpus: 0.2`) | worker 64 + `WORKER_TASK_SLOTS` 1 × (heap do filho `WORKER_TASK_HEAP_MB` 160 + 64) | 288 MB (96 de folga) |
| `agents` (448m, `cpus: 0.4`) | scheduler 64 + `AGENTS_MAX_JOBS` 3 × 128, + 4 × 64 | 704 MB se todos enchessem o heap; pico medido 314 |
| `api` e `site` (512m) | heap 320 + geração nova 3 × 16 + ~50 | ~420 MB |
| `console` (512m) | heap 288 (`command` do compose) + ~130 fora do heap (medido em 18/12: 354 de RSS com heap de 224); sem o cache do explorador e sem o seguidor do change feed | ~420 MB |
| `community` (320m) | heap 192 (`command` do compose) + geração nova 3 × 16 + ~50; o App da Comunidade (#1780), só páginas e proxy da API | ~290 MB |

O ao vivo saiu do ingestor para o `live` (#535) e o trabalho longo (espelho de assets, carga histórica, acervo,
backfills) para o `worker` (#542): o ingestor caiu de 1152m para 480m (512m desde o #533). Só de heap, o `live` soma 320 MB; com os 64 MB por
processo da mesma conta dos outros, 576, que não cabem nos 448m: `live` e `agents` estão pelo pico medido, não pela soma dos
heaps. Se o cgroup matar uma cópia do `live`, a reserva assume em ~1 s. Com
`SCHEDULER_LIVE=internal` (dev, ou a volta para uma versão anterior, que traz o compose dela) o ingestor precisa dos
1152m de antes. Com `QUEUE_MODE=enqueue` o scheduler só enfileira, e o `ingestor` ficou com um job por vez. Na troca do
deploy, o worker novo sobe ao lado do antigo antes de ele drenar: por até ~75 s são 576 MB de worker no pior caso.
Mudou `WORKER_TASK_SLOTS` ou `WORKER_TASK_HEAP_MB` no `.env`: refaça a conta e o `mem_limit` do `worker`.

Com as vagas ocupadas, o job espera na fila (log `teto de jobs simultâneos atingido; job na fila`) e o cron seguinte do
mesmo job pula. Job que morrer por heap: suba o `heapMb` dele em `services/ingestor/src/scheduler/schedule.ts` e refaça
a conta. A CLI rodada à mão (`docker compose run ... node dist/cli/x.js`) fica no padrão do V8.

### Limites medidos (#533)

Medido com carga provocada em 04/11/2026, 2 vCPU e 7,9 GB (`free`: 7940 MiB), sem swap. Pico = o maior entre o teste e o coletor de
02 a 04/11 (`infra/ops/vps-stats`); fim de semana de rodada cheia não entrou. O `docker stats` conta cache de disco ativo: por isso
Postgres, Grafana e backup têm limite abaixo de pico × 1,5, e o RustFS, que é memória presa, acima do que tinha.

| Serviço | Pico | Limite | Observação |
| --- | --- | --- | --- |
| `postgres` | 1423 | 2560m | ~768 presos medidos com `shared_buffers` 512; agora 768 (#2284), então ~1 GB; o resto é cache (subiu de 1280m em 13/11, com o banco em ~18 GB) |
| `s3` | 973 | 1344m | 924 presos com limite de 1 g; OOM em 29/10 |
| `valkey` | 39 | 256m | `maxmemory` 160 + fork do AOF |
| `backup` | 255 | 160m | a leitura de 255 é cache do dump; em uso, ~80 |
| `api` | 262 | 512m | heap 320; 503 de RSS em 30/10; ~0,4 MiB por stream SSE (conta) |
| `site` | 386 | 512m | heap 320 |
| `console` | ~317 | 512m | heap 288; com as telas todas já abertas, ~200 ficam ocupados pelo código delas, sem crescer com o tempo (medido em 20/12, #2766); 354 de RSS em 18/12 |
| `webhooks` | 71 | 192m | heap 128; sem entrega real sob carga |
| `maintenance` | 35 | 64m | |
| `live` × 2 | 237 | 448m cada | sem rodada cheia de fim de semana |
| `ingestor` | 331 | 512m | `cpus: 0.4` |
| `worker` | 172 | 384m | `cpus: 0.2`; sem carga Ultra |
| `agents` | 314 | 448m | `cpus: 0.4`; só os jobs de IA do horário |
| `prometheus` | 168 | 256m | 163 do processo em 35 dias (#2263) |
| `grafana` | 482 | 384m | 215 presos; o resto é cache |
| `node-exporter` | 16 | 64m | |

Soma dos limites dos 17 contêineres: **9056 MiB**; com o `community` (320), 9376. Com a reserva de 512 para o que roda fora da
stack na mesma máquina (uso medido: `traefik` 323, `openobserve` 176, `coturn` e `signaling` 7; o limite de cada um fica no compose dele, #2279):
**9888, acima dos 7940 da máquina**. Os limites são teto de
cada um, não reserva: o que cabe é o uso real (abaixo). Fora dessa conta, só por minutos: os candidatos do deploy (1536 de limite, 565 medidos)
e o `lineup-render` (1024, perfil `render`). A 2ª cópia da API somaria 512 de limite e ~260 reais.

O pico real do host, no pior caso medido (jobs em par, SSE e HTTP juntos), foi **4110 MiB (52 %)**. Quem manda é a CPU: em repouso, média de
75 % das 200 % e p95 de 190 %, com 13,5 % de steal; `cpus` de ingestor, worker e agents somam 1,0 para deixar uma vCPU a Postgres, API e ao
vivo. Medição da capacidade HTTP e decisão sobre o plano: comentário no #533.

### Valkey

`maxmemory` 160 MB num contêiner de 256 MB: a folga cobre o fork da reescrita do AOF e a fragmentação. Cheio, despeja
pela LRU só chave com TTL (`volatile-lru`). Todas têm TTL: cache de respostas e índices de tag, marcas de purge, rate
limit, chaves verificadas, contadores de uso (4 dias; o hash leva a época e o persister consolida em
`api.usage_daily`, então um despejo não soma errado), leases e cursor do SSE e travas. A exceção é `gs:purge-seq`, um
contador de poucos bytes que não pode sumir (o cache depende de ele só crescer): sem TTL, nunca é despejado. Valkey
cheio só de chaves sem TTL recusaria gravações, e cache e rate limit seguem pelo caminho de falha aberta.

### Alertas: push no celular e resumo por e-mail

As regras ficam no Prometheus (`infra/observability/prometheus/alerts.yml` e, as dos SLOs, `slo.yml`). O Grafana lê os alertas disparando: o
crítico (os 5 sinais graves) sai na hora como push pelo ntfy; o resto entra no resumo diário por e-mail, às 08:00 de
Brasília. Passo a passo, teste e o monitor externo: `docs/runbooks/alertas-e-monitoramento.md`. No `.env` da VPS (o
tópico e a senha nunca vão para o repositório):

```dotenv
ALERT_NTFY_URL=https://ntfy.sh/<tópico secreto>   # push; o nome do tópico é a senha
ALERT_EMAIL_TO=voce@exemplo.com          # vários: separados por ;
ALERT_EMAIL_FROM=alertas@exemplo.com     # remetente aceito pelo SMTP
ALERT_SMTP_HOST=smtp.exemplo.com:587     # host:porta; STARTTLS quando o servidor oferece
ALERT_SMTP_USER=alertas@exemplo.com
ALERT_SMTP_PASSWORD=<senha de app do SMTP>
```

Depois, `docker compose -f compose.obs.yml up -d grafana`. O log do Grafana diz `alertas por push ligados` e `alertas por e-mail ligados`.
Para testar, use Alerting → Contact points → `push-imediato` (ou `email-operacao`) → Test. Sem canal nenhum, os alertas
continuam visíveis em Alerting → Alert rules (regra "Alerta do Prometheus") e no `/alerts` do Prometheus (túnel SSH).

## Pendências

- O dono configura o tópico do ntfy e o SMTP dos alertas (acima) e o monitor externo (runbook de alertas).
- Cabeçalhos de cache/CDN para os assets.
