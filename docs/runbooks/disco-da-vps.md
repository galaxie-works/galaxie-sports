# Disco da VPS

O que ocupa o disco da VPS, o que pode sair e em que ordem, sem perder backup. Vale para o alerta `DiskFilling` (80%)
e `DiskAlmostFull` (85%) do sinal `backup-disco` ([alertas-e-monitoramento.md](alertas-e-monitoramento.md),
[on-call.md](on-call.md#backup-disco-backup-atrasado-verificação-falhando-ou-disco-cheio)). Origem: achado 10-E1 da
auditoria de 05/12/2026 (#2277).

Regra única: **nada sai da VPS sem cópia conferida no NAS**. Com o disco cheio o Postgres para em PANIC, mas um dump
apagado sem cópia não volta.

## O que ocupa o disco

```bash
ssh root@<vps> 'df -h / && docker system df && du -sh /var/lib/docker/volumes/*/_data 2>/dev/null | sort -h | tail'
ssh root@<vps> 'cd /var/lib/docker/volumes/galaxie-sports_backups/_data && du -sh * .[!.]* 2>/dev/null | sort -h'
```

| O quê | Onde | Ordem de grandeza | Pode liberar? |
|---|---|---|---|
| Banco de produção | volume `pgdata` | o maior item do disco | **Não.** Cresce com o raw e o ao vivo; quem o reduz é a [retenção de dados](retencao-de-dados.md), nunca o disco |
| Dumps locais | volume `backups`, raiz (`*.dump` / `*.dump.age` + `.sha256`) | ~4 GB cada | Sim, pela rotação (`BACKUP_KEEP_DAILY`, 1 desde 16/12/2026) ou à mão, depois de conferir o NAS |
| Dumps de antes do migrate | volume `backups`, `pre-migrate/` | ~4 GB cada, 2 guardados (`PRE_MIGRATE_KEEP`) | Sim, depois de copiados para o NAS (abaixo) |
| Espelho dos assets | volume `backups`, `s3/` | alguns GB, cópia do `s3data` | Hoje não: o NAS puxa os assets dali (`s3-sync.sh` → `nas-pull.sh`); tirá-lo da VPS é mudança de desenho (#2697) |
| Objetos do RustFS | volume `s3data` | alguns GB | **Não**: é o original dos assets |
| Imagens Docker | `docker system df` | a soma passa de 10 GB; as do `lineup-render` e da base do Playwright, ~3,6 GB somadas | Sim: as que nenhum contêiner usa, mantendo a atual e a anterior de cada serviço (o deploy já poda as da stack e as versões antigas do `lineup-render`) |
| Métricas e logs | volumes do Prometheus e do Loki | alguns GB, com retenção própria | Não por aqui: a retenção é a da stack de observabilidade |

## Limpeza segura

Na ordem, conferindo `df -h /` entre um passo e outro. Pare quando o disco voltar para baixo de 80%.

### 1. Dumps locais além do último

O diário nasce no NAS, pela réplica, com a rotação 7 diários + 4 semanais + 6 mensais ([replica-no-nas.md](replica-no-nas.md));
o dump da VPS é só plano B (o semanal de domingo, `BACKUP_DAYS=0`). Com `BACKUP_KEEP_DAILY=1` (padrão do
`compose.dados.yml` desde 16/12/2026) a rotação já deixa só o último. Se o `.env` da VPS tiver outro número, troque e
recrie só o `backup` (confira antes que não há deploy em curso: o deploy reescreve o `.env`):

```bash
cd /docker/galaxie-sports && docker compose -f compose.dados.yml up -d --no-deps backup
```

Apagar um dump à mão, antes da rotação: só depois de ver no NAS, em `weekly/` ou `monthly/` (ou em `daily/`, se for de
menos de 7 dias), um dump do mesmo dia ou mais novo, com o `.sha256` conferido (`sha256sum -c` no NAS). Os do NAS são
dumps próprios da réplica, não cópias dos da VPS: o que se confere é que o NAS cobre o mesmo ponto no tempo. Apague o
dump e o `.sha256` dele juntos; o mais recente fica sempre.

### 2. `pre-migrate/`

Os dumps de antes do migrate ficam fora da rotação dos diários. Os que o NAS não tem (o NAS só faz `pre-migrate/` desde
que o `DUMP_MODE=nas` está ligado) são copiados para uma **pasta própria** no NAS, fora da `pre-migrate/` de lá (que
roda com `PRE_MIGRATE_KEEP=2` e apagaria a cópia), pela mesma chave só leitura do `nas-pull` (`rrsync -ro` enxerga o
volume `backups` inteiro, [exercicio-dr.md › Cópia no NAS](exercicio-dr.md#cópia-no-nas)). No NAS, dentro do contêiner
da stack `galaxie-sports-backup-nas` (Portainer):

```bash
dest=/data/pre-migrate-vps-<AAAAMMDD>      # a data dos dumps, não a de hoje
mkdir -p "$dest"
rsync -a --partial -e "ssh -p ${VPS_PORT:-22} -i /data/ssh/pull_ed25519 -o IdentitiesOnly=yes \
  -o UserKnownHostsFile=/data/ssh/known_hosts -o StrictHostKeyChecking=yes" \
  "$VPS_USER@$VPS_HOST:pre-migrate/" "$dest/"
cd "$dest" && sha256sum -c *.sha256
```

Só com todas as linhas `OK`, apague os mesmos arquivos (dump e `.sha256`) da `pre-migrate/` da VPS. Os dois mais novos,
se forem do último deploy com migration, ficam: são a volta rápida desse deploy.

### 3. Imagens antigas

O deploy já poda as imagens da stack no fim (e, pelo Actions, também antes do pull): o
[`prune-images.sh`](../../infra/vps-telemetry/prune-images.sh) deixa, de cada serviço, a tag no ar e a anterior (a da
volta; `DEPLOY_KEEP_IMAGES`, padrão 1), recusa imagem com contêiner, mesmo parado, e tira as sem tag. À mão, o mesmo:

```bash
ssh root@<vps> 'cd /docker/galaxie-sports && bash -s -- 1' < infra/vps-telemetry/prune-images.sh
```

Do `lineup-render`, ele tira as tags de versões anteriores e deixa a do `compose.yml` (#2258); a atual, quando o perfil
`render` não está em uso, sai à mão (passo 4). Das imagens de terceiros da stack (`THIRD_PARTY` no script, #2302), ficam a
que algum contêiner usa e a baixada antes dela. As de fora da lista ele não toca. Essas, confira à mão:

```bash
docker image ls --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.Size}} {{.CreatedSince}}' | sort
docker ps -a --format '{{.Names}} {{.Image}} {{.Status}}'
```

Imagem de terceiro que nenhum contêiner usa (versão velha do Traefik, de um exporter, `alpine` de um teste) sai com
`docker image rm <id>`; a que está no `compose` em uso fica. Nunca `docker system prune` nem `docker volume prune`.

### 4. `lineup-render`

O perfil `render` não sobe no deploy. Quando não está em uso (contêiner `lineup-render` parado, ou inexistente), saem o
contêiner, a imagem `…-lineup-render:<versão>` e a base `mcr.microsoft.com/playwright:v<versão>-noble` (~3,6 GB somadas:
as camadas são compartilhadas, o `lineup-render` é construído a partir da base do Playwright):

```bash
cd /docker/galaxie-sports && docker compose --profile render rm -sf lineup-render
docker image rm <…-lineup-render:versão> mcr.microsoft.com/playwright:v<versão>-noble
```

**Sem `LINEUP_RENDER=off` no `.env` da VPS, o espaço volta a ser ocupado no próximo deploy `apps`.** O deploy pelo Actions (`lr_pull` no `deploy-gh.sh`) baixa a
imagem do GHCR em todo deploy em que a VPS não tem uma com o rótulo da versão atual da pasta `infra/lineup-render`, e o
`deploy.sh` (`lr_build`) a reconstrói na VPS pelo mesmo critério; imagem apagada conta como faltando, com o perfil
`render` ligado ou não. Com `LINEUP_RENDER=off` (#2700), nenhum dos dois traz a imagem. Para voltar a usar o perfil, ponha
`LINEUP_RENDER=on` e publique; para construir à mão, o comando está no `WARN` do
`deploy.sh` e no [README da stack › lineup-render](../../infra/vps-telemetry/README.md) (com o fallback da imagem
oficial e `npx`).

### 5. Cópias do `.env` e dos compose

O deploy deixa só a cópia mais nova de cada tipo ([`prune-backups.sh`](../../infra/vps-telemetry/prune-backups.sh), #2300).
As feitas à mão não saem sozinhas, e cada cópia do `.env` guarda os segredos da época. Liste:

```bash
cd /docker/galaxie-sports && ls -lat .env.bak-* compose*.bak-*
```

Confirme com quem fez cada uma que ela não é mais necessária e apague pelo nome, um a um, nunca com `*`. A apagada não volta.

## O que NÃO fazer

- Não tocar no volume `pgdata` (nem `VACUUM FULL` para "ganhar espaço": ele precisa de espaço livre do tamanho da
  tabela). Banco grande se resolve com a [retenção de dados](retencao-de-dados.md).
- Não apagar o `s3data`: é o original dos assets. O espelho `s3/` do volume `backups` também fica enquanto o NAS puxar
  dali.
- Não apagar dump sem a cópia conferida no NAS (passos 1 e 2), nem o dump mais recente.
- Não remover os contêineres parados dos serviços de fundo que estão parados por regra (`ingestor`, `live`, `worker`,
  `webhooks`, `agents`): a imagem deles é a que o deploy religa.
- Não `docker system prune`, `docker volume prune` ou `docker image prune -a` às cegas.

## Registro

### 16/12/2026

Disco a 89% com `DiskAlmostFull`; com OK do dono:

1. Apagados os dumps semanais locais de 29/11 e 06/12; ficou o de 13/12. O NAS tinha o semanal de 28/11, o mensal de
   30/11 e o semanal de 06/12, dumps próprios da réplica.
2. `BACKUP_KEEP_DAILY=1` no `.env` da VPS e o `backup` recriado (`up -d --no-deps backup`), sem dump de partida (o
   último local tinha menos de `BACKUP_LOCAL_MAX_AGE_H`); verificação OK. Este PR leva o 1 para o padrão do
   `compose.dados.yml`.
3. Removidos o contêiner parado `lineup-render` (perfil `render`, parado havia 7 semanas) e as imagens
   `…-lineup-render:1.64.0` e `mcr.microsoft.com/playwright:v1.64.0-noble` (~3,6 GB somadas: camadas compartilhadas; o
   `lineup-render` é construído a partir da base do Playwright), mais `traefik:v3.7.19`, `prom/node-exporter:v1.12.1` e
   `alpine:latest`, sem contêiner. O próximo deploy `apps` traz de volta as do `lineup-render` (`lr_pull`/`lr_build`),
   até a #2700.
4. Os dois dumps `pre-migrate/` de 16/11 (~4,5 GB cada, de antes das migrations 0179/0180; o NAS nunca os teve, a réplica
   começou em 17/11) copiados para `pre-migrate-vps-20261116/` no NAS pela chave só leitura, com `sha256sum -c` no fim;
   só depois saem da VPS.

Resultado: disco de 89% para 71%. O espelho `s3/` ficou: tirá-lo da VPS é a #2697.
