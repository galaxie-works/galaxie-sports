# Atualizar a VPS: Docker, pacotes e kernel

Roteiro da atualização do sistema da VPS ([#2270](https://github.com/galaxie-works/galaxie-sports/issues/2270)), na ordem
usada em 20/12/2026, quando a aplicação ficou 4 min 20 s fora. Tudo aqui derruba a produção: **só com o OK do dono**, e
sem deploy em curso.

## Uma vez por mês: olhar se há o que atualizar

No primeiro domingo do mês, só leitura:

```bash
ssh "$VPS" 'apt-get -qq update; apt list --upgradable 2>/dev/null | tail -n +2; ls /var/run/reboot-required 2>/dev/null; uname -r; docker version --format "{{.Server.Version}}"; docker compose version --short'
```

- **Correção de segurança do Ubuntu:** o `unattended-upgrades` instala sozinho. Se ele pedir reinício
  (`reboot-required`), marque a parada.
- **Docker, containerd e Compose:** vêm do repositório da Docker, que o `unattended-upgrades` não cobre. Só entram por
  este roteiro.
- **Só pacotes comuns, sem segurança:** junte com a próxima parada que já tiver outro motivo (versão do Postgres, do
  Valkey). Uma queda só.

## Antes, com tudo no ar

1. Nenhum deploy na fila nem rodando, e a fila de merge avisada.
2. Réplica do NAS sem atraso e o dump do dia conferido ([replica-no-nas.md](replica-no-nas.md)).
3. Anote o que volta: `docker ps -a`, `dpkg -l`, e cópia do `.env`, dos composes, do Traefik e do `/etc/default/grub`
   numa pasta em `/root` só do root.
4. Baixe os pacotes sem instalar: `apt-get -d -y upgrade`.
5. Prepare a volta do kernel. O menu do GRUB não aparece na partida, então: `GRUB_DEFAULT=saved` no
   `/etc/default/grub`, `update-grub`, `grub-set-default` com o kernel **atual** e `grub-reboot` com o **novo**, que vale
   para uma partida só. Se o novo não subir, reiniciar pelo painel do provedor volta ao atual.

## Durante, nesta ordem

1. Pare a aplicação uma vez só, na VPS, em `/docker/galaxie-sports`: `docker compose stop api site console community`.
   A página de manutenção assume.
2. Pare o banco limpo: `docker compose -f compose.dados.yml stop postgres`.
3. Tire o snapshot do provedor. Ele é o último recurso: restaurar volta o banco junto e obriga a refazer a réplica.
4. Copie o log do Traefik, que se perde se o contêiner for recriado.
5. Instale: `apt-get -y upgrade`. O Docker reinicia aqui.
6. Reinicie a máquina e espere o SSH.
7. Suba o banco (`docker compose -f compose.dados.yml start postgres`) e confira a réplica em streaming.
8. Suba a aplicação: `docker compose start api site console community`.

Contêiner parado à mão continua parado depois do reinício. Por isso os passos 7 e 8 são necessários, e por isso os
serviços de fundo que já estavam parados (`ingestor`, `live`, `worker`, `webhooks`, `agents`) **continuam parados**. Não
os suba aqui.

**404 em vez da página de manutenção** por até uns 30 s depois que o Docker reinicia: o Traefik só cria rota para
contêiner saudável, e a checagem de saúde recomeça do zero.

## Depois

1. `docker ps -a` igual ao anotado, `apt list --upgradable` vazio e as versões novas.
2. De fora: site, API com dados, login, docs e Grafana. A VPS também serve outros produtos: confira os contêineres deles.
3. Com tudo certo, `grub-set-default` com o kernel novo. O anterior fica instalado até a próxima atualização.
4. Anote as versões no [bootstrap-vps.md › Docker](bootstrap-vps.md).

## Voltar atrás

| O que falhou | Volta |
|---|---|
| Docker ou pacote | instalar a versão anotada (`apt-get install --allow-downgrades pacote=versão`) |
| Kernel novo não sobe | reiniciar pelo painel do provedor |
| Banco não sobe | snapshot do provedor; depois, refazer a réplica do NAS |
