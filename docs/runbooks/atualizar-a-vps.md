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
4. Baixe os pacotes sem instalar: `apt-get -d -y upgrade --with-new-pkgs`. Sem `--with-new-pkgs`, o kernel novo fica de
   fora, porque é sempre um pacote que ainda não existe na máquina.
5. Avise quem usa os outros produtos da VPS (docs, OpenObserve, signaling e coturn): no reinício cai tudo, inclusive a
   página de manutenção.

## Durante, nesta ordem

Na VPS, dentro de um `tmux` (uma queda de SSH não pode cortar a instalação no meio), em `/docker/galaxie-sports`:

1. Pare a aplicação uma vez só: `docker compose stop api site console community`, mais os serviços de fundo que
   estiverem rodando no dia (`ingestor`, `live`, `worker`, `webhooks`, `agents`). Anote quais parou. A página de
   manutenção assume no site e na API; o app da Comunidade não tem uma e responde 404.
2. Pare o banco limpo: `docker compose -f compose.dados.yml stop -t 120 postgres`. O padrão mata em 10 s. Antes de
   seguir, confira `database system is shut down` no fim do log dele.
3. Tire o snapshot do provedor. Ele é o último recurso: restaurar volta o banco junto e obriga a refazer a réplica.
4. Copie o log do Traefik, que se perde se o contêiner for recriado.
5. Instale. O Docker reinicia aqui:

   ```bash
   export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
   apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade --with-new-pkgs
   ```

6. Se veio kernel novo, prepare a volta. O menu do GRUB não aparece na partida, então: `GRUB_DEFAULT=saved` no
   `/etc/default/grub`, `update-grub`, `grub-set-default` com a entrada do kernel **atual** e `grub-reboot` com a do
   **novo**, que vale para uma partida só. Confira as duas com `grub-editenv list`. Se o novo não subir, reiniciar pelo
   painel do provedor volta ao atual.
7. Reinicie a máquina, espere o SSH e confira o `uname -r`.
8. Suba o banco (`docker compose -f compose.dados.yml start postgres`) e confira a réplica em streaming.
9. Suba a aplicação: `docker compose start api site console community`, e só os serviços de fundo que você parou no
   passo 1.

Contêiner parado à mão continua parado depois do reinício. Por isso os passos 8 e 9 são necessários, e o serviço de
fundo que já estava parado antes **continua parado**. Não o suba aqui.

**404 em vez da página de manutenção** por até uns 30 s depois que o Docker reinicia: o Traefik só cria rota para
contêiner saudável, e a checagem de saúde recomeça do zero.

## Depois

1. `docker ps -a` igual ao anotado, `apt list --upgradable` vazio e as versões novas.
2. De fora: site, API com dados, login, docs e Grafana, e os contêineres dos outros produtos.
3. **Solte o kernel.** Com tudo certo, volte o `GRUB_DEFAULT` para `0` e rode `update-grub`. Com `saved` e uma entrada
   fixa, o kernel das próximas correções de segurança é instalado mas nunca sobe, e o aviso de reinício some mesmo
   assim. O kernel anterior continua instalado.
4. Anote as versões no [bootstrap-vps.md › Docker](bootstrap-vps.md).

## Voltar atrás

| O que falhou | Volta |
|---|---|
| Docker ou pacote | instalar a versão anotada (`apt-get install --allow-downgrades pacote=versão`) |
| Kernel novo não sobe | reiniciar pelo painel do provedor |
| Banco não sobe | snapshot do provedor; depois, refazer a réplica do NAS |
