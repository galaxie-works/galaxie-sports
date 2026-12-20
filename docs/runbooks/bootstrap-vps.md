# Recriar a VPS de produção do zero

Para o caso "VPS perdida" sem o snapshot do provedor ([exercicio-dr.md › Cenários](exercicio-dr.md)), ou para mudar
de VPS. O estado de 29/10/2026 foi lido por SSH (só leitura) e está descrito aqui; o que é segredo fica no cofre de
senhas do Wagner, nunca neste repositório. Meta: a API de volta em até 2 h.

## O que precisa estar à mão antes

| Item | Onde está |
|---|---|
| `.env` da stack (`/docker/galaxie-sports/.env`): senhas do Postgres, do Valkey (`VALKEY_PASSWORD`) e do S3, `BETTER_AUTH_SECRET`, `METRICS_TOKEN`, `STREAM_TOKEN_SECRET`, `APISPORTS_KEY`, chaves de IA, SMTP, `GALAXIE_DEMO_KEY`, `DB_URL_*`, `BACKUP_AGE_RECIPIENTS` e `BACKUP_AGE_IDENTITY` (sem as duas, o backup falha) | cofre de senhas (o modelo é [`infra/vps-telemetry/env.example`](../../infra/vps-telemetry/env.example)) |
| `ACME_EMAIL` do Traefik | cofre de senhas ([`infra/traefik/env.example`](../../infra/traefik/env.example)) |
| Dump mais recente do Postgres (`.dump.age` + `.sha256`) e a chave privada de recuperação do age | NAS (`/volume1/Docker/galaxie-sports-backups`) e cofre ([exercicio-dr.md › Dumps cifrados](exercicio-dr.md)) |
| Acesso ao DNS (registros A dos três domínios) | painel da Hostinger |
| Admin do repositório no GitHub (secrets do ambiente `producao`) | conta do Wagner |
| Chaves públicas SSH: máquina de dev, deploy do Actions, NAS (pull e recibo) | `~/.ssh` da máquina de dev, secret `VPS_SSH_KEY` (a pública correspondente), NAS (`/volume1/Docker/galaxie-sports-backups/ssh`) |

## 1. Máquina

- Ubuntu 24.04 LTS, 2 vCPU, 8 GB de RAM, 100 GB de disco (a de 29/10 usa 43 GB), com 2 GB de swap desde 20/12/2026.
- Fuso `Etc/UTC` e NTP ligado (`timedatectl`): os crons do scheduler e o dia da cota são em UTC.
- `unattended-upgrades` ligado (padrão da imagem).
- Swap e rede em `/etc/sysctl.d/90-galaxie.conf` (issues #2279 e #2283; aplicado na VPS em 20/12/2026). O backlog e a
  faixa de portas padrão derrubam conexão nova num pico; o `swappiness` baixo deixa o swap só para o aperto:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw,nofail 0 0' >> /etc/fstab
cat > /etc/sysctl.d/90-galaxie.conf <<'EOF'
vm.swappiness=10
net.ipv4.tcp_max_syn_backlog=4096
net.ipv4.ip_local_port_range=10240 65535
EOF
sysctl --system
```

## 2. SSH

`/root/.ssh/authorized_keys` com quatro chaves, nesta forma:

```text
ssh-ed25519 AAAA… <máquina de dev>
restrict ssh-ed25519 AAAA… gha-deploy-galaxie-sports
command="/usr/bin/rrsync -ro /var/lib/docker/volumes/galaxie-sports_backups/_data",restrict ssh-ed25519 AAAA… galaxie-nas-pull
command="touch /var/lib/docker/volumes/galaxie-sports_backups/_data/.nas_last_pull",restrict ssh-ed25519 AAAA… galaxie-nas-receipt
```

As duas do NAS estão descritas em [exercicio-dr.md › Cópia no NAS](exercicio-dr.md) (o `rrsync` vem do pacote
`rsync`). Com a réplica no NAS ([replica-no-nas.md](replica-no-nas.md)), o `preparar-replica.sh` troca o comando da
`galaxie-nas-receipt` por `command="/usr/local/bin/galaxie-nas-receipt",restrict` (recibo da cópia e do dump) e acrescenta
a `galaxie-nas-tunnel`, `command="/bin/false",restrict,port-forwarding,permitopen="127.0.0.1:5432"`. Login só por chave, root sem senha, menos tentativas e sem X11: um arquivo em `/etc/ssh/sshd_config.d/` lido
**antes** do `50-cloud-init.conf` (o sshd fica com o primeiro valor que lê; o da Hostinger traz
`PasswordAuthentication yes`), e confira com `sshd -T`:

```bash
install -m 600 /dev/stdin /etc/ssh/sshd_config.d/00-galaxie.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
X11Forwarding no
MaxAuthTries 3
EOF
sshd -t && systemctl reload ssh
sshd -T | grep -E '^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin|maxauthtries|x11forwarding) '
```

Um bloco `Match` em qualquer desses arquivos ainda sobrepõe esses valores para o que ele casar; a VPS não tem nenhum.

Faça a troca com uma segunda sessão SSH aberta e teste uma conexão nova antes de fechar as duas. Se o acesso se
perder, o caminho de emergência é a Hostinger: o terminal do navegador no hPanel ou o modo de recuperação pela API
(`vps_recovery_start`, que sobe uma imagem de resgate com o disco original em `/mnt`), além de `vps_ssh-keys_add`
para pôr uma chave nova no root.

Força bruta: `fail2ban` com a jail `sshd` (pacote do Ubuntu; o `backend = systemd` lê o journal):

```bash
apt-get install -y fail2ban
printf '[DEFAULT]\nbantime = 1h\nfindtime = 10m\nmaxretry = 5\n\n[sshd]\nenabled = true\nbackend = systemd\n' > /etc/fail2ban/jail.local
systemctl enable fail2ban && systemctl restart fail2ban   # restart: o pacote já sobe o serviço, e enable --now não relê o jail.local
fail2ban-client get sshd bantime && fail2ban-client status sshd
```

> Aplicado na VPS atual em 16/12/2026 (issue #2266, achado 10-S1 da auditoria de 05/12), com OK do dono: antes
> o sshd efetivo respondia `passwordauthentication yes`, `permitrootlogin yes`, `maxauthtries 6` e `x11forwarding yes`,
> e não havia fail2ban. As chaves do deploy (`gha-deploy-galaxie-sports`), do NAS e do operador seguem funcionando.

## 3. Docker

Docker Engine e o plugin compose do repositório oficial da Docker (desde 20/12/2026: `docker-ce 29.10.2`, containerd `2.4.3`, compose `v5.8.1`,
buildx `0.39.1`). Atualizar depois: [atualizar-a-vps.md](atualizar-a-vps.md).

`/etc/docker/daemon.json`:

```json
{"live-restore":true,"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"},"default-address-pools":[{"base":"172.17.0.0/12","size":24},{"base":"192.168.0.0/16","size":24}]}
```

Limpeza (crons em `/etc/cron.d`):

```text
# docker-image-prune: imagens sem contêiner com mais de 24 h, num horário sorteado entre 00:00 e 06:00 UTC
0 0 * * * root sleep $(shuf -i 0-21600 -n 1) && docker image prune -af --filter "until=24h" > /dev/null 2>&1
# docker-builder-prune
35 0 * * 5 root docker builder prune -f > /dev/null 2>&1
```

O prune diário também apaga as imagens da versão anterior algumas horas depois de um deploy (a volta para ela passa a
precisar do GHCR). Fora isso, nada de `docker system prune`, `volume prune` ou `network prune`
([README da stack › Regras da VPS](../../infra/vps-telemetry/README.md)).

## 4. Firewall

`ufw` ligado, só entrada (as regras de 29/10, IPv4 e IPv6):

```bash
ufw default deny incoming && ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'Traefik ACME'
ufw allow 443/tcp comment 'Traefik HTTPS WSS'
# da stack galaxie-remote (fora deste repositório): TURN/STUN
ufw allow 3478/tcp comment 'TURN TCP'
ufw allow 3478/udp comment 'STUN TURN UDP'
ufw allow 49160:49200/udp comment 'TURN relay'
ufw enable
```

A porta 22 fica aberta para qualquer origem; quem limita a força bruta é o `fail2ban` da seção 2 (não há `ufw limit`,
para não disputar com ele).

O Docker não publica porta nenhuma da stack do Galaxie Sports (o Traefik está na rede do host e chega aos contêineres
pelo gateway da rede de cada stack), então o `ufw` não é contornado pelo Docker aqui.

## 5. DNS

Registros A de `DEMO_DOMAIN`, `API_DOMAIN` e `ASSETS_DOMAIN` para o IP novo, **antes** do Traefik: o desafio HTTP-01 do
Let's Encrypt precisa do domínio apontando para a VPS. Com TTL baixo (300) a troca leva minutos.

## 6. Traefik

```bash
mkdir -p /docker/traefik && cd /docker/traefik
# docker-compose.yml = infra/traefik/compose.yml e dynamic.yml = infra/traefik/dynamic.yml, do repositório;
# .env com ACME_EMAIL (chmod 600)
docker compose config -q && docker compose up -d
```

Detalhes, access log e compressão: [infra/traefik/README.md](../../infra/traefik/README.md). Os certificados saem na
primeira requisição de cada host.

## 7. Stack do Galaxie Sports

```bash
mkdir -p /docker/galaxie-sports && cd /docker/galaxie-sports
# compose.yml, compose.dados.yml e compose.obs.yml = os de infra/vps-telemetry do commit no ar (a tag deploy-* mais recente);
# .env do cofre (chmod 600), com o SHA desse commit em cada TAG_* (TAG_API, TAG_DEMO, TAG_INGESTOR, TAG_COMMUNITY,
# TAG_BACKUP, TAG_PROMETHEUS, TAG_GRAFANA) e em DEPLOY_SHA, e PULL_POLICY=missing
# a rede e os volumes são externos aos três projetos: criados uma vez (sub-rede fixa: TRUST_PROXY=172.30.50.1)
docker network create --subnet 172.30.50.0/24 --gateway 172.30.50.1 galaxie-sports_default
for v in pgdata valkeydata s3data backups promdata grafanadata; do docker volume create galaxie-sports_$v; done
for f in compose.yml compose.dados.yml compose.obs.yml; do docker compose -f $f config -q; done
```

As imagens do GHCR são privadas. Login temporário com um token pessoal só de `read:packages`, num `DOCKER_CONFIG` que
sai no fim (a VPS não guarda credencial do GitHub):

```bash
export DOCKER_CONFIG=$(mktemp -d)
docker login ghcr.io -u <usuário> --password-stdin    # cola o token e Ctrl-D
docker compose pull
rm -rf "$DOCKER_CONFIG"; unset DOCKER_CONFIG
```

Banco antes da aplicação (o migrate roda no `up`; restaurar primeiro evita migrar um banco vazio à toa):

```bash
docker compose -f compose.dados.yml up -d postgres valkey s3 s3-init
# do NAS para a VPS: o .dump.age mais recente e o .sha256 dele (scp para /root/restore/)
set -a; . ./.env; set +a
# o restore.sh confere o .sha256 do .dump.age e decifra com a chave em BACKUP_AGE_IDENTITY (o conteúdo da chave de
# recuperação, do cofre; só nesta execução). Avulso e sem dependências: o serviço backup depende do migrate, e o
# papel do DB_URL_BACKUP ainda não existe; a restauração real roda com o dono do banco
docker compose run --rm --no-deps -v /root/restore:/restore:ro \
  -e BACKUP_AGE_IDENTITY="$(cat /root/restore/galaxie-backup-recuperacao.key)" \
  -e DB_URL_BACKUP="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@postgres:5432/$POSTGRES_DB" \
  backup sh -ec 'cp /restore/*.dump.age /restore/*.dump.age.sha256 /backups/ && restore.sh --yes "$(basename /restore/*.dump.age)"'
shred -u /root/restore/galaxie-backup-recuperacao.key
bash ensure-secrets.sh .env   # infra/vps-telemetry/ensure-secrets.sh: gera os segredos internos vazios (a API não sobe sem STREAM_TOKEN_SECRET)
docker compose up -d
docker compose ps        # migrate e s3-init: Exited (0); o resto: Up/healthy
```

A chave de recuperação vai para `/root/restore/` só para esse comando e sai com o `shred`. O `restore.sh` restaura num
banco novo, confere e troca pelo nome; o banco vazio da subida fica como `<db>_pre_restore_<data>` (apague depois).
O `up -d` roda o migrate sobre o banco restaurado, que também recria os GRANTs dos papéis
([README da stack › Depois de restaurar um dump](../../infra/vps-telemetry/README.md)).

**Assets (S3)**: o volume `s3data` não tem backup próprio. Logos, bandeiras e fotos voltam pelo espelho
(`docker compose exec -T ingestor node dist/cli/mirror-assets.js --descobrir-raw --concorrencia 4`, sem cota da
api-sports); os logos enviados à mão em Ajustes → Grades e ofertas e os do acervo precisam ser enviados de novo.

**Página de manutenção, observabilidade e backup** sobem com o `up -d`. O primeiro backup sai na partida
(`BACKUP_ON_START`).

## 8. GitHub e NAS

- Ambiente `producao` do repositório: `VPS_KNOWN_HOSTS` com a chave de host nova (`ssh-keyscan -t ed25519 <ip>`,
  conferida com a impressão digital mostrada no console do provedor); `VPS_SSH_KEY` igual. IP novo: variável
  `VPS_SSH_TARGET` (`root@<ip>`); pasta da stack diferente: variável `VPS_DIR` (hoje `/docker/galaxie-sports`). As
  duas são do ambiente `producao` e não têm reserva no código: o Deploy, o backup de dados, o Diagnóstico e o
  `deploy.sh` da máquina leem só delas (#1429).
- NAS: `ssh/known_hosts` com a chave de host nova e, com IP novo, `VPS_HOST` da stack `galaxie-sports-backup-nas`
  ([exercicio-dr.md › Cópia no NAS](exercicio-dr.md)) e da stack `nas-replica` (o `known_hosts` dela também; a réplica
  se refaz numa VPS nova: `preparar-replica.sh` e [replica-no-nas.md › Refazer](replica-no-nas.md#refazer-a-réplica)).
- Réplica no NAS ([docs/16](../16-implantacao.md)): a VPS nova precisa do papel de replicação, do `pg_hba`, do slot com
  teto e das chaves SSH restritas do túnel e do recibo (#1306); a stack `nas-replica` aponta para o host novo e faz a
  primeira sincronização inteira de novo. Passo a passo em [replica-no-nas.md](replica-no-nas.md). Enquanto a réplica não volta,
  o deploy com migration nova usa `DUMP_MODE=vps`.
- Monitor externo e alertas por push: nada muda se os domínios forem os mesmos.
- Rodar o workflow Deploy com `sha=<o mesmo SHA>`, `force=1` e a [chave de disparo](deploy-pelo-github.md#chave-de-disparo) (`chave`) para conferir o caminho do Actions (smoke incluído).

## 9. Conferir

[README da stack › Verificação](../../infra/vps-telemetry/README.md) (de fora da VPS: certificado, `/metrics` e
`/internal` fechados, demo, assets) e o smoke do deploy. Registrar o tempo total no
[registro dos exercícios](exercicio-dr.md).

## Outras stacks da VPS

Em 29/10/2026 a VPS também roda `galaxie-remote` (sinalização em `/remote` e coturn) e `openobserve-pwch`, em
`/docker`, com routers próprios no mesmo Traefik. Elas não estão neste repositório e têm a recuperação delas.

**coturn (`galaxie-remote`)**: imagem `coturn/coturn:4.19.2-r0-alpine` desde 16/12/2026 (issue #2312; antes
`4.15.0-r0-alpine`, com um aviso HIGH de DoS no DTLS). A troca foi só na VPS, porque o compose dessa stack vive lá: tag
nova em `docker-compose.yml` e em `verify-turn-relay.sh`, e no `turnserver.conf` saíram `no-dtls` e
`no-loopback-peers` (a 4.19 as recusa com `Bad configuration format`; a segunda virou `denied-peer-ip` explícito de
loopback). Sem `no-dtls` nada muda: o `ss -lntup` segue mostrando só a 3478 (tcp e udp), nenhuma porta TLS/DTLS
(5349) abriu, então o DTLS do aviso HIGH continua sem escutar. Antes de recriar,
teste o parse da config com a imagem nova num contêiner descartável (`--network none`, IPs trocados por loopback,
segredo falso): `Bad configuration format` aponta opção removida. Depois `docker compose up -d --no-deps coturn`,
`turnserver --version`, `ss -lntup | grep 3478` e o log de partida. O `verify-turn-relay.sh` não passa com a política
atual: o peer de teste fica numa rede do Docker e o relay para faixas privadas e para o próprio endereço da VPS é
negado de propósito (`denied-peer-ip`), então a prova possível é a alocação autenticada chegar ao channel bind com
403 do peer, e uma sessão real de suporte remoto. Os arquivos anteriores ficaram como `*.bak-20261216` na pasta da
stack; voltar é restaurá-los e recriar o coturn.
