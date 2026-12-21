# Dados e observabilidade

> `$VPS` nos comandos é o alvo SSH da produção, sem IP no repositório: `VPS="$(gh variable get VPS_SSH_TARGET --env producao)"` (`root@<ip>`).

A stack é três projetos do Compose na mesma rede ([transição](stack-em-tres-projetos.md)). O deploy automático publica apps
(`compose.yml`) e, em seguida, obs (`compose.obs.yml`, #2701); dados nunca. Este runbook é para os outros dois, sempre em `/docker/galaxie-sports`, que tem os três arquivos e
um `.env` só.

```bash
docker compose ls                                  # os três projetos
docker compose -f compose.dados.yml ps             # postgres, valkey, s3, s3-init, backup
docker compose -f compose.obs.yml ps               # prometheus, grafana, node-exporter
```

`docker compose` sem `-f` fala só com os apps: `docker compose exec postgres` não acha o serviço.

## Observabilidade

Mudou `infra/observability` ou o `compose.obs.yml`? O deploy automático não publica. Dispare à mão:

```bash
gh workflow run deploy.yml -f project=obs
gh workflow run deploy.yml -f project=obs -f sha=<sha> -f force=1 -f chave="$(cat <arquivo da chave>)"   # um SHA específico
```

É o mesmo roteiro (`deploy-gh.sh --project obs`), com o plano e a volta por serviço, sem banco, candidato, pós-deploy, smoke e
notas de versão. Grava `TAG_PROMETHEUS` e `TAG_GRAFANA` e registra o SHA em `DEPLOY_SHA_OBS`. Enquanto ninguém dispara, os
dois seguem na versão que estão, inclusive com alertas novos fora do ar.

Só mudou um valor no `.env` (canais de alerta, por exemplo):

```bash
docker compose -f compose.obs.yml up -d --no-deps grafana
```

## Dados

Quando aplicar: mudança em `compose.dados.yml`, em `infra/backup` (imagem nova do `backup`) ou upgrade de imagem de
terceiros. **Nada disso sai sozinho num merge.** Quem mexe traz o arquivo da `main` e aplica um serviço por vez, sempre com a
validação antes:

```bash
scp infra/vps-telemetry/compose.dados.yml "$VPS":/docker/galaxie-sports/compose.dados.yml.new
```

Na VPS:

```bash
cd /docker/galaxie-sports
cp compose.dados.yml compose.dados.yml.bak-$(date +%F)
docker compose -f compose.dados.yml.new config -q && mv compose.dados.yml.new compose.dados.yml
docker compose -f compose.dados.yml up -d --no-deps --wait backup     # o que mudou; nunca sem nome de serviço
```

Imagem nova do `backup`: o workflow **Dados — imagem do backup** (`.github/workflows/dados-backup.yml`, só por disparo
manual: `gh workflow run dados-backup.yml -f sha=<commit>`; `sync=1`, o padrão, roda o `s3-sync.sh` em seguida) calcula a
tag com `infra/ops/image-hash.sh backup`, grava `TAG_BACKUP=in-<hash>` no `.env` (cópia em `.env.bak-dados-<data>`), baixa a
imagem com o token do próprio job (login temporário, como no deploy; a VPS não guarda credencial) e recria só o `backup`
(`--no-deps`). À mão: a mesma sequência com o login temporário de `docs/runbooks/bootstrap-vps.md`. O `deploy.yml` não
troca esta imagem: uma mudança em `infra/backup` só chega à VPS por aqui.

Risco por serviço:

| Serviço | Recriar causa |
| --- | --- |
| `backup` | Nada para o usuário |
| `s3` | Logos e fotos sem resposta por segundos |
| `valkey` | Cache e rate limit fora por segundos |
| `replica-proxy` | A réplica do NAS cai e reconecta sozinha; confira o atraso depois |
| `postgres` | API, demo e jobs falham até ele voltar. Faça um backup antes e veja a página de manutenção abaixo |

Mudança no arquivo que ainda não foi aplicada entra junto na próxima vez que o serviço for recriado. Desde o #2836, por exemplo, `postgres`, `valkey`, `s3` e `replica-proxy` esperam o `no-new-privileges` (#2304). Para mexer só no `backup`, nomeie o serviço e use `--no-deps`.

### Parâmetros do Postgres (#2246, #2284, #2285, #2286)

Ficam no `command` do `compose.dados.yml`; mudar um deles recria o Postgres. Confira depois:

```bash
docker compose -f compose.dados.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select name, setting, unit from pg_settings where name in ('"'"'shared_buffers'"'"','"'"'max_wal_size'"'"','"'"'wal_compression'"'"','"'"'temp_file_limit'"'"','"'"'shared_preload_libraries'"'"','"'"'track_io_timing'"'"')"'
docker compose -f compose.dados.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select client_addr, state, replay_lag from pg_stat_replication"'
```

- **Réplica do NAS:** ela não sobe com `max_connections`, `max_worker_processes`, `max_wal_senders` ou
  `max_locks_per_transaction` menores que os daqui. Para subir um deles, mude o NAS primeiro.
- **Consultas mais caras:** o `pg_stat_statements` já está carregado. Falta criar a extensão no banco, uma vez e como dono:
  `create extension if not exists pg_stat_statements`.
- **`temp_file_limit` (5 GB por sessão):** a consulta que passa disso falha com `temporary file size exceeds temp_file_limit`.

### Senha do Valkey (#2274)

A senha vale para todos os clientes ao mesmo tempo, então a troca é com a aplicação parada:

1. Grave `VALKEY_PASSWORD` no `.env` (`openssl rand -hex 32`), sem deploy em andamento.
2. `docker compose -f compose.dados.yml up -d --no-deps --wait valkey`
3. Recrie os apps que estavam no ar, com `docker compose up -d --no-deps <serviços>`. O `REDIS_URL` deles sai da mesma
   variável. Não suba os de fundo que estavam parados. Quando eles voltarem, use `up -d`, e não `start`: o contêiner
   parado guarda a URL sem a senha.
4. Confira: `docker compose -f compose.dados.yml exec -T valkey valkey-cli ping` responde `PONG`, e
   `docker compose -f compose.dados.yml exec -T valkey env -u REDISCLI_AUTH valkey-cli ping` responde `NOAUTH`.

Voltar: tire `VALKEY_PASSWORD` do `.env`, volte o `compose.dados.yml` anterior (o atual exige a senha) e repita os passos 2
e 3. Duas consequências: o arquivo anterior também desfaz os parâmetros do Postgres na próxima vez que ele for recriado,
então reponha o atual assim que puder; e, com a senha ligada, a aplicação não volta para um SHA anterior ao #2829, porque
o `REDIS_URL` de lá não leva a senha.

### Bucket privado das tarefas (#587)

O `s3-init` cria, além do bucket de assets, o privado das tarefas (`S3_TASKS_BUCKET`, padrão `galaxie-sports-tasks`):
sem política (sem leitura anônima), fora do Traefik. É idempotente: rodar de novo só reaplica as políticas, e o RustFS
não reinicia. Aplicar, uma vez, depois do merge (o deploy automático já leva `S3_TASKS_BUCKET` ao `ingestor` e ao
`worker`, com o padrão; o `.env` só precisa da linha se o nome for outro). Traga o arquivo da `main` com o `scp` do começo
desta seção e, na VPS:

```bash
cd /docker/galaxie-sports
cp compose.dados.yml compose.dados.yml.bak-$(date +%F)
docker compose -f compose.dados.yml.new config -q && mv compose.dados.yml.new compose.dados.yml
docker compose -f compose.dados.yml up -d s3-init                    # cria o bucket; sai sozinho
docker compose -f compose.dados.yml logs s3-init | tail -3           # "bucket galaxie-sports-tasks pronto (privado…)"
docker compose -f compose.dados.yml up -d --no-deps --wait backup    # o backup passa a ver S3_TASKS_BUCKET
```

Conferir (critério da issue): um objeto em `tasks/` do bucket privado não sai sem chave, e o de assets segue sem
listagem.

```bash
S3_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $(docker compose -f compose.dados.yml ps -q s3))
docker compose -f compose.dados.yml exec -T backup sh -c 'echo ok | AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" aws --endpoint-url "$S3_ENDPOINT" s3 cp - "s3://$S3_TASKS_BUCKET/tasks/teste-587/ok.txt"'
curl -s -o /dev/null -w '%{http_code}\n' "http://$S3_IP:9000/galaxie-sports-tasks/tasks/teste-587/ok.txt"    # 403
curl -s -o /dev/null -w '%{http_code}\n' "http://$S3_IP:9000/galaxie-sports-tasks/"                         # 403
curl -s -o /dev/null -w '%{http_code}\n' "https://$ASSETS_DOMAIN/galaxie-sports-assets/"                    # 403/404 (sem listagem)
docker compose -f compose.dados.yml exec -T backup sh -c 'AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" aws --endpoint-url "$S3_ENDPOINT" s3 rm "s3://$S3_TASKS_BUCKET/tasks/teste-587/ok.txt"'
```

Depois, o que ficou em `tasks/` do bucket de assets vai para o privado (cópia conferida por tamanho e ETag, depois apaga do
público; idempotente). Da máquina de dev, prévia primeiro:

```bash
ssh "$VPS" 'cd /docker/galaxie-sports && bash -s -- --plan' < infra/ops/mover-tasks-para-bucket-privado.sh
ssh "$VPS" 'cd /docker/galaxie-sports && bash -s' < infra/ops/mover-tasks-para-bucket-privado.sh
```

Saída `3`: há tarefa viva (`pending`/`running`) com o pacote no bucket de assets; a cópia foi feita, a remoção não.
Espere ela terminar e rode de novo (ou `--forcar`). Saída `4`: a mesma chave já existe no privado com outro conteúdo
(tamanho ou ETag); nada foi sobrescrito, resolva à mão.

**Backup do bucket das tarefas.** Na produção não há bucket remoto: a cópia fora da VPS é a do NAS. Ligue
`BACKUP_S3_SYNC_TASKS_BUCKET=true` no `.env` da VPS (é cópia, nada é apagado) e recrie o `backup`
(`docker compose -f compose.dados.yml up -d --no-deps --wait backup`): a partida já espelha o bucket em
`s3/tasks-bucket/` do volume. Depois, no NAS, acrescente `tasks-bucket` a `NAS_S3_PREFIXES` da stack
`galaxie-sports-backup-nas` (`infra/nas-backup/compose.yml`): ele puxa `s3/tasks-bucket/` como qualquer prefixo.

**Upgrade do Postgres** (#201), restauração do banco e outra manutenção longa: force a página de manutenção antes e tire
depois ([README da stack › Página de manutenção](../../infra/vps-telemetry/README.md)):

```bash
ssh "$VPS" 'cd /docker/galaxie-sports && bash -s -- up' < infra/vps-telemetry/maintenance.sh
ssh "$VPS" 'cd /docker/galaxie-sports && bash -s -- down' < infra/vps-telemetry/maintenance.sh
```

## Rede e volumes

Criados uma vez, fora dos projetos. `docker compose down` em qualquer um dos três não os apaga, e **`down -v` também não**
apaga os externos. Numa VPS nova, o [bootstrap](bootstrap-vps.md) cria tudo.
